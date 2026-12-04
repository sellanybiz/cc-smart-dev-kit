/**
 * Claude Code's auto memory, switched on with one owned settings key: `autoMemoryEnabled: true`
 * in the user settings. Setup merges `planAutoMemory(...).set` into its one managed JSON write,
 * under its lock; `restore` removes our key through the normal managed JSON record. A value of
 * the person's own (`false`, a string, a `true` they wrote) is never overwritten, and a removal
 * stays theirs: auto memory is then Claude Code's own default, which is on in a local session. No
 * flag, no question.
 *
 * Claude Code's docs (https://code.claude.com/docs/en/memory and /env-vars): the key is read from
 * the user settings and from a project's settings, the local project file over the shared one
 * over the user file. `CLAUDE_CODE_DISABLE_AUTO_MEMORY` set to `1` turns memory off, and set to
 * `0` forces it on even when `autoMemoryEnabled: false` would turn it off; a settings file's
 * `env` entry replaces the value the shell passed. Not proved by a test against Claude Code:
 * `docs/claude-code-contract.md`.
 */
import { COMMAND } from "../build-info";
import { isSet, settingsEnv } from "../update/opt-out";
import { getKey, type KeyPath, ownedRecords, ownership, readJsonObject } from "./managed-json";
import { realTarget } from "./write";

export const AUTO_MEMORY_KEY: KeyPath = ["autoMemoryEnabled"];
export const AUTO_MEMORY_OFF_ENV = "CLAUDE_CODE_DISABLE_AUTO_MEMORY";

const KEY_NAME = AUTO_MEMORY_KEY.join(".");
const TURN_ON = "to turn it on, remove the key or use /memory";

/**
 * Whose the user key is now:
 *   - `ours`: it holds the `true` cc-smart-dev-kit wrote;
 *   - `yours`: it holds a value cc-smart-dev-kit did not write: set by hand (`true`, `false`, a
 *     string), or changed since. The kit only ever writes `true`, so any other value is yours;
 *   - `removed`: cc-smart-dev-kit wrote it and the person deleted it since — their choice;
 *   - `unset`: it was never there.
 */
export type AutoMemoryState =
  | { kind: "ours" }
  | { kind: "yours"; value: unknown }
  | { kind: "removed" }
  | { kind: "unset" };

/**
 * Read-only. Throws when the settings file is not a JSON object.
 *
 * Similar to `src/setup/max-subagents.ts:maxSubagentsState`; not shared yet: the other readers
 * of an owned key (`autoUpdateState`, `retryWatchdogState`, `planRemoteControl`) answer other
 * questions from other inputs, so only these two read the key into the same four states, and
 * this one has no value to carry and counts a `true` as ours (code-structure § 5).
 */
export function autoMemoryState(settingsFile: string, stateDir: string): AutoMemoryState {
  const current = getKey(readJsonObject(settingsFile).data, AUTO_MEMORY_KEY);
  const whose = ownership(
    ownedRecords(stateDir, realTarget(settingsFile)),
    AUTO_MEMORY_KEY,
    current,
  );
  if (current.found) {
    return whose === "ours" && current.value === true
      ? { kind: "ours" }
      : { kind: "yours", value: current.value };
  }
  return whose === "none" ? { kind: "unset" } : { kind: "removed" };
}

export interface AutoMemoryOptions {
  /** The process environment, whose `CLAUDE_CODE_DISABLE_AUTO_MEMORY` can decide for every key. */
  env: Env;
  settingsFile: string;
  /** The settings file as setup's lines show it (`~/.claude/settings.json`); `settingsFile` when left out. */
  shownFile?: string;
  stateDir: string;
  dryRun?: boolean;
}

/**
 * One line for setup's report: information (`info`, what setup did or left alone) or a warning
 * (`warn`, a value of the person's or a switch variable that keeps auto memory off). Setup prints
 * it with its own marks.
 *
 * Similar to `src/setup/max-subagents.ts:MaxSubagentsNote`; not shared yet: the same two fields,
 * but each module owns its own words and neither type is imported by the other (code-structure § 5).
 */
export interface AutoMemoryNote {
  mark: "info" | "warn";
  text: string;
}

export interface AutoMemoryPlan {
  /** Merge these pairs into setup's managed JSON set list. */
  set: ReadonlyArray<readonly [KeyPath, boolean]>;
  /** Print once, if present. No output is printed by this module. */
  note: AutoMemoryNote | null;
}

/**
 * Read-only, including in a real run. Does not create settings, state or a lock. Setup knows no
 * project, so the note judges the user level the way `doctor` does there: the switch variable
 * turns memory off (a warning that names where it is set), or forces it on (no warning about the
 * person's own `false`, which decides nothing then). The key is planned either way: it is the
 * kit's own record that it wants memory on.
 */
export function planAutoMemory(options: AutoMemoryOptions): AutoMemoryPlan {
  const file = options.shownFile ?? options.settingsFile;
  const plan = planUserKey(options, file);
  const off = autoMemoryOff({
    env: options.env,
    projectFiles: [],
    shown: () => file,
    userFile: options.settingsFile,
  });
  const [turnedOff] = off.switches;
  if (turnedOff !== undefined) {
    return {
      ...plan,
      note: { mark: "warn", text: `${autoMemoryOffText(turnedOff)}; ${turnedOff.fix}` },
    };
  }
  if (off.forcedOn !== null && plan.note?.mark === "warn") {
    return { ...plan, note: autoMemoryForcedOnLine(off.forcedOn) };
  }
  return plan;
}

function planUserKey(options: AutoMemoryOptions, file: string): AutoMemoryPlan {
  const state = autoMemoryState(options.settingsFile, options.stateDir);
  switch (state.kind) {
    case "unset":
      return {
        set: [[AUTO_MEMORY_KEY, true]],
        note: {
          mark: "info",
          text: options.dryRun
            ? `would turn auto memory on: ${KEY_NAME} true in ${file}`
            : `auto memory: on (${KEY_NAME} set to true by ${COMMAND}); /memory in Claude Code turns it off`,
        },
      };
    case "ours":
      return { set: [], note: null };
    case "yours":
      return { set: [], note: state.value === true ? null : autoMemoryLine(state, file) };
    case "removed":
      return { set: [], note: autoMemoryLine(state, file) };
  }
}

/**
 * What the user key says about auto memory, and whose it is: `doctor`'s line, and setup's note
 * when the value is the person's. A value that is not `true` is a warning: the kit keeps lasting
 * facts in auto memory, so with it off they have no home.
 */
export function autoMemoryLine(state: AutoMemoryState, settingsFile: string): AutoMemoryNote {
  switch (state.kind) {
    case "ours":
      return {
        mark: "info",
        text: `auto memory: on (${KEY_NAME} is true in ${settingsFile}, set by ${COMMAND}); /memory in Claude Code turns it off`,
      };
    case "yours":
      if (state.value === true) {
        return {
          mark: "info",
          text: `auto memory: on (your own ${KEY_NAME} in ${settingsFile})`,
        };
      }
      return {
        mark: "warn",
        text:
          state.value === false
            ? `auto memory is off by your own ${KEY_NAME} in ${settingsFile}, and the kit keeps lasting facts there; ${TURN_ON}`
            : `auto memory may be off: your own ${KEY_NAME} in ${settingsFile} is ${JSON.stringify(state.value)}, not true, and the kit keeps lasting facts there; ${TURN_ON}`,
      };
    case "removed":
      return {
        mark: "info",
        text: `auto memory: Claude Code's own default, which is on in a local session (you removed ${KEY_NAME} from ${settingsFile}; ${COMMAND} leaves it removed)`,
      };
    case "unset":
      return {
        mark: "info",
        text: `auto memory: Claude Code's own default, which is on in a local session; to have the kit set it too, run: ${COMMAND} setup`,
      };
  }
}

type Env = Record<string, string | undefined>;

export interface AutoMemoryOffOptions {
  /** The process environment. */
  env: Env;
  /** The user's settings file, whose `env` can hold the switch. */
  userFile: string;
  /**
   * The current project's settings files, the shared one first and the local one last
   * (`projectSettingsFiles`): empty when there is no project here.
   */
  projectFiles: readonly string[];
  /** A path as the lines show it (`~/…`). */
  shown: (file: string) => string;
}

/** One thing that turns auto memory off here, and the step that undoes it. */
export interface AutoMemoryOffSwitch {
  text: string;
  fix: string;
}

export interface AutoMemoryOff {
  switches: AutoMemoryOffSwitch[];
  /**
   * The project file that sets `autoMemoryEnabled: true`, which Claude Code reads over the user
   * key: a `false` there no longer decides. Null when no project file turns it on.
   */
  turnedOnBy: string | null;
  /**
   * The switch variable forces memory on (`0`): the value it holds and where it is set. Then
   * `autoMemoryEnabled` decides nothing, so no key is read and no switch is listed.
   */
  forcedOn: { value: string; place: string } | null;
}

/**
 * The one value of the switch variable Claude Code uses, and where it is set. Claude Code writes
 * each `env` entry of a settings file into its process environment, replacing the value the shell
 * passed, so the strongest settings file that sets the variable decides (local project, shared
 * project, then user) and the process environment counts only when no file sets it. Null when
 * nothing sets it.
 */
function switchValue(options: AutoMemoryOffOptions): { value: string; place: string } | null {
  const strongestFirst = [...[...options.projectFiles].reverse(), options.userFile];
  for (const file of strongestFirst) {
    const value = settingsEnv(file)[AUTO_MEMORY_OFF_ENV];
    if (typeof value === "string") return { value, place: `the env of ${options.shown(file)}` };
  }
  const value = options.env[AUTO_MEMORY_OFF_ENV];
  return value === undefined ? null : { value, place: "your environment" };
}

/**
 * What turns auto memory off for one folder, besides the user key: the switch variable, by the one
 * value Claude Code uses (`switchValue`), and a project file's own `autoMemoryEnabled: false`.
 * Read-only; a file that is missing or not JSON says nothing (Claude Code cannot read it either).
 * Managed (enterprise) settings are not read: a policy there can turn memory off, and this does
 * not see it.
 *
 * Only `1` (off) and `0` (forced on) are documented. Any other value follows `isSet`, the reading
 * the kit gives every switch variable: one it calls set turns memory off, and one it calls not
 * set (`false`, `no`, `off`) but not empty forces it on. An empty value does neither.
 */
export function autoMemoryOff(options: AutoMemoryOffOptions): AutoMemoryOff {
  const used = switchValue(options);
  if (used !== null && !isSet(used.value) && used.value.trim() !== "") {
    return { forcedOn: { value: used.value, place: used.place }, switches: [], turnedOnBy: null };
  }
  const switches: AutoMemoryOffSwitch[] = [];
  if (used !== null && isSet(used.value)) {
    switches.push({
      fix: `remove ${AUTO_MEMORY_OFF_ENV} from ${used.place}`,
      text: `${AUTO_MEMORY_OFF_ENV} is set in ${used.place}`,
    });
  }
  const decided = [...options.projectFiles]
    .reverse()
    .map((file) => ({ file, value: projectKey(file) }))
    .find((entry) => typeof entry.value === "boolean");
  if (decided?.value === false) {
    switches.push({
      text: `${KEY_NAME} is false in ${options.shown(decided.file)}`,
      fix: `remove ${KEY_NAME} from ${options.shown(decided.file)}, or set it to true there`,
    });
  }
  return { forcedOn: null, switches, turnedOnBy: decided?.value === true ? decided.file : null };
}

/** `autoMemoryEnabled` in a project settings file; undefined when the file or the key is missing. */
function projectKey(file: string): unknown {
  try {
    return getKey(readJsonObject(file).data, AUTO_MEMORY_KEY).value;
  } catch {
    // Not JSON, or not an object: Claude Code cannot read it either.
    return undefined;
  }
}

/** `doctor`'s words for a thing that turns auto memory off here; setup's note adds its fix after a `;`. */
export function autoMemoryOffText(entry: AutoMemoryOffSwitch): string {
  return `auto memory is off here: ${entry.text}`;
}

/** The information line for a switch variable that forces auto memory on, whatever the keys say. */
export function autoMemoryForcedOnLine(forced: { value: string; place: string }): AutoMemoryNote {
  return {
    mark: "info",
    text: `auto memory: on (${AUTO_MEMORY_OFF_ENV} is ${JSON.stringify(forced.value)} in ${forced.place}, which forces it on whatever ${KEY_NAME} says)`,
  };
}

/** `doctor`'s line when a project file's `autoMemoryEnabled: true` decides over the user key. */
export function autoMemoryProjectLine(projectFile: string): AutoMemoryNote {
  return {
    mark: "info",
    text: `auto memory: on (${KEY_NAME} is true in ${projectFile}, which Claude Code reads over your user settings)`,
  };
}
