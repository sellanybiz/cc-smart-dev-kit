/**
 * A per-user Scheduled Task on Windows: the task's definition (the XML that registers it),
 * the PowerShell commands that register, ask about, start, stop and remove it, and the
 * comparison of what Windows holds with what the kit writes. The caller says what the task
 * is: its name, action, triggers, priority and restart rule.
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

import { oneLine } from "../gateway/plain-text";
import type { Runner } from "../gateway/service";
import { powershellLiteral } from "../shell/powershell";

const POWERSHELL = "powershell";
const PS_FLAGS = ["-NoProfile", "-NonInteractive", "-Command"];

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
  /** The last run's result code (0: it ran and exited 0), or null when there is none. */
  lastResult: null | number;
  /** When Task Scheduler last started the task, in milliseconds; left out when it never did. */
  lastRunAt?: number;
  action: null | TaskAction;
}

/** Task Scheduler gives a task that never ran a date in 1999, or the zero date. */
const NEVER_RAN_BEFORE = Date.UTC(2000, 0, 1);

/** When Task Scheduler starts the task by itself: at the person's logon. */
export type TaskTrigger = { kind: "logon" };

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
  }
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
    `if($null -eq $t){'registered=false'}else{$a=@($t.Actions)[0];$i=Get-ScheduledTaskInfo -TaskName $n;'registered=true'`,
    `'state='+$t.State`,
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
    return { action: null, lastResult: null, registered: false, state: "not registered" };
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
