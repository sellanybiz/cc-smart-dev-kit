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
import { applyManagedJson, ForeignKeyError, ownedRecords } from "./managed-json";
import { restore } from "./restore";
import { realTarget } from "./write";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
function world(content?: unknown) {
  const dir = tempDir("auto-memory");
  const settingsFile = join(dir, "settings.json");
  const stateDir = join(dir, "state");
  if (content !== undefined) writeFileSync(settingsFile, JSON.stringify(content));
  return { dir, env: {}, settingsFile, stateDir, shownFile: "~/.claude/settings.json" };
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
      text: "auto memory: Claude Code's own default, which is on in a local session (you removed autoMemoryEnabled from ~/.claude/settings.json; cc-smart-dev-kit leaves it removed)",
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

describe("auto memory: setup judges the user level the way doctor does", () => {
  const OFF_TEXT =
    "auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in; remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit doctor in the project's folder names that file";

  test("the variable turns it off: a warning instead of 'on', and the key is still planned", () => {
    const w = { ...world({ model: "opus" }), env: { [AUTO_MEMORY_OFF_ENV]: "1" } };
    expect(planAutoMemory(w)).toEqual({
      set: [[["autoMemoryEnabled"], true]],
      note: { mark: "warn", text: OFF_TEXT },
    });
    expect(planAutoMemory({ ...w, dryRun: true }).note).toEqual({ mark: "warn", text: OFF_TEXT });
  });

  test("the variable in the user settings' env turns it off, and names that file, not the environment", () => {
    const w = world({ env: { [AUTO_MEMORY_OFF_ENV]: "1" } });
    expect(planAutoMemory({ ...w, env: { [AUTO_MEMORY_OFF_ENV]: "1" } }).note).toEqual({
      mark: "warn",
      text: "auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of ~/.claude/settings.json; remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of ~/.claude/settings.json",
    });
  });

  test("the variable turns it off over a kit key that is on: still a warning", () => {
    const w = world({});
    apply(w);
    expect(planAutoMemory({ ...w, env: { [AUTO_MEMORY_OFF_ENV]: "1" } }).note).toEqual({
      mark: "warn",
      text: OFF_TEXT,
    });
  });

  test("the variable forces it on: the person's own false is no warning, one information line", () => {
    const w = {
      ...world({ autoMemoryEnabled: false }),
      env: { [AUTO_MEMORY_OFF_ENV]: "0" },
    };
    expect(planAutoMemory(w).note).toEqual({
      mark: "info",
      text: 'auto memory: on (CLAUDE_CODE_DISABLE_AUTO_MEMORY is "0" in the environment this command runs in, which forces it on whatever autoMemoryEnabled says)',
    });
    expect(planAutoMemory(w).set).toEqual([]);
  });

  test("another program writes the key between setup's read and its write: the person's value stays, the run stops before any write", () => {
    // `/memory` in Claude Code turns auto memory off between setup's plan (unset) and its write.
    const w = world({ model: "opus" });
    const plan = planAutoMemory(w);
    expect(plan.set).toEqual([[["autoMemoryEnabled"], true]]);
    const racing = () =>
      applyManagedJson({
        file: w.settingsFile,
        stateDir: w.stateDir,
        set: plan.set,
        onBeforeWrite: () =>
          writeFileSync(
            w.settingsFile,
            JSON.stringify({ model: "opus", autoMemoryEnabled: false }),
          ),
      });
    let thrown: unknown;
    try {
      racing();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ForeignKeyError);
    expect((thrown as Error).message).toContain("autoMemoryEnabled is false, set by someone else");
    expect(read(w.settingsFile)).toEqual({ model: "opus", autoMemoryEnabled: false });
    expect(ownedRecords(w.stateDir, w.settingsFile)).toEqual([]);
    // The next run reads the person's value and only says so.
    expect(planAutoMemory(w).note?.mark).toBe("warn");
    expect(planAutoMemory(w).set).toEqual([]);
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
      "auto memory: Claude Code's own default, which is on in a local session (you removed autoMemoryEnabled from ~/.claude/settings.json; cc-smart-dev-kit leaves it removed)",
    );
    expect(autoMemoryLine({ kind: "unset" }, file)).toEqual({
      mark: "info",
      text: "auto memory: Claude Code's own default, which is on in a local session; to have the kit set it too, run: cc-smart-dev-kit setup",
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
      shown: (path: string) => `<${path.slice(dir.length + 1).replaceAll("\\", "/")}>`,
    };
  }
  const off = (extra: Record<string, unknown>) => ({ ...project({}), ...extra });

  test("nothing set: nothing turns it off", () => {
    expect(autoMemoryOff(project({}))).toEqual({ forcedOn: null, switches: [], turnedOnBy: null });
  });

  test.each(["1", "true", "yes", "on", "TRUE", "Yes", "oN"])(
    "the value %p in the process environment turns it off, naming no file; project files were read and none sets it, so the fix does not send the person to doctor",
    (value) => {
      const result = autoMemoryOff(off({ env: { [AUTO_MEMORY_OFF_ENV]: value } }));
      expect(result.forcedOn).toBeNull();
      expect(result.switches).toEqual([
        {
          text: "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in",
          fix: "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit does not read managed settings, so check there too",
        },
      ]);
    },
  );

  test("with no project file read, the fix sends the person to doctor in the project's folder", () => {
    const result = autoMemoryOff({
      ...off({ env: { [AUTO_MEMORY_OFF_ENV]: "1" } }),
      projectFiles: [],
    });
    expect(result.switches).toEqual([
      {
        text: "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in",
        fix: "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit doctor in the project's folder names that file",
      },
    ]);
  });

  test.each(["", "abc", "2", "enabled", "yes please", " 1", "0 "])(
    "the value %p in the process environment decides nothing: no switch, nothing forced on",
    (value) => {
      expect(autoMemoryOff(off({ env: { [AUTO_MEMORY_OFF_ENV]: value } }))).toEqual({
        forcedOn: null,
        switches: [],
        turnedOnBy: null,
      });
    },
  );

  test("the variable in the user, shared and local settings files: one switch, the strongest file", () => {
    const set = { env: { [AUTO_MEMORY_OFF_ENV]: "1" } };
    const result = autoMemoryOff(project({ shared: set, local: set, user: set }));
    expect(result.switches).toEqual([
      {
        text: "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <.claude/settings.local.json>",
        fix: "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of <.claude/settings.local.json>",
      },
    ]);
    const shared = autoMemoryOff(project({ shared: set, user: set }));
    expect(shared.switches.map((entry) => entry.text)).toEqual([
      "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <.claude/settings.json>",
    ]);
  });

  test("the same variable in the shell and in a settings file: one switch, naming the file that Claude Code obeys", () => {
    const set = { env: { [AUTO_MEMORY_OFF_ENV]: "1" } };
    const result = autoMemoryOff({
      ...project({ user: set }),
      env: { [AUTO_MEMORY_OFF_ENV]: "1" },
    });
    expect(result.switches).toEqual([
      {
        text: "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <user-settings.json>",
        fix: "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of <user-settings.json>",
      },
    ]);
  });

  test.each(["0", "false", "no", "off", "FALSE", "No", "oFF"])(
    "the value %p forces it on, where the shell sets it: no switch, and no key is read",
    (value) => {
      const result = autoMemoryOff({
        ...project({ shared: { autoMemoryEnabled: false }, user: { autoMemoryEnabled: false } }),
        env: { [AUTO_MEMORY_OFF_ENV]: value },
      });
      expect(result).toEqual({
        forcedOn: { place: "the environment this command runs in", value },
        switches: [],
        turnedOnBy: null,
      });
    },
  );

  test.each(["1", "true", "yes", "on", "TRUE", "oN"])(
    "the value %p in a settings file's env turns it off there, and the fix names that file",
    (value) => {
      const result = autoMemoryOff(project({ user: { env: { [AUTO_MEMORY_OFF_ENV]: value } } }));
      expect(result.switches).toEqual([
        {
          text: "CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the env of <user-settings.json>",
          fix: "remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from the env of <user-settings.json>",
        },
      ]);
    },
  );

  test("a value that decides nothing in a settings file still replaces the shell's", () => {
    const result = autoMemoryOff({
      ...project({ user: { env: { [AUTO_MEMORY_OFF_ENV]: "abc" } } }),
      env: { [AUTO_MEMORY_OFF_ENV]: "1" },
    });
    expect(result).toEqual({ forcedOn: null, switches: [], turnedOnBy: null });
  });

  test("a settings file replaces the shell's value: 0 over 1 forces it on, and an empty value does neither", () => {
    const zero = { env: { [AUTO_MEMORY_OFF_ENV]: "0" } };
    const forced = autoMemoryOff({
      ...project({ user: zero }),
      env: { [AUTO_MEMORY_OFF_ENV]: "1" },
    });
    expect(forced.switches).toEqual([]);
    expect(forced.forcedOn).toEqual({ place: "the env of <user-settings.json>", value: "0" });
    const emptied = autoMemoryOff({
      ...project({ user: { env: { [AUTO_MEMORY_OFF_ENV]: "" } } }),
      env: { [AUTO_MEMORY_OFF_ENV]: "1" },
    });
    expect(emptied).toEqual({ forcedOn: null, switches: [], turnedOnBy: null });
  });

  test("the strongest file decides: a local 0 over a user 1, a local 1 over a user 0", () => {
    const one = { env: { [AUTO_MEMORY_OFF_ENV]: "1" } };
    const zero = { env: { [AUTO_MEMORY_OFF_ENV]: "0" } };
    const forced = autoMemoryOff(project({ local: zero, user: one }));
    expect(forced.switches).toEqual([]);
    expect(forced.forcedOn?.place).toBe("the env of <.claude/settings.local.json>");
    const off = autoMemoryOff(project({ local: one, user: zero }));
    expect(off.forcedOn).toBeNull();
    expect(off.switches).toHaveLength(1);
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
    expect(result).toEqual({ forcedOn: null, switches: [], turnedOnBy: null });
  });

  test("no project: the user file's env and the process environment only", () => {
    const user = join(tempDir("auto-memory-user"), "settings.json");
    writeFileSync(user, JSON.stringify({ autoMemoryEnabled: false }));
    expect(
      autoMemoryOff({ env: {}, userFile: user, projectFiles: [], shown: (path) => path }),
    ).toEqual({ forcedOn: null, switches: [], turnedOnBy: null });
  });
});
