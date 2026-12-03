/**
 * Claude Code's auto memory, switched on with one owned settings key: `autoMemoryEnabled: true`
 * in the user settings. Setup merges `planAutoMemory(...).set` into its one managed JSON write,
 * under its lock; `restore` removes our key through the normal managed JSON record. A value of
 * the person's own (`false`, a string, a `true` they wrote) is never overwritten, and a removal
 * stays theirs: auto memory is then Claude Code's own default, which is on. No flag, no question.
 *
 * Claude Code's docs (https://code.claude.com/docs/en/memory): the key is read from the user
 * settings and from a project's settings, the local project file over the shared one over the
 * user file, and `CLAUDE_CODE_DISABLE_AUTO_MEMORY` turns memory off over all of them, from the
 * process environment or the `env` of a settings file. Not proved by a test against Claude Code:
 * `docs/claude-code-contract.md`.
 */
import { existsSync } from "node:fs";
import { COMMAND } from "../build-info";
import { isSet, settingsEnv } from "../update/opt-out";
import {
  getKey,
  isObject,
  type KeyPath,
  ownedRecords,
  ownership,
  readJsonObject,
} from "./managed-json";
import { readUserJson } from "./user-json";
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

/** Read-only. Throws when the settings file is not a JSON object. */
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
  settingsFile: string;
  /** The settings file as setup's lines show it (`~/.claude/settings.json`); `settingsFile` when left out. */
  shownFile?: string;
  stateDir: string;
  dryRun?: boolean;
}

/**
 * One line for setup's report: information (`info`, what setup did or left alone) or a warning
 * (`warn`, a value of the person's that keeps auto memory off). Setup prints it with its own marks.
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

/** Read-only, including in a real run. Does not create settings, state or a lock. */
export function planAutoMemory(options: AutoMemoryOptions): AutoMemoryPlan {
  const state = autoMemoryState(options.settingsFile, options.stateDir);
  const file = options.shownFile ?? options.settingsFile;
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
        text: `auto memory: Claude Code's own default, which is on (you removed ${KEY_NAME} from ${settingsFile}; ${COMMAND} leaves it removed)`,
      };
    case "unset":
      return {
        mark: "info",
        text: `auto memory: Claude Code's own default, which is on; to have the kit set it too, run: ${COMMAND} setup`,
      };
  }
}

export interface AutoMemoryOffOptions {
  /** The process environment. */
  env: Record<string, string | undefined>;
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
}

/**
 * What turns auto memory off for one folder, besides the user key: the switch variable in the
 * process environment or in the `env` of a settings file (it wins over all), and a project file's
 * own `autoMemoryEnabled: false`. Read-only; a file that is missing or not JSON says nothing
 * (Claude Code cannot read it either). Managed (enterprise) settings are not read: a policy there
 * can turn memory off, and this does not see it.
 */
export function autoMemoryOff(options: AutoMemoryOffOptions): AutoMemoryOff {
  const switches: AutoMemoryOffSwitch[] = [];
  if (isSet(options.env[AUTO_MEMORY_OFF_ENV])) {
    switches.push({
      text: `${AUTO_MEMORY_OFF_ENV} is set in your environment`,
      fix: `remove ${AUTO_MEMORY_OFF_ENV} from your environment`,
    });
  }
  // The strongest file first, as Claude Code reads them: local project, project, user.
  const strongestFirst = [...options.projectFiles].reverse();
  for (const file of [...strongestFirst, options.userFile]) {
    if (isSet(settingsEnv(file)[AUTO_MEMORY_OFF_ENV])) {
      const place = `the env of ${options.shown(file)}`;
      switches.push({
        text: `${AUTO_MEMORY_OFF_ENV} is set in ${place}`,
        fix: `remove ${AUTO_MEMORY_OFF_ENV} from ${place}`,
      });
    }
  }
  const decided = strongestFirst
    .map((file) => ({ file, value: projectKey(file) }))
    .find((entry) => typeof entry.value === "boolean");
  if (decided?.value === false) {
    switches.push({
      text: `${KEY_NAME} is false in ${options.shown(decided.file)}`,
      fix: `remove ${KEY_NAME} from ${options.shown(decided.file)}, or set it to true there`,
    });
  }
  return { switches, turnedOnBy: decided?.value === true ? decided.file : null };
}

/** `autoMemoryEnabled` in a project settings file; undefined when the file or the key is missing. */
function projectKey(file: string): unknown {
  if (!existsSync(file)) return undefined;
  try {
    const parsed = readUserJson(file);
    return isObject(parsed) ? getKey(parsed, AUTO_MEMORY_KEY).value : undefined;
  } catch {
    // Not JSON even past a byte order mark: Claude Code cannot read it either.
    return undefined;
  }
}
