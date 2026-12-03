import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import {
  AUTO_MEMORY_KEY,
  AUTO_MEMORY_OFF_ENV,
  type AutoMemoryNote,
  type AutoMemoryOptions,
  autoMemoryLine,
  autoMemoryOff,
  autoMemoryState,
  planAutoMemory,
} from "./auto-memory";
import { applyManagedJson, ownedRecords } from "./managed-json";
import { restore } from "./restore";
import { realTarget } from "./write";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
function world(content?: unknown) {
  const dir = tempDir("auto-memory");
  const settingsFile = join(dir, "settings.json");
  const stateDir = join(dir, "state");
  if (content !== undefined) writeFileSync(settingsFile, JSON.stringify(content));
  return { dir, settingsFile, stateDir, shownFile: "~/.claude/settings.json" };
}
/** What setup does with the plan: its pairs in the one managed JSON write. */
function apply(options: AutoMemoryOptions) {
  const plan = planAutoMemory(options);
  const result = applyManagedJson({
    file: options.settingsFile,
    stateDir: options.stateDir,
    set: plan.set,
    dryRun: options.dryRun ?? false,
  });
  return { ...result, note: plan.note };
}

const ON_NOTE: AutoMemoryNote = {
  mark: "info",
  text: "auto memory: on (autoMemoryEnabled set to true by cc-smart-dev-kit); /memory in Claude Code turns it off",
};

describe("auto memory: setup's plan", () => {
  test("names the key and the variable", () => {
    expect(AUTO_MEMORY_KEY).toEqual(["autoMemoryEnabled"]);
    expect(AUTO_MEMORY_OFF_ENV).toBe("CLAUDE_CODE_DISABLE_AUTO_MEMORY");
  });

  test("unset: the plan, a dry pass that writes nothing, then one owned boolean true with a backup", () => {
    const w = world({ model: "opus" });
    const before = readFileSync(w.settingsFile, "utf8");
    expect(planAutoMemory(w)).toEqual({ set: [[["autoMemoryEnabled"], true]], note: ON_NOTE });
    expect(existsSync(w.stateDir)).toBe(false);
    const dry = apply({ ...w, dryRun: true });
    expect(dry.written).toBe(false);
    expect(dry.changes).toEqual([{ path: ["autoMemoryEnabled"], before: undefined, after: true }]);
    expect(dry.note).toEqual({
      mark: "info",
      text: "would turn auto memory on: autoMemoryEnabled true in ~/.claude/settings.json",
    });
    expect(readFileSync(w.settingsFile, "utf8")).toBe(before);
    expect(existsSync(w.stateDir)).toBe(false);
    const real = apply(w);
    expect(real.written).toBe(true);
    expect(real.backup).not.toBeNull();
    expect(real.changes).toEqual(dry.changes);
    expect(read(w.settingsFile)).toEqual({ model: "opus", autoMemoryEnabled: true });
    expect(ownedRecords(w.stateDir, w.settingsFile)).toEqual([
      { path: ["autoMemoryEnabled"], value: true },
    ]);
  });

  test("ours and still true: nothing to change, no line, on a second run", () => {
    const w = world({});
    apply(w);
    const again = apply(w);
    expect(again.written).toBe(false);
    expect(again.changes).toEqual([]);
    expect(again.note).toBeNull();
    expect(planAutoMemory(w).set).toEqual([]);
  });

  test("restore removes the kit's key and leaves the rest", () => {
    const w = world({ model: "opus" });
    apply(w);
    restore(w.stateDir);
    expect(read(w.settingsFile)).toEqual({ model: "opus" });
  });

  test("a missing file is created, and restore removes it", () => {
    const w = world();
    apply(w);
    expect(read(w.settingsFile)).toEqual({ autoMemoryEnabled: true });
    restore(w.stateDir);
    expect(existsSync(w.settingsFile)).toBe(false);
  });

  test("the person's own true: nothing, no line, and it stays theirs through restore", () => {
    const w = world({ autoMemoryEnabled: true });
    const result = apply(w);
    expect(result.note).toBeNull();
    expect(result.written).toBe(false);
    expect(existsSync(w.stateDir)).toBe(false);
    expect(autoMemoryState(w.settingsFile, w.stateDir)).toEqual({ kind: "yours", value: true });
    expect(autoMemoryLine({ kind: "yours", value: true }, "~/s.json")).toEqual({
      mark: "info",
      text: "auto memory: on (your own autoMemoryEnabled in ~/s.json)",
    });
    restore(w.stateDir);
    expect(read(w.settingsFile)).toEqual({ autoMemoryEnabled: true });
  });

  test("the person's own false: left as it is, one warning, no record", () => {
    const w = world({ autoMemoryEnabled: false });
    const result = apply(w);
    expect(result.note).toEqual({
      mark: "warn",
      text: "auto memory is off by your own autoMemoryEnabled in ~/.claude/settings.json, and the kit keeps lasting facts there; to turn it on, remove the key or use /memory",
    });
    expect(result.written).toBe(false);
    expect(result.changes).toEqual([]);
    expect(existsSync(w.stateDir)).toBe(false);
    expect(read(w.settingsFile)).toEqual({ autoMemoryEnabled: false });
  });

  test.each([
    ["true", '"true"'],
    [1, "1"],
    [null, "null"],
  ])(
    "a value that is not a boolean, %p: left as it is, and the warning says it is not true",
    (value, said) => {
      const w = world({ autoMemoryEnabled: value });
      const result = apply(w);
      expect(result.note).toEqual({
        mark: "warn",
        text: `auto memory may be off: your own autoMemoryEnabled in ~/.claude/settings.json is ${said}, not true, and the kit keeps lasting facts there; to turn it on, remove the key or use /memory`,
      });
      expect(result.written).toBe(false);
      expect(read(w.settingsFile)).toEqual({ autoMemoryEnabled: value });
      restore(w.stateDir);
      expect(read(w.settingsFile)).toEqual({ autoMemoryEnabled: value });
    },
  );

  test("the person turned the kit's key off since: it is theirs now, with the warning", () => {
    const w = world({ model: "opus" });
    apply(w);
    writeFileSync(w.settingsFile, JSON.stringify({ model: "opus", autoMemoryEnabled: false }));
    const result = apply(w);
    expect(result.written).toBe(false);
    expect(result.note?.mark).toBe("warn");
    expect(autoMemoryState(w.settingsFile, w.stateDir)).toEqual({ kind: "yours", value: false });
    restore(w.stateDir);
    expect(read(w.settingsFile)).toEqual({ model: "opus", autoMemoryEnabled: false });
  });

  test("the person removed the kit's key since: left removed, one information line", () => {
    const w = world({ model: "opus" });
    apply(w);
    writeFileSync(w.settingsFile, JSON.stringify({ model: "opus" }));
    const before = readFileSync(w.settingsFile, "utf8");
    const result = apply(w);
    expect(result.written).toBe(false);
    expect(result.note).toEqual({
      mark: "info",
      text: "auto memory: Claude Code's own default, which is on (you removed autoMemoryEnabled from ~/.claude/settings.json; cc-smart-dev-kit leaves it removed)",
    });
    expect(readFileSync(w.settingsFile, "utf8")).toBe(before);
    expect(autoMemoryState(w.settingsFile, w.stateDir)).toEqual({ kind: "removed" });
  });

  test("an older record that keeps no value never makes a value that is not true ours", () => {
    const w = world({ autoMemoryEnabled: false });
    mkdirSync(w.stateDir);
    writeFileSync(
      join(w.stateDir, "owned.json"),
      JSON.stringify({ [realTarget(w.settingsFile)]: [["autoMemoryEnabled"]] }),
    );
    expect(autoMemoryState(w.settingsFile, w.stateDir)).toEqual({ kind: "yours", value: false });
    writeFileSync(w.settingsFile, JSON.stringify({ autoMemoryEnabled: true }));
    expect(autoMemoryState(w.settingsFile, w.stateDir)).toEqual({ kind: "ours" });
  });

  test("a settings file that is not a JSON object stops the plan, with no writes", () => {
    for (const content of ["{bad", "[]", "true"]) {
      const w = world();
      writeFileSync(w.settingsFile, content);
      expect(() => planAutoMemory(w)).toThrow();
      expect(existsSync(w.stateDir)).toBe(false);
      expect(readFileSync(w.settingsFile, "utf8")).toBe(content);
    }
  });
});

describe("auto memory: the words for each state", () => {
  const file = "~/.claude/settings.json";
  test("ours, removed and unset", () => {
    expect(autoMemoryLine({ kind: "ours" }, file)).toEqual({
      mark: "info",
      text: "auto memory: on (autoMemoryEnabled is true in ~/.claude/settings.json, set by cc-smart-dev-kit); /memory in Claude Code turns it off",
    });
    expect(autoMemoryLine({ kind: "removed" }, file).text).toBe(
      "auto memory: Claude Code's own default, which is on (you removed autoMemoryEnabled from ~/.claude/settings.json; cc-smart-dev-kit leaves it removed)",
    );
    expect(autoMemoryLine({ kind: "unset" }, file)).toEqual({
      mark: "info",
      text: "auto memory: Claude Code's own default, which is on; to have the kit set it too, run: cc-smart-dev-kit setup",
    });
  });
});

describe("auto memory: what turns it off here", () => {
  function project(files: { shared?: unknown; local?: unknown; user?: unknown }) {
    const dir = tempDir("auto-memory-project");
    mkdirSync(join(dir, ".claude"));
    const shared = join(dir, ".claude", "settings.json");
    const local = join(dir, ".claude", "settings.local.json");
    const user = join(dir, "user-settings.json");
    if (files.shared !== undefined) writeFileSync(shared, JSON.stringify(files.shared));
    if (files.local !== undefined) writeFileSync(local, JSON.stringify(files.local));
    if (files.user !== undefined) writeFileSync(user, JSON.stringify(files.user));
    return {
      env: {},
      userFile: user,
      projectFiles: [shared, local],
      shown: (path: string) => `<${path.slice(dir.length + 1)}>`,
    };
  }
  const off = (extra: Record<string, unknown>) => ({ ...project({}), ...extra });

  test("nothing set: nothing turns it off", () => {
    expect(autoMemoryOff(project({}))).toEqual({ switches: [], turnedOnBy: null });
  });

  test.each(["1", "true", "yes", "anything"])(
    "the variable %p in the process environment",
    (value) => {
      const result = autoMemoryOff(off({ env: { [AUTO_MEMORY_OFF_ENV]: value } }));
      expect(result.switches).toEqual([
        {
          text: "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in your environment",
          fix: "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your environment",
        },
      ]);
    },
  );

  test.each(["", "0", "false"])(
    "the variable %p in the environment does not turn it off",
    (value) => {
      expect(autoMemoryOff(off({ env: { [AUTO_MEMORY_OFF_ENV]: value } })).switches).toEqual([]);
    },
  );

  test("the variable in the env of the user, shared and local settings files", () => {
    const set = { env: { [AUTO_MEMORY_OFF_ENV]: "1" } };
    const result = autoMemoryOff(project({ shared: set, local: set, user: set }));
    expect(result.switches.map((entry) => entry.text)).toEqual([
      "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <.claude/settings.local.json>",
      "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <.claude/settings.json>",
      "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <user-settings.json>",
    ]);
    expect(result.switches[0]?.fix).toBe(
      "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of <.claude/settings.local.json>",
    );
    expect(
      autoMemoryOff(project({ user: { env: { [AUTO_MEMORY_OFF_ENV]: "0" } } })).switches,
    ).toEqual([]);
  });

  test("a project file's autoMemoryEnabled false, the local file over the shared one", () => {
    const shared = autoMemoryOff(project({ shared: { autoMemoryEnabled: false } }));
    expect(shared.switches).toEqual([
      {
        text: "autoMemoryEnabled is false in <.claude/settings.json>",
        fix: "remove autoMemoryEnabled from <.claude/settings.json>, or set it to true there",
      },
    ]);
    const local = autoMemoryOff(project({ local: { autoMemoryEnabled: false } }));
    expect(local.switches[0]?.text).toBe(
      "autoMemoryEnabled is false in <.claude/settings.local.json>",
    );
    const overridden = autoMemoryOff(
      project({ shared: { autoMemoryEnabled: false }, local: { autoMemoryEnabled: true } }),
    );
    expect(overridden.switches).toEqual([]);
    expect(overridden.turnedOnBy?.endsWith(join(".claude", "settings.local.json"))).toBe(true);
  });

  test("a project file that is not JSON, not an object or holds a string says nothing", () => {
    const dir = tempDir("auto-memory-bad");
    mkdirSync(join(dir, ".claude"));
    const shared = join(dir, ".claude", "settings.json");
    const local = join(dir, ".claude", "settings.local.json");
    writeFileSync(shared, "{bad");
    writeFileSync(local, JSON.stringify({ autoMemoryEnabled: "false" }));
    const result = autoMemoryOff({
      env: {},
      userFile: join(dir, "missing.json"),
      projectFiles: [shared, local],
      shown: (path) => path,
    });
    expect(result).toEqual({ switches: [], turnedOnBy: null });
  });

  test("no project: the user file's env and the process environment only", () => {
    const user = join(tempDir("auto-memory-user"), "settings.json");
    writeFileSync(user, JSON.stringify({ autoMemoryEnabled: false }));
    expect(
      autoMemoryOff({ env: {}, userFile: user, projectFiles: [], shown: (path) => path }),
    ).toEqual({ switches: [], turnedOnBy: null });
  });
});
