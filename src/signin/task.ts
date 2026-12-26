/**
 * The Windows sign-in task, `cc-smart-dev-kit-signin`: at this person's logon, with their own
 * rights, it runs `signin run` with no window. It runs the launcher, so a plugin update never
 * leaves it pointing at an old version's folder.
 *
 * `conhost.exe --headless` shows no window. Priority 5 is normal: every session the run opens
 * inherits it. No restart rule: Task Scheduler never restarts a program that exits with an error,
 * and a second run would open sessions again.
 */
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { win32 } from "node:path";
import { COMMAND } from "../build-info/names";
import { type CliPaths, tildify } from "../cli/paths";
import { messageOf } from "../error-message";
import type { Runner } from "../gateway/service";
import {
  actionMatches,
  checkTaskPath,
  currentAccount,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  type TaskAction,
  type TaskFacts,
  taskLabel,
  windowsTaskFacts,
} from "../machine/windows-task";
import { LAUNCHER_CMD_NAME } from "../setup/launcher-cmd";
import { atomicWrite } from "../setup/write";
import { lastRunDate, readAnswer, signinFiles, writeAnswer } from "./state";

export const SIGNIN_TASK_NAME = `${COMMAND}-signin`;

/** What the task's definition needs from this Windows account. */
export interface SigninAccount {
  /** `MACHINE\user`. */
  account: string;
  home: string;
  /** `%SystemRoot%`. */
  systemRoot: string;
}

/** `%SystemRoot%`, where `conhost.exe` and `cmd.exe` are. */
export function systemRootOf(env: Record<string, string | undefined>): string {
  return env.SystemRoot ?? "C:\\Windows";
}

/** What the definition needs, from the three places it comes from. */
export function signinAccount(
  paths: CliPaths,
  who: { account: string | null; runner: Runner },
  env: Record<string, string | undefined>,
): SigninAccount {
  return {
    account: who.account ?? currentAccount(who.runner),
    home: paths.home,
    systemRoot: systemRootOf(env),
  };
}

export function signinTaskAction(input: {
  binDir: string;
  home: string;
  systemRoot: string;
}): TaskAction {
  const system = win32.join(input.systemRoot, "System32");
  const cmd = win32.join(system, "cmd.exe");
  const launcher = win32.join(input.binDir, LAUNCHER_CMD_NAME);
  checkTaskPath(cmd);
  checkTaskPath(launcher);
  return {
    execute: win32.join(system, "conhost.exe"),
    // `call`, so cmd does not strip the quotes around the launcher's path.
    arguments: `--headless "${cmd}" /d /c call "${launcher}" signin run`,
    workingDirectory: input.home,
  };
}

/** The task's definition for this account. */
export function signinTaskXml(paths: CliPaths, who: SigninAccount): string {
  return renderTaskXml({
    account: who.account,
    action: signinTaskAction({ ...who, binDir: paths.binDir }),
    comment: [
      `${SIGNIN_TASK_NAME}: brings Herdr's sessions and the plain Claude sessions back at sign-in.`,
      `Written by \`${COMMAND} signin on\`; \`${COMMAND} signin off\` removes it.`,
    ],
    description: `Brings Claude sessions back at sign-in. Turn it off with: ${COMMAND} signin off`,
    priority: 5,
    restartOnFailure: null,
    triggers: [{ kind: "logon" }],
  });
}

/**
 * Writes the definition and registers it, then keeps it and the person's yes. The kept file is
 * replaced only once Task Scheduler took the new one, so it always holds what is registered. A
 * record that cannot be kept after that is said: the task is there.
 */
export function registerSigninTask(paths: CliPaths, runner: Runner, who: SigninAccount): void {
  const file = signinFiles(paths.stateDir).task;
  const next = `${file}.new`;
  const xml = signinTaskXml(paths, who);
  atomicWrite(next, xml, 0o600);
  try {
    registerWindowsTask(runner, SIGNIN_TASK_NAME, next);
  } finally {
    rmSync(next, { force: true });
  }
  try {
    atomicWrite(file, xml, 0o600);
    writeAnswer(paths.stateDir, "yes");
  } catch (error) {
    throw new Error(
      `${taskLabel(SIGNIN_TASK_NAME)} is registered, but its record could not be kept (${messageOf(error)}). Run: ${COMMAND} signin on`,
    );
  }
}

export function signinTaskFacts(runner: Runner): TaskFacts {
  return windowsTaskFacts(runner, SIGNIN_TASK_NAME);
}

/** The results that are no failure: it ended well, it is running, it has not run yet. */
const NO_FAILURE: readonly number[] = [0, 0x41301, 0x41303];

/** How long a run the task started gets to write its first line, before it counts as lost. */
const RUN_RECORD_WAIT_MS = 5 * 60_000;

/**
 * Whether the task's last start left no line. `conhost` ends with 0 whatever the run did, so a
 * run that never got going shows in no result. The log holds every run's lines, also of one that
 * only found another at work.
 */
function runLeftNothing(paths: CliPaths, startedAt: number): boolean {
  const written = statSync(signinFiles(paths.stateDir).log, { throwIfNoEntry: false })?.mtimeMs;
  return (
    Date.now() - startedAt > RUN_RECORD_WAIT_MS &&
    (written === undefined || startedAt - written > RUN_RECORD_WAIT_MS)
  );
}

/**
 * What is wrong with the task and the command that puts it right, or null. `status` and `doctor`
 * both ask it. With no task, the one problem is a yes that was kept.
 */
export function taskProblem(
  paths: CliPaths,
  env: Record<string, string | undefined>,
  facts: TaskFacts,
): { text: string; fix: string } | null {
  const on = `${COMMAND} signin on`;
  if (!facts.registered) {
    return readAnswer(paths.stateDir) === "yes"
      ? { text: "its task is gone, though it was on", fix: on }
      : null;
  }
  if (facts.state === "Disabled") return { text: "its task is disabled", fix: on };
  const wanted = signinTaskAction({
    binDir: paths.binDir,
    home: paths.home,
    systemRoot: systemRootOf(env),
  });
  if (!actionMatches(facts, wanted)) {
    return { text: "its task does not run what this version writes", fix: on };
  }
  // `setup` writes the launcher again.
  const setup = `${COMMAND} setup`;
  const { lastResult, lastRunAt, state } = facts;
  if (lastResult !== null && !NO_FAILURE.includes(lastResult)) {
    return {
      text: `its last run failed (result 0x${(lastResult >>> 0).toString(16)})`,
      fix: setup,
    };
  }
  if (lastRunAt === undefined || state === "Running" || !runLeftNothing(paths, lastRunAt)) {
    return null;
  }
  return {
    text: `Windows started it at ${lastRunDate(lastRunAt)} and the run left no record`,
    fix: setup,
  };
}

/**
 * Removes the task and keeps the person's no. A run that is working now goes on: it ends by
 * itself.
 */
export function removeSigninTask(paths: CliPaths, runner: Runner): "absent" | "removed" {
  const { registered } = signinTaskFacts(runner);
  if (registered) removeWindowsTask(runner, SIGNIN_TASK_NAME);
  rmSync(signinFiles(paths.stateDir).task, { force: true });
  writeAnswer(paths.stateDir, "no");
  return registered ? "removed" : "absent";
}

/**
 * Whether a task runs the kit's `signin run`, of this version or an older one: the mark of a task
 * the kit registered and then could not keep the definition of.
 */
function runsSigninRun(facts: TaskFacts): boolean {
  const run = `${LAUNCHER_CMD_NAME}" signin run`;
  return facts.action?.arguments.toLowerCase().endsWith(run.toLowerCase()) === true;
}

/**
 * `restore`'s part: the task the kit registered and every file signin kept, so that the next setup
 * asks again. A machine with no such folder runs nothing. The lines to print; `ok` false when the
 * task may still be there, and then the files stay.
 */
export function restoreSigninTask(
  paths: CliPaths,
  runner: Runner,
): { lines: string[]; ok: boolean } {
  const { folder, task, answer } = signinFiles(paths.stateDir);
  if (!existsSync(folder)) return { lines: [], ok: true };
  const lines: string[] = [];
  let there = "may still be there";
  try {
    const facts = signinTaskFacts(runner);
    if (facts.registered && (existsSync(task) || runsSigninRun(facts))) {
      there = "is still there";
      removeWindowsTask(runner, SIGNIN_TASK_NAME);
      lines.push(`- ${SIGNIN_TASK_NAME}: removed (the sign-in task)`);
    }
  } catch (error) {
    return {
      lines: [
        `! ${messageOf(error)}: the sign-in task ${there}. Fix: run restore again, or delete ${SIGNIN_TASK_NAME} in Task Scheduler`,
      ],
      ok: false,
    };
  }
  if (lines.length === 0 && existsSync(answer)) {
    lines.push(`- ${tildify(answer, paths.home)}: removed (your answer about sign-in)`);
  } else if (lines.length === 0 && readdirSync(folder).length > 0) {
    lines.push(`- ${tildify(folder, paths.home)}: removed (sign-in's records)`);
  }
  rmSync(folder, { recursive: true, force: true });
  return { lines, ok: true };
}
