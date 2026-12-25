/**
 * `setup`'s part for the sign-in task: one question on Windows, asked once, with yes as the
 * default. The answer is kept. After a yes, a later setup writes the task again only when this
 * version writes another definition.
 */
import { COMMAND } from "../build-info/names";
import type { CliPaths } from "../cli/paths";
import type { Runner } from "../gateway/service";
import { currentAccount } from "../machine/windows-task";
import { readAnswer, signinFiles, textOf } from "./state";
import { registerSigninTask, SIGNIN_TASK_NAME, signinTaskXml, systemRootOf } from "./task";

export interface SetupSignin {
  /** Runs PowerShell, for the task. */
  runner: Runner;
  /** `MACHINE\user` from the environment; null: Windows is asked. */
  account: string | null;
  /** Asks, with yes as the default; null with no terminal. */
  confirm: ((question: string) => boolean) | null;
}

/**
 * What this setup does about the task: `ask` first, `register` it, say that it was not asked
 * (`no-terminal`), or nothing.
 */
export type SigninPlan = "ask" | "none" | "no-terminal" | "register";

export const SIGNIN_DISCLOSURE = `Sign-in: after a restart, your Claude sessions and Herdr's sessions can come back by themselves, and a cut-off turn goes on. Turn it off at any time with: ${COMMAND} signin off`;
export const SIGNIN_QUESTION = "Bring your sessions back when you sign in to Windows?";

function who(paths: CliPaths, signin: SetupSignin, env: Record<string, string | undefined>) {
  return {
    account: signin.account ?? currentAccount(signin.runner),
    home: paths.home,
    systemRoot: systemRootOf(env),
  };
}

/** Reads the kept answer and the kept definition; runs nothing. */
export function planSigninStep(
  paths: CliPaths,
  signin: SetupSignin,
  env: Record<string, string | undefined>,
  yes: boolean,
): SigninPlan {
  const answer = readAnswer(paths.stateDir);
  if (answer === "no") return "none";
  if (answer === null) {
    if (yes) return "register";
    return signin.confirm === null ? "no-terminal" : "ask";
  }
  if (signin.account === null) return "register";
  const wanted = signinTaskXml(paths, who(paths, signin, env));
  // The kept file is what was registered last (`registerSigninTask`).
  return textOf(signinFiles(paths.stateDir).task) === wanted ? "none" : "register";
}

/** Registers the task and keeps the yes; the line that says so. */
export function applySigninStep(
  paths: CliPaths,
  signin: SetupSignin,
  env: Record<string, string | undefined>,
): string {
  registerSigninTask(paths, signin.runner, who(paths, signin, env));
  return `task ${SIGNIN_TASK_NAME}: your sessions come back at your next sign-in`;
}
