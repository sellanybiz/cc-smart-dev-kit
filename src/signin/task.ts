/**
 * The Windows sign-in task, `cc-smart-dev-kit-signin`: at this person's logon, with their own
 * rights, it runs `signin run` with no window. It runs the launcher, so a plugin update never
 * leaves it pointing at an old version's folder.
 *
 * `conhost.exe --headless` shows no window. Priority 5 is normal: every session the run opens
 * inherits it. No restart rule: Task Scheduler never restarts a program that exits with an error,
 * and a second run would open sessions again.
 */
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { win32 } from "node:path";
import { COMMAND } from "../build-info/names";
import { type CliPaths, tildify } from "../cli/paths";
import { messageOf } from "../error-message";
import type { Runner } from "../gateway/service";
import {
  checkTaskPath,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  type TaskAction,
  type TaskFacts,
  windowsTaskFacts,
} from "../machine/windows-task";
import { LAUNCHER_CMD_NAME } from "../setup/launcher-cmd";
import { atomicWrite } from "../setup/write";
import { signinFiles, writeAnswer } from "./state";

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

/** The definition the kit last wrote, or null when it wrote none. */
export function registeredSigninTask(stateDir: string): string | null {
  try {
    return readFileSync(signinFiles(stateDir).task, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Writes the definition and registers it, then keeps the person's yes. The kept file is replaced
 * only once Task Scheduler took the new one, so it always holds what is registered.
 */
export function registerSigninTask(paths: CliPaths, runner: Runner, who: SigninAccount): void {
  const file = signinFiles(paths.stateDir).task;
  const next = `${file}.new`;
  atomicWrite(next, signinTaskXml(paths, who), 0o600);
  try {
    registerWindowsTask(runner, SIGNIN_TASK_NAME, next);
    renameSync(next, file);
  } finally {
    rmSync(next, { force: true });
  }
  writeAnswer(paths.stateDir, "yes");
}

export function signinTaskFacts(runner: Runner): TaskFacts {
  return windowsTaskFacts(runner, SIGNIN_TASK_NAME);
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
 * `restore`'s part: the task the kit registered, and the kept answer, so that the next setup
 * asks again. A machine with neither runs nothing. The lines to print; `ok` false when the task
 * is still there.
 */
export function restoreSigninTask(
  paths: CliPaths,
  runner: Runner,
): { lines: string[]; ok: boolean } {
  const { task, answer } = signinFiles(paths.stateDir);
  const lines: string[] = [];
  if (existsSync(task)) {
    try {
      removeSigninTask(paths, runner);
    } catch (error) {
      return {
        lines: [
          `! ${messageOf(error)}: the sign-in task is still there. Fix: run restore again, or delete ${SIGNIN_TASK_NAME} in Task Scheduler`,
        ],
        ok: false,
      };
    }
    lines.push(`- ${SIGNIN_TASK_NAME}: removed (the sign-in task)`);
  } else if (existsSync(answer)) {
    lines.push(`- ${tildify(answer, paths.home)}: removed (your answer about sign-in)`);
  }
  rmSync(answer, { force: true });
  return { lines, ok: true };
}
