/**
 * A per-user Scheduled Task on Windows: the task's definition (the XML that registers it),
 * the PowerShell commands that register, ask about, start, stop, switch off and on, and remove
 * it, and the comparison of what Windows holds with what the kit writes. The caller says what
 * the task is: its name, action, triggers, priority and restart rule.
 *
 * A program that stays running goes behind `headlessAction`, which shows no window. The task
 * then holds `conhost`, not the program: `Stop-ScheduledTask` ends `conhost` alone, and
 * `endTaskProgram` ends the program, found by its own command line and start time.
 *
 * Why a task, and not a Windows service: `sc create`, NSSM and WinSW make a machine-wide
 * service, which needs an administrator. A task in the per-user Task Scheduler runs at the
 * person's logon, as that person, with no elevation: the same reach as systemd's `--user`
 * units on Linux.
 *
 * Every command is PowerShell, never `schtasks`: `schtasks` prints localized words (a task
 * is "Ready" in one Windows language and "Bereit" in another), while `Get-ScheduledTask`
 * answers with Task Scheduler's own state names and numbers, which are the same everywhere.
 * Registering a task that runs as the current user, at their logon, with the least
 * privilege (`LeastPrivilege`) needs no elevation.
 *
 * Every task written here (everything else is a Task Scheduler default the kit does not
 * want): it may be started on demand (`AllowStartOnDemand`); a second copy is never started
 * (`IgnoreNew`); it starts on a battery, and keeps running when the machine goes on one (a
 * laptop would otherwise not run it); a missed logon trigger still starts it
 * (`StartWhenAvailable`); the machine going idle does not stop it; and it has no time limit
 * (`ExecutionTimeLimit` `PT0S`: Task Scheduler's default is three days).
 */

import { win32 } from "node:path";
import { oneLine } from "../gateway/plain-text";
import type { Runner } from "../gateway/service";
import { powershellLiteral } from "../shell/powershell";
import { processListCommand, startTicks, UTF8_OUTPUT } from "./windows-process";

const POWERSHELL = "powershell";
const PS_FLAGS = ["-NoProfile", "-NonInteractive", "-Command"];

/** `%SystemRoot%`, where `conhost.exe` and `cmd.exe` are. */
export function systemRootOf(env: Record<string, string | undefined>): string {
  return env.SystemRoot ?? "C:\\Windows";
}

/** What the task runs: the program, its arguments and its folder. */
export interface TaskAction {
  arguments: string;
  execute: string;
  workingDirectory: string;
}

/** The Task Scheduler's answer about the task: its state, its last result, and its action. */
export interface TaskFacts {
  registered: boolean;
  /** Its state in Task Scheduler's own words: `Running`, `Ready`, `Disabled`, `not registered`. */
  state: string;
  /**
   * The task's own setting: whether its triggers start it. Never read from `state`: a task switched
   * off while its program runs says `Running` until that ends. False with no task.
   */
  enabled: boolean;
  /** The last run's result code (0: it ran and exited 0), or null when there is none. */
  lastResult: null | number;
  /** When Task Scheduler last started the task, in milliseconds; left out when it never did. */
  lastRunAt?: number;
  action: null | TaskAction;
}

/** Task Scheduler gives a task that never ran a date in 1999, or the zero date. */
const NEVER_RAN_BEFORE = Date.UTC(2000, 0, 1);

/**
 * When Task Scheduler starts the task by itself: at the person's logon, or every minute. A
 * minute's start of a task that runs does nothing (`IgnoreNew`), and a task that is switched
 * off is never started.
 */
export type TaskTrigger = { kind: "logon" } | { kind: "every-minute" };

export interface TaskDefinition {
  /** The account the task runs as, and whose logon starts it: `MACHINE\user`. */
  account: string;
  action: TaskAction;
  /** The lines of the XML comment a person reads when they open the file; no `--` in them. */
  comment: readonly string[];
  description: string;
  /** Task Scheduler's scale: 5 is normal, 7 (its own default) is below normal. */
  priority: number;
  /** Null: a task that fails is not started again. */
  restartOnFailure: null | { count: number; intervalMinutes: number };
  triggers: readonly TaskTrigger[];
}

/** What every message calls a task. */
export function taskLabel(name: string): string {
  return `the task ${name}`;
}

/** The XML escaping Task Scheduler needs: `&`, `<` and `>` are its markup. */
function xmlEscape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * A path the task's XML holds. Task Scheduler's markup is escaped, but a quote would end
 * the argument that carries it, and a control character cannot be written at all: refused,
 * as `checkUnitPath` refuses one for a unit file. A caller that puts a path inside the
 * arguments checks it with this too.
 */
export function checkTaskPath(path: string): void {
  if (/["\p{Cc}]/u.test(path)) {
    throw new Error(`cannot put ${JSON.stringify(path)} in the task's definition`);
  }
}

function triggerXml(trigger: TaskTrigger, account: string): string {
  switch (trigger.kind) {
    case "logon":
      return `    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${account}</UserId>
    </LogonTrigger>`;
    case "every-minute":
      // A fixed day in the past: the definition must not change from one setup to the next.
      return `    <TimeTrigger>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>2000-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>`;
  }
}

/**
 * `action` run with no window, under `conhost.exe --headless`: a program a task starts as the
 * person opens a console window, and closing that window ends the program. `conhost` hands the
 * program the rest of the line, quotes and all. `systemRoot` is `%SystemRoot%`.
 */
export function headlessAction(action: TaskAction, systemRoot: string): TaskAction {
  checkTaskPath(action.execute);
  return {
    execute: win32.join(systemRoot, "System32", "conhost.exe"),
    arguments: `--headless "${action.execute}" ${action.arguments}`,
    workingDirectory: action.workingDirectory,
  };
}

/** The program a task runs: `headlessAction`'s input, without the folder. */
export type TaskProgram = Pick<TaskAction, "execute" | "arguments">;

/** The program behind a registered action; `null` when the action is not a headless one. */
export function headlessProgram(action: TaskAction): TaskProgram | null {
  const found = /^--headless "([^"]+)" (.*)$/.exec(action.arguments);
  const [, execute, rest] = found ?? [];
  return execute === undefined || rest === undefined ? null : { execute, arguments: rest };
}

/**
 * The task's definition, as `Register-ScheduledTask -Xml` takes it.
 *
 * The declaration names no encoding, on purpose. `-Xml` takes the file's text as a string,
 * which Windows hands to Task Scheduler as UTF-16, and Task Scheduler refuses a string whose
 * declaration names another encoding: `encoding="UTF-8"` failed every registration with
 * "(1,40)::ERROR: unable to switch the encoding" (seen on a Windows 11 PC). With no encoding
 * named, the string parses, and the file on disk is still valid XML: UTF-8 is XML's default.
 */
export function renderTaskXml(task: TaskDefinition): string {
  const { action, restartOnFailure } = task;
  for (const path of [action.execute, action.workingDirectory]) checkTaskPath(path);
  const account = xmlEscape(task.account);
  const restart =
    restartOnFailure === null
      ? ""
      : `
    <RestartOnFailure>
      <Interval>PT${restartOnFailure.intervalMinutes}M</Interval>
      <Count>${restartOnFailure.count}</Count>
    </RestartOnFailure>`;
  return `<?xml version="1.0"?>
<!-- ${task.comment.join("\n     ")} -->
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${xmlEscape(task.description)}</Description>
  </RegistrationInfo>
  <Triggers>
${task.triggers.map((trigger) => triggerXml(trigger, account)).join("\n")}
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${account}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>${task.priority}</Priority>${restart}
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(action.execute)}</Command>
      <Arguments>${xmlEscape(action.arguments)}</Arguments>
      <WorkingDirectory>${xmlEscape(action.workingDirectory)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

/**
 * The PowerShell that answers about the task. `Get-ScheduledTask` answers with the task's
 * own state names (`Running`, `Ready`, `Disabled`, `Queued`, `Unknown`) and its result
 * codes; neither is translated. A machine with no such task prints `registered=false`.
 */
function queryScript(name: string): string {
  return [
    `$n=${powershellLiteral(name)}`,
    "$t=Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue",
    UTF8_OUTPUT,
    `if($null -eq $t){'registered=false'}else{$a=@($t.Actions)[0];$i=Get-ScheduledTaskInfo -TaskName $n;'registered=true'`,
    `'state='+$t.State`,
    `'enabled='+$t.Settings.Enabled`,
    `'last='+$i.LastTaskResult`,
    // UTC in the round-trip form, the same in every language of Windows.
    `'ran='+$(if($i.LastRunTime){$i.LastRunTime.ToUniversalTime().ToString('o')})`,
    `'execute='+$a.Execute`,
    `'arguments='+$a.Arguments`,
    `'working='+$a.WorkingDirectory}`,
  ].join(";");
}

/** One line of PowerShell's own output, by its `key=` prefix (`null` when it printed none). */
function fieldOf(lines: readonly string[], key: string): null | string {
  const prefix = `${key}=`;
  const line = lines.find((one) => one.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length).trim();
}

/** The task's facts from PowerShell's answer, so a test drives the parsing without Windows. */
export function parseTaskFacts(output: string): TaskFacts {
  const lines = output.split(/\r?\n/).map((line) => line.trim());
  if (fieldOf(lines, "registered") !== "true") {
    return {
      action: null,
      enabled: false,
      lastResult: null,
      registered: false,
      state: "not registered",
    };
  }
  const state = fieldOf(lines, "state") ?? "unknown";
  const last = fieldOf(lines, "last");
  const lastResult = last !== null && /^-?\d+$/.test(last) ? Number(last) : null;
  const execute = fieldOf(lines, "execute");
  const ran = Date.parse(fieldOf(lines, "ran") ?? "");
  return {
    action:
      execute === null
        ? null
        : {
            arguments: fieldOf(lines, "arguments") ?? "",
            execute,
            workingDirectory: fieldOf(lines, "working") ?? "",
          },
    enabled: fieldOf(lines, "enabled") !== "False",
    lastResult,
    ...(ran >= NEVER_RAN_BEFORE ? { lastRunAt: ran } : {}),
    registered: true,
    state,
  };
}

/** The command that asks Windows for the task's facts: `windowsTaskFactsFrom` reads its answer. */
export function windowsTaskQuery(name: string): string[] {
  return [POWERSHELL, ...PS_FLAGS, queryScript(name)];
}

/**
 * The task's facts from the answer to `windowsTaskQuery(name)`, or the same words when the
 * question itself failed. A caller with an asynchronous runner awaits the command and hands
 * the answer here; `windowsTaskFacts` is the synchronous one.
 */
export function windowsTaskFactsFrom(
  name: string,
  result: { exitCode: number; output: string },
): TaskFacts {
  if (result.exitCode !== 0) {
    throw new Error(
      `could not ask Windows about ${taskLabel(name)} (exit ${result.exitCode}): ${oneLine(result.output, 300)}`,
    );
  }
  return parseTaskFacts(result.output);
}

/** Switched off: the task is registered, and nothing starts it until it is switched on. */
export function switchedOff(task: Pick<TaskFacts, "enabled" | "registered">): boolean {
  return task.registered && !task.enabled;
}

/** The task's state, its last result and its action, from Task Scheduler. */
export function windowsTaskFacts(runner: Runner, name: string): TaskFacts {
  return windowsTaskFactsFrom(name, runner(windowsTaskQuery(name)));
}

/** Throws with PowerShell's own words when a command that must work failed. */
function runTask(runner: Runner, script: string, what: string): void {
  const result = runner([POWERSHELL, ...PS_FLAGS, script]);
  if (result.exitCode !== 0) {
    throw new Error(`${what} failed (exit ${result.exitCode}): ${oneLine(result.output, 300)}`);
  }
}

/** Registers the task from its definition file, replacing a task of the same name. */
export function registerWindowsTask(runner: Runner, name: string, definitionPath: string): void {
  runTask(
    runner,
    `Register-ScheduledTask -TaskName ${powershellLiteral(name)} -Xml (Get-Content -Raw -Encoding UTF8 -LiteralPath ${powershellLiteral(definitionPath)}) -Force | Out-Null`,
    `registering ${taskLabel(name)}`,
  );
}

export function startWindowsTask(runner: Runner, name: string): void {
  runTask(
    runner,
    `Start-ScheduledTask -TaskName ${powershellLiteral(name)}`,
    `starting ${taskLabel(name)}`,
  );
}

export function stopWindowsTask(runner: Runner, name: string): void {
  runTask(
    runner,
    `Stop-ScheduledTask -TaskName ${powershellLiteral(name)}`,
    `stopping ${taskLabel(name)}`,
  );
}

/** Switches the task off: no trigger starts it until `enableWindowsTask`. */
export function disableWindowsTask(runner: Runner, name: string): void {
  runTask(
    runner,
    `Disable-ScheduledTask -TaskName ${powershellLiteral(name)} | Out-Null`,
    `switching off ${taskLabel(name)}`,
  );
}

export function enableWindowsTask(runner: Runner, name: string): void {
  runTask(
    runner,
    `Enable-ScheduledTask -TaskName ${powershellLiteral(name)} | Out-Null`,
    `switching on ${taskLabel(name)}`,
  );
}

/** The steps around one piece of work that needs a task's program gone (`whileTaskIsOff`). */
export interface TaskOffSteps {
  /** Switch the task off first, so no trigger starts it, and on again after. */
  switchOff: boolean;
  /** End the task's own run: it runs now. */
  stop: boolean;
  /** Ends the program and waits for its port; why the work cannot be done, or null. */
  free: () => Promise<null | string>;
  /** The work; why it failed, or null. */
  work: () => null | Promise<null | string> | string;
  start: () => void;
  /** Start it after a failure too: it ran before. */
  startAfterFailure: boolean;
  /**
   * Leave the task off, and the note there, after a failure: what it runs was not whole before
   * the work, and still is not.
   */
  offAfterFailure?: boolean;
  /**
   * `off` runs before the task is switched off, `on` once it is on again. A process that is killed
   * between them, or a task Windows does not switch on again, leaves what `off` noted.
   */
  note?: undefined | { off: () => void; on: () => void };
}

/**
 * Off, stop, end the program, wait for the port, work, on, start: the one order in which the kit
 * replaces what a task runs. The task is switched on again also when a step fails, unless
 * `offAfterFailure`. Returns why the work was not done or failed, or null.
 */
export async function whileTaskIsOff(
  runner: Runner,
  name: string,
  steps: TaskOffSteps,
): Promise<null | string> {
  steps.note?.off();
  let failure: null | string = null;
  let worked = false;
  try {
    // Inside: a refused step may have switched it off all the same.
    if (steps.switchOff) disableWindowsTask(runner, name);
    if (steps.stop) stopWindowsTask(runner, name);
    failure = (await steps.free()) ?? (await steps.work());
    worked = failure === null;
  } finally {
    if (worked || steps.offAfterFailure !== true) {
      if (steps.switchOff) enableWindowsTask(runner, name);
      steps.note?.on();
      if (worked || steps.startAfterFailure) steps.start();
    }
  }
  return failure;
}

export function removeWindowsTask(runner: Runner, name: string): void {
  runTask(
    runner,
    `Unregister-ScheduledTask -TaskName ${powershellLiteral(name)} -Confirm:$false`,
    `removing ${taskLabel(name)}`,
  );
}

/** The account this process runs as (`MACHINE\user`), asked of Windows itself. */
export function currentAccount(runner: Runner): string {
  const result = runner([
    POWERSHELL,
    ...PS_FLAGS,
    "[System.Security.Principal.WindowsIdentity]::GetCurrent().Name",
  ]);
  const name = result.output.trim().split("\n")[0]?.trim() ?? "";
  if (result.exitCode !== 0 || name === "") {
    throw new Error(
      `could not tell which Windows account this is (exit ${result.exitCode}): ${oneLine(result.output, 300)}`,
    );
  }
  return name;
}

/** Windows paths differ in case between programs: compare them folded, with the ends trimmed. */
function samePath(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

/** True when the registered task's action is the one the kit would write now. */
export function actionMatches(facts: TaskFacts, wanted: TaskAction): boolean {
  if (facts.action === null) return false;
  return (
    samePath(facts.action.execute, wanted.execute) &&
    samePath(facts.action.arguments, wanted.arguments) &&
    samePath(facts.action.workingDirectory, wanted.workingDirectory)
  );
}

/** The command that asks which program listens on `port`: `portHolderFrom` reads its answer. */
export function portHolderQuery(port: number): string[] {
  return [
    POWERSHELL,
    ...PS_FLAGS,
    `Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -in '127.0.0.1','0.0.0.0','::' } | Select-Object -First 1 | ForEach-Object { "$($_.OwningProcess)|$((Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName)" };exit 0`,
  ];
}

/** `node (pid 4)` from that answer; `null` when no program listens there, or Windows did not say. */
export function portHolderFrom(result: { exitCode: number; output: string }): null | string {
  const holder = listener(result);
  return holder === null ? null : `${holder.name} (pid ${holder.pid})`;
}

/** The pid of that program, or null. */
export function portHolderPidFrom(result: { exitCode: number; output: string }): null | number {
  return listener(result)?.pid ?? null;
}

function listener(result: {
  exitCode: number;
  output: string;
}): null | { name: string; pid: number } {
  const [, pid, name] = /^(\d+)\|(.*)$/m.exec(result.output.trim()) ?? [];
  if (result.exitCode !== 0 || pid === undefined) return null;
  return { name: name?.trim() || "a process", pid: Number(pid) };
}

/**
 * A command line as the kit compares it: no quotes (`conhost` writes its program's line again),
 * one slash, one case.
 */
export function comparableLine(line: string): string {
  return line.replaceAll('"', "").replaceAll("/", "\\").trim().toLowerCase();
}

/** A running process: what `endProvedProcesses` needs to prove it and end it. */
export interface ProgramProcess {
  pid: number;
  /** When it was created, as `startTicks` writes it, to the microsecond. */
  created: string;
}

/** A process listing's lines; `what` names the processes in the error of a failed one. */
function listedLines(result: { exitCode: number; output: string }, what: string): string[] {
  if (result.exitCode !== 0) {
    throw new Error(
      `could not ask Windows which ${what} run (exit ${result.exitCode}): ${oneLine(result.output, 300)}`,
    );
  }
  return result.output.split(/\r?\n/).map((line) => line.trim());
}

/** The command that lists the processes of `program`'s file name: `taskProgramProcessesFrom` reads it. */
export function taskProgramQuery(program: TaskProgram): string[] {
  const image = win32.basename(program.execute).replaceAll("'", "\\'");
  return processListCommand(
    `-Filter ${powershellLiteral(`Name='${image}'`)}`,
    "$($_.ProcessId)|$($_.CreationDate.ToFileTimeUtc())|$($_.CommandLine)",
  );
}

/**
 * The processes that run `program`, from the answer to `taskProgramQuery(program)`: of the
 * program's own file name, with a command line that ends with its arguments. The program may sit
 * in another folder than `program.execute` says (an older Bun's). Another program is never in the
 * answer.
 */
export function taskProgramProcessesFrom(
  program: TaskProgram,
  result: { exitCode: number; output: string },
): ProgramProcess[] {
  const lines = listedLines(result, `${win32.basename(program.execute)} processes`);
  const wanted = ` ${comparableLine(program.arguments)}`;
  return lines.flatMap((line) => {
    const [, pid, created, command] = /^(\d+)\|(\d+)\|(.*)$/.exec(line) ?? [];
    if (created === undefined || command === undefined) return [];
    return comparableLine(command).endsWith(wanted) ? [{ pid: Number(pid), created }] : [];
  });
}

/** `taskProgramProcessesFrom` for a caller whose runner waits. */
export function taskProgramProcesses(runner: Runner, program: TaskProgram): ProgramProcess[] {
  return taskProgramProcessesFrom(program, runner(taskProgramQuery(program)));
}

/** A process with its parent, its image name and its command line. */
export interface ProcessRow extends ProgramProcess {
  parent: number;
  /** `node.exe`. */
  name: string;
  /** Empty when Windows does not show it (another account's process). */
  command: string;
}

/** Every process Windows lists with a creation time. */
export function processTable(runner: Runner): ProcessRow[] {
  const lines = listedLines(
    runner(
      processListCommand(
        "| Where-Object CreationDate",
        "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CreationDate.ToFileTimeUtc())|$($_.Name)|$($_.CommandLine)",
      ),
    ),
    "processes",
  );
  return lines.flatMap((line) => {
    const [, pid, parent, created, name, command] =
      /^(\d+)\|(\d+)\|(\d+)\|([^|]*)\|(.*)$/.exec(line) ?? [];
    if (created === undefined || name === undefined || command === undefined) return [];
    return [{ command, created, name, parent: Number(parent), pid: Number(pid) }];
  });
}

/**
 * The processes `roots` started, and what those started, parents before their children. Windows
 * gives a free pid to a new process, so a "child" created before its parent only holds the
 * number of a parent that ended: it is not one.
 */
export function descendantsOf(
  table: readonly ProcessRow[],
  roots: readonly ProgramProcess[],
): ProcessRow[] {
  const seen = new Set(roots.map((root) => root.pid));
  const found: ProcessRow[] = [];
  const parents: ProgramProcess[] = [...roots];
  // The list grows while it is walked, so a child's own children are reached too.
  for (const parent of parents) {
    for (const row of table) {
      if (row.parent !== parent.pid || seen.has(row.pid)) continue;
      if (BigInt(row.created) < BigInt(parent.created)) continue;
      seen.add(row.pid);
      found.push(row);
      parents.push(row);
    }
  }
  return found;
}

/** Whether the kernel's start time is the listed one: the listing drops the last digit. */
function sameStart(ticks: string, listed: string): boolean {
  const gap = BigInt(ticks) - BigInt(listed);
  return gap > -10n && gap < 10n;
}

/**
 * Ends the process `pid` only while its start time is still `ticks`: the handle taken first
 * keeps the number from going to another process meanwhile. Prints `ended`, `gone` or `left`.
 */
function endScript(pid: number, ticks: string): string {
  return [
    `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    `if($null -eq $p){'gone'}else{$null=$p.Handle;if($p.StartTime.ToFileTimeUtc() -eq ${ticks}){$p.Kill();if($p.WaitForExit(5000)){'ended'}else{'left'}}else{'left'}}`,
  ].join(";");
}

/**
 * Ends each of `processes`, in that order. A process is ended only when it is proved: the
 * kernel's start time is the one the listing gave. One that cannot be proved, or that Windows
 * will not end, stays and is in `left`.
 */
export function endProvedProcesses(
  runner: Runner,
  processes: readonly ProgramProcess[],
  ticksOf: (pid: number) => string | null = startTicks,
): { ended: number[]; left: number[] } {
  const ended: number[] = [];
  const left: number[] = [];
  for (const { pid, created } of processes) {
    const ticks = ticksOf(pid);
    const proved = ticks !== null && sameStart(ticks, created);
    // No process started at -1: an unproved one is only asked whether it is still there.
    const answer = runner([POWERSHELL, ...PS_FLAGS, endScript(pid, proved ? ticks : "-1")]);
    const word = answer.output.trim();
    if (word === "ended") ended.push(pid);
    else if (word !== "gone") left.push(pid);
  }
  return { ended, left };
}

/**
 * Ends every process that runs `program`: each is found by its command line and proved by its
 * start time (`endProvedProcesses`).
 */
export function endTaskProgram(
  runner: Runner,
  program: TaskProgram,
  ticksOf: (pid: number) => string | null = startTicks,
): { ended: number[]; left: number[] } {
  return endProvedProcesses(runner, taskProgramProcesses(runner, program), ticksOf);
}
