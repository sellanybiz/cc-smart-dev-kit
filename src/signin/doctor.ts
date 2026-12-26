/**
 * `doctor`'s line for the sign-in task, on Windows: whether it is on, whether it runs what this
 * version writes, and what the last run said.
 */
import { COMMAND } from "../build-info/names";
import { type Check, notChecked } from "../cli/check";
import type { CliPaths } from "../cli/paths";
import type { Runner } from "../gateway/service";
import { lastRunDate, readAnswer, readLastRun } from "./state";
import { signinTaskFacts, taskProblem } from "./task";

export interface SigninDoctorDeps {
  platform: NodeJS.Platform;
  /** Runs PowerShell, for the task. */
  runner: Runner;
}

export function signinChecks(
  paths: CliPaths,
  env: Record<string, string | undefined>,
  deps: SigninDoctorDeps,
): Check[] {
  if (deps.platform !== "win32") return [];
  try {
    const on = `${COMMAND} signin on`;
    const facts = signinTaskFacts(deps.runner);
    if (!facts.registered) {
      const off = "Sign-in: off, so your sessions do not come back by themselves.";
      return readAnswer(paths.stateDir) === "yes"
        ? [{ ok: true, warn: true, text: `${off} It was on, and its task is gone.`, fix: on }]
        : [{ ok: true, info: true, text: off, fix: on }];
    }
    const problem = taskProblem(paths, env, facts);
    if (problem !== null) {
      return [
        { ok: true, warn: true, text: `Sign-in: on, but ${problem.text}.`, fix: problem.fix },
      ];
    }
    const last = readLastRun(paths.stateDir);
    if (last === null) return [{ ok: true, text: "Sign-in: on. It has not run yet." }];
    const see = `${COMMAND} signin status`;
    if (last === "damaged") {
      return [
        { ok: true, warn: true, text: "Sign-in: on. The last run's record is damaged.", fix: see },
      ];
    }
    const date = lastRunDate(last.at);
    const warnings = last.lines.filter((line) => line.mark === "warn").length;
    return warnings === 0
      ? [{ ok: true, text: `Sign-in: on. Last run ${date}.` }]
      : [
          {
            ok: true,
            warn: true,
            text: `Sign-in: on. The last run, ${date}, left ${String(warnings)} thing(s) to read.`,
            fix: see,
          },
        ];
  } catch (error) {
    return [notChecked("Sign-in", error)];
  }
}
