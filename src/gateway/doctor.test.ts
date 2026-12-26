/**
 * `doctor`'s per-project gateway lines against the router that runs (RF1 finding 1): a project
 * whose address names a profile (`…/p/<name>`) fails every request while the running router is an
 * older copy that does not know profiles. After the background self-update the CLI is new while
 * that router stays old until `gateway setup`, so `doctor` says so with its fix.
 *
 * A temp home with the router "installed" (a copy equal to a fake bundle), a config on a port no
 * router uses, a fake `systemctl` runner and a fake health page. Nothing reaches a real port, a
 * real service or a real `~/.claude`.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkLine } from "../cli/doctor";
import { cliPaths } from "../cli/paths";
import { applyManagedJson } from "../setup/managed-json";
import { nativePath } from "../testing/native-path";
import { git, tempDir } from "../testing/temp";
import { claudeDefaultsMarkerFile } from "./claude-defaults";
import { DEFAULT_ANTHROPIC_BASE_URL, saveConfig } from "./config";
import { gatewayChecks } from "./doctor";
import type { HealthFetch } from "./health";
import { renderSocket } from "./service";

/** Before and after Claude Code's own safety check ends (16 February 2027, 18:00 UTC). */
const BEFORE_END = Date.UTC(2027, 0, 20);
const AFTER_END = Date.UTC(2027, 2, 1);

/** A port no router uses: only the fake health page ever sees it. */
const PORT = 20_997;

/** The health page of the router that runs: this version's lists profiles, a 1.1.x copy's does not. */
function healthOf(router: "current" | "down" | "old"): HealthFetch {
  return async () => {
    if (router === "down") throw new TypeError("Unable to connect");
    return Response.json({
      ...(router === "current" ? { features: ["profiles", "message-paths"] } : {}),
      ok: true,
      port: PORT,
    });
  };
}

/** A temp machine with the router installed and a config that has the profile `team`. */
function machine(slots: Record<string, string[]> = {}) {
  const home = tempDir("rf2-doctor");
  const configDir = join(home, ".claude");
  mkdirSync(configDir, { recursive: true });
  const paths = cliPaths({ HOME: home, CLAUDE_CONFIG_DIR: configDir });
  const bundle = join(home, "plugin-router.js");
  writeFileSync(bundle, "// the router bundle\n");
  mkdirSync(dirname(paths.routerCopy), { recursive: true });
  writeFileSync(paths.routerCopy, "// the router bundle\n");
  // The socket unit setup writes for this port; the fake runner answers every `systemctl` question.
  mkdirSync(dirname(paths.routerSocketFile), { recursive: true });
  writeFileSync(paths.routerSocketFile, renderSocket(PORT));
  mkdirSync(dirname(paths.gatewayConfigFile), { recursive: true });
  saveConfig(paths.gatewayConfigFile, {
    aliases: {},
    anthropicBaseUrl: DEFAULT_ANTHROPIC_BASE_URL,
    // A backend only where a chain names it: an unused one is its own failing line.
    backends:
      Object.keys(slots).length === 0
        ? {}
        : { omniroute: { apiKey: "k", baseUrl: "http://127.0.0.1:9" } },
    port: PORT,
    profiles: { team: { slots: {} } },
    slots,
    timeouts: { firstByteMs: 1000 },
    version: 1,
  });
  return { bundle, home, paths };
}

/** A git project under the temp home's `Code/`, whose personal file holds `url`. */
function project(home: string, label: string, url: string): string {
  const root = join(home, "Code", label);
  mkdirSync(join(root, ".claude"), { recursive: true });
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "README.md"), "app\n");
  git(root, "add", "README.md");
  git(root, "commit", "-qm", "init");
  writeFileSync(
    join(root, ".claude", "settings.local.json"),
    `${JSON.stringify({ env: { ANTHROPIC_BASE_URL: url } }, null, 2)}\n`,
  );
  return root;
}

/** The lines of one mark that hold `part`. */
const found = (lines: string[], mark: string, part: string) =>
  lines.filter((line) => line.startsWith(mark) && line.includes(part));

/** The lines `doctor` prints for this machine, the router answering as `router` says. */
async function linesFor(
  m: ReturnType<typeof machine>,
  roots: string[],
  router: "current" | "down" | "old",
  nowMs = BEFORE_END,
): Promise<string[]> {
  const checks = await gatewayChecks({
    paths: m.paths,
    bundle: m.bundle,
    nowMs,
    // Every command is `systemctl`, asked about an active unit.
    runner: () => ({ exitCode: 0, output: "active\n" }),
    service: "systemd",
    fetch: healthOf(router),
    folder: roots[0] ?? m.home,
    projects: async () => ({
      note: null,
      projects: roots.map((root) => ({
        current: root === roots[0],
        name: root.slice(root.lastIndexOf("/") + 1),
        root,
      })),
    }),
  });
  return checks.map(checkLine);
}

describe("doctor: a project on a profile, and the router that runs", () => {
  for (const kind of ["rows", "missing", "off", "broken"] as const) {
    test(`model menu doctor: ${kind}`, async () => {
      const m = machine();
      writeFileSync(
        m.paths.settingsFile,
        kind === "broken"
          ? "{ broken"
          : JSON.stringify({
              model: "claude-opus-5-5",
              env: {
                ANTHROPIC_BASE_URL:
                  kind === "off" ? "https://api.anthropic.com" : `http://127.0.0.1:${PORT}`,
              },
              ...(kind === "rows"
                ? {
                    modelPicker: {
                      options: [
                        { model: "opus", label: "Opus", description: "Claude's newest Opus" },
                      ],
                    },
                  }
                : {}),
            }),
      );
      const lines = await linesFor(m, [], "current");
      if (kind === "off")
        expect(lines.filter((line) => line.includes("Gateway model menu:"))).toEqual([]);
      else if (kind === "broken")
        expect(lines.some((line) => line.startsWith("!") && line.includes("model menu"))).toBe(
          true,
        );
      else
        expect(lines).toContain(
          kind === "missing"
            ? "· Gateway model menu: not written: your settings do not route through the kit's router, so setup leaves the menu out"
            : "· Gateway model menu: your own menu",
        );
      if (kind !== "broken")
        expect(lines).toContain(
          "· Your default model is fixed to claude-opus-5-5; /model <alias> follows the newest.",
        );
    });
  }

  test("doctor menu: our own address and no menu yet says run setup", async () => {
    const m = machine();
    applyManagedJson({
      file: m.paths.settingsFile,
      stateDir: m.paths.stateDir,
      set: [[["env", "ANTHROPIC_BASE_URL"], `http://127.0.0.1:${PORT}`]],
    });
    expect(await linesFor(m, [], "current")).toContain("· Gateway model menu: not set; run setup");
  });

  test("doctor menu: a broken gateway.json defers to its own line and keeps the model line", async () => {
    const m = machine();
    applyManagedJson({
      file: m.paths.settingsFile,
      stateDir: m.paths.stateDir,
      set: [
        [["env", "ANTHROPIC_BASE_URL"], `http://127.0.0.1:${PORT}`],
        [["model"], "claude-opus-5-5"],
      ],
    });
    writeFileSync(m.paths.gatewayConfigFile, "{ broken", { mode: 0o600 });
    const lines = await linesFor(m, [], "current");
    expect(lines).toContain(
      "· Gateway model menu: cannot judge while the gateway config cannot be read (see the gateway config line)",
    );
    expect(lines).toContain(
      "· Your default model is fixed to claude-opus-5-5; /model <alias> follows the newest.",
    );
  });

  for (const kind of ["owned", "removed", "null"] as const) {
    test(`doctor menu ownership: ${kind}`, async () => {
      const m = machine();
      const menu = {
        options:
          kind === "null"
            ? [null]
            : [{ model: "opus", label: "Opus", description: "Claude's newest Opus" }],
      };
      applyManagedJson({
        file: m.paths.settingsFile,
        stateDir: m.paths.stateDir,
        set: [
          [["env", "ANTHROPIC_BASE_URL"], `http://127.0.0.1:${PORT}`],
          [["modelPicker"], menu],
        ],
      });
      if (kind === "removed")
        writeFileSync(
          m.paths.settingsFile,
          JSON.stringify({ env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}` } }),
        );
      const lines = await linesFor(m, [], "current");
      expect(lines).toContain(
        kind === "removed"
          ? "· Gateway model menu: removed by you; cc-smart-dev-kit gateway off then cc-smart-dev-kit gateway on writes it again (setup leaves it removed)"
          : kind === "null"
            ? "· Gateway model menu: invalid row"
            : "· Gateway model menu: Opus: Claude's newest Opus",
      );
    });
  }

  test("✗ an older router: the project's profile address fails every request", async () => {
    const m = machine();
    const root = project(m.home, "app", `http://127.0.0.1:${PORT}/p/team`);
    const plain = project(m.home, "site", `http://127.0.0.1:${PORT}`);
    const lines = await linesFor(m, [root, plain], "old");
    expect(lines.filter((line) => line.startsWith("✗"))).toEqual([
      `✗ ${nativePath("~/Code/app")} (here): its address names the profile "team", and the router running on 127.0.0.1:${PORT} is an older copy that does not know profiles, so every request through a profile's address would fail Fix: cc-smart-dev-kit gateway setup`,
    ]);
    // The project's own state line stays, as information.
    expect(lines).toContain(
      `· ${nativePath("~/Code/app")} (here): on → http://127.0.0.1:${PORT}/p/team  (profile team)  · from the personal file ${nativePath("~/Code/app/.claude/settings.local.json")} (never committed)`,
    );
  });

  test("this version's router knows profiles: no failure", async () => {
    const m = machine();
    const root = project(m.home, "app", `http://127.0.0.1:${PORT}/p/team`);
    const lines = await linesFor(m, [root], "current");
    expect(lines.filter((line) => line.startsWith("✗"))).toEqual([]);
  });

  test("a router that does not answer is its own ✗: no second guess about profiles", async () => {
    const m = machine();
    const root = project(m.home, "app", `http://127.0.0.1:${PORT}/p/team`);
    const lines = await linesFor(m, [root], "down");
    const failures = lines.filter((line) => line.startsWith("✗"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toStartWith(
      `✗ the socket holds 127.0.0.1:${PORT}, but the router does not answer`,
    );
  });
});

describe("doctor: a linked worktree's own local file (P6, re-proved on 2.1.310)", () => {
  /** The project list holds main roots only (a worktree folds into its main checkout). */
  function withWorktreeFile(m: ReturnType<typeof machine>, body: Record<string, unknown>) {
    const root = project(m.home, "app", `http://127.0.0.1:${PORT}`);
    const worktree = join(m.home, "Code", "app-wt");
    git(root, "worktree", "add", "-q", worktree, "-b", "feat/one");
    mkdirSync(join(worktree, ".claude"), { recursive: true });
    writeFileSync(
      join(worktree, ".claude", "settings.local.json"),
      `${JSON.stringify(body, null, 2)}\n`,
    );
    return root;
  }

  test("! a worktree's copy that holds the router is named, with its fix", async () => {
    const m = machine();
    const root = withWorktreeFile(m, { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}` } });
    const lines = await linesFor(m, [root], "current");
    expect(lines).toContain(
      `! ${nativePath("~/Code/app-wt/.claude/settings.local.json")} holds http://127.0.0.1:${PORT}: a session started in that worktree reads it once the root's key is gone (cc-smart-dev-kit never writes or removes this copy) Fix: remove env.ANTHROPIC_BASE_URL from ${nativePath("~/Code/app-wt/.claude/settings.local.json")} by hand`,
    );
  });

  test("a worktree's file with Anthropic's address, or none, is not named", async () => {
    const m = machine();
    const root = withWorktreeFile(m, { env: { ANTHROPIC_BASE_URL: DEFAULT_ANTHROPIC_BASE_URL } });
    const lines = await linesFor(m, [root], "current");
    expect(lines.filter((line) => line.includes("app-wt"))).toEqual([]);
  });
});

describe("doctor: a gateway.json from before the Claude defaults (D66)", () => {
  const BEFORE =
    "· gateway.json was made before the Claude defaults (D66): cc-smart-dev-kit setup moves, once, every slot to Claude, every fallback to off and the gateway to off, with a backup of the config first (setup --dry-run shows it)";

  test("the move has not run: setup is named, as information and no failure", async () => {
    const m = machine();
    const lines = await linesFor(m, [], "current");
    expect(lines).toContain(BEFORE);
    expect(lines.filter((line) => line.startsWith("✗"))).toEqual([]);
  });

  test("the move ran (its marker is there): nothing is said", async () => {
    const m = machine();
    mkdirSync(m.paths.stateDir, { recursive: true });
    writeFileSync(claudeDefaultsMarkerFile(m.paths.stateDir), "1.2.0\n");
    const lines = await linesFor(m, [], "current");
    expect(lines.filter((line) => line.includes("Claude defaults"))).toEqual([]);
  });

  test("no gateway.json: nothing to move, nothing said", async () => {
    const m = machine();
    rmSync(m.paths.gatewayConfigFile);
    const lines = await linesFor(m, [], "current");
    expect(lines.filter((line) => line.includes("Claude defaults"))).toEqual([]);
  });
});

describe("doctor: what the end of auto mode's safety check does to the slots", () => {
  const WORKER = { "cc-smart-dev-kit-worker": ["omniroute:a"] };
  /** The lines that start with `mark` and hold `part`. */
  test("a slot on a backend is named, with the ways out; the date reads the clock", async () => {
    const lines = await linesFor(machine(WORKER), [], "current");
    const [warning] = found(lines, "!", "On a backend: worker");
    expect(warning).toContain("ends on 16 February 2027 at the latest");
    expect(warning).toContain("Behind a gateway Anthropic can already refuse it");
    expect(warning).toContain("gateway slot <slot> claude), or another permission mode");
    const after = await linesFor(machine(WORKER), [], "current", AFTER_END);
    expect(found(after, "!", "On a backend: worker")[0]).toContain("ended on 16 February 2027");
  });

  test("every slot on Claude: no warning about a backend or the judge", async () => {
    const lines = await linesFor(machine(), [], "current");
    expect(lines.filter((line) => line.includes("On a backend"))).toEqual([]);
    expect(lines.filter((line) => line.includes("only that check reaches"))).toEqual([]);
  });

  test("a judge chain: the judge slot stops on the date", async () => {
    const lines = await linesFor(
      machine({ "cc-smart-dev-kit-judge": ["omniroute:a"] }),
      [],
      "current",
    );
    expect(found(lines, "·", "only that check reaches the judge slot")).toHaveLength(1);
  });

  test("a router without the new message paths is warned about, with setup", async () => {
    const lines = await linesFor(machine(), [], "old");
    const [warning] = found(lines, "!", "new message paths");
    expect(warning).toContain("already uses them in some sessions with a custom certificate");
    expect(warning).toContain("from 5 January 2027");
    expect(warning).toContain("cc-smart-dev-kit gateway setup");
    const current = await linesFor(machine(), [], "current");
    expect(current.filter((line) => line.includes("new message paths"))).toEqual([]);
  });
});

describe("doctor: the router's Windows task", () => {
  /**
   * The lines for a machine whose task Windows holds with the arguments `args` gives for the
   * router's copy. `holder` is Windows' answer for the port; the router answers as `router` says.
   */
  async function taskLines(
    args: (copy: string) => string,
    holder: string,
    router: "current" | "down",
    task: { state?: string; enabled?: string; processes?: (copy: string) => string } = {},
  ): Promise<string[]> {
    const m = machine();
    writeFileSync(m.paths.routerTaskFile, "<Task />\n");
    const checks = await gatewayChecks({
      paths: m.paths,
      bundle: m.bundle,
      nowMs: BEFORE_END,
      runner: (cmd) => ({
        exitCode: 0,
        output: cmd.at(-1)?.startsWith("Get-NetTCPConnection")
          ? holder
          : cmd.at(-1)?.includes("Win32_Process")
            ? (task.processes?.(m.paths.routerCopy) ?? "")
            : `registered=true\nstate=${task.state ?? "Running"}\nenabled=${task.enabled ?? "True"}\nexecute=x\narguments=${args(m.paths.routerCopy)}\n`,
      }),
      service: "scheduled-task",
      fetch: healthOf(router),
    });
    return checks.map(checkLine);
  }

  /** The router's task as setup writes it, with no window. */
  const headless = (copy: string) => `--headless "C:\\bun\\bun.exe" --no-env-file "${copy}"`;

  test("✓ the task setup writes, its router answering", async () => {
    const lines = await taskLines(headless, "", "current");
    expect(found(lines, "✓", "the task definition")).toHaveLength(1);
    expect(lines.filter((line) => line.includes("shows a window"))).toEqual([]);
  });

  test("✗ a task of an earlier version shows a window, with setup as its fix", async () => {
    const lines = await taskLines((copy) => `--no-env-file "${copy}"`, "", "current");
    const [check] = found(lines, "✗", "shows a window, and closing it stops the router");
    expect(check).toContain("Fix: cc-smart-dev-kit gateway setup");
  });

  test("✗ a task that is switched off is named, even while its router runs", async () => {
    // A plain disable ends nothing: Windows still says Running.
    const lines = await taskLines(headless, "", "current", { enabled: "False" });
    const [check] = found(lines, "✗", "the task cc-smart-dev-kit-router is switched off");
    expect(check).toContain("Fix: cc-smart-dev-kit gateway setup");
  });

  test("✓ a router whose task was stopped by hand still runs", async () => {
    const lines = await taskLines(headless, "", "current", {
      processes: (copy) => `4321|133000000000000000|"C:\\bun\\bun.exe" --no-env-file "${copy}"`,
      state: "Ready",
    });
    expect(found(lines, "✓", "the router service")).toHaveLength(1);
    const gone = await taskLines(headless, "", "current", { state: "Ready" });
    expect(found(gone, "✗", "the router service")).toHaveLength(1);
  });

  test("✗ a router that does not answer: the program on its port is named", async () => {
    const lines = await taskLines(headless, "4711|node", "down");
    const [check] = found(lines, "✗", "the port is held by node (pid 4711)");
    expect(check).toContain("end that program if it is not the router");
    const nobody = await taskLines(headless, "", "down");
    expect(nobody.filter((line) => line.includes("is held by"))).toEqual([]);
  });
});
