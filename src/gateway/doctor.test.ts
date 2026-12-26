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

/** The lines `doctor` prints for this machine, the router answering as `router` says. */
async function linesFor(
  m: ReturnType<typeof machine>,
  roots: string[],
  router: "current" | "down" | "old",
  more: { claude?: null | string; env?: Record<string, string>; nowMs?: number } = {},
): Promise<string[]> {
  const claude = more.claude === undefined ? "2.1.358" : more.claude;
  const checks = await gatewayChecks({
    paths: m.paths,
    bundle: m.bundle,
    env: more.env ?? {},
    nowMs: more.nowMs ?? BEFORE_END,
    // `claude --version` answers as `more.claude` says (null: no such program); every other
    // command is `systemctl`, asked about an active unit.
    runner: (argv) => {
      if (argv[0] !== "claude") return { exitCode: 0, output: "active\n" };
      if (claude === null) throw new Error('Executable not found in $PATH: "claude"');
      return { exitCode: 0, output: `${claude} (Claude Code)\n` };
    },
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
      `✗ ~/Code/app (here): its address names the profile "team", and the router running on 127.0.0.1:${PORT} is an older copy that does not know profiles, so every request through a profile's address would fail Fix: cc-smart-dev-kit gateway setup`,
    ]);
    // The project's own state line stays, as information.
    expect(lines).toContain(
      `· ~/Code/app (here): on → http://127.0.0.1:${PORT}/p/team  (profile team)  · from the personal file ~/Code/app/.claude/settings.local.json (never committed)`,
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
      `! ~/Code/app-wt/.claude/settings.local.json holds http://127.0.0.1:${PORT}: a session started in that worktree reads it once the root's key is gone (cc-smart-dev-kit never writes or removes this copy) Fix: remove env.ANTHROPIC_BASE_URL from ~/Code/app-wt/.claude/settings.local.json by hand`,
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

describe("doctor: auto mode's safety check ends on 16 February 2027", () => {
  const WORKER = { "cc-smart-dev-kit-worker": ["omniroute:a"] };
  /** The lines that start with `mark` and hold `part`. */
  const found = (lines: string[], mark: string, part: string) =>
    lines.filter((line) => line.startsWith(mark) && line.includes(part));

  test("Claude Code 2.1.345 or newer: what a session on Claude needs, as information", async () => {
    const lines = await linesFor(machine(), [], "current", { claude: "2.1.345" });
    expect(lines).toContain(
      "· auto mode: Claude Code's own safety check for auto mode ends on 16 February 2027. From then a session on Claude needs Claude Code 2.1.345 or newer and no CLAUDE_CODE_AUTO_MODE_SERVER=0. This machine has Claude Code 2.1.345",
    );
    expect(found(lines, "!", "auto mode")).toEqual([]);
  });

  test("an older Claude Code is warned about, with the fix", async () => {
    const lines = await linesFor(machine(), [], "current", { claude: "2.1.344" });
    const [warning] = found(lines, "!", "This machine has Claude Code 2.1.344");
    expect(warning).toContain("claude update");
  });

  test("no claude to ask: said, and doctor goes on", async () => {
    const lines = await linesFor(machine(), [], "current", { claude: null });
    expect(
      found(lines, "·", "Claude Code did not say which version it is"),
    ).toHaveLength(1);
  });

  test("CLAUDE_CODE_AUTO_MODE_SERVER=0, from the environment or the settings", async () => {
    const env = await linesFor(machine(), [], "current", {
      env: { CLAUDE_CODE_AUTO_MODE_SERVER: "0" },
    });
    expect(
      found(env, "!", "CLAUDE_CODE_AUTO_MODE_SERVER=0 is set in this environment"),
    ).toHaveLength(1);
    const m = machine();
    writeFileSync(
      m.paths.settingsFile,
      JSON.stringify({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: "0" } }),
    );
    const settings = await linesFor(m, [], "current");
    expect(found(settings, "!", "CLAUDE_CODE_AUTO_MODE_SERVER=0 is set in")).toHaveLength(1);
    expect(found(settings, "!", "settings.json")).toHaveLength(1);
    // Ignored from the date on: information, not a warning.
    const after = await linesFor(m, [], "current", { nowMs: AFTER_END });
    expect(found(after, "!", "CLAUDE_CODE_AUTO_MODE_SERVER")).toEqual([]);
    expect(found(after, "·", "Claude Code ignores it since then")).toHaveLength(1);
  });

  test("another value of the variable says nothing", async () => {
    const lines = await linesFor(machine(), [], "current", {
      env: { CLAUDE_CODE_AUTO_MODE_SERVER: "1" },
    });
    expect(lines.filter((line) => line.includes("is set in this environment"))).toEqual([]);
  });

  test("a slot on a backend is named, with the ways out; the date reads the clock", async () => {
    const lines = await linesFor(machine(WORKER), [], "current");
    const [warning] = found(lines, "!", "On a backend: worker");
    expect(warning).toContain("ends on 16 February 2027");
    expect(warning).toContain("gateway slot <slot> claude), or another permission mode");
    const after = await linesFor(machine(WORKER), [], "current", { nowMs: AFTER_END });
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
    expect(warning).toContain("from 5 January 2027");
    expect(warning).toContain("cc-smart-dev-kit gateway setup");
    const current = await linesFor(machine(), [], "current");
    expect(current.filter((line) => line.includes("new message paths"))).toEqual([]);
  });
});
