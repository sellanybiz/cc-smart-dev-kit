/** `doctor`'s line for the user-level `Notification` hook setup writes for agent view. */
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PLUGIN_ID, VERSION } from "../build-info";
import { emptyConfig, type GatewayConfig } from "../gateway/config";
import { applyManagedJson } from "../setup/managed-json";
import { applyTaskPermissions } from "../setup/task-tools";
import { TODO_TOOLS_KEY } from "../tasks/words";
import { world as fakeWorld } from "../testing/fake-machine";
import { hookEnv } from "../testing/hooks";
import { nativePath } from "../testing/native-path";
import { git, tempDir } from "../testing/temp";
import {
  autoMemoryChecks,
  autoModeMachineChecks,
  type Check,
  checkedCacheCheck,
  checkLine,
  checkPlugin,
  checkPortal,
  checkReviewAgent,
  checkWorkflowNames,
  countChecks,
  type DoctorProject,
  doctorChecks,
  doctorReport,
  doctorVerdict,
  groupSummary,
  oldTodoToolsKeyCheck,
  plansDirectoryCheck,
  taskToolsCheck,
} from "./doctor";
import { liveRecordFile } from "./live-check";
import { type CliPaths, cliPaths } from "./paths";
import { projectSettingsOf } from "./project-checks";

describe("doctor: plan folder", () => {
  test.each([
    [undefined, `· plan folder: ${nativePath("~/.claude/plans")} (Claude Code default)`],
    [
      ".claude/plans",
      "· plan folder: .claude/plans (user setting; project settings may override it)",
    ],
    ["C:\\plans", "· plan folder: C:\\plans (user setting; project settings may override it)"],
  ])("names the configured folder %p", (value, line) => {
    const paths = cliPaths(hookEnv());
    mkdirSync(dirname(paths.settingsFile), { recursive: true });
    writeFileSync(paths.settingsFile, JSON.stringify({ plansDirectory: value }));
    expect(checkLine(plansDirectoryCheck(paths))).toBe(line);
  });
});

describe("doctor: the hooks' checked folder", () => {
  test("says nothing when the folder can be written, or is not made yet", () => {
    expect(checkedCacheCheck(cliPaths(hookEnv()))).toBeNull();
  });

  // Root writes anywhere, so a folder without write permission is no problem for it. Windows
  // has no POSIX modes: chmod cannot make a folder that refuses a write there.
  test.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
    "a read-only folder is a warning with its fix",
    () => {
      const paths = cliPaths(hookEnv());
      const dir = join(paths.stateDir, "checked");
      mkdirSync(dir, { recursive: true });
      chmodSync(dir, 0o500);
      const check = checkedCacheCheck(paths);
      expect(check === null ? null : checkLine(check)).toBe(
        "! hook cache: ~/.claude/cc-smart-dev-kit/checked cannot be written (EACCES), so every hook run parses the project file again Fix: make ~/.claude/cc-smart-dev-kit/checked, or the folder above it when it is not made yet, yours with mode 700: chmod 700 ~/.claude/cc-smart-dev-kit/checked",
      );
    },
  );
});

describe("doctor: Claude Code's auto memory", () => {
  const FILE = nativePath("~/.claude/settings.json");
  function bare() {
    const home = tempDir("doctor-auto-memory");
    const configDir = join(home, ".claude");
    mkdirSync(join(configDir, "plugins"), { recursive: true });
    return cliPaths({ HOME: home, CLAUDE_CONFIG_DIR: configDir });
  }
  /** A repository with the given project settings files, and the project doctor runs in. */
  function repo(files: { shared?: unknown; local?: unknown }) {
    const dir = tempDir("doctor-auto-memory-project");
    git(dir, "init", "-q");
    mkdirSync(join(dir, ".claude"));
    if (files.shared !== undefined) {
      writeFileSync(join(dir, ".claude", "settings.json"), JSON.stringify(files.shared));
    }
    if (files.local !== undefined) {
      writeFileSync(join(dir, ".claude", "settings.local.json"), JSON.stringify(files.local));
    }
    return { cwd: dir, pluginHooksFile: join(dir, "hooks.json") };
  }
  const lines = async (paths: CliPaths, env = {}, project: DoctorProject | null = null) =>
    autoMemoryChecks(
      paths,
      env,
      project === null ? [] : await projectSettingsOf(project.cwd, env),
    ).map(checkLine);
  const setSettings = (paths: CliPaths, content: unknown) => {
    mkdirSync(dirname(paths.settingsFile), { recursive: true });
    writeFileSync(paths.settingsFile, JSON.stringify(content));
  };
  const setByKit = (paths: CliPaths) =>
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["autoMemoryEnabled"], true]],
    });

  test("before setup, on a machine with no settings file: Claude Code's default, with run setup", async () => {
    expect(await lines(bare())).toEqual([
      "· auto memory: Claude Code's own default, which is on in a local session; to have the kit set it too, run: cc-smart-dev-kit setup",
    ]);
  });

  test("after setup: on, and the kit's", async () => {
    const paths = bare();
    setByKit(paths);
    expect(await lines(paths)).toEqual([
      `· auto memory: on (autoMemoryEnabled is true in ${FILE}, set by cc-smart-dev-kit); /memory in Claude Code turns it off`,
    ]);
  });

  test("the person's own true: on, and theirs; a value that turns it off: a warning, never a failure", async () => {
    const paths = bare();
    setSettings(paths, { autoMemoryEnabled: true });
    expect(await lines(paths)).toEqual([
      `· auto memory: on (your own autoMemoryEnabled in ${FILE})`,
    ]);
    setSettings(paths, { autoMemoryEnabled: false });
    const checks = autoMemoryChecks(paths, {}, []);
    expect(checks.map(checkLine)).toEqual([
      `! auto memory is off by your own autoMemoryEnabled in ${FILE}, and the kit keeps lasting facts there; to turn it on, remove the key or use /memory`,
    ]);
    expect(countChecks(checks).fail).toBe(0);
    setSettings(paths, { autoMemoryEnabled: "true" });
    expect((await lines(paths))[0]).toContain(
      `! auto memory may be off: your own autoMemoryEnabled in ${FILE} is "true", not true`,
    );
  });

  test("the kit's key removed since: an information line", async () => {
    const paths = bare();
    setByKit(paths);
    setSettings(paths, {});
    expect(await lines(paths)).toEqual([
      `· auto memory: Claude Code's own default, which is on in a local session (you removed autoMemoryEnabled from ${FILE}; cc-smart-dev-kit leaves it removed)`,
    ]);
  });

  test("the switch variable in the process environment turns it off, over a kit key that is on", async () => {
    const paths = bare();
    setByKit(paths);
    expect(await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" })).toEqual([
      "! auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in Fix: remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit doctor in the project's folder names that file",
    ]);
    expect((await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" }))[0]).toStartWith(
      "· auto memory: on",
    );
  });

  test("in a project whose files do not set the switch, the fix does not send the person back to doctor", async () => {
    const paths = bare();
    setByKit(paths);
    expect(
      await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }, repo({ shared: {} })),
    ).toEqual([
      "! auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in Fix: remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit does not read managed settings, so check there too",
    ]);
  });

  test("a value that is neither on nor off decides nothing: the key's own line, no switch", async () => {
    const paths = bare();
    setByKit(paths);
    for (const value of ["abc", "", "2"]) {
      expect(await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: value })).toEqual([
        `· auto memory: on (autoMemoryEnabled is true in ${FILE}, set by cc-smart-dev-kit); /memory in Claude Code turns it off`,
      ]);
    }
  });

  test("a value in any casing of the documented words: TRUE turns it off, Off forces it on", async () => {
    const paths = bare();
    setSettings(paths, { autoMemoryEnabled: false });
    expect((await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "TRUE" }))[0]).toStartWith(
      "! auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in",
    );
    expect(await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "Off" })).toEqual([
      '· auto memory: on (CLAUDE_CODE_DISABLE_AUTO_MEMORY is "Off" in the environment this command runs in, which forces it on whatever autoMemoryEnabled says)',
    ]);
  });

  test("the same switch in the shell and in the user settings: one line, naming the file Claude Code obeys", async () => {
    const paths = bare();
    setSettings(paths, { env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } });
    expect(await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" })).toEqual([
      `! auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of ${FILE} Fix: remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of ${FILE}`,
    ]);
  });

  test("the switch set to 0 forces it on: the person's own false is no warning, and the line says where", async () => {
    const paths = bare();
    setSettings(paths, { autoMemoryEnabled: false });
    expect(await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" })).toEqual([
      '· auto memory: on (CLAUDE_CODE_DISABLE_AUTO_MEMORY is "0" in the environment this command runs in, which forces it on whatever autoMemoryEnabled says)',
    ]);
    setSettings(paths, { autoMemoryEnabled: false, env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" } });
    expect(await lines(paths)).toEqual([
      `· auto memory: on (CLAUDE_CODE_DISABLE_AUTO_MEMORY is "0" in the env of ${FILE}, which forces it on whatever autoMemoryEnabled says)`,
    ]);
    // The settings file's value replaces the shell's: 0 there beats a 1 in the shell.
    expect((await lines(paths, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }))[0]).toStartWith(
      '· auto memory: on (CLAUDE_CODE_DISABLE_AUTO_MEMORY is "0" in the env of',
    );
  });

  test("the switch variable in the env of the user settings", async () => {
    const paths = bare();
    setSettings(paths, { env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } });
    expect(await lines(paths)).toEqual([
      `! auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of ${FILE} Fix: remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of ${FILE}`,
    ]);
  });

  test("a project's own files: the local one over the shared one, and with no project only the user level", async () => {
    const paths = bare();
    const off = repo({ shared: { autoMemoryEnabled: false } });
    const sharedFile = join(off.cwd, ".claude", "settings.json");
    expect(await lines(paths, {}, off)).toEqual([
      `! auto memory is off here: autoMemoryEnabled is false in ${sharedFile} Fix: remove autoMemoryEnabled from ${sharedFile}, or set it to true there`,
    ]);
    const local = repo({
      shared: { autoMemoryEnabled: false },
      local: { autoMemoryEnabled: true },
    });
    setSettings(paths, { autoMemoryEnabled: false });
    expect(await lines(paths, {}, local)).toEqual([
      `· auto memory: on (autoMemoryEnabled is true in ${join(local.cwd, ".claude", "settings.local.json")}, which Claude Code reads over your user settings)`,
    ]);
    expect((await lines(paths, {}, null))[0]).toStartWith("! auto memory is off by your own");
  });

  test("a folder that is not in a repository reads the user level only", async () => {
    const paths = bare();
    const plain = { cwd: tempDir("doctor-auto-memory-plain"), pluginHooksFile: "none" };
    expect(await lines(paths, {}, plain)).toEqual([
      "· auto memory: Claude Code's own default, which is on in a local session; to have the kit set it too, run: cc-smart-dev-kit setup",
    ]);
  });

  test("an owned.json that cannot be read: the error's own words, and no blame on the settings file", async () => {
    const paths = bare();
    setSettings(paths, {});
    mkdirSync(paths.stateDir, { recursive: true });
    writeFileSync(join(paths.stateDir, "owned.json"), "[1]");
    const checks = autoMemoryChecks(paths, {}, []);
    expect(checks).toHaveLength(1);
    const line = checkLine(checks[0] as Check);
    expect(line).toStartWith("· auto memory: not checked, Invalid ");
    expect(line).toContain(
      `Invalid ${nativePath("~/.claude/cc-smart-dev-kit/owned.json")}: expected an object`,
    );
    expect(line).not.toContain(paths.home);
    expect(line).not.toContain(`${FILE} cannot be read`);
  });

  test("a settings file that cannot be read: a note, not a failure", async () => {
    const paths = bare();
    mkdirSync(dirname(paths.settingsFile), { recursive: true });
    writeFileSync(paths.settingsFile, "{bad");
    const checks = autoMemoryChecks(paths, {}, []);
    expect(checks).toHaveLength(1);
    const line = checkLine(checks[0] as Check);
    expect(line).toStartWith(`· auto memory: not checked, ${FILE} is not valid JSON`);
    expect(line).not.toContain(paths.home);
  });
});

describe("doctor: personal review agent migration", () => {
  test("missing and current lists need no migration", () => {
    const paths = cliPaths(hookEnv());
    expect(checkReviewAgent(paths)).toBeNull();
    mkdirSync(dirname(paths.workflowConfigFile), { recursive: true });
    writeFileSync(
      paths.workflowConfigFile,
      JSON.stringify({ reviewAgents: ["cc-smart-dev-kit:senior-engineer"] }),
    );
    expect(checkReviewAgent(paths)).toBeNull();
  });
  test("the retired id fails with the base-list fix", () => {
    const paths = cliPaths(hookEnv());
    mkdirSync(dirname(paths.workflowConfigFile), { recursive: true });
    writeFileSync(
      paths.workflowConfigFile,
      JSON.stringify({ reviewAgents: ["cc-smart-dev-kit:reviewer"] }),
    );
    const result = checkReviewAgent(paths);
    expect(result).not.toBeNull();
    if (result === null) throw new Error("missing migration check");
    expect(checkLine(result)).toBe(
      `✗ ${nativePath("~/.config/cc-smart-dev-kit/workflow.json")} names the retired cc-smart-dev-kit:reviewer in reviewAgents Fix: replace the old id cc-smart-dev-kit:reviewer with the new one cc-smart-dev-kit:senior-engineer: run cc-smart-dev-kit workflow set reviewAgents cc-smart-dev-kit:senior-engineer, or cc-smart-dev-kit workflow unset reviewAgents to use the default; personal changes count at once`,
    );
  });
});

describe("doctor: the old workflow setting names", () => {
  function personalFile(content: unknown) {
    const paths = cliPaths(hookEnv());
    mkdirSync(dirname(paths.workflowConfigFile), { recursive: true });
    writeFileSync(paths.workflowConfigFile, JSON.stringify(content));
    return paths;
  }

  test("a file with only the new names, or no file, says nothing", () => {
    expect(checkWorkflowNames(cliPaths(hookEnv()))).toBeNull();
    expect(checkWorkflowNames(personalFile({ allowPush: true, openPr: "off" }))).toBeNull();
  });

  test("an old name is a warning with the rename, never a failure", () => {
    const result = checkWorkflowNames(personalFile({ autoPush: true }));
    if (result === null) throw new Error("missing rename line");
    expect(result.ok).toBe(true);
    expect(checkLine(result)).toBe(
      `! ${nativePath("~/.config/cc-smart-dev-kit/workflow.json")} uses the old setting name autoPush (now allowPush) Fix: run cc-smart-dev-kit workflow set allowPush true; the old name keeps working until then`,
    );
  });

  test("both names in one file: the new one wins, and the fix says to remove the old one", () => {
    const result = checkWorkflowNames(personalFile({ autoPush: true, allowPush: false }));
    if (result === null) throw new Error("missing rename line");
    expect(checkLine(result)).toBe(
      `! ${nativePath("~/.config/cc-smart-dev-kit/workflow.json")} uses the old setting name autoPush (now allowPush) Fix: remove autoPush from this file: allowPush is set there and wins`,
    );
  });

  test("two old names are both named", () => {
    const result = checkWorkflowNames(personalFile({ autoCommit: false, autoMerge: true }));
    if (result === null) throw new Error("missing rename line");
    expect(checkLine(result)).toBe(
      `! ${nativePath("~/.config/cc-smart-dev-kit/workflow.json")} uses the old setting names autoCommit (now allowCommit), autoMerge (now allowMerge) Fix: run cc-smart-dev-kit workflow set allowCommit false; run cc-smart-dev-kit workflow set allowMerge true; the old names keep working until then`,
    );
  });
});

describe("doctor: the portal (D10)", () => {
  test("running this version: ✓, with its address, its version and its pid", () => {
    expect(checkLine(checkPortal({ kind: "ours", pid: 3, version: VERSION }))).toBe(
      `✓ the portal is running at http://127.0.0.1:20150/ (version ${VERSION}, process 3)`,
    );
  });

  test("an older version: !, and what brings it forward", () => {
    expect(checkLine(checkPortal({ kind: "ours", pid: 3, version: "0.6.0" }))).toBe(
      `! the portal is running at http://127.0.0.1:20150/ (version 0.6.0, process 3); the next Claude Code session restarts it onto ${VERSION}`,
    );
  });

  test("a newer version than this install: ✓, and it is left as it is", () => {
    expect(checkLine(checkPortal({ kind: "ours", pid: 3, version: "9.9.9" }))).toBe(
      `✓ the portal is running at http://127.0.0.1:20150/ (version 9.9.9, process 3), newer than this install (${VERSION}); it is left as it is`,
    );
  });

  test("not running: · information, never a failure", () => {
    expect(checkLine(checkPortal({ kind: "free" }))).toBe(
      "· the portal is not running; it starts with the next Claude Code session, or now: cc-smart-dev-kit portal",
    );
  });

  test("another program holds the port: ✗, because the portal cannot start there", () => {
    expect(checkLine(checkPortal({ kind: "other" }))).toBe(
      "✗ another program holds 127.0.0.1:20150, so the portal cannot start Fix: stop that program, then run: cc-smart-dev-kit portal",
    );
  });
});

describe("doctor: the task tools (D68, D75)", () => {
  /** A temp home with no plugin installed: the task tools are checked on every machine. */
  function bare() {
    const home = tempDir("doctor-task-tools");
    const configDir = join(home, ".claude");
    mkdirSync(join(configDir, "plugins"), { recursive: true });
    return cliPaths({ HOME: home, CLAUDE_CONFIG_DIR: configDir });
  }

  /** What setup writes: the task permissions, and the retired opt-in key owned. */
  function afterSetup(paths: CliPaths) {
    applyTaskPermissions(paths, true, false);
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["env", TODO_TOOLS_KEY], "1"]],
    });
  }

  test("D68: task tools are checked on a machine with nothing else installed", () => {
    expect(checkLine(taskToolsCheck(bare()))).toBe(
      "✗ task tools: missing allow rule mcp__cc-smart-dev-kit-tasks__*; missing deny rules TaskCreate, TaskUpdate, TaskList, TaskGet, TodoWrite Fix: cc-smart-dev-kit setup",
    );
  });

  test("D75: allow and deny entries in place (also behind a BOM); without them ✗ with setup", () => {
    const paths = bare();
    afterSetup(paths);
    const on = "✓ task tools: the kit's tools are allowed and the built-in task lists are hidden";
    expect(checkLine(taskToolsCheck(paths))).toBe(on);
    writeFileSync(paths.settingsFile, `﻿${readFileSync(paths.settingsFile, "utf8")}`);
    expect(checkLine(taskToolsCheck(paths))).toBe(on);
    writeFileSync(
      paths.settingsFile,
      JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "0" } }),
    );
    expect(checkLine(taskToolsCheck(paths))).toBe(
      "✗ task tools: missing allow rule mcp__cc-smart-dev-kit-tasks__*; missing deny rules TaskCreate, TaskUpdate, TaskList, TaskGet, TodoWrite Fix: cc-smart-dev-kit setup",
    );
    const oldKey = oldTodoToolsKeyCheck(paths);
    expect(oldKey === null ? null : checkLine(oldKey)).toBe(
      `· ${nativePath("~/.claude/settings.json")}: env.CLAUDE_CODE_ENABLE_TODO_TOOLS is yours and no longer used; it can go, the kit's own task list replaced Claude Code's`,
    );
    writeFileSync(paths.settingsFile, "{}");
    expect(oldTodoToolsKeyCheck(paths)).toBeNull();
    writeFileSync(
      paths.settingsFile,
      JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "0" } }),
    );
    applyManagedJson({
      file: paths.settingsFile,
      stateDir: paths.stateDir,
      set: [[["env", TODO_TOOLS_KEY], "0"]],
      unchosen: () => true,
    });
    expect(checkLine(taskToolsCheck(paths))).toBe(
      "✗ task tools: missing allow rule mcp__cc-smart-dev-kit-tasks__*; missing deny rules TaskCreate, TaskUpdate, TaskList, TaskGet, TodoWrite Fix: cc-smart-dev-kit setup",
    );
  });
});

/**
 * `doctor`'s own line for this plugin: installed AND turned on.
 *
 * The checks are tested here one at a time, with paths built from a temp home; the whole
 * report, printed by the real command in a world of its own, is `cli.test.ts`.
 */

/**
 * A temp home with this plugin installed, and the user settings saying `enabled`:
 * `true` on, `false` off, `undefined` no entry at all (what an install from before Claude
 * Code wrote one leaves).
 */
function world(enabled: boolean | undefined, version = "0.5.0"): CliPaths {
  const paths = cliPaths({ HOME: tempDir("doctor-home") });
  const installPath = join(paths.claudeConfigDir, "plugins", "cache", PLUGIN_ID, version);
  mkdirSync(installPath, { recursive: true });
  mkdirSync(dirname(paths.installedPluginsFile), { recursive: true });
  writeFileSync(
    paths.installedPluginsFile,
    JSON.stringify({ plugins: { [PLUGIN_ID]: [{ scope: "user", installPath, version }] } }),
  );
  if (enabled !== undefined) {
    mkdirSync(dirname(paths.settingsFile), { recursive: true });
    writeFileSync(paths.settingsFile, JSON.stringify({ enabledPlugins: { [PLUGIN_ID]: enabled } }));
  }
  return paths;
}

describe("doctor's line for this plugin", () => {
  test("CM-4: an installed plugin the user settings turn off is a failure, with what to run", () => {
    // A turned-off plugin loads nothing: no hook, no skill, no command runs, while doctor
    // said ✓ and the person was left wondering why none of it worked.
    const check = checkPlugin(world(false));
    expect(check.ok).toBe(false);
    expect(check.info).toBeUndefined();
    expect(check.text).toBe(
      `${PLUGIN_ID} 0.5.0 is installed, but the user settings turn it off: none of its hooks, skills or commands run`,
    );
    expect(check.fix).toBe(`claude plugin enable ${PLUGIN_ID}`);
  });

  test("CM-4: a settings file with no entry for it is the same failure", () => {
    const check = checkPlugin(world(undefined));
    expect(check.ok).toBe(false);
    expect(check.fix).toBe(`claude plugin enable ${PLUGIN_ID}`);
  });

  test("green when the settings turn it on", () => {
    const paths = world(true);
    const check = checkPlugin(paths);
    expect(check.ok).toBe(true);
    expect(check.text).toBe(
      `${PLUGIN_ID} 0.5.0 is installed at ${nativePath(`~/.claude/plugins/cache/${PLUGIN_ID}/0.5.0`)}`,
    );
  });

  test("not installed at all still says so, and never claims it is off", () => {
    const paths = cliPaths({ HOME: tempDir("doctor-home") });
    const check = checkPlugin(paths);
    expect(check.ok).toBe(false);
    expect(check.text).toBe(`the ${PLUGIN_ID} plugin is not installed`);
    expect(check.fix).toBe(`claude plugin install ${PLUGIN_ID}`);
  });
});

describe("the report's words: a group's line, the verdict, the JSON", () => {
  const passed = { ok: true, text: "passed" } as const;
  const note = { info: true, ok: true, text: "a note" } as const;
  const warning = { ok: true, text: "a warning", warn: true } as const;
  const failed = { fix: "run this", ok: false, text: "failed" } as const;

  test("a group says what it holds in words, the worst first", () => {
    expect(groupSummary(countChecks([passed, passed, note]))).toBe("2 passed, 1 note");
    expect(groupSummary(countChecks([failed, warning, warning, passed]))).toBe(
      "1 to fix, 2 warnings, 1 passed",
    );
    expect(groupSummary(countChecks([note, note]))).toBe("2 notes");
  });

  test("the verdict: a failure names the count and the next step; a warning says nothing is broken", () => {
    expect(doctorVerdict(countChecks([passed, passed, note]))).toEqual({
      mark: "ok",
      text: "Everything works: 2 checks passed.",
    });
    expect(doctorVerdict(countChecks([passed, warning]))).toEqual({
      mark: "warn",
      text: "Nothing to fix: 1 passed, and 1 warning to read above.",
    });
    expect(doctorVerdict(countChecks([failed, failed, passed, warning]))).toEqual({
      mark: "fail",
      text: "2 to fix, 1 passed, 1 warning. Run each Fix: line above, then: cc-smart-dev-kit doctor",
    });
  });

  test("a failure's line carries its fix; a pass has none", () => {
    expect(checkLine(failed)).toBe("✗ failed Fix: run this");
    expect(checkLine(note)).toBe("· a note");
  });

  test("the JSON: an empty group is left out, a group's status is its worst line", () => {
    const report = doctorReport([
      { checks: [passed, note], group: "plugin" },
      { checks: [], group: "mcp" },
      { checks: [note, warning, failed], group: "gateway" },
    ]);
    expect(report).toMatchObject({
      counts: { fail: 1, info: 2, ok: 1, warn: 1 },
      format: 1,
      ok: false,
    });
    expect(report.groups).toEqual([
      {
        checks: [
          { status: "ok", text: "passed" },
          { status: "info", text: "a note" },
        ],
        id: "plugin",
        status: "ok",
        title: "The plugin",
      },
      {
        checks: [
          { status: "info", text: "a note" },
          { status: "warn", text: "a warning" },
          { fix: "run this", status: "fail", text: "failed" },
        ],
        id: "gateway",
        status: "fail",
        title: "Gateway",
      },
    ]);
  });
});

describe("doctor: what the end of Claude Code's own safety check asks of this machine", () => {
  const BEFORE_END = Date.UTC(2027, 0, 20);
  const AFTER_END = Date.UTC(2027, 1, 20);
  const ENDS =
    "Claude Code's own safety check for auto mode ends on 16 February 2027 at the latest";
  const ENDED = "Claude Code's own safety check for auto mode ended on 16 February 2027";
  /** A gateway config with a slot on a backend. */
  const ON_A_BACKEND: GatewayConfig = {
    ...emptyConfig(),
    backends: { omniroute: { apiKey: "k", baseUrl: "http://127.0.0.1:9" } },
    slots: { "cc-smart-dev-kit-worker": ["omniroute:a"] },
  };

  /** The lines for a machine whose Claude Code is new enough, the version line left out. */
  function variableLines(
    more: {
      config?: GatewayConfig | null;
      env?: Record<string, string>;
      nowMs?: number;
      projectFiles?: string[];
      settings?: string;
    } = {},
  ): string[] {
    const paths = cliPaths(hookEnv());
    if (more.settings !== undefined) {
      mkdirSync(dirname(paths.settingsFile), { recursive: true });
      writeFileSync(
        paths.settingsFile,
        JSON.stringify({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: more.settings } }),
      );
    }
    return autoModeMachineChecks({
      config: more.config ?? null,
      env: more.env ?? {},
      nowMs: more.nowMs ?? BEFORE_END,
      paths,
      projectFiles: more.projectFiles ?? [],
      version: "2.1.345",
    })
      .map(checkLine)
      .slice(1);
  }

  const versionLine = (version: string | null, nowMs: number) =>
    autoModeMachineChecks({
      config: null,
      env: {},
      nowMs,
      paths: cliPaths(hookEnv()),
      projectFiles: [],
      version,
    }).map(checkLine);

  test("Claude Code 2.1.345 or newer and no variable: one short line", () => {
    expect(versionLine("2.1.345", BEFORE_END)).toEqual([
      `· auto mode: ${ENDS}. This machine's Claude Code 2.1.345 is new enough`,
    ]);
    expect(versionLine("2.1.358", AFTER_END)).toEqual([
      `· auto mode: ${ENDED}. This machine's Claude Code 2.1.358 is new enough`,
    ]);
  });

  test("an older Claude Code is a warning with claude update; one that does not say is a note", () => {
    expect(versionLine("2.1.344", BEFORE_END)).toEqual([
      `! auto mode: ${ENDS}. From that date a session on Claude needs Claude Code 2.1.345 or newer. This machine has Claude Code 2.1.344 Fix: claude update`,
    ]);
    expect(versionLine(null, AFTER_END)).toEqual([
      `· auto mode: ${ENDED}. A session on Claude needs Claude Code 2.1.345 or newer. Claude Code did not say which version it is`,
    ]);
  });

  test.each(["0", "false", "OFF", "no"])(
    "CLAUDE_CODE_AUTO_MODE_SERVER=%s, every slot on Claude: a warning that removes it",
    (value) => {
      expect(variableLines({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: value } })).toEqual([
        `! CLAUDE_CODE_AUTO_MODE_SERVER=${value} is set in the environment this command runs in: it keeps Claude Code on its own safety check. ${ENDS} Fix: remove CLAUDE_CODE_AUTO_MODE_SERVER from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit doctor in the project's folder names that file`,
      ]);
    },
  );

  test("the user settings' env wins over the shell's value, as Claude Code reads it", () => {
    // In force is 1: the shell's 0 decides nothing.
    expect(variableLines({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: "0" }, settings: "1" })).toEqual(
      [],
    );
    const [line, ...others] = variableLines({
      env: { CLAUDE_CODE_AUTO_MODE_SERVER: "1" },
      settings: "false",
    });
    expect(others).toEqual([]);
    expect(line).toContain("CLAUDE_CODE_AUTO_MODE_SERVER=false is set in the env of ");
    expect(line).toMatch(/remove CLAUDE_CODE_AUTO_MODE_SERVER from the env of .*settings\.json$/);
  });

  test("a project's settings file wins over the user's, and is named", () => {
    const file = join(tempDir("auto-mode-project"), "settings.local.json");
    writeFileSync(file, JSON.stringify({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: "0" } }));
    const [line] = variableLines({ projectFiles: [file], settings: "1" });
    expect(line).toContain("CLAUDE_CODE_AUTO_MODE_SERVER=0 is set in the env of ");
    expect(line).toContain("settings.local.json");
  });

  test("any other value says nothing", () => {
    expect(variableLines({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: "1" } })).toEqual([]);
    expect(variableLines({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: "" } })).toEqual([]);
    // A padded value is none, as for every switch variable the kit reads.
    expect(variableLines({ env: { CLAUDE_CODE_AUTO_MODE_SERVER: " 0" } })).toEqual([]);
  });

  test("a slot on a backend, before the date: it keeps the check, and nothing removes it", () => {
    expect(
      variableLines({ config: ON_A_BACKEND, env: { CLAUDE_CODE_AUTO_MODE_SERVER: "0" } }),
    ).toEqual([
      `· CLAUDE_CODE_AUTO_MODE_SERVER=0 is set in the environment this command runs in: it keeps Claude Code's own safety check for sessions on the gateway's backend slots. ${ENDS}; you can remove it after that, or now if no session uses the gateway`,
    ]);
  });

  test("from the date on, Claude Code ignores it: a note, backend or not", () => {
    for (const config of [null, ON_A_BACKEND]) {
      expect(
        variableLines({ config, env: { CLAUDE_CODE_AUTO_MODE_SERVER: "0" }, nowMs: AFTER_END }),
      ).toEqual([
        `· CLAUDE_CODE_AUTO_MODE_SERVER=0 is set in the environment this command runs in: ${ENDED}, and Claude Code ignores it since then, so you can remove it`,
      ]);
    }
  });

  test("the whole pass on a machine with no gateway warns about 2.1.344, and asks the version once", async () => {
    const paths = cliPaths(hookEnv());
    mkdirSync(paths.stateDir, { recursive: true });
    writeFileSync(
      liveRecordFile(paths.stateDir),
      JSON.stringify({ claudeCode: "2.1.300", passedAt: "x", plugin: "1.0.0" }),
    );
    const asked: string[] = [];
    const checks = await doctorChecks(
      paths,
      {},
      {
        bun: { path: process.execPath, version: Bun.version },
        gateway: {
          bundle: join(paths.home, "router.js"),
          machine: fakeWorld().machine,
          runner: () => ({ exitCode: 1, output: "" }),
          service: "none",
          systemFolders: [],
        },
        live: null,
        local: { cwd: paths.home, instructionsSource: join(paths.home, "none") },
        nowMs: AFTER_END,
        project: null,
        read: (argv) => {
          if (argv[0] !== "claude") return { exitCode: 1, output: "" };
          asked.push(argv.join(" "));
          return { exitCode: 0, output: "2.1.344 (Claude Code)\n" };
        },
      },
    );
    expect(checks.filter((check) => check.text.startsWith("auto mode")).map(checkLine)).toEqual([
      `! auto mode: ${ENDED}. A session on Claude needs Claude Code 2.1.345 or newer. This machine has Claude Code 2.1.344 Fix: claude update`,
    ]);
    expect(checks.find((check) => check.text.startsWith("auto mode"))?.group).toBe("plugin");
    expect(checks.some((check) => check.text.includes("this machine has 2.1.344"))).toBe(true);
    expect(asked).toEqual(["claude --version"]);
  });
});
