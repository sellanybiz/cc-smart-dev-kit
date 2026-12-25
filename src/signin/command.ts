/**
 * `cc-smart-dev-kit signin on | off | status | run | skip`: the Windows sign-in task, and the
 * run it starts.
 */
import { COMMAND } from "../build-info/names";
import { usageError } from "../cli/help";
import type { CliPaths } from "../cli/paths";
import { createOut, dryRunEnding, type Out } from "../cli/ui/out";
import { currentTerminal } from "../cli/ui/terminal";
import { messageOf } from "../error-message";
import { loopbackFetch } from "../gateway/health";
import type { Runner } from "../gateway/service";
import { hcRunnerWith } from "../herdr/hc";
import { startDetached } from "../hooks/detached";
import { actionMatches, currentAccount } from "../machine/windows-task";
import { type RunDeps, signinRun } from "./run";
import { askToSkip, readLastRun, skipAsked } from "./state";
import {
  registerSigninTask,
  removeSigninTask,
  SIGNIN_TASK_NAME,
  signinTaskAction,
  signinTaskFacts,
  systemRootOf,
} from "./task";

export interface SigninDeps {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  /** `MACHINE\user` from the environment; null: Windows is asked. */
  account: string | null;
  /** Runs PowerShell, for the task. */
  runner: Runner;
  run: RunDeps;
  out?: Out;
}

/** What `run` reaches on this machine. */
export function realRunDeps(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): RunDeps {
  return {
    env,
    platform,
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
    which: (name) => Bun.which(name),
    start: (argv, options) => {
      let problem: string | null = null;
      startDetached(platform, argv, {
        ...options,
        onError: (message) => {
          problem = message;
        },
      });
      return problem;
    },
    hc: hcRunnerWith,
    fetch: loopbackFetch,
  };
}

/** What the task's definition needs of the person who turns it on. */
function accountOf(paths: CliPaths, deps: SigninDeps) {
  return {
    account: deps.account ?? currentAccount(deps.runner),
    home: paths.home,
    systemRoot: systemRootOf(deps.env),
  };
}

/** Whether the task is there and runs what this version writes, then what the last run said. */
function status(paths: CliPaths, deps: SigninDeps, out: Out): number {
  let code = 0;
  try {
    const facts = signinTaskFacts(deps.runner);
    if (!facts.registered) {
      out.line("info", `Signin is off. Turn it on with: ${COMMAND} signin on`);
    } else {
      out.line("ok", `Signin is on: task ${SIGNIN_TASK_NAME}, ${facts.state}.`);
      const wanted = signinTaskAction({
        binDir: paths.binDir,
        home: paths.home,
        systemRoot: systemRootOf(deps.env),
      });
      if (!actionMatches(facts, wanted)) {
        out.line("warn", "The task does not run what this version writes.", {
          fix: `${COMMAND} signin on`,
        });
      }
    }
  } catch (error) {
    out.line("fail", messageOf(error), { fix: `${COMMAND} signin status` });
    code = 1;
  }
  if (skipAsked(paths.stateDir)) out.line("info", "The next run is passed over.");
  const last = readLastRun(paths.stateDir);
  if (last === null) out.line("info", "No sign-in run yet.");
  else if (last === "damaged") out.line("warn", "The record of the last run is damaged.");
  else {
    out.blank();
    out.say(`Last run, ${new Date(last.at).toLocaleString("en-GB")}:`);
    for (const line of last.lines) out.line(line.mark, line.text);
  }
  return code;
}

/** `signin`; the exit code: 0 done, 1 it could not be done, 2 a wrong command. */
export async function runSignin(
  paths: CliPaths,
  args: readonly string[],
  deps: SigninDeps,
): Promise<number> {
  const [verb, ...rest] = args;
  const dryRun = verb === "run" && rest.length === 1 && rest[0] === "--dry-run";
  const known = ["on", "off", "status", "skip", "run"];
  if (verb === undefined || !known.includes(verb) || (rest.length > 0 && !dryRun)) {
    console.error(usageError(`Usage: ${COMMAND} signin on | off | status | skip | run`, "signin"));
    return 2;
  }
  const out = deps.out ?? createOut(currentTerminal(deps.env, deps.platform));
  if (deps.platform !== "win32") {
    out.line("info", "Signin is for Windows only. On this system it does nothing.");
    return 1;
  }
  if (verb === "status") return status(paths, deps, out);
  if (verb === "run") {
    const ok = await signinRun(paths, deps.run, {
      dryRun,
      say: (line) => out.line(line.mark, line.text),
    });
    if (dryRun) out.say(dryRunEnding(["written", "run"]));
    return ok ? 0 : 1;
  }
  try {
    if (verb === "skip") {
      askToSkip(paths.stateDir);
      out.line("ok", "The next run is passed over: at your next sign-in nothing is brought back.");
    } else if (verb === "on") {
      registerSigninTask(paths, deps.runner, accountOf(paths, deps));
      out.line(
        "ok",
        `Signin is on: your sessions come back at your next sign-in. Turn it off with: ${COMMAND} signin off`,
      );
    } else {
      const done = removeSigninTask(paths, deps.runner);
      out.line("ok", done === "removed" ? "Signin is off." : "Signin was already off.");
    }
    return 0;
  } catch (error) {
    out.line("fail", messageOf(error), { fix: `${COMMAND} signin ${verb}` });
    return 1;
  }
}
