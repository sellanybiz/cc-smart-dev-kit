/**
 * The Scheduled Task driver (`windows-task.ts`) with a fake PowerShell, on any system: the
 * definition of a task that is not the router's, the commands that act on it, and the
 * reading of Windows' answers. The router's own definition is pinned in
 * `src/gateway/commands.test.ts`. No test registers or starts a task; on Windows one hands
 * a definition to Task Scheduler's own parser, which registers nothing.
 */
import { describe, expect, test } from "bun:test";
import {
  actionMatches,
  checkTaskPath,
  currentAccount,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  startWindowsTask,
  stopWindowsTask,
  type TaskDefinition,
  windowsTaskFacts,
} from "./windows-task";

const DEFINITION: TaskDefinition = {
  account: "MACHINE\\me",
  action: {
    arguments: '--headless "C:\\bin\\hc.exe" & more',
    execute: "C:\\Windows\\System32\\conhost.exe",
    workingDirectory: "C:\\Users\\me",
  },
  comment: ["example-task: what it is.", "Second line."],
  description: "Starts <things> at sign-in.",
  priority: 5,
  restartOnFailure: null,
  triggers: [{ kind: "logon" }],
};

/** A PowerShell that answers the same to everything, and keeps what it was asked. */
function powershell(output = "", exitCode = 0) {
  const commands: string[][] = [];
  const runner = (cmd: string[]) => {
    commands.push(cmd);
    return { exitCode, output };
  };
  return { runner, commands, scripts: () => commands.map((cmd) => cmd.at(-1)) };
}

describe("the definition of a task", () => {
  test("holds what the caller said, markup escaped", () => {
    const xml = renderTaskXml(DEFINITION);
    expect(xml.split("\n").slice(0, 3)).toEqual([
      '<?xml version="1.0"?>',
      "<!-- example-task: what it is.",
      "     Second line. -->",
    ]);
    expect(xml).toContain("<Description>Starts &lt;things&gt; at sign-in.</Description>");
    expect(xml).toContain("<Priority>5</Priority>\n  </Settings>");
    expect(xml).toContain('<Arguments>--headless "C:\\bin\\hc.exe" &amp; more</Arguments>');
    expect(xml).toContain(
      "<LogonTrigger>\n      <Enabled>true</Enabled>\n      <UserId>MACHINE\\me</UserId>",
    );
    expect(xml).not.toContain("RestartOnFailure");
  });

  test("a restart rule is written when asked for", () => {
    const xml = renderTaskXml({
      ...DEFINITION,
      restartOnFailure: { count: 2, intervalMinutes: 5 },
    });
    expect(xml).toContain(`    <Priority>5</Priority>
    <RestartOnFailure>
      <Interval>PT5M</Interval>
      <Count>2</Count>
    </RestartOnFailure>
  </Settings>`);
  });

  test("refuses a path a definition cannot hold", () => {
    for (const path of ['C:\\a"b', "C:\\a\nb"]) {
      expect(() => checkTaskPath(path)).toThrow("in the task's definition");
      expect(() =>
        renderTaskXml({ ...DEFINITION, action: { ...DEFINITION.action, execute: path } }),
      ).toThrow("in the task's definition");
    }
  });
});

describe("the commands on a task", () => {
  test("register, start, stop and remove name the task, quoted", () => {
    const { runner, commands, scripts } = powershell();
    registerWindowsTask(runner, "example-task", "C:\\Users\\O’Brien\\task.xml");
    startWindowsTask(runner, "example-task");
    stopWindowsTask(runner, "example-task");
    removeWindowsTask(runner, "example-task");
    expect(scripts()).toEqual([
      "Register-ScheduledTask -TaskName 'example-task' -Xml (Get-Content -Raw -Encoding UTF8 -LiteralPath 'C:\\Users\\O’’Brien\\task.xml') -Force | Out-Null",
      "Start-ScheduledTask -TaskName 'example-task'",
      "Stop-ScheduledTask -TaskName 'example-task'",
      "Unregister-ScheduledTask -TaskName 'example-task' -Confirm:$false",
    ]);
    expect(commands[0]?.slice(0, -1)).toEqual([
      "powershell",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
    ]);
  });

  test("a command that fails says which task and what PowerShell said", () => {
    const { runner } = powershell("Access is denied.", 1);
    expect(() => startWindowsTask(runner, "example-task")).toThrow(
      "starting the task example-task failed (exit 1): Access is denied.",
    );
    expect(() => windowsTaskFacts(runner, "example-task")).toThrow(
      "could not ask Windows about the task example-task (exit 1): Access is denied.",
    );
  });

  test("facts ask about the task by its name", () => {
    const { runner, scripts } = powershell("registered=false\n");
    expect(windowsTaskFacts(runner, "example-task").registered).toBe(false);
    expect(scripts()[0]).toStartWith("$n='example-task';$t=Get-ScheduledTask -TaskName $n ");
  });

  test("facts hold when the task last ran; a task that never ran has none", () => {
    const ranAt = (ran: string) =>
      windowsTaskFacts(powershell(`registered=true\nstate=Ready\nran=${ran}\n`).runner, "t")
        .lastRunAt;
    expect(ranAt("2026-12-26T09:00:00.0000000Z")).toBe(Date.UTC(2026, 11, 26, 9));
    // Task Scheduler's date for a task that never ran, in two time zones, and the zero date.
    expect(ranAt("1999-11-29T19:00:00.0000000Z")).toBeUndefined();
    expect(ranAt("1999-11-30T08:00:00.0000000Z")).toBeUndefined();
    expect(ranAt("0001-01-01T00:00:00.0000000")).toBeUndefined();
    expect(ranAt("")).toBeUndefined();
  });

  test("Windows says who this is; no answer is an error", () => {
    expect(currentAccount(powershell("MACHINE\\me\r\n").runner)).toBe("MACHINE\\me");
    for (const { runner } of [powershell("", 0), powershell("denied", 1)]) {
      expect(() => currentAccount(runner)).toThrow("could not tell which Windows account");
    }
  });
});

describe("comparing what Windows holds with what the kit writes", () => {
  const facts = (action: TaskDefinition["action"] | null) => ({
    action,
    lastResult: null,
    registered: true,
    state: "Ready",
  });
  const { action } = DEFINITION;

  test("the same action, case and outer spaces aside", () => {
    expect(
      actionMatches(facts({ ...action, execute: ` ${action.execute.toUpperCase()} ` }), action),
    ).toBe(true);
  });

  test("any part that differs, or no action, is another task", () => {
    for (const part of ["arguments", "execute", "workingDirectory"] as const) {
      expect(actionMatches(facts({ ...action, [part]: "other" }), action)).toBe(false);
    }
    expect(actionMatches(facts(null), action)).toBe(false);
  });
});

describe.skipIf(process.platform !== "win32")("Task Scheduler's own parser", () => {
  test("reads a definition with no restart rule, and registers nothing", () => {
    // The XML comes on stdin, so no quoting of it reaches PowerShell's command line.
    const script = [
      "$x=[Console]::In.ReadToEnd()",
      "$s=New-Object -ComObject Schedule.Service",
      "$s.Connect()",
      "$t=$s.NewTask(0)",
      "$t.XmlText=$x",
      "'priority='+$t.Settings.Priority",
      "'arguments='+@($t.Actions)[0].Arguments",
    ].join(";");
    const run = Bun.spawnSync(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], {
      stdin: new TextEncoder().encode(renderTaskXml(DEFINITION)),
    });
    const lines = `${run.stdout.toString()}${run.stderr.toString()}`.split(/\r?\n/);
    expect(lines).toContain("priority=5");
    expect(lines).toContain(`arguments=${DEFINITION.action.arguments}`);
  });
});
