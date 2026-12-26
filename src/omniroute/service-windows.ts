/**
 * OmniRoute as a per-user Scheduled Task on Windows: what the task is, how it is made and
 * removed, and how `omniroute status`, `update` and `rollback` stop and start it. The task itself
 * (the XML, the PowerShell commands, why a task) is `src/machine/windows-task.ts`. It runs
 * `omniroute serve` with Node, with no window (`conhost.exe --headless`), at sign-in, and a
 * second trigger starts it again within a minute when it ended.
 *
 * `omniroute serve` is a supervisor: a second Node process it starts is the server that holds the
 * port. So a stop ends the supervisor first (or it would start the server again) and then what it
 * started, each proved by its parent and its start time.
 *
 * Only the kit's own task's program is ever ended. Its command line carries a Node option nobody
 * types by hand, so an OmniRoute the person starts their own way is told apart and left alone.
 *
 * Task Scheduler and PowerShell are Windows: the callers call these only there.
 */

import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMAND } from "../build-info/names";
import type { Check } from "../cli/check";
import type { CliPaths } from "../cli/paths";
import { messageOf } from "../gateway/config";
import type { Runner } from "../gateway/service";
import { windowsAccount } from "../gateway/service-windows";
import {
  actionMatches,
  checkTaskPath,
  comparableLine,
  descendantsOf,
  disableWindowsTask,
  enableWindowsTask,
  endProvedProcesses,
  headlessAction,
  headlessProgram,
  type ProcessRow,
  type ProgramProcess,
  portHolderFrom,
  portHolderQuery,
  processTable,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  startWindowsTask,
  stopWindowsTask,
  type TaskAction,
  type TaskFacts,
  type TaskProgram,
  taskLabel,
  taskProgramProcesses,
  windowsTaskFacts,
} from "../machine/windows-task";
import { writeManagedFile } from "../setup/write";
import { signinAccount } from "../signin/task";
import { configuredBackend, findOmniroute, localPort, NAME } from "./install";

/** The Scheduled Task's name: what `Get-ScheduledTask` and Task Scheduler show. */
export const OMNIROUTE_TASK_NAME = `${COMMAND}-omniroute`;

/** What every message calls it. */
export const OMNIROUTE_TASK_LABEL = taskLabel(OMNIROUTE_TASK_NAME);

/** The command that makes the task, and switches on one that was switched off. */
const OMNIROUTE_TASK_SETUP = `${COMMAND} gateway setup`;

/** A Node option only the kit writes: what tells the task's OmniRoute from a person's own. */
const KIT_FLAG = `--title=${OMNIROUTE_TASK_NAME}`;

/** How long a stop waits for the port of an ended OmniRoute to close. */
const OMNIROUTE_STOP_WAIT_MS = 10_000;
const PORT_POLL_MS = 250;

/** What this module needs from outside; `OmnirouteContext` holds all of it. */
export interface WindowsOmniroute {
  paths: CliPaths;
  env: Record<string, string | undefined>;
  runner: Runner;
  which: (command: string) => null | string;
  say: (line: string) => void;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** A process's start time; a test passes a fake. */
  startTicks?: ((pid: number) => string | null) | undefined;
  /** As `findOmniroute`'s. */
  systemFolders?: readonly string[] | undefined;
}

/** What `gateway setup` needs of this machine to make the task, beyond what its command has. */
export type OmnirouteMachine = Pick<
  WindowsOmniroute,
  "env" | "startTicks" | "systemFolders" | "which"
>;

/** Where the task's definition is written: beside the router's. */
export function omnirouteTaskFile(paths: CliPaths): string {
  return join(dirname(paths.routerTaskFile), "omniroute-task.xml");
}

/** The program the task runs: the install's own entry file, with Node. */
export function omnirouteProgram(node: string, folder: string): TaskProgram {
  const script = join(folder, "bin", "omniroute.mjs");
  checkTaskPath(script);
  // `--no-tray`: with a saved tray preference, `serve` starts a detached copy and ends itself.
  return { execute: node, arguments: `${KIT_FLAG} "${script}" serve --no-open --no-tray` };
}

/** The task's definition: what `renderTaskXml` writes for it. */
export function renderOmnirouteTask(account: string, action: TaskAction): string {
  return renderTaskXml({
    account,
    action,
    comment: [
      `${OMNIROUTE_TASK_NAME}: ${NAME}, which the local gateway's affordable slots answer from.`,
      `Written by \`${OMNIROUTE_TASK_SETUP}\`; it is registered as a Scheduled Task with`,
      "`Register-ScheduledTask -Xml`. The next setup overwrites it; edits here are lost.",
    ],
    description: `${NAME} for Claude Code's local gateway. Written by \`${OMNIROUTE_TASK_SETUP}\`.`,
    priority: 7,
    restartOnFailure: null,
    triggers: [{ kind: "logon" }, { kind: "every-minute" }],
  });
}

/** The kit's program in the registered task; null with no task, or one that runs something else. */
function kitProgram(task: TaskFacts): TaskProgram | null {
  const program = task.action === null ? null : headlessProgram(task.action);
  return program?.arguments.startsWith(`${KIT_FLAG} `) ? program : null;
}

/** Whether a command line names a file in `folder`; npm's shims write a doubled backslash. */
function runsFrom(commandLine: string, folder: string): boolean {
  const plain = (text: string) => comparableLine(text).replaceAll(/\\{2,}/g, "\\");
  return plain(commandLine).includes(`${plain(folder)}\\`);
}

/**
 * The task's program and everything it started, the program first. The console host of a
 * hidden child is left out: it holds no port, and ends with the child.
 */
function ownProcesses(
  runner: Runner,
  program: TaskProgram,
  table: readonly ProcessRow[],
): ProgramProcess[] {
  const roots = taskProgramProcesses(runner, program);
  const started = descendantsOf(table, roots).filter(
    (row) => row.name.toLowerCase() !== "conhost.exe",
  );
  return [...roots, ...started];
}

/** What runs of OmniRoute on this machine, and what the task says. */
export interface WindowsLook {
  task: TaskFacts;
  /** The kit's program as the task holds it. */
  program: TaskProgram | null;
  /** The task's program and what it started. */
  own: ProgramProcess[];
  /** Other programs running this install's files: started another way. */
  others: ProcessRow[];
  /** Who listens on the backend's port; null with no program there, or no port to ask about. */
  holder: null | string;
}

export function lookAtOmniroute(runner: Runner, folder: string, port: null | number): WindowsLook {
  const task = windowsTaskFacts(runner, OMNIROUTE_TASK_NAME);
  const program = kitProgram(task);
  const table = processTable(runner);
  const own = program === null ? [] : ownProcesses(runner, program, table);
  const mine = new Set(own.map((one) => one.pid));
  const others = table.filter(
    (row) =>
      !mine.has(row.pid) && /^(node|bun)\.exe$/i.test(row.name) && runsFrom(row.command, folder),
  );
  const holder = port === null ? null : portHolderFrom(runner(portHolderQuery(port)));
  return { holder, others, own, program, task };
}

const switchedOff = (task: TaskFacts): boolean => task.state === "Disabled";

/** Whether an update stops the task and starts it again: it is there and switched on. */
export function taskRestarts(look: WindowsLook): boolean {
  return look.task.registered && !switchedOff(look.task);
}

/** The task points at another install, or at a Node that is gone. */
function stale(program: TaskProgram, folder: string): boolean {
  return !runsFrom(program.arguments, folder) || !existsSync(program.execute);
}

function processList(rows: readonly ProcessRow[]): string {
  return rows.map((row) => `${row.name} pid ${row.pid}`).join(", ");
}

/**
 * Why an update or a rollback must not run now, or null when it can. Windows locks the files of
 * a running program, so an install over one the kit may not end would break it halfway.
 */
export function updateRefusal(
  look: WindowsLook,
  folder: string,
  port: null | number,
): null | string {
  const { task, program, own, others, holder } = look;
  if (others.length > 0) {
    return `${NAME} also runs, started another way (${processList(others)}). The kit leaves it alone, and Windows cannot replace files in use. Stop it, then run this again.`;
  }
  if (!task.registered) return null;
  if (program === null || stale(program, folder)) {
    return `${OMNIROUTE_TASK_LABEL} does not run this install of ${NAME}. Run \`${OMNIROUTE_TASK_SETUP}\` first, so it does.`;
  }
  if (switchedOff(task)) {
    return own.length === 0
      ? null
      : `${OMNIROUTE_TASK_LABEL} is switched off but its ${NAME} still runs, and an update could not start it again. Run \`${OMNIROUTE_TASK_SETUP}\` to switch it on, or stop it, then run this again.`;
  }
  if (own.length === 0 && holder !== null) {
    return `127.0.0.1:${port} is held by ${holder}, which is not the program of ${OMNIROUTE_TASK_LABEL}. The kit leaves it alone. Stop it, then run this again.`;
  }
  return null;
}

/** `omniroute status`'s lines about the task and what runs. */
export function taskStatusLines(look: WindowsLook, folder: string, port: null | number): string[] {
  const { task, program, own, others, holder } = look;
  const lines: string[] = [];
  if (!task.registered) {
    lines.push(
      others.length > 0
        ? "  no task of the kit's: it is started another way"
        : `  ! no task starts it at sign-in: \`${OMNIROUTE_TASK_SETUP}\` makes one`,
    );
  } else if (program === null) {
    lines.push(
      `  ! ${OMNIROUTE_TASK_LABEL} runs something else: \`${OMNIROUTE_TASK_SETUP}\` writes it again`,
    );
  } else {
    const runs = own.length > 0 || task.state === "Running";
    lines.push(
      switchedOff(task)
        ? `  ${OMNIROUTE_TASK_LABEL}: switched off, so it does not start at sign-in (\`${OMNIROUTE_TASK_SETUP}\` switches it on)${runs ? "; its program still runs" : ""}`
        : `  ${OMNIROUTE_TASK_LABEL}: ${runs ? "running" : "not running"}`,
    );
    if (stale(program, folder)) {
      lines.push(
        `  ! the task runs another install of ${NAME}, or a Node that is gone: \`${OMNIROUTE_TASK_SETUP}\` writes it again`,
      );
    }
  }
  if (others.length > 0) {
    lines.push(`  runs, started another way (${processList(others)}): the kit leaves it alone`);
  }
  if (own.length === 0 && holder !== null) {
    lines.push(
      `  127.0.0.1:${port} is held by ${holder}: not the task's program, so it is left alone`,
    );
  }
  return lines;
}

/**
 * Ends the task's program and what it started, the program first.
 *
 * Similar to src/gateway/service-windows.ts:leftWords and its callers; not shared yet: this one
 * ends a tree of processes, the router is one (code-structure § 5).
 */
function endOwn(
  ctx: Pick<WindowsOmniroute, "runner" | "say" | "startTicks">,
  program: TaskProgram,
): void {
  const own = ownProcesses(ctx.runner, program, processTable(ctx.runner));
  const { left } = endProvedProcesses(ctx.runner, own, ctx.startTicks);
  if (left.length > 0) {
    ctx.say(
      `! process ${left.join(", ")} could not be proved to be the task's ${NAME}, or could not be ended, and was left running`,
    );
  }
}

/** Waits for the port to close; the words when a program still holds it, else null. */
async function portStillHeld(ctx: WindowsOmniroute, port: null | number): Promise<null | string> {
  if (port === null) return null;
  const deadline = ctx.now() + OMNIROUTE_STOP_WAIT_MS;
  for (;;) {
    const holder = portHolderFrom(ctx.runner(portHolderQuery(port)));
    if (holder === null) return null;
    if (ctx.now() >= deadline) {
      return `127.0.0.1:${port} is still held by ${holder} after ${OMNIROUTE_STOP_WAIT_MS / 1000} s, so nothing was installed`;
    }
    await ctx.sleep(PORT_POLL_MS);
  }
}

/**
 * Runs `work` (the install) with the task's OmniRoute stopped, in the router's order: switch the
 * task off so no minute starts it meanwhile, stop it, end its program, wait for the port, work,
 * switch it on again, start it. It is started again after a failed `work` too. A task that is
 * missing or switched off is left as it is, and nothing is started.
 */
export async function restartAround(
  ctx: WindowsOmniroute,
  port: null | number,
  work: () => null | string,
): Promise<{ failure: null | string; started: boolean }> {
  const task = windowsTaskFacts(ctx.runner, OMNIROUTE_TASK_NAME);
  const program = kitProgram(task);
  if (program === null || switchedOff(task)) {
    const failure = work();
    ctx.say(
      task.registered
        ? `  ${OMNIROUTE_TASK_LABEL} is switched off, so ${NAME} was not started (\`${OMNIROUTE_TASK_SETUP}\` switches it on)`
        : "  no task of the kit's to restart: start it the way this machine runs it",
    );
    return { failure, started: false };
  }
  let failure: null | string = null;
  ctx.say(`  stopping ${OMNIROUTE_TASK_LABEL}`);
  disableWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
  try {
    if (task.state === "Running") stopWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    endOwn(ctx, program);
    failure = (await portStillHeld(ctx, port)) ?? work();
  } finally {
    enableWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    ctx.say(`  starting ${OMNIROUTE_TASK_LABEL}`);
    startWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
  }
  return { failure, started: true };
}

/**
 * What `setUpOmnirouteTask` did. `left-alone`: OmniRoute, or another program on its port,
 * already runs another way, so nothing was made or changed.
 */
export type TaskSetup = "left-alone" | "no-install" | "no-node" | "unchanged" | "written";

/** The backend's port on this machine; null when the gateway has no OmniRoute here. */
function omniroutePort(paths: CliPaths): null | number {
  const backend = configuredBackend(paths, null)?.backend;
  return backend == null ? null : localPort(backend.baseUrl);
}

/** The definition's file as `setUpOmnirouteTask` writes it, or with `dryRun` would. */
function writeDefinition(paths: CliPaths, text: string, dryRun: boolean) {
  // No `mode`: Windows reports every writable file as 0666, so a wanted one would never match.
  return writeManagedFile(omnirouteTaskFile(paths), text, {
    dryRun,
    kind: "whole-file",
    newFileMode: 0o644,
    stateDir: paths.stateDir,
  });
}

/** What setting the task up would do on this machine now. */
type TaskPlan =
  | { kind: "no-install" }
  | { kind: "no-node" }
  | { kind: "left-alone"; where: string }
  | { kind: "unchanged"; idle: boolean }
  | { kind: "write"; look: WindowsLook; text: string };

/** Reads only: nothing is written, started or said. `port`: OmniRoute's, when known. */
function planTask(
  ctx: Pick<WindowsOmniroute, "env" | "paths" | "runner" | "systemFolders" | "which">,
  port: null | number,
): TaskPlan {
  const { install } = findOmniroute({
    env: ctx.env,
    paths: ctx.paths,
    systemFolders: ctx.systemFolders,
    which: ctx.which,
  });
  if (install === null) return { kind: "no-install" };
  const found = ctx.which("node");
  if (found === null) return { kind: "no-node" };
  // Version managers put a short-lived link on PATH; the task needs the Node behind it.
  const node = realpathSync(found);
  const look = lookAtOmniroute(ctx.runner, install.folder, port);
  if (look.others.length > 0) return { kind: "left-alone", where: processList(look.others) };
  if (look.own.length === 0 && look.holder !== null) {
    return { kind: "left-alone", where: `127.0.0.1:${port}, held by ${look.holder}` };
  }
  const { account, home, systemRoot } = signinAccount(
    ctx.paths,
    { account: windowsAccount(ctx.env), runner: ctx.runner },
    ctx.env,
  );
  const action = headlessAction(
    { ...omnirouteProgram(node, install.folder), workingDirectory: home },
    systemRoot,
  );
  const text = renderOmnirouteTask(account, action);
  const current =
    writeDefinition(ctx.paths, text, true).outcome === "unchanged" &&
    taskRestarts(look) &&
    actionMatches(look.task, action);
  return current
    ? { idle: look.own.length === 0 && look.task.state !== "Running", kind: "unchanged" }
    : { kind: "write", look, text };
}

/**
 * `gateway setup`'s question about the task, asked before anything is changed. True: run
 * `setUpOmnirouteTask` after the router's install. `baseUrl` is the OmniRoute address the run
 * saves or keeps; anything but a port of this machine says nothing and changes nothing.
 * `confirm` is a yes/no question whose default is yes; null with no terminal.
 */
export function askForOmnirouteTask(
  ctx: Pick<WindowsOmniroute, "env" | "paths" | "runner" | "say" | "systemFolders" | "which">,
  options: {
    baseUrl: null | string;
    confirm: ((question: string) => boolean) | null;
    yes: boolean;
  },
): boolean {
  const port = options.baseUrl === null ? null : localPort(options.baseUrl);
  if (port === null) return false;
  const plan = planTask(ctx, port);
  if (plan.kind === "no-install") return false;
  // Nothing to ask: `setUpOmnirouteTask` says why it makes none, or starts an idle task.
  if (plan.kind !== "write") return true;
  const restarts = plan.look.own.length > 0 ? ` (this restarts the ${NAME} that runs now)` : "";
  const when = "at sign-in and again within a minute when it ends";
  if (options.yes) {
    ctx.say(`~ ${OMNIROUTE_TASK_LABEL}: will be set up, to start ${NAME} ${when}${restarts}`);
    return true;
  }
  if (options.confirm === null) {
    ctx.say(
      `· ${OMNIROUTE_TASK_LABEL} was not set up: there is no terminal to ask on. Run \`${OMNIROUTE_TASK_SETUP}\` in a terminal, or with --yes`,
    );
    return false;
  }
  const yes = options.confirm(
    `Set up ${OMNIROUTE_TASK_LABEL}, so ${NAME} starts ${when}${restarts}?`,
  );
  if (!yes) {
    ctx.say(`· ${OMNIROUTE_TASK_LABEL} was not set up: \`${OMNIROUTE_TASK_SETUP}\` asks again`);
  }
  return yes;
}

/**
 * Makes the task, or writes it again when it changed or was switched off, and starts it. For the
 * command that sets OmniRoute up, never for `status` or an update: only this switches on a task
 * the person switched off. Its definition is a managed file, so `restore` removes it; the task
 * itself is `removeOmnirouteTask`'s.
 */
export async function setUpOmnirouteTask(ctx: WindowsOmniroute): Promise<TaskSetup> {
  const plan = planTask(ctx, omniroutePort(ctx.paths));
  switch (plan.kind) {
    case "no-install":
      return plan.kind;
    case "no-node":
      ctx.say(`! ${NAME} is installed, but Node.js is not on PATH: no task was made to start it`);
      return plan.kind;
    case "left-alone":
      ctx.say(
        `${NAME} is left alone: it, or another program, already runs another way (${plan.where}). To have the kit start it at sign-in, stop that, then run: ${OMNIROUTE_TASK_SETUP}`,
      );
      return plan.kind;
    case "unchanged":
      if (plan.idle) {
        startWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
        ctx.say(`+ ${OMNIROUTE_TASK_LABEL}: started`);
      }
      return plan.kind;
    case "write":
      break;
  }
  const { look, text } = plan;
  writeDefinition(ctx.paths, text, false);
  const { registered } = look.task;
  // Off while the old program is ended, or the minute's trigger could start it again.
  if (registered) disableWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
  try {
    if (look.task.state === "Running") stopWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    if (look.program !== null) endOwn(ctx, look.program);
    registerWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME, omnirouteTaskFile(ctx.paths));
  } finally {
    if (registered) enableWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
  }
  startWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
  ctx.say(
    `+ ${OMNIROUTE_TASK_LABEL}: starts ${NAME} at sign-in, and again within a minute when it ends`,
  );
  return "written";
}

/**
 * `restore`'s part: stops the task, removes it, and ends its program. The lines to print; `ok`
 * false when the task, or its program, may still be there.
 */
export function removeOmnirouteTask(ctx: Pick<WindowsOmniroute, "runner" | "startTicks">): {
  lines: string[];
  ok: boolean;
} {
  const lines: string[] = [];
  let left = `${OMNIROUTE_TASK_LABEL} may still be there`;
  try {
    const task = windowsTaskFacts(ctx.runner, OMNIROUTE_TASK_NAME);
    if (!task.registered) return { lines, ok: true };
    if (task.state === "Running") stopWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    removeWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    lines.push(`- ${OMNIROUTE_TASK_LABEL}: removed`);
    left = `its ${NAME} may still run`;
    const program = kitProgram(task);
    if (program !== null) endOwn({ ...ctx, say: (line) => lines.push(line) }, program);
    return { lines, ok: true };
  } catch (error) {
    lines.push(
      `! ${messageOf(error)}: ${left}. Fix: run restore again, or delete ${OMNIROUTE_TASK_NAME} in Task Scheduler`,
    );
    return { lines, ok: false };
  }
}

/**
 * `doctor`'s line about the task. Null when OmniRoute is not installed, or the gateway's config
 * names no OmniRoute of this machine.
 */
export function omnirouteTaskDoctorLine(
  ctx: Pick<WindowsOmniroute, "env" | "paths" | "runner" | "systemFolders" | "which">,
): Check | null {
  if (omniroutePort(ctx.paths) === null) return null;
  const { install } = findOmniroute({
    env: ctx.env,
    paths: ctx.paths,
    systemFolders: ctx.systemFolders,
    which: ctx.which,
  });
  if (install === null) return null;
  let look: WindowsLook;
  try {
    look = lookAtOmniroute(ctx.runner, install.folder, null);
  } catch (error) {
    return {
      fix: `open Task Scheduler and look at ${OMNIROUTE_TASK_NAME}, then run: ${COMMAND} doctor`,
      ok: false,
      text: messageOf(error),
    };
  }
  const { task, program, own, others } = look;
  if (!task.registered) {
    return {
      info: true,
      ok: true,
      text:
        others.length > 0
          ? `${NAME} is started your own way (no task of the kit's)`
          : `no task starts ${NAME} at sign-in (\`${OMNIROUTE_TASK_SETUP}\` makes one)`,
    };
  }
  if (program === null || stale(program, install.folder)) {
    return {
      fix: OMNIROUTE_TASK_SETUP,
      ok: false,
      text: `${OMNIROUTE_TASK_LABEL} does not run this install of ${NAME}`,
    };
  }
  if (switchedOff(task)) {
    return {
      info: true,
      ok: true,
      text: `${OMNIROUTE_TASK_LABEL} is switched off (\`${OMNIROUTE_TASK_SETUP}\` switches it on)`,
    };
  }
  return {
    ok: true,
    text: `${OMNIROUTE_TASK_LABEL} starts ${NAME} at sign-in (${own.length > 0 ? "running" : "not running"})`,
  };
}
