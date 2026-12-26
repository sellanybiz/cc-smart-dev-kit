/**
 * An environment variable that turns a behavior of Claude Code on or off: the value in force, and
 * where it is set. Auto memory's variable and auto mode's are read here, by `doctor` and setup.
 */
import { COMMAND } from "../build-info";
import { strongestSetting } from "../hooks/settings-hooks";
import { settingsEnv } from "../update/opt-out";

type Env = Record<string, string | undefined>;

export interface SwitchVariableOptions {
  /** The process environment. */
  env: Env;
  /** The user's settings file, whose `env` can hold the variable. */
  userFile: string;
  /**
   * The current project's settings files, the shared one first and the local one last
   * (`projectSettingsFiles`): empty when there is no project here.
   */
  projectFiles: readonly string[];
  /** A path as the lines show it (`~/…`). */
  shown: (file: string) => string;
}

export interface SwitchSource {
  value: string;
  place: string;
  /** What `remove <variable> from ...` says: the place, or where the process environment's value may come from. */
  removeFrom: string;
}

/** Where a value of the process environment may come from, as setup and `doctor` both name it. */
const PROCESS_ENV_PLACE = "the environment this command runs in";
const PROCESS_ENV_REMOVE_FROM =
  "your shell, or from the settings file whose env sets it (a Claude Code session puts those there too)";

/**
 * The one value of the variable `name` Claude Code uses, and where it is set. Claude Code writes
 * each `env` entry of a settings file into its process environment, replacing the value the shell
 * passed (in most sessions: `docs/claude-code-contract.md`), so the strongest settings file that
 * sets the variable decides (local project, shared project, then user) and the process
 * environment counts only when no file sets it. Null when nothing sets it.
 */
export function switchVariable(name: string, options: SwitchVariableOptions): SwitchSource | null {
  const fromFile = strongestSetting([options.userFile, ...options.projectFiles], (file) => {
    const value = settingsEnv(file)[name];
    return typeof value === "string" ? value : undefined;
  });
  if (fromFile !== null) {
    const place = `the env of ${options.shown(fromFile.file)}`;
    return { value: fromFile.value, place, removeFrom: place };
  }
  const value = options.env[name];
  if (value === undefined) return null;
  // With no project file read (setup, or `doctor` outside a project), `doctor` in the project's
  // folder can name the file. With project files read and none setting it, that is the command
  // the person just ran: the only place left is one the kit does not read.
  const searched =
    options.projectFiles.length === 0
      ? `${COMMAND} doctor in the project's folder names that file`
      : `${COMMAND} does not read managed settings, so check there too`;
  return { value, place: PROCESS_ENV_PLACE, removeFrom: `${PROCESS_ENV_REMOVE_FROM}; ${searched}` };
}
