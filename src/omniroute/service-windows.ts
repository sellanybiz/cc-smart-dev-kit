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
 * Before the kit switches the task off, it leaves a note in the state folder, and removes it once
 * the task is on again. A note that is there while no command of the kit runs is of a step that did
 * not finish: the task is then the kit's to switch on, not one the person switched off. An install
 * that was cut short may be half written, so its note stays until an install succeeds.
 *
 * Task Scheduler and PowerShell are Windows: the callers call these only there.
 */

import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, join, win32 } from "node:path";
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
  endProvedProcesses,
  headlessAction,
  headlessProgram,
  type ProcessRow,
  type ProgramProcess,
  portHolderFrom,
  portHolderPidFrom,
  portHolderQuery,
  processTable,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  startWindowsTask,
  stopWindowsTask,
  switchedOff,
  type TaskAction,
  type TaskFacts,
  type TaskProgram,
  taskLabel,
  taskProgramProcesses,
  whileTaskIsOff,
  windowsTaskFacts,
} from "../machine/windows-task";
import { namesFolder } from "../path-compare";
import { lockIsHeld } from "../setup/lock";
import { atomicWrite, writeManagedFile } from "../setup/write";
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

/** The note that the kit switched the task off and has not switched it on again. */
export function omnirouteTaskOffFile(stateDir: string): string {
  return join(stateDir, "omniroute-task-off");
}

/** The command that switched the task off: an install, or `setup` writing the task again. */
export type OffFor = "rollback" | "setup" | "update";

/** An install that was cut short may be half written. */
const CUT_INSTALL = `an install of ${NAME} did not finish, so it may be half written`;

/** What a step that did not finish left, and the command that finishes it. */
const UNFINISHED: Record<OffFor, { fix: string; text: string }> = {
  rollback: { fix: `${COMMAND} omniroute rollback`, text: CUT_INSTALL },
  update: { fix: `${COMMAND} omniroute update`, text: CUT_INSTALL },
  setup: {
    fix: OMNIROUTE_TASK_SETUP,
    text: `a ${OMNIROUTE_TASK_SETUP} did not finish: ${OMNIROUTE_TASK_LABEL} is off`,
  },
};

/** What is said while the command that switched the task off still runs. */
export const BUSY = `${OMNIROUTE_TASK_LABEL} is off while an update or a setup of the kit runs`;

/** Writes the note before the task is switched off, and removes it once it is on again. */
function offNote(ctx: Pick<WindowsOmniroute, "now" | "paths">, why: OffFor) {
  const file = omnirouteTaskOffFile(ctx.paths.stateDir);
  return {
    off: () =>
      atomicWrite(
        file,
        `${why}: ${COMMAND} switched ${OMNIROUTE_TASK_LABEL} off at ${new Date(ctx.now()).toISOString()} and has not switched it on again.\n`,
        0o600,
      ),
    on: () => rmSync(file, { force: true }),
  };
}

/** The step that switched `task` off and did not finish yet; null: there is none. */
function offForNow(task: TaskFacts, stateDir: string): null | OffFor {
  const file = omnirouteTaskOffFile(stateDir);
  if (!task.registered || !existsSync(file)) return null;
  const by = readFileSync(file, "utf8").split(":")[0];
  // A task that is on again needs no setup; a cut install is still half written under it.
  if (by === "setup") return switchedOff(task) ? "setup" : null;
  return by === "rollback" ? "rollback" : "update";
}

const isInstall = (offFor: null | OffFor): boolean => offFor === "update" || offFor === "rollback";

/** Why an update may not end with a new version that runs, for the portal's page; null: it does. */
export function omnirouteTaskOffWords(task: TaskFacts, stateDir: string): null | string {
  const offFor = offForNow(task, stateDir);
  if (offFor === null) {
    if (!switchedOff(task)) return null;
    return `${OMNIROUTE_TASK_LABEL} is switched off, so an update installs the new version and does not start it. To switch it on: ${OMNIROUTE_TASK_SETUP}`;
  }
  if (lockIsHeld(stateDir)) return `${BUSY}.`;
  return `${UNFINISHED[offFor].text}. Fix: ${UNFINISHED[offFor].fix}`;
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
  /**
   * Other programs running this install's files: the kit ends none of them, and no install can
   * replace files they use.
   */
  others: ProcessRow[];
  /** Those of them that serve OmniRoute: started another way. */
  serving: ProcessRow[];
  /** Who listens on the backend's port; null with no program there, or no port to ask about. */
  holder: null | string;
  /** The step that switched the task off and did not finish yet; null: there is none. */
  offFor: null | OffFor;
  /** That command still runs: it holds setup's lock. */
  busy: boolean;
}

export function lookAtOmniroute(
  runner: Runner,
  folder: string,
  port: null | number,
  stateDir: string,
): WindowsLook {
  const task = windowsTaskFacts(runner, OMNIROUTE_TASK_NAME);
  const program = kitProgram(task);
  const table = processTable(runner);
  const own = program === null ? [] : ownProcesses(runner, program, table);
  const mine = new Set(own.map((one) => one.pid));
  const others = table.filter(
    (row) =>
      !mine.has(row.pid) && /^(node|bun)\.exe$/i.test(row.name) && namesFolder(row.command, folder),
  );
  const answer = port === null ? null : runner(portHolderQuery(port));
  const holder = answer === null ? null : portHolderFrom(answer);
  const holderPid = answer === null ? null : portHolderPidFrom(answer);
  const serving = others.filter(
    (row) => row.pid === holderPid || comparableLine(row.command).split(" ").includes("serve"),
  );
  const offFor = offForNow(task, stateDir);
  const busy = offFor !== null && lockIsHeld(stateDir);
  return { busy, holder, offFor, others, own, program, serving, task };
}

/** The task's program, or one it started, runs. */
const runsNow = (look: WindowsLook): boolean =>
  look.own.length > 0 || look.task.state === "Running";

/**
 * Whether an update stops the task and starts it again: it is there, and switched on, or off
 * because the kit left it so.
 */
export function taskRestarts(look: WindowsLook): boolean {
  return look.task.registered && (!switchedOff(look.task) || look.offFor !== null);
}

/** An install that was cut short, with nothing running that would finish it. */
export function installWasCut(look: WindowsLook): boolean {
  return isInstall(look.offFor) && !look.busy;
}

/** The task points at another install, or at a Node that is gone. */
function stale(program: TaskProgram, folder: string): boolean {
  return !namesFolder(program.arguments, folder) || !existsSync(program.execute);
}

function processList(rows: readonly ProcessRow[]): string {
  return rows.map((row) => `${row.name} pid ${row.pid}`).join(", ");
}

/**
 * What a process runs of this install: its file, and the first word after it when that word is a
 * plain command or option. Nothing else of the line is shown: it may hold a secret.
 */
function runsWhat(commandLine: string, folder: string): string {
  const words = [...commandLine.matchAll(/"([^"]*)"|(\S+)/g)].map((one) => one[1] ?? one[2] ?? "");
  const at = words.findIndex((word) => namesFolder(word, folder));
  if (at < 0) return "";
  const [next = ""] = (words[at + 1] ?? "").split("=");
  const file = win32.basename(words[at]?.replaceAll("/", "\\") ?? "");
  return ` (${file}${/^-{0,2}[a-z][\w-]*$/i.test(next) ? ` ${next}` : ""})`;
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
  const { task, program, own, others, holder, offFor } = look;
  if (others.length > 0) {
    const what = others
      .map((row) => `${row.name} pid ${row.pid}${runsWhat(row.command, folder)}`)
      .join(", ");
    return `${NAME} also runs, started another way (${what}). The kit leaves it alone, and Windows cannot replace files in use. Stop it, then run this again.`;
  }
  if (!task.registered) return null;
  if (program === null || stale(program, folder)) {
    return `${OMNIROUTE_TASK_LABEL} does not run this install of ${NAME}. Run \`${OMNIROUTE_TASK_SETUP}\` first, so it does.`;
  }
  if (switchedOff(task) && offFor === null) {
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
  const { task, program, own, serving, holder, offFor, busy } = look;
  const lines: string[] = [];
  if (!task.registered) {
    lines.push(
      serving.length > 0
        ? "  no task of the kit's: it is started another way"
        : `  ! no task starts it at sign-in: \`${OMNIROUTE_TASK_SETUP}\` makes one`,
    );
  } else if (program === null) {
    lines.push(
      `  ! ${OMNIROUTE_TASK_LABEL} runs something else: \`${OMNIROUTE_TASK_SETUP}\` writes it again`,
    );
  } else {
    const runs = runsNow(look);
    if (busy) {
      lines.push(`  ${BUSY}`);
    } else if (offFor !== null) {
      lines.push(`  ✗ ${UNFINISHED[offFor].text}. Fix: ${UNFINISHED[offFor].fix}`);
    }
    // Off because of that step: its own fix switches the task on.
    if (offFor === null || !switchedOff(task)) {
      lines.push(
        switchedOff(task)
          ? `  ${OMNIROUTE_TASK_LABEL}: switched off, so it does not start at sign-in (\`${OMNIROUTE_TASK_SETUP}\` switches it on)${runs ? "; its program still runs" : ""}`
          : `  ${OMNIROUTE_TASK_LABEL}: ${runs ? "running" : "not running"}`,
      );
    }
    if (stale(program, folder)) {
      lines.push(
        `  ! the task runs another install of ${NAME}, or a Node that is gone: \`${OMNIROUTE_TASK_SETUP}\` writes it again`,
      );
    }
  }
  if (serving.length > 0) {
    lines.push(`  runs, started another way (${processList(serving)}): the kit leaves it alone`);
  }
  if (own.length === 0 && holder !== null) {
    lines.push(
      `  127.0.0.1:${port} is held by ${holder}: not the task's program, so it is left alone`,
    );
  }
  return lines;
}

/**
 * Ends the task's program and what it started, the program first. `ended`: a process was ended.
 * `left`: why one still runs, or null when none does.
 *
 * Similar to src/gateway/service-windows.ts:leftWords and its callers; not shared yet: this one
 * ends a tree of processes, the router is one (code-structure § 5).
 */
function endOwn(
  ctx: Pick<WindowsOmniroute, "runner" | "say" | "startTicks">,
  program: TaskProgram,
): { ended: boolean; left: null | string } {
  const own = ownProcesses(ctx.runner, program, processTable(ctx.runner));
  const { ended, left } = endProvedProcesses(ctx.runner, own, ctx.startTicks);
  if (left.length === 0) return { ended: ended.length > 0, left: null };
  ctx.say(
    `! process ${left.join(", ")} could not be proved to be the task's ${NAME}, or could not be ended, and was left running`,
  );
  return { ended: ended.length > 0, left: `process ${left.join(", ")} still runs` };
}

/** Waits for the port to close; the words when a program still holds it, else null. */
async function portStillHeld(ctx: WindowsOmniroute, port: null | number): Promise<null | string> {
  if (port === null) return null;
  const deadline = ctx.now() + OMNIROUTE_STOP_WAIT_MS;
  for (;;) {
    const holder = portHolderFrom(ctx.runner(portHolderQuery(port)));
    if (holder === null) return null;
    if (ctx.now() >= deadline) {
      return `127.0.0.1:${port} is still held by ${holder} after ${OMNIROUTE_STOP_WAIT_MS / 1000} s`;
    }
    await ctx.sleep(PORT_POLL_MS);
  }
}

/** The task's OmniRoute ended and its port free; why not, or null. */
async function freeOmniroute(
  ctx: WindowsOmniroute,
  program: TaskProgram,
  port: null | number,
): Promise<null | string> {
  return endOwn(ctx, program).left ?? (await portStillHeld(ctx, port));
}

/**
 * Runs `work` (the install) with the task's OmniRoute stopped (`whileTaskIsOff`). It is started
 * again after a failed `work` too, unless an earlier install was cut short: the task then stays
 * off until one succeeds. A task that is missing, or that the person switched off, is left as it
 * is, and nothing is started. `by`: the command this install is of.
 */
export async function restartAround(
  ctx: WindowsOmniroute,
  port: null | number,
  by: OffFor,
  work: () => null | Promise<null | string> | string,
): Promise<{ failure: null | string; started: boolean }> {
  const task = windowsTaskFacts(ctx.runner, OMNIROUTE_TASK_NAME);
  const program = kitProgram(task);
  const offFor = offForNow(task, ctx.paths.stateDir);
  if (program === null || (switchedOff(task) && offFor === null)) {
    const failure = await work();
    ctx.say(
      task.registered
        ? `  ${OMNIROUTE_TASK_LABEL} is switched off, so ${NAME} was not started (\`${OMNIROUTE_TASK_SETUP}\` switches it on)`
        : "  no task of the kit's to restart: start it the way this machine runs it",
    );
    return { failure, started: false };
  }
  ctx.say(`  stopping ${OMNIROUTE_TASK_LABEL}`);
  const failure = await whileTaskIsOff(ctx.runner, OMNIROUTE_TASK_NAME, {
    free: async () => {
      const why = await freeOmniroute(ctx, program, port);
      return why === null ? null : `${why}, so nothing was installed`;
    },
    note: offNote(ctx, by),
    offAfterFailure: isInstall(offFor),
    start: () => {
      ctx.say(`  starting ${OMNIROUTE_TASK_LABEL}`);
      startWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    },
    startAfterFailure: true,
    stop: task.state === "Running",
    switchOff: true,
    work,
  });
  return { failure, started: true };
}

/**
 * What `setUpOmnirouteTask` did. `left-alone`: OmniRoute, or another program on its port,
 * already runs another way, so nothing was made or changed. `cut-install`: only an update can
 * finish the install, so the task stays off.
 */
export type TaskSetup =
  | "cut-install"
  | "left-alone"
  | "no-install"
  | "no-node"
  | "unchanged"
  | "written";

/** The backend's port on this machine; null when the gateway has no OmniRoute here. */
function omniroutePort(paths: CliPaths): null | number {
  const backend = configuredBackend(paths, null)?.backend;
  return backend == null ? null : localPort(backend.baseUrl);
}

/** The definition's file as `setUpOmnirouteTask` writes it, or with `dryRun` would. */
function writeDefinition(paths: CliPaths, text: string, dryRun: boolean) {
  // No `mode`: Windows reports every writable file as 0666, so a wanted one would never match.
  return writeManagedFile(paths.omnirouteTaskFile, text, {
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
  | { fix: string; kind: "cut-install"; text: null | string }
  | { kind: "left-alone"; where: string }
  | { kind: "unchanged"; idle: boolean }
  | { kind: "write"; look: WindowsLook; text: string };

/**
 * The Node behind `found`, as that Node says it: a version manager's `node` on PATH may be a
 * short-lived link or a shim (`node.cmd`), and the task needs the program itself. Null when it
 * does not say.
 */
function realNode(runner: Runner, found: string): null | string {
  const result = runner([realpathSync(found), "-p", "process.execPath"]);
  if (result.exitCode !== 0) return null;
  // Node may print a warning around its answer (`NODE_OPTIONS`): the answer is the path.
  const said = result.output.split(/\r?\n/).map((line) => line.trim());
  const path = said.find((line) => isAbsolute(line) && existsSync(line));
  return path === undefined ? null : realpathSync(path);
}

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
  const node = found === null ? null : realNode(ctx.runner, found);
  if (node === null) return { kind: "no-node" };
  const look = lookAtOmniroute(ctx.runner, install.folder, port, ctx.paths.stateDir);
  if (look.serving.length > 0) return { kind: "left-alone", where: processList(look.serving) };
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
  const { offFor, program } = look;
  if (offFor !== null && isInstall(offFor) && program !== null) {
    // Started now, it would run half-written files. A task of another install is written again.
    if (namesFolder(program.arguments, install.folder)) {
      const nodeGone = stale(program, install.folder);
      return { fix: UNFINISHED[offFor].fix, kind: "cut-install", text: nodeGone ? text : null };
    }
  }
  const current =
    writeDefinition(ctx.paths, text, true).outcome === "unchanged" &&
    !switchedOff(look.task) &&
    actionMatches(look.task, action);
  return current ? { idle: !runsNow(look), kind: "unchanged" } : { kind: "write", look, text };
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
  const note = offNote(ctx, "setup");
  switch (plan.kind) {
    case "no-install":
      return plan.kind;
    case "no-node":
      ctx.say(
        `! ${NAME} is installed, but no Node.js on PATH answers: no task was made to start it`,
      );
      return plan.kind;
    case "cut-install":
      // An update refuses a task whose Node is gone: it is written again, and stays off.
      if (plan.text !== null) {
        writeDefinition(ctx.paths, plan.text, false);
        registerWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME, ctx.paths.omnirouteTaskFile);
        disableWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
      }
      ctx.say(`! ${CUT_INSTALL}. Fix: ${plan.fix}`);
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
      note.on();
      return plan.kind;
    case "write":
      break;
  }
  const { look, text } = plan;
  writeDefinition(ctx.paths, text, false);
  const { registered } = look.task;
  const port = omniroutePort(ctx.paths);
  const failure = await whileTaskIsOff(ctx.runner, OMNIROUTE_TASK_NAME, {
    free: async () => {
      const why = look.program === null ? null : await freeOmniroute(ctx, look.program, port);
      return why === null ? null : `${why}, so the task was not written`;
    },
    note: registered ? note : undefined,
    start: () => startWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME),
    startAfterFailure: false,
    stop: look.task.state === "Running",
    switchOff: registered,
    work: () => {
      registerWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME, ctx.paths.omnirouteTaskFile);
      return null;
    },
  });
  if (failure !== null) throw new Error(failure);
  note.on();
  if (switchedOff(look.task)) {
    ctx.say(`~ ${OMNIROUTE_TASK_LABEL}: was switched off; it is on again`);
  }
  ctx.say(
    `+ ${OMNIROUTE_TASK_LABEL}: starts ${NAME} at sign-in, and again within a minute when it ends`,
  );
  return "written";
}

/**
 * Whether the kit's task runs an OmniRoute now: what `restore` ends with the task. False when
 * Windows does not answer: `removeOmnirouteTask` asks the same first, and then ends nothing.
 */
export function omnirouteRunsUnderTask(runner: Runner): boolean {
  try {
    const task = windowsTaskFacts(runner, OMNIROUTE_TASK_NAME);
    const program = kitProgram(task);
    return program !== null && ownProcesses(runner, program, processTable(runner)).length > 0;
  } catch {
    return false;
  }
}

/**
 * `restore`'s part: stops the task, removes it, and ends its program. The lines to print; `ok`
 * false when the task, or its program, may still be there. Once the task is gone a second restore
 * finds nothing, so a program that is left is the person's to end.
 */
export function removeOmnirouteTask(
  ctx: Pick<WindowsOmniroute, "paths" | "runner" | "startTicks">,
): {
  lines: string[];
  ok: boolean;
} {
  const lines: string[] = [];
  let left = `${OMNIROUTE_TASK_LABEL} may still be there. Fix: run restore again, or delete ${OMNIROUTE_TASK_NAME} in Task Scheduler`;
  try {
    const task = windowsTaskFacts(ctx.runner, OMNIROUTE_TASK_NAME);
    rmSync(omnirouteTaskOffFile(ctx.paths.stateDir), { force: true });
    if (!task.registered) return { lines, ok: true };
    if (task.state === "Running") stopWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    removeWindowsTask(ctx.runner, OMNIROUTE_TASK_NAME);
    lines.push(`- ${OMNIROUTE_TASK_LABEL}: removed`);
    left = `its ${NAME} may still run. Fix: end its node.exe in Task Manager`;
    const program = kitProgram(task);
    if (program === null) return { lines, ok: true };
    const done = endOwn({ ...ctx, say: (line) => lines.push(line) }, program);
    if (done.left !== null) {
      lines.push(`! ${done.left}. Fix: end it in Task Manager`);
    } else if (done.ended) {
      lines.push(
        `  ${NAME} was ended, and nothing starts it at sign-in now. To start it again: omniroute serve`,
      );
    }
    return { lines, ok: done.left === null };
  } catch (error) {
    lines.push(`! ${messageOf(error)}: ${left}`);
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
    look = lookAtOmniroute(
      ctx.runner,
      install.folder,
      omniroutePort(ctx.paths),
      ctx.paths.stateDir,
    );
  } catch (error) {
    return {
      fix: `open Task Scheduler and look at ${OMNIROUTE_TASK_NAME}, then run: ${COMMAND} doctor`,
      ok: false,
      text: messageOf(error),
    };
  }
  const { task, program, serving, offFor, busy } = look;
  if (!task.registered) {
    return {
      info: true,
      ok: true,
      text:
        serving.length > 0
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
  if (busy) return { info: true, ok: true, text: BUSY };
  if (offFor !== null) return { ...UNFINISHED[offFor], ok: false };
  if (switchedOff(task)) {
    return {
      info: true,
      ok: true,
      text: `${OMNIROUTE_TASK_LABEL} is switched off (\`${OMNIROUTE_TASK_SETUP}\` switches it on)`,
    };
  }
  return {
    ok: true,
    text: `${OMNIROUTE_TASK_LABEL} starts ${NAME} at sign-in (${runsNow(look) ? "running" : "not running"})`,
  };
}
