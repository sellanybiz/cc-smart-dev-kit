/**
 * The router as a per-user Scheduled Task on Windows: what the router's task is (its
 * definition file is written beside the router copy) and the driver `installRouter` drives
 * (`./service.ts`). The task itself (the XML, the PowerShell commands, why a task) is
 * `src/machine/windows-task.ts`. It runs the router's copy with the absolute path of the bun
 * that ran setup, and `--no-env-file`, exactly as the unit does, with no window
 * (`conhost.exe --headless`).
 *
 * What Windows does not have, so what this driver does not promise:
 *
 *   - **No socket activation.** On Linux systemd holds the port
 *     (`cc-smart-dev-kit-router.socket`), so a restart refuses no request. Here the router
 *     binds 127.0.0.1:<port> itself (the `gateway serve` way, `router.ts`), so a restart
 *     stops it and starts it again, and requests are refused for that moment (Claude Code
 *     retries them). `TASK_RESTART_WARNING` says so before the question.
 *   - **No drain on a stop.** `Stop-ScheduledTask` ends `conhost` only, so this driver then
 *     ends the router itself: its own program, by its command line and start time, never
 *     whatever else holds the port. The router's SIGTERM drain (`listen.ts`, `router.ts`)
 *     never runs here: an answer in flight is cut.
 *   - **No journal.** A task has no console, so the router's log goes nowhere. Watching it
 *     means switching the task off and running `cc-smart-dev-kit gateway serve` in a
 *     terminal; `logHint` says that.
 *
 * A second trigger starts the task every minute, so a router that ended comes back: the
 * nearest thing to systemd's `Restart=always` (Task Scheduler's own restart rule did not
 * restart it). A task that runs ignores that start, and a task the person switched off is
 * never started; only `gateway setup` switches it on. A minute's start while another program
 * holds the port ends with the router's own message.
 *
 * The port sits in the description: the router reads its port from `gateway.json`, so the
 * definition would otherwise not change when the port does, and setup would never restart
 * the router on a moved port (on Linux the socket unit changes there).
 */

import { existsSync } from "node:fs";
import { COMMAND } from "../build-info";
import { startTicks } from "../machine/windows-process";
import {
  actionMatches,
  checkTaskPath,
  currentAccount,
  enableWindowsTask,
  endTaskProgram,
  headlessAction,
  headlessProgram,
  parseTaskFacts,
  portHolderFrom,
  portHolderQuery,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  startWindowsTask,
  stopWindowsTask,
  switchedOff,
  systemRootOf,
  type TaskAction,
  type TaskFacts,
  type TaskProgram,
  taskLabel,
  taskProgramProcesses,
  taskProgramProcessesFrom,
  taskProgramQuery,
  whileTaskIsOff,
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

/** True when the task runs: the one word Task Scheduler uses for a live task. */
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
  /** `%SystemRoot%`; this process's own when left out. */
  systemRoot?: string;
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
    restartOnFailure: null,
    triggers: [{ kind: "logon" }, { kind: "every-minute" }],
  });
}

/** How the router's arguments start: what tells its program from another one. */
const ROUTER_FLAG = "--no-env-file ";

/** The router itself, as its own process shows it. */
function routerProgram(bunPath: string, copyPath: string): TaskProgram {
  return { execute: bunPath, arguments: `${ROUTER_FLAG}"${copyPath}"` };
}

/** What the definition runs: the router with no window, in the home folder. */
export function taskAction(input: {
  bunPath: string;
  copyPath: string;
  home: string;
  systemRoot?: string;
}): TaskAction {
  return headlessAction(
    { ...routerProgram(input.bunPath, input.copyPath), workingDirectory: input.home },
    input.systemRoot ?? systemRootOf(process.env),
  );
}

/**
 * The router the registered task runs, behind `conhost` or not (a task of an earlier version);
 * `null` with no task, and for a task that runs anything else.
 */
function registeredRouter(facts: TaskFacts): TaskProgram | null {
  if (facts.action === null) return null;
  const program = headlessProgram(facts.action) ?? facts.action;
  return program.arguments.startsWith(ROUTER_FLAG) ? program : null;
}

/** What is said of a process that looked like the router and could not be ended as it. */
function leftWords(pids: readonly number[]): string {
  return `process ${pids.join(", ")} could not be proved to be the router, or could not be ended, and was left running`;
}

/** True when the registered task runs this copy of the router, whatever else it holds. */
export function taskRunsCopy(facts: TaskFacts, copyPath: string): boolean {
  const action = facts.action;
  if (action === null) return false;
  return action.arguments.toLowerCase().includes(copyPath.trim().toLowerCase());
}

/**
 * The Windows router service: a per-user Scheduled Task that runs the router copy at logon.
 * `taskPath` is where its definition lives (`paths.routerTaskFile`). It runs while the task
 * runs or the router's own process does: a task stopped by hand leaves that process behind,
 * and so does one removed by hand, whose router is then found by `copyPath`.
 */
export function scheduledTaskService(options: {
  taskPath: string;
  /** The router copy the task runs (`paths.routerCopy`). */
  copyPath: string;
  /** Used only to ask Windows which account this is when the environment has no answer. */
  runner: Runner;
  /** The account the task runs as (`MACHINE\user`); Windows' own answer when it is null. */
  account: null | string;
  /** A process's start time; a test passes a fake. */
  startTicks?: ((pid: number) => string | null) | undefined;
  /** Where `stop` says what it left running: the terminal in use. */
  say?: (line: string) => void;
}): RouterService {
  const { taskPath } = options;
  const ticksOf = options.startTicks ?? startTicks;
  const say = options.say ?? ((line: string) => console.log(line));
  let account: null | string = options.account?.trim() || null;
  /**
   * The account the task runs as. `process.env` carries it on every Windows machine; when
   * it does not, Windows itself is asked once, and the answer is kept.
   */
  const accountNow = (): string => {
    account ??= currentAccount(options.runner);
    return account;
  };
  const logHint = `switch off ${TASK_LABEL} (\`Disable-ScheduledTask -TaskName ${TASK_NAME}\`), end the router's own process if it still runs (\`Stop-Process -Id <pid>\`, with the pid that holds the router's port), and run \`${COMMAND} gateway serve\` in a terminal: a task has no console, so the router's log goes nowhere else (\`gateway setup\` switches the task on again)`;
  /**
   * The router's program: what the task holds. With no task but its definition still here, a
   * task was removed by hand, and its router may run on.
   */
  const routerOf = (facts: TaskFacts): TaskProgram | null => {
    if (facts.registered) return registeredRouter(facts);
    return existsSync(taskPath) ? routerProgram(process.execPath, options.copyPath) : null;
  };
  /** Set when the task was found switched off: registering it again switches it on. */
  let foundOff = false;
  const look = (runner: Runner): TaskFacts => {
    const facts = taskFacts(runner);
    foundOff ||= switchedOff(facts);
    return facts;
  };
  const runsWith = (runner: Runner, facts: TaskFacts): boolean => {
    if (taskRunningFrom(facts)) return true;
    const router = routerOf(facts);
    return router !== null && taskProgramProcesses(runner, router).length > 0;
  };
  const runningNow = (runner: Runner): boolean => runsWith(runner, look(runner));
  const switchedOn = `~ ${TASK_LABEL}: was switched off; it is on again`;
  /** ` (held by …)`, or nothing when Windows names no program there. */
  const heldBy = (runner: Runner, port: number): string => {
    const holder = portHolderFrom(runner(portHolderQuery(port)));
    return holder === null ? "" : ` (held by ${holder})`;
  };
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
      }
      /** Ends the old router and waits for its port; why the new one cannot start, or null. */
      const free = async (): Promise<null | string> => {
        // Also a router that a task removed by hand left behind.
        const router = routerProgram(input.bunPath, input.copyPath);
        const { ended, left } = endTaskProgram(runner, router, ticksOf);
        if (left.length > 0) input.say(`! ${leftWords(left)}`);
        if (!plan.running && ended.length === 0) return null;
        // The port of an ended process is free within milliseconds; wait for it to be
        // really free, or the new router cannot bind it.
        const waited = await waitWhileRouterAnswers(input.port, input.probe, TASK_STOP_WAIT_MS);
        if (waited.state === "held") {
          return `${TASK_LABEL} was stopped, but 127.0.0.1:${input.port} still answers after ${TASK_STOP_WAIT_MS / 1000} s${heldBy(runner, input.port)}, so the new router cannot bind it. Nothing was started. Stop what holds that port, then run: ${COMMAND} gateway setup`;
        }
        if (waited.state === "other") {
          input.say(
            `port ${input.port} answers, but not as this router (${waited.detail}); starting ${TASK_LABEL} all the same`,
          );
        }
        return null;
      };
      const failure = await whileTaskIsOff(runner, TASK_NAME, {
        free,
        start: () => startWindowsTask(runner, TASK_NAME),
        startAfterFailure: false,
        stop: plan.running,
        switchOff: plan.running,
        work: () => null,
      });
      if (failure !== null) throw new Error(failure);
    },
    afterWrite(runner, input): void {
      registerWindowsTask(runner, TASK_NAME, taskPath);
      if (foundOff) input.say(switchedOn);
    },
    current(runner, input): boolean {
      const facts = look(runner);
      return facts.registered && actionMatches(facts, taskAction(input));
    },
    definitions(input): ServiceDefinition[] {
      return [definition(input)];
    },
    ensureRunning(runner): void {
      // Nothing changed: switch it on if it is off (only `gateway setup` does), start it if it
      // is stopped, and leave a running router alone.
      const facts = taskFacts(runner);
      if (switchedOff(facts)) {
        enableWindowsTask(runner, TASK_NAME);
        say(switchedOn);
      }
      if (!runsWith(runner, facts)) startWindowsTask(runner, TASK_NAME);
    },
    forget(): void {
      // `stop` unregisters the task: nothing of Task Scheduler's is left behind.
    },
    listenerUp(runner): boolean {
      // The router itself holds its port here (there is no socket unit), so "the service
      // holds the port" and "the router runs" are the same question.
      return runningNow(runner);
    },
    logHint,
    name: TASK_LABEL,
    noAnswer(runner, port, waitedMs): string {
      // No last result: `conhost` ends with 0 whatever the router did.
      const { state } = taskFacts(runner);
      return `the router did not answer on 127.0.0.1:${port} within ${waitedMs / 1000} s of the task's start (${TASK_LABEL} is ${state})${heldBy(runner, port)}. See why: ${logHint}. Then run: ${COMMAND} gateway setup again.`;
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
      return runningNow(runner);
    },
    async stop(runner, port, probe): Promise<StopResult> {
      const before = taskFacts(runner);
      // The task must not start the router again after a restore: stop it, remove it.
      const wasRunning = taskRunningFrom(before);
      if (wasRunning) stopWindowsTask(runner, TASK_NAME);
      if (before.registered) removeWindowsTask(runner, TASK_NAME);
      const router = routerOf(before);
      const { ended, left } =
        router === null ? { ended: [], left: [] } : endTaskProgram(runner, router, ticksOf);
      if (left.length > 0) say(`! ${leftWords(left)}`);
      if (!before.registered && ended.length === 0 && left.length === 0) {
        return { kind: "not-running", noTask: true, state: "not registered" };
      }
      /** The task was gone, and the router it left is ended. */
      const onlyRouter = !before.registered && left.length === 0 ? { noTask: true as const } : {};
      if (port === null) return { kind: "no-port", ...onlyRouter };
      if (!wasRunning && ended.length === 0 && left.length === 0) {
        return { kind: "not-running", state: before.state };
      }
      const result = await waitWhileRouterAnswers(port, probe, STOP_WAIT_MS);
      if (result.state === "free") return { kind: "closed", ...onlyRouter };
      if (result.state === "other") return { detail: result.detail, kind: "other" };
      throw new Error(
        `${TASK_LABEL} was removed, but 127.0.0.1:${port} still takes connections after ${STOP_WAIT_MS / 1000} s${heldBy(runner, port)}. Nothing else was restored. Stop what holds that port, then run ${COMMAND} restore again.`,
      );
    },
    state(runner): string {
      return taskFacts(runner).state;
    },
    async stateAsync(runner): Promise<ServiceState> {
      const facts = taskFactsFrom(await runner(taskQueryCommand()));
      const { state } = facts;
      if (taskRunningFrom(facts)) return { running: true, state };
      // A task stopped by hand leaves its router running. With no task, none is looked for:
      // there is no service then, which the caller says.
      const router = registeredRouter(facts);
      if (router === null) return { running: false, state };
      const listed = await runner(taskProgramQuery(router));
      return { running: taskProgramProcessesFrom(router, listed).length > 0, state };
    },
    started: `registered and (re)started ${TASK_LABEL}`,
    warnings: TASK_WARNINGS,
  };
}
