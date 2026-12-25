/**
 * The router as a per-user Scheduled Task on Windows: what the router's task is (its
 * definition file is written beside the router copy) and the driver `installRouter` drives
 * (`./service.ts`). The task itself (the XML, the PowerShell commands, why a task) is
 * `src/machine/windows-task.ts`. It runs the router's copy with the absolute path of the bun
 * that ran setup, and `--no-env-file`, exactly as the unit does.
 *
 * What Windows does not have, so what this driver does not promise:
 *
 *   - **No socket activation.** On Linux systemd holds the port
 *     (`cc-smart-dev-kit-router.socket`), so a restart refuses no request. Here the router
 *     binds 127.0.0.1:<port> itself (the `gateway serve` way, `router.ts`), so a restart
 *     stops it and starts it again, and requests are refused for that moment (Claude Code
 *     retries them). `TASK_RESTART_WARNING` says so before the question.
 *   - **No drain on a stop.** `Stop-ScheduledTask` terminates the process, so the router's
 *     SIGTERM drain (`listen.ts`, `router.ts`) never runs here: an answer in flight is cut.
 *   - **No journal.** A task has no console, so the router's log goes nowhere. Watching it
 *     means stopping the task and running `cc-smart-dev-kit gateway serve` in a terminal;
 *     `logHint` says that, and the task's last result code is what `doctor` shows.
 *
 * On a crash Task Scheduler restarts it (`RestartOnFailure`, 3 times, a minute apart: the
 * nearest thing to systemd's `Restart=always`). The port sits in the description: the
 * router reads its port from `gateway.json`, so the definition would otherwise not change
 * when the port does, and setup would never restart the router on a moved port (on Linux
 * the socket unit changes there).
 */

import { COMMAND } from "../build-info";
import {
  actionMatches,
  checkTaskPath,
  currentAccount,
  parseTaskFacts,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  startWindowsTask,
  stopWindowsTask,
  type TaskAction,
  type TaskFacts,
  taskLabel,
  windowsTaskFacts,
  windowsTaskFactsFrom,
  windowsTaskQuery,
} from "../machine/windows-task";
import { waitWhileRouterAnswers } from "./health";
import {
  type RestartPlan,
  type RouterService,
  type Runner,
  type ServiceDefinition,
  type ServiceInput,
  type ServiceState,
  STOP_WAIT_MS,
  type StopResult,
} from "./service";

export { parseTaskFacts };

/** The Scheduled Task's name: what `Get-ScheduledTask` and Task Scheduler show. */
export const TASK_NAME = "cc-smart-dev-kit-router";

/** What every message calls it. */
export const TASK_LABEL = taskLabel(TASK_NAME);

/**
 * Said before the restart that stops a running router and starts it again, and before the
 * question. Never the Linux sentence: there the socket keeps the port open, so no request
 * is refused. Here it is.
 */
export const TASK_RESTART_WARNING = `the task ${TASK_NAME} is running. A restart stops it and starts it again, so new requests are refused for a moment (Claude Code retries them). Windows has no socket that holds the router's port across a restart, so this restart cannot promise what a Linux one does: that no request fails.`;

/** Every warning this driver says before the question. */
export const TASK_WARNINGS: readonly string[] = [TASK_RESTART_WARNING];

/** How long `activate` waits for a stopped router's port to close before the new one starts. */
export const TASK_STOP_WAIT_MS = 5_000;

/** The command that asks Windows for the task's facts: `taskFactsFrom` reads its answer. */
export function taskQueryCommand(): string[] {
  return windowsTaskQuery(TASK_NAME);
}

/**
 * The task's facts from the answer to `taskQueryCommand()`. A caller with an asynchronous
 * runner (the portal's pages) awaits the command and hands the answer here; `taskFacts` is
 * the synchronous one the service's own steps use.
 */
export function taskFactsFrom(result: { exitCode: number; output: string }): TaskFacts {
  return windowsTaskFactsFrom(TASK_NAME, result);
}

/** The task's state, its last result and its action, from Task Scheduler. */
export function taskFacts(runner: Runner): TaskFacts {
  return windowsTaskFacts(runner, TASK_NAME);
}

/** True when the task runs now. */
export function taskRunning(runner: Runner): boolean {
  return taskRunningFrom(taskFacts(runner));
}

/** The same answer from facts already read: the one word Task Scheduler uses for a live task. */
function taskRunningFrom(facts: TaskFacts): boolean {
  return facts.state === "Running";
}

/** The Windows account the task runs as (`MACHINE\user`), from the environment Windows sets. */
export function windowsAccount(env: Record<string, string | undefined>): null | string {
  const domain = env.USERDOMAIN?.trim();
  const name = env.USERNAME?.trim();
  if (!name) return null;
  return domain ? `${domain}\\${name}` : name;
}

export interface TaskDefinitionInput {
  /** The account the task runs as: `MACHINE\user`. */
  account: string;
  bunPath: string;
  copyPath: string;
  home: string;
  /** The port the router serves on: the definition names it, so a moved port registers again. */
  port: number;
}

/** The router's task definition: what `renderTaskXml` writes for it. */
export function renderTask(options: TaskDefinitionInput): string {
  checkTaskPath(options.copyPath);
  return renderTaskXml({
    account: options.account,
    action: taskAction(options),
    comment: [
      `${TASK_NAME}: the local CC gateway for Claude Code (127.0.0.1 only).`,
      `Written by \`${COMMAND} gateway setup\`; it is registered as a Scheduled Task with`,
      "`Register-ScheduledTask -Xml`. The next setup overwrites it; edits here are lost.",
    ],
    description: `Local CC gateway for Claude Code (127.0.0.1:${options.port} only). Written by \`${COMMAND} gateway setup\`.`,
    priority: 7,
    restartOnFailure: { count: 3, intervalMinutes: 1 },
    triggers: [{ kind: "logon" }],
  });
}

/** What the definition runs: the program, its arguments and its folder. */
export function taskAction(input: { bunPath: string; copyPath: string; home: string }): TaskAction {
  return {
    arguments: `--no-env-file "${input.copyPath}"`,
    execute: input.bunPath,
    workingDirectory: input.home,
  };
}

/** True when the registered task runs this copy of the router, whatever else it holds. */
export function taskRunsCopy(facts: TaskFacts, copyPath: string): boolean {
  const action = facts.action;
  if (action === null) return false;
  return action.arguments.toLowerCase().includes(copyPath.trim().toLowerCase());
}

/**
 * The Windows router service: a per-user Scheduled Task that runs the router copy at logon.
 * `taskPath` is where its definition lives (`paths.routerTaskFile`).
 */
export function scheduledTaskService(options: {
  taskPath: string;
  /** Used only to ask Windows which account this is when the environment has no answer. */
  runner: Runner;
  /** The account the task runs as (`MACHINE\user`); Windows' own answer when it is null. */
  account: null | string;
}): RouterService {
  const { taskPath } = options;
  let account: null | string = options.account?.trim() || null;
  /**
   * The account the task runs as. `process.env` carries it on every Windows machine; when
   * it does not, Windows itself is asked once, and the answer is kept.
   */
  const accountNow = (): string => {
    account ??= currentAccount(options.runner);
    return account;
  };
  const logHint = `stop ${TASK_LABEL} (\`Stop-ScheduledTask -TaskName ${TASK_NAME}\`) and run \`${COMMAND} gateway serve\` in a terminal: a task has no console, so the router's log goes nowhere else`;
  const definition = (input: ServiceInput): ServiceDefinition => ({
    id: "task",
    path: taskPath,
    text: renderTask({
      account: accountNow(),
      bunPath: input.bunPath,
      copyPath: input.copyPath,
      home: input.home,
      port: input.port,
    }),
    what: "task",
  });

  return {
    async activate(runner, input, plan: RestartPlan): Promise<void> {
      if (plan.running) {
        input.say(`restarting ${TASK_LABEL} (new requests are refused until it answers)`);
        stopWindowsTask(runner, TASK_NAME);
        // A stop terminates the router at once, so its port is free within milliseconds;
        // wait for it to be really free, or the new router cannot bind it.
        const waited = await waitWhileRouterAnswers(input.port, input.probe, TASK_STOP_WAIT_MS);
        if (waited.state === "held") {
          throw new Error(
            `${TASK_LABEL} was stopped, but 127.0.0.1:${input.port} still answers after ${TASK_STOP_WAIT_MS / 1000} s, so the new router cannot bind it. Nothing was started. Stop what holds that port, then run: ${COMMAND} gateway setup`,
          );
        }
        if (waited.state === "other") {
          input.say(
            `port ${input.port} answers, but not as this router (${waited.detail}); starting ${TASK_LABEL} all the same`,
          );
        }
      }
      startWindowsTask(runner, TASK_NAME);
    },
    afterWrite(runner): void {
      registerWindowsTask(runner, TASK_NAME, taskPath);
    },
    current(runner, input): boolean {
      const facts = taskFacts(runner);
      return facts.registered && actionMatches(facts, taskAction(input));
    },
    definitions(input): ServiceDefinition[] {
      return [definition(input)];
    },
    ensureRunning(runner): void {
      // Nothing changed: start it if it is stopped; leave a running router alone.
      if (!taskRunning(runner)) startWindowsTask(runner, TASK_NAME);
    },
    forget(): void {
      // `stop` unregisters the task: nothing of Task Scheduler's is left behind.
    },
    listenerUp(runner): boolean {
      // The router itself holds its port here (there is no socket unit), so "the service
      // holds the port" and "the router runs" are the same question.
      return taskRunning(runner);
    },
    logHint,
    name: TASK_LABEL,
    noAnswer(runner, port, waitedMs): string {
      const facts = taskFacts(runner);
      const last = facts.lastResult === null ? "" : `, last run result ${facts.lastResult}`;
      return `the router did not answer on 127.0.0.1:${port} within ${waitedMs / 1000} s of the task's start (${TASK_LABEL} is ${facts.state}${last}). See why: ${logHint}. Then run: ${COMMAND} gateway setup again.`;
    },
    plan(listenerUp, running, outcomes): RestartPlan {
      // Every restart here stops the router and starts it again, so it refuses requests
      // for that moment, whatever changed. On Linux `rebind` is true only for the ways
      // that (re)open the socket.
      return { listenerUp, outcomes, rebind: true, running };
    },
    restartWarning(): string {
      return TASK_RESTART_WARNING;
    },
    running(runner): boolean {
      return taskRunning(runner);
    },
    async stop(runner, port, probe): Promise<StopResult> {
      const before = taskFacts(runner);
      if (!before.registered) return { kind: "not-running", state: "not registered" };
      // The task must not start the router at logon again after a restore: stop it, remove it.
      if (before.state === "Running") stopWindowsTask(runner, TASK_NAME);
      removeWindowsTask(runner, TASK_NAME);
      if (port === null) return { kind: "no-port" };
      if (before.state !== "Running") return { kind: "not-running", state: before.state };
      const result = await waitWhileRouterAnswers(port, probe, STOP_WAIT_MS);
      if (result.state === "free") return { kind: "closed" };
      if (result.state === "other") return { detail: result.detail, kind: "other" };
      throw new Error(
        `${TASK_LABEL} was removed, but 127.0.0.1:${port} still takes connections after ${STOP_WAIT_MS / 1000} s. Nothing else was restored. Stop what holds that port, then run ${COMMAND} restore again.`,
      );
    },
    state(runner): string {
      return taskFacts(runner).state;
    },
    async stateAsync(runner): Promise<ServiceState> {
      const facts = taskFactsFrom(await runner(taskQueryCommand()));
      return { running: taskRunningFrom(facts), state: facts.state };
    },
    started: `registered and (re)started ${TASK_LABEL}`,
    warnings: TASK_WARNINGS,
  };
}
