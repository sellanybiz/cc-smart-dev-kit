/**
 * `cc-smart-dev-kit restore` and the MCP servers setup registered: what happens to the record
 * of them when it cannot be read, or when a server cannot be taken back. Run in this process,
 * with a fake `claude` and no router (service "none"); nothing reaches a real tool.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEFAULT_ANTHROPIC_BASE_URL } from "../gateway/config";
import type { HealthProbe } from "../gateway/health";
import { setGatewayBaseUrl } from "../gateway/settings";
import { claudeMemLeftovers } from "../machine/claude-mem-retired";
import { mcpRecordsFile, recordMcpServer } from "../mcp/records";
import { LAUNCHER_NAME } from "../setup/launcher";
import { applyManagedJson } from "../setup/managed-json";
import { writeManagedFile } from "../setup/write";
import { shellQuote } from "../shell/quote";
import { signinFiles, writeAnswer } from "../signin/state";
import { TODO_TOOLS_KEY } from "../tasks/words";
import { capturePrinted, printed } from "../testing/fake-machine";
import { nativeHomePaths } from "../testing/native-path";
import { takenOverRecord, takenSecretRecord, writeOwnedRecords } from "../testing/owned-records";
import { git, tempDir } from "../testing/temp";
import { type CliPaths, cliPaths } from "./paths";
import { type RestoreOptions, runRestore } from "./restore";

capturePrinted();

/** A probe that is never asked: there is no router here. */
const probe: HealthProbe = {
  fetch: () => Promise.reject(new Error("no router in this test")),
  now: () => 0,
  sleep: () => Promise.resolve(),
};

function machine() {
  const home = tempDir("cli-restore");
  const paths = cliPaths({ HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") });
  mkdirSync(paths.stateDir, { recursive: true });
  const calls: string[] = [];
  const options = (claudeOk: boolean): RestoreOptions => ({
    yes: true,
    now: false,
    cliBundle: join(home, "plugin", "dist", "cli.js"),
    runner: () => ({ exitCode: 0, output: "" }),
    service: "none",
    confirm: null,
    probe,
    claude: (argv) => {
      calls.push(argv.join(" "));
      return claudeOk ? { ok: true, out: "" } : { ok: false, out: "claude: it failed" };
    },
    which: () => "/usr/bin/claude",
  });
  return { calls, home, options, paths };
}

describe("restore: the record of the MCP servers", () => {
  test("ST-5: a record that cannot be read stays, nothing is removed, and restore fails", async () => {
    const { calls, options, paths } = machine();
    const file = mcpRecordsFile(paths.stateDir);
    writeFileSync(file, "{not json");
    expect(await runRestore(paths, options(true))).toBe(1);
    // The file may still say what setup registered: it is the person's to fix, never deleted.
    expect(readFileSync(file, "utf8")).toBe("{not json");
    expect(calls).toEqual([]);
    expect(printed.join("\n")).toContain(
      nativeHomePaths("! cannot read ~/.claude/cc-smart-dev-kit/mcp-servers.json ("),
    );
    expect(printed.join("\n")).not.toContain("removed (the record of the MCP servers)");
  });

  test("ST-12: a server whose removal failed makes restore fail, and its record stays", async () => {
    const { calls, options, paths } = machine();
    const json = JSON.stringify({ args: ["-y", "a-server@1.0.0"], command: "bunx" });
    recordMcpServer(paths.stateDir, "shadcn", json, "then");
    mkdirSync(dirname(paths.userConfigFile), { recursive: true });
    writeFileSync(
      paths.userConfigFile,
      JSON.stringify({ mcpServers: { shadcn: JSON.parse(json) } }),
    );
    expect(await runRestore(paths, options(false))).toBe(1);
    expect(calls).toEqual(["claude mcp remove shadcn --scope user"]);
    expect(existsSync(mcpRecordsFile(paths.stateDir))).toBe(true);
    expect(printed.join("\n")).toContain(
      "! $ claude mcp remove shadcn --scope user failed (claude: it failed): the server is still registered",
    );
    // A later restore whose removal works: done, exit 0, and the record goes.
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(existsSync(mcpRecordsFile(paths.stateDir))).toBe(false);
  });
});

/** A git project under a temp folder with one commit: the personal file's home. */
function project(label: string): string {
  const root = join(tempDir(label), "app");
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "README.md"), "app\n");
  git(root, "add", "README.md");
  git(root, "commit", "-qm", "init");
  return root;
}

describe("restore takes back what an older setup left in claude-mem's settings", () => {
  const WORK_STATE = "CLAUDE_MEM_WORK_STATE_ENABLED";
  const MEMORY = "CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED";
  const API_KEY = "CLAUDE_MEM_OPENAI_COMPAT_API_KEY";
  const BASE_URL = "CLAUDE_MEM_OPENAI_COMPAT_BASE_URL";
  const SHORT = nativeHomePaths("~/.claude-mem/settings.json");
  const OWN = "sk-own-PLANTED-0002";
  const KIT = "sk-kit-PLANTED-0003";
  const SEEDED = {
    CLAUDE_MEM_MODEL: "claude-haiku-4-5-20251001",
    CLAUDE_MEM_PROVIDER: "claude",
  };
  const claudeMemFile = (paths: CliPaths) => join(paths.home, ".claude-mem", "settings.json");
  const readSettings = (file: string) => JSON.parse(readFileSync(file, "utf8"));
  const RERUN_START = "! Once the ! lines above are fixed, run";
  /** The rerun line's long form, after the reason the short command does not work. */
  const rerunLong = (home: string, why: string) =>
    `${RERUN_START} restore again to take back what is left — ${why}: ${shellQuote(process.execPath)} '--no-env-file' '--config=${join(home, "plugin", "bunfig.toml")}' '${join(home, "plugin", "dist", "cli.js")}' restore`;
  /** On a machine that had no launcher when the run began. */
  const rerunNoLauncher = (home: string) =>
    rerunLong(
      home,
      nativeHomePaths(
        "there is no launcher at ~/.local/bin/cc-smart-dev-kit, so `cc-smart-dev-kit` is not on your PATH",
      ),
    );
  /** After a run that removed the launcher setup had created. */
  const rerunLauncherRemoved = (home: string) =>
    rerunLong(
      home,
      nativeHomePaths(
        "this one removed the launcher (~/.local/bin/cc-smart-dev-kit), so `cc-smart-dev-kit` is not on your PATH any more",
      ),
    );

  /** The file as 6.x setup left it, written by hand: the two switches "false", owned, not tracked. */
  function untracked(paths: CliPaths): string {
    const file = claudeMemFile(paths);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...SEEDED, [WORK_STATE]: "false", [MEMORY]: "false" }), {
      mode: 0o600,
    });
    writeOwnedRecords(paths.stateDir, {
      [file]: [
        { path: [WORK_STATE], value: "false" },
        { path: [MEMORY], value: "false" },
      ],
    });
    return file;
  }

  /** Stage 1 needs a session that still uses the router: a project file that points at it. */
  function routerInUse(paths: CliPaths) {
    writeManagedFile(paths.routerCopy, "// the router\n", {
      stateDir: paths.stateDir,
      kind: "whole-file",
    });
    setGatewayBaseUrl({
      file: join(project("restore-router-project"), ".claude", "settings.local.json"),
      stateDir: paths.stateDir,
      value: "http://127.0.0.1:20999",
    });
  }

  const REMOVED = [
    `- ${SHORT}: ${WORK_STATE}: removed (cc-smart-dev-kit set it)`,
    `- ${SHORT}: ${MEMORY}: removed (cc-smart-dev-kit set it)`,
  ];

  test("D23: a file setup tracked: both start blocks and the task-tools key go, the rest stays", async () => {
    const { options, paths } = machine();
    const file = claudeMemFile(paths);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...SEEDED, [WORK_STATE]: "true", [MEMORY]: "true" }), {
      mode: 0o600,
    });
    applyManagedJson({
      file,
      stateDir: paths.stateDir,
      set: [
        [[WORK_STATE], "false"],
        [[MEMORY], "false"],
      ],
      unchosen: () => true,
    });
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["env", TODO_TOOLS_KEY], "1"]],
    });

    expect(await runRestore(paths, options(true))).toBe(0);
    expect(readSettings(file)).toEqual(SEEDED);
    // setup created the settings file for this one key: restore removes it again.
    expect(existsSync(paths.settingsFile)).toBe(false);
    const out = printed.join("\n");
    for (const line of REMOVED) expect(printed).toContain(line);
    // The file was taken back whole, so the plain pass has nothing left to say about it.
    expect(out).not.toContain("everything else kept");
  });

  test("a file changed.json never tracked: stage 2 takes its owned keys back all the same", async () => {
    const { options, paths } = machine();
    const file = untracked(paths);
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(readSettings(file)).toEqual(SEEDED);
    for (const line of REMOVED) expect(printed).toContain(line);
    expect(printed.join("\n")).not.toContain("Nothing to restore");
    expect(claudeMemLeftovers(paths).files).toEqual([]);
  });

  test("stage 1 does it too, before its own pass, and the next run has nothing left of it", async () => {
    const { options, paths } = machine();
    const file = untracked(paths);
    routerInUse(paths);
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed.join("\n")).toContain("Every running Claude session switches to Anthropic");
    expect(readSettings(file)).toEqual(SEEDED);
    for (const line of REMOVED) expect(printed).toContain(line);
    printed.length = 0;
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed.filter((line) => line.includes("claude-mem"))).toEqual([]);
  });

  test("--now does it too, in its one pass", async () => {
    const { options, paths } = machine();
    const file = untracked(paths);
    routerInUse(paths);
    expect(await runRestore(paths, { ...options(true), now: true })).toBe(0);
    expect(readSettings(file)).toEqual(SEEDED);
    for (const line of REMOVED) expect(printed).toContain(line);
  });

  test("MS1: the value the person had goes back, and a key that is still theirs stays, never printed", async () => {
    const { options, paths } = machine();
    const file = claudeMemFile(paths);
    mkdirSync(dirname(file), { recursive: true });
    // A take-over recorded the person's own model and key; setup then changed the model.
    writeFileSync(
      file,
      JSON.stringify({
        ...SEEDED,
        [API_KEY]: OWN,
        [BASE_URL]: "http://127.0.0.1:18434/v1",
        CLAUDE_MEM_OPENAI_COMPAT_MODEL: "glm/flash",
      }),
      { mode: 0o600 },
    );
    writeOwnedRecords(paths.stateDir, {
      [file]: [
        takenOverRecord([BASE_URL], "http://127.0.0.1:18434/v1"),
        takenOverRecord(["CLAUDE_MEM_OPENAI_COMPAT_MODEL"], "their-model", "glm/flash"),
        takenSecretRecord([API_KEY], OWN),
      ],
    });

    expect(await runRestore(paths, options(true))).toBe(0);
    const after = readSettings(file);
    expect(after.CLAUDE_MEM_OPENAI_COMPAT_MODEL).toBe("their-model");
    expect(after[BASE_URL]).toBe("http://127.0.0.1:18434/v1");
    expect(after[API_KEY]).toBe(OWN);
    const out = printed.join("\n");
    expect(out).toContain(
      `~ ${SHORT}: CLAUDE_MEM_OPENAI_COMPAT_MODEL: put back as it was before cc-smart-dev-kit took it over`,
    );
    expect(out).toContain(`~ ${SHORT}: ${API_KEY}: yours again (still the key you set)`);
    expect(out).not.toContain(OWN);
  });

  test("F8: a taken-over value in another file is put back and named by the plain pass, and the file is forgotten", async () => {
    const { options, paths } = machine();
    // The take-back handles claude-mem's keys only, so a take-over in any other file reaches the
    // plain removal with its record still holding the value to put back.
    const file = join(paths.home, "other.json");
    writeFileSync(file, `${JSON.stringify({ a: "theirs", b: "keep" }, null, 2)}\n`);
    writeOwnedRecords(paths.stateDir, { [file]: [takenOverRecord(["a"], "theirs")] });
    // Beside it, a key the kit added: restore takes that one out, in the same file.
    applyManagedJson({
      file,
      stateDir: paths.stateDir,
      set: [
        [["a"], "ours"],
        [["c"], "added"],
      ],
    });

    expect(await runRestore(paths, options(true))).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ a: "theirs", b: "keep" });
    expect(printed.join("\n")).toContain(
      nativeHomePaths("~ ~/other.json: put back a (yours again), removed c; everything else kept"),
    );
    expect(printed.join("\n")).not.toContain("set a to");
    printed.length = 0;
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed.join("\n")).not.toContain("other.json");
  });

  // Root writes anywhere, so a folder without write permission is no problem for it. Windows
  // has no POSIX modes: chmod cannot make a folder that refuses a write there.
  test.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
    "RV6: a put-back that fails leaves the file as it is, exits 1, and the next run finishes it",
    async () => {
      const { home, options, paths } = machine();
      const file = claudeMemFile(paths);
      mkdirSync(dirname(file), { recursive: true });
      // The kit moved the route: another address, and its own key beside it.
      writeFileSync(
        file,
        JSON.stringify({ ...SEEDED, [API_KEY]: KIT, [BASE_URL]: "http://127.0.0.1:18435/v1" }),
        { mode: 0o600 },
      );
      writeOwnedRecords(paths.stateDir, {
        [file]: [
          takenOverRecord([BASE_URL], "http://127.0.0.1:18434/v1", "http://127.0.0.1:18435/v1"),
          takenSecretRecord([API_KEY], OWN, KIT),
        ],
      });
      const before = readFileSync(file, "utf8");
      const owned = readFileSync(join(paths.stateDir, "owned.json"), "utf8");

      chmodSync(dirname(file), 0o500);
      try {
        expect(await runRestore(paths, options(true))).toBe(1);
      } finally {
        chmodSync(dirname(file), 0o700);
      }
      // Nothing was put back half way: the address and the kit's key are still together, and the
      // records that let the next run fix it are all there.
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(readFileSync(join(paths.stateDir, "owned.json"), "utf8")).toBe(owned);
      const out = printed.join("\n");
      expect(out).toContain(`! ${SHORT}: could not be taken back (`);
      expect(out).toContain(
        [
          "! what an older cc-smart-dev-kit left in claude-mem's settings was not all taken back.",
          `! ${SHORT}: left as it is.`,
        ].join("\n"),
      );
      expect(printed.at(-1)).toBe(rerunNoLauncher(home));
      // One rerun step, not two.
      expect(out.match(/restore again/g)).toHaveLength(1);
      expect(out).not.toContain(KIT);

      // The next run: the address is theirs again, and the kit's key, with no backup of theirs, goes.
      printed.length = 0;
      expect(await runRestore(paths, options(true))).toBe(0);
      expect(readSettings(file)).toEqual({ ...SEEDED, [BASE_URL]: "http://127.0.0.1:18434/v1" });
      expect(claudeMemLeftovers(paths).files).toEqual([]);
    },
  );

  test("a file that cannot be read is held back, restore exits 1, and nothing else is lost", async () => {
    const { home, options, paths } = machine();
    const file = untracked(paths);
    writeFileSync(file, "{not json");
    expect(await runRestore(paths, options(true))).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("{not json");
    const out = printed.join("\n");
    expect(out).toContain(`! ${SHORT}: cannot be read`);
    expect(out).toContain(`! ${SHORT}: left as it is.\n`);
    expect(out).toContain("settings was not all taken back.\n");
    expect(out.match(/restore again/g)).toHaveLength(1);
    expect(printed.at(-1)).toBe(rerunNoLauncher(home));
    // Repaired, the next run takes it back.
    writeFileSync(file, JSON.stringify({ ...SEEDED, [WORK_STATE]: "false", [MEMORY]: "false" }));
    printed.length = 0;
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(readSettings(file)).toEqual(SEEDED);
  });

  describe("the rerun line names the command that works after the pass", () => {
    const LAUNCHER_LINE = nativeHomePaths(
      "- ~/.local/bin/cc-smart-dev-kit: removed (cc-smart-dev-kit had created it)",
    );

    /** An incomplete take-back: the file does not read, so it is held back. */
    function incomplete(paths: CliPaths) {
      writeFileSync(untracked(paths), "{not json");
    }

    test("a launcher setup created goes in the pass, so the line comes after it and names the long form", async () => {
      const { home, options, paths } = machine();
      incomplete(paths);
      writeManagedFile(join(paths.binDir, LAUNCHER_NAME), "#!/bin/sh\n", {
        stateDir: paths.stateDir,
        kind: "whole-file",
      });
      expect(await runRestore(paths, options(true))).toBe(1);
      expect(existsSync(join(paths.binDir, LAUNCHER_NAME))).toBe(false);
      expect(printed.indexOf(LAUNCHER_LINE)).toBeGreaterThan(-1);
      // The last line, so the last `!` line, and after the launcher's removal.
      expect(printed.at(-1)).toBe(rerunLauncherRemoved(home));
      expect(printed.filter((line) => line.startsWith(RERUN_START))).toHaveLength(1);
    });

    test("a launcher the person had before stays, so the line names the short command", async () => {
      const { options, paths } = machine();
      incomplete(paths);
      mkdirSync(paths.binDir, { recursive: true });
      writeFileSync(join(paths.binDir, LAUNCHER_NAME), "#!/bin/sh\n");
      expect(await runRestore(paths, options(true))).toBe(1);
      expect(existsSync(join(paths.binDir, LAUNCHER_NAME))).toBe(true);
      expect(printed).not.toContain(LAUNCHER_LINE);
      expect(printed.at(-1)).toBe(
        `${RERUN_START} \`cc-smart-dev-kit restore\` again to take back what is left.`,
      );
    });

    test("stage 1 and --now print it last too", async () => {
      for (const now of [false, true]) {
        const { home, options, paths } = machine();
        incomplete(paths);
        routerInUse(paths);
        writeManagedFile(join(paths.binDir, LAUNCHER_NAME), "#!/bin/sh\n", {
          stateDir: paths.stateDir,
          kind: "whole-file",
        });
        printed.length = 0;
        expect(await runRestore(paths, { ...options(true), now })).toBe(1);
        expect(printed.at(-1)).toBe(rerunLauncherRemoved(home));
        expect(printed.indexOf(LAUNCHER_LINE)).toBeGreaterThan(-1);
      }
    });
  });

  test("an owned.json that cannot be read: the take-back's line, the sentence and one rerun step even with no file held back, exit 1, no piece of its text", async () => {
    const { home, options, paths } = machine();
    const token = "abcd1234efgh5678wxyz";
    writeFileSync(join(paths.stateDir, "owned.json"), `{"a": ${token}}`);
    expect(await runRestore(paths, options(true))).toBe(1);
    expect(printed).toEqual([
      nativeHomePaths(
        "! ~/.claude/cc-smart-dev-kit/owned.json: cannot be read (~/.claude/cc-smart-dev-kit/owned.json is not valid JSON (JSON Parse error: Unexpected identifier …)), so what an older cc-smart-dev-kit left in claude-mem's settings stays; repair ~/.claude/cc-smart-dev-kit/owned.json by hand (it lists the keys cc-smart-dev-kit owns; cc-smart-dev-kit restore needs it).",
      ),
      "! what an older cc-smart-dev-kit left in claude-mem's settings was not all taken back.",
      rerunNoLauncher(home),
    ]);
    expect(printed.join("\n")).not.toContain(token);
  });

  test("an owned.json that cannot be read stops restore's own pass: the rerun step is still the last line", async () => {
    const { home, options, paths } = machine();
    // A settings key of the kit's: restore's own pass reads owned.json for it, and throws.
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["env", TODO_TOOLS_KEY], "1"]],
    });
    writeFileSync(join(paths.stateDir, "owned.json"), "{not json");
    printed.length = 0;
    await expect(runRestore(paths, options(true))).rejects.toThrow(/owned\.json is not valid JSON/);
    expect(printed.at(-1)).toBe(rerunNoLauncher(home));
    expect(printed.filter((line) => line.startsWith(RERUN_START))).toHaveLength(1);
  });

  test("PM1: the choices file the portal's card wrote is removed, and a restore of nothing else is not 'nothing'", async () => {
    const { options, paths } = machine();
    const choices = join(paths.stateDir, "claude-mem-choices.json");
    writeFileSync(choices, "{}\n", { mode: 0o600 });
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(existsSync(choices)).toBe(false);
    expect(printed).toContain(
      nativeHomePaths(
        "- ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: removed (the choices made in claude-mem's card of the portal; cc-smart-dev-kit no longer has it)",
      ),
    );
    expect(printed.join("\n")).not.toContain("Nothing to restore");
  });

  test("a machine with nothing of it: no line about claude-mem, and the plain 'nothing to restore'", async () => {
    const { options, paths } = machine();
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed.filter((line) => line.includes("claude-mem"))).toEqual([]);
    expect(printed).toContain("Nothing to restore: cc-smart-dev-kit has nothing in any file.");
  });
});

describe("restore: Claude Code's auto memory key", () => {
  const SHORT = nativeHomePaths("~/.claude/settings.json");
  const readSettings = (paths: CliPaths) => JSON.parse(readFileSync(paths.settingsFile, "utf8"));

  test("the kit's true is removed with its line, and the rest of the file stays", async () => {
    const { options, paths } = machine();
    writeFileSync(paths.settingsFile, JSON.stringify({ model: "opus" }));
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["autoMemoryEnabled"], true]],
    });
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed).toContain(`~ ${SHORT}: removed autoMemoryEnabled; everything else kept`);
    expect(readSettings(paths)).toEqual({ model: "opus" });
  });

  test("the person's own false stays", async () => {
    const { options, paths } = machine();
    writeFileSync(paths.settingsFile, JSON.stringify({ model: "opus" }));
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["autoMemoryEnabled"], true]],
    });
    writeFileSync(paths.settingsFile, JSON.stringify({ model: "opus", autoMemoryEnabled: false }));
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(readSettings(paths)).toEqual({ model: "opus", autoMemoryEnabled: false });
    expect(printed.join("\n")).not.toContain("removed autoMemoryEnabled");
  });
});

describe("restore: a project's gateway key keeps the router up (GP4a)", () => {
  test("stage 1 counts the kit's gateway keys in every file it wrote, not only the user's settings", async () => {
    const { options, paths } = machine();
    // The router was installed: its copy is one of the kit's managed files, so a restore
    // would stop and remove it.
    writeManagedFile(paths.routerCopy, "// the router\n", {
      stateDir: paths.stateDir,
      kind: "whole-file",
    });
    // A project points at the router in its own personal file. The user's settings hold no
    // gateway key: before GP4a that was the only file the stage asked, so a restore went
    // straight to stage 2 and stopped the router under this project's running sessions.
    const root = project("gp4a-restore");
    const personal = join(root, ".claude", "settings.local.json");
    setGatewayBaseUrl({
      file: personal,
      stateDir: paths.stateDir,
      value: "http://127.0.0.1:20999",
    });

    expect(await runRestore(paths, options(true))).toBe(0);
    // Stage 1 (GP5): the file's address is written to Anthropic's own instead of removed, so
    // the sessions running in that project switch by themselves within about a second. The
    // address key stays (owned), and so does the file the kit created for it; the router stays
    // up until the second run.
    expect(JSON.parse(readFileSync(personal, "utf8"))).toEqual({
      env: { ANTHROPIC_BASE_URL: DEFAULT_ANTHROPIC_BASE_URL },
    });
    expect(printed.join("\n")).toContain("Every running Claude session switches to Anthropic");
    expect(existsSync(paths.routerCopy)).toBe(true);
    // Stage 2, once that change has had its second: nothing of ours points at the router any
    // more, so the address key is taken back with the rest, and the file goes with its last key.
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(existsSync(personal)).toBe(false);
    expect(existsSync(paths.routerCopy)).toBe(false);
  });

  test("a worktree's copy of the personal file that holds the router is named in both stages, and never changed (P6, 2.1.310)", async () => {
    const { options, paths } = machine();
    writeManagedFile(paths.routerCopy, "// the router\n", {
      stateDir: paths.stateDir,
      kind: "whole-file",
    });
    const root = project("gf1-restore-copy");
    const personal = join(root, ".claude", "settings.local.json");
    setGatewayBaseUrl({
      file: personal,
      stateDir: paths.stateDir,
      value: "http://127.0.0.1:20999",
    });
    // A `.worktreeinclude` copy of that file in a linked worktree: the kit did not write it.
    const worktree = join(tempDir("gf1-restore-copy-wt"), "wt");
    git(root, "worktree", "add", "-q", worktree, "-b", "feat/copy");
    const copy = join(worktree, ".claude", "settings.local.json");
    mkdirSync(dirname(copy), { recursive: true });
    const copyText = `${JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:20999" } }, null, 2)}\n`;
    writeFileSync(copy, copyText);
    const warning = `! ${copy.replace(paths.home, "~")} holds http://127.0.0.1:20999: it is a copy the kit did not write, so restore leaves it, and a session started in that worktree goes to that address once the root's key is gone. Fix: remove the key from that file by hand`;

    // Stage 1 writes Anthropic's address into the root's file, which wins: the copy is named.
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed.join("\n")).toContain(warning);
    expect(readFileSync(copy, "utf8")).toBe(copyText);

    // Stage 2 removes the root's key and stops the router: the copy is named again, before.
    printed.length = 0;
    expect(await runRestore(paths, options(true))).toBe(0);
    expect(printed.join("\n")).toContain(warning);
    expect(readFileSync(copy, "utf8")).toBe(copyText);
  });

  test("stage 1 writes no address into a project's team file: `--team` holds Anthropic's own address only", async () => {
    const { options, paths } = machine();
    writeManagedFile(paths.routerCopy, "// the router\n", {
      stateDir: paths.stateDir,
      kind: "whole-file",
    });
    const root = project("rv6-restore-team");
    // The personal file points at the router, so stage 1 runs. The team file is what
    // `gateway project off --team` wrote (`--team` refuses `on`: a teammate's 127.0.0.1 is their
    // own machine), so its address is Anthropic's already: there is nothing to switch in a
    // file that is committed to the team's repository.
    const personal = join(root, ".claude", "settings.local.json");
    const team = join(root, ".claude", "settings.json");
    setGatewayBaseUrl({
      file: personal,
      stateDir: paths.stateDir,
      value: "http://127.0.0.1:20999",
    });
    setGatewayBaseUrl({ file: team, stateDir: paths.stateDir, value: DEFAULT_ANTHROPIC_BASE_URL });

    expect(await runRestore(paths, options(true))).toBe(0);
    const out = printed.join("\n");
    // The personal file got Anthropic's address, as always; the team file got no "set" line.
    expect(out).toContain("Every running Claude session switches to Anthropic");
    expect(JSON.parse(readFileSync(personal, "utf8"))).toEqual({
      env: { ANTHROPIC_BASE_URL: DEFAULT_ANTHROPIC_BASE_URL },
    });
    expect(out).not.toMatch(/settings\.json: set env\.ANTHROPIC_BASE_URL/);
    // The kit created that file, and its one key is the kit's: it goes like any owned key, and
    // at no point did the file hold any address but Anthropic's.
    expect(out).toContain(
      `- ${team.replace(paths.home, "~")}: removed (cc-smart-dev-kit had created it)`,
    );
    expect(existsSync(team)).toBe(false);
  });

  test("a file whose address the person removed still keeps the router up, and the line says what happened to the address", async () => {
    const { options, paths } = machine();
    writeManagedFile(paths.routerCopy, "// the router\n", {
      stateDir: paths.stateDir,
      kind: "whole-file",
    });
    // `gateway on` wrote both keys; the person then removed the address by hand. A running
    // session keeps the address it last had (P7: a removed key reaches it only when another file
    // sets it), so the router must stay up for it, and nothing can be written into a key that is
    // not there.
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [
        [["env", "ENABLE_TOOL_SEARCH"], "true"],
        [["env", "ANTHROPIC_BASE_URL"], "http://127.0.0.1:20999"],
      ],
    });
    writeFileSync(
      paths.settingsFile,
      `${JSON.stringify({ env: { ENABLE_TOOL_SEARCH: "true" } }, null, 2)}\n`,
    );

    expect(await runRestore(paths, options(true))).toBe(0);
    expect(existsSync(paths.routerCopy)).toBe(true);
    const out = printed.join("\n");
    // The address key is not in the file, so it is not "yours" in the sense of a value you set:
    // the line names the cause that is true, and the way out.
    expect(out).toContain(
      "No settings file had an address of ours to switch (an address you set, changed or removed is yours, and restore leaves it), so nothing was written and running Claude sessions may still use the router. Restart them, and change any address of yours that still names the router, before the second run: when the router stops, a session that still uses it fails.",
    );
    expect(out).not.toContain("the settings file's address is yours");
  });

  test("a project set to off does not keep the router up: one pass, and no restart line", async () => {
    const { options, paths } = machine();
    writeManagedFile(paths.routerCopy, "// the router\n", {
      stateDir: paths.stateDir,
      kind: "whole-file",
    });
    // `gateway project off` writes Anthropic's own address as a key of ours. A session there
    // goes to Anthropic on the person's own login, so the router may stop at once — the words
    // "they still use the router" would be untrue for this key (review finding, GP4a).
    const root = project("gp4a-restore-off");
    const personal = join(root, ".claude", "settings.local.json");
    setGatewayBaseUrl({
      file: personal,
      stateDir: paths.stateDir,
      value: "https://api.anthropic.com",
    });

    expect(await runRestore(paths, options(true))).toBe(0);
    expect(existsSync(paths.routerCopy)).toBe(false);
    // Nothing switches here: no session of that project ever pointed at the router once the
    // project was off with Anthropic's own address (GP4a), and stage 1 has nothing to write.
    expect(printed.join("\n")).not.toContain("switches to Anthropic by itself");
  });
});

describe("restore takes out the sign-in task", () => {
  /** A machine that turned signin on, and a fake PowerShell that has the task. */
  function signedIn(refused = false) {
    const w = machine();
    const scripts: string[] = [];
    let registered = true;
    const runner = (argv: string[]) => {
      const script = argv.at(-1) ?? "";
      scripts.push(script);
      if (script.startsWith("Unregister-ScheduledTask")) {
        if (refused) return { exitCode: 1, output: "Access is denied" };
        registered = false;
      }
      const facts = registered ? "registered=true\nstate=Ready" : "registered=false";
      return { exitCode: 0, output: script.includes("'registered=false'") ? facts : "" };
    };
    const files = signinFiles(w.paths.stateDir);
    mkdirSync(files.folder, { recursive: true });
    writeFileSync(files.task, "<Task/>");
    writeAnswer(w.paths.stateDir, "yes");
    return { ...w, files, run: () => runRestore(w.paths, { ...w.options(true), runner }), scripts };
  }

  test("the task goes, with the kept answer, and a second restore runs nothing", async () => {
    const w = signedIn();
    expect(await w.run()).toBe(0);
    expect(printed.join("\n")).toContain("- cc-smart-dev-kit-signin: removed (the sign-in task)");
    expect(w.scripts.some((script) => script.startsWith("Unregister-ScheduledTask"))).toBe(true);
    expect(existsSync(w.files.task)).toBe(false);
    expect(existsSync(w.files.answer)).toBe(false);
    const ran = w.scripts.length;
    printed.length = 0;
    expect(await w.run()).toBe(0);
    expect(w.scripts).toHaveLength(ran);
    expect(printed.join("\n")).toContain("Nothing to restore");
  });

  test("a task that cannot be removed fails restore and stays on record", async () => {
    const w = signedIn(true);
    expect(await w.run()).toBe(1);
    expect(printed.join("\n")).toContain("the sign-in task is still there");
    expect(existsSync(w.files.task)).toBe(true);
  });

  test("a kept no is forgotten, so the next setup asks again", async () => {
    const w = machine();
    writeAnswer(w.paths.stateDir, "no");
    expect(await runRestore(w.paths, w.options(true))).toBe(0);
    expect(printed.join("\n")).toContain("removed (your answer about sign-in)");
    expect(existsSync(signinFiles(w.paths.stateDir).answer)).toBe(false);
  });
});
