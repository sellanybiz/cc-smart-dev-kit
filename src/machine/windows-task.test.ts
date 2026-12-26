/**
 * The Scheduled Task driver (`windows-task.ts`) with a fake PowerShell, on any system: the
 * definition of a task that is not the router's, the commands that act on it, and the
 * reading of Windows' answers. The router's own definition is pinned in
 * `src/gateway/commands.test.ts`. No test registers or starts a task; on Windows one hands
 * a definition to Task Scheduler's own parser, which registers nothing, and one starts a
 * stand-in program under a headless `conhost` and ends it again.
 */
import { describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { until } from "../testing/until";
import {
  actionMatches,
  checkTaskPath,
  currentAccount,
  disableWindowsTask,
  enableWindowsTask,
  endTaskProgram,
  headlessAction,
  headlessProgram,
  portHolderFrom,
  portHolderQuery,
  registerWindowsTask,
  removeWindowsTask,
  renderTaskXml,
  startWindowsTask,
  stopWindowsTask,
  switchedOff,
  type TaskDefinition,
  taskProgramProcesses,
  whileTaskIsOff,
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

  test("a minute trigger starts the task each minute, from a fixed day, for good", () => {
    const xml = renderTaskXml({
      ...DEFINITION,
      triggers: [{ kind: "logon" }, { kind: "every-minute" }],
    });
    expect(xml).toContain(`    </LogonTrigger>
    <TimeTrigger>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>2000-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>`);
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

describe("a program with no window", () => {
  const program = {
    arguments: '--no-env-file "C:\\Users\\a b\\router.js"',
    execute: "C:\\Users\\a b\\bun.exe",
    workingDirectory: "C:\\Users\\a b",
  };

  test("runs under a headless conhost, which gets the program's line", () => {
    expect(headlessAction(program, "C:\\Windows")).toEqual({
      arguments: '--headless "C:\\Users\\a b\\bun.exe" --no-env-file "C:\\Users\\a b\\router.js"',
      execute: "C:\\Windows\\System32\\conhost.exe",
      workingDirectory: "C:\\Users\\a b",
    });
    expect(() => headlessAction({ ...program, execute: 'C:\\a"b' }, "C:\\Windows")).toThrow(
      "in the task's definition",
    );
  });

  test("the program is read back from such an action, and from no other", () => {
    expect(headlessProgram(headlessAction(program, "C:\\Windows"))).toEqual({
      arguments: program.arguments,
      execute: program.execute,
    });
    expect(headlessProgram(program)).toBeNull();
  });
});

/**
 * A PowerShell that lists `running` (one line per process) and answers each end with what
 * `ends` says for that pid.
 */
function processes(running: string[], ends: Record<number, string> = {}) {
  const commands: string[] = [];
  const runner = (cmd: string[]) => {
    const script = cmd.at(-1) ?? "";
    commands.push(script);
    if (script.includes("Win32_Process")) return { exitCode: 0, output: running.join("\r\n") };
    const pid = Number(/Get-Process -Id (\d+)/.exec(script)?.[1]);
    return { exitCode: 0, output: `${ends[pid] ?? "left"}\r\n` };
  };
  return { runner, commands };
}

const ROUTER = {
  arguments: '--no-env-file "C:\\Users\\me\\router.js"',
  execute: "C:\\bun\\bun.exe",
};

describe("the program a task runs", () => {
  test("its processes are those with its name and its arguments, however quoted", () => {
    const { runner, commands } = processes([
      // As Task Scheduler starts a task's program.
      '10|1000|"C:\\bun\\bun.exe" --no-env-file "C:\\Users\\me\\router.js"',
      // As `conhost` writes its program's line again: no quotes, and an older Bun.
      "11|1100|C:\\old\\bun.exe --no-env-file c:/users/ME/router.js",
      // Another script, a longer name, an argument after it, a name that only ends like it.
      "12|1200|C:\\bun\\bun.exe --no-env-file C:\\Users\\me\\other.js",
      "13|1300|C:\\bun\\bun.exe --no-env-file C:\\Users\\me\\router.json",
      "14|1400|C:\\bun\\bun.exe --no-env-file C:\\Users\\me\\router.js --port 1",
      "15|1500|C:\\bun\\bun.exe --x--no-env-file C:\\Users\\me\\router.js",
      // A process whose line cannot be read.
      "16|1600|",
    ]);
    expect(taskProgramProcesses(runner, ROUTER)).toEqual([
      { created: "1000", pid: 10 },
      { created: "1100", pid: 11 },
    ]);
    expect(commands[0]).toContain("Get-CimInstance Win32_Process -Filter 'Name=''bun.exe'''");
  });

  test("a failed listing is an error, never an empty list", () => {
    expect(() =>
      taskProgramProcesses(() => ({ exitCode: 1, output: "Access is denied." }), ROUTER),
    ).toThrow("could not ask Windows which bun.exe processes run (exit 1): Access is denied.");
  });

  test("a process is ended only when its start time is the listed one", () => {
    const line = (pid: number, created: string) =>
      `${pid}|${created}|"C:\\bun\\bun.exe" ${ROUTER.arguments}`;
    const { runner, commands } = processes(
      [
        line(10, "133000000000000000"),
        line(11, "133000000000000000"),
        line(12, "133000000000000000"),
        line(13, "133000000000000000"),
        line(14, "133000000000000000"),
      ],
      { 10: "ended", 13: "gone", 14: "left" },
    );
    const ticks: Record<number, string | null> = {
      // The listing drops the last digit of the kernel's time.
      10: "133000000000000007",
      11: "133000000000000010",
      12: null,
      13: null,
      14: "133000000000000000",
    };
    expect(endTaskProgram(runner, ROUTER, (pid) => ticks[pid] ?? null)).toEqual({
      ended: [10],
      left: [11, 12, 14],
    });
    const asked = commands.slice(1).map((script) => /-eq (-?\d+)\)/.exec(script)?.[1]);
    // A process that is not proved is asked about with a time no process has.
    expect(asked).toEqual(["133000000000000007", "-1", "-1", "-1", "133000000000000000"]);
  });
});

describe("what listens on a port", () => {
  test("is named with its pid, and nothing when Windows names none", () => {
    expect(portHolderQuery(20100).at(-1)).toContain("-LocalPort 20100 ");
    expect(portHolderFrom({ exitCode: 0, output: "4711|node\r\n" })).toBe("node (pid 4711)");
    expect(portHolderFrom({ exitCode: 0, output: "4|\r\n" })).toBe("a process (pid 4)");
    expect(portHolderFrom({ exitCode: 0, output: "" })).toBeNull();
    expect(portHolderFrom({ exitCode: 1, output: "4711|node" })).toBeNull();
  });
});

describe("the commands on a task", () => {
  test("switching a task off and on names it", () => {
    const { runner, scripts } = powershell();
    disableWindowsTask(runner, "example-task");
    enableWindowsTask(runner, "example-task");
    expect(scripts()).toEqual([
      "Disable-ScheduledTask -TaskName 'example-task' | Out-Null",
      "Enable-ScheduledTask -TaskName 'example-task' | Out-Null",
    ]);
  });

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

  test("switched off is the task's own setting, whatever its state says", () => {
    const facts = (output: string) => windowsTaskFacts(powershell(output).runner, "t");
    const { runner, scripts } = powershell("registered=false\n");
    windowsTaskFacts(runner, "t");
    expect(scripts()[0]).toContain("'enabled='+$t.Settings.Enabled");
    // A plain disable while the program runs: Windows still says Running.
    expect(switchedOff(facts("registered=true\nstate=Running\nenabled=False\n"))).toBe(true);
    expect(switchedOff(facts("registered=true\nstate=Disabled\nenabled=False\n"))).toBe(true);
    expect(switchedOff(facts("registered=true\nstate=Ready\nenabled=True\n"))).toBe(false);
    expect(switchedOff(facts("registered=false\n"))).toBe(false);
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
    enabled: true,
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

/** The kit's own runner, hidden: these tests read processes, and end only ones they started. */
function realRunner(cmd: string[]) {
  const run = Bun.spawnSync(cmd, { stderr: "pipe", stdout: "pipe", windowsHide: true });
  return { exitCode: run.exitCode, output: `${run.stdout.toString()}${run.stderr.toString()}` };
}

describe.skipIf(process.platform !== "win32")("on this Windows", () => {
  test("Task Scheduler's own parser reads both triggers and the headless action", () => {
    const action = headlessAction(DEFINITION.action, "C:\\Windows");
    const script = [
      "$x=[Console]::In.ReadToEnd()",
      "$s=New-Object -ComObject Schedule.Service",
      "$s.Connect()",
      "$t=$s.NewTask(0)",
      "$t.XmlText=$x",
      "'types='+((@($t.Triggers)|ForEach-Object{$_.Type}) -join ',')",
      "'every='+@($t.Triggers)[1].Repetition.Interval",
      "'arguments='+@($t.Actions)[0].Arguments",
    ].join(";");
    const run = Bun.spawnSync(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], {
      stdin: new TextEncoder().encode(
        renderTaskXml({
          ...DEFINITION,
          action,
          triggers: [{ kind: "logon" }, { kind: "every-minute" }],
        }),
      ),
      windowsHide: true,
    });
    const lines = `${run.stdout.toString()}${run.stderr.toString()}`.split(/\r?\n/);
    // 9 is a logon trigger, 1 a time trigger.
    expect(lines).toContain("types=9,1");
    expect(lines).toContain("every=PT1M");
    expect(lines).toContain(`arguments=${action.arguments}`);
  });

  test("a headless conhost hands the program its line, and the program is found and ended", async () => {
    // Spaces and a letter outside the console's code page, in the program's path and its script's.
    const folder = join(tempDir("windows-task"), "a b é ő");
    mkdirSync(folder);
    const bun = join(folder, "bun.exe");
    copyFileSync(process.execPath, bun);
    // It writes what it got, then stays; the timer ends it should the test die first.
    const standIn = (name: string) => {
      const script = join(folder, name);
      writeFileSync(
        script,
        `require("node:fs").writeFileSync(__filename + ".up", JSON.stringify(process.argv.slice(1)));
setTimeout(() => process.exit(), 60_000);`,
      );
      return script;
    };
    const mine = standIn("router.js");
    const other = standIn("other.js");
    const program = { arguments: `--no-env-file "${mine}"`, execute: bun };
    const action = headlessAction(
      { ...program, workingDirectory: folder },
      process.env.SystemRoot ?? "C:\\Windows",
    );
    // The line exactly as Task Scheduler gives it: the program, then the arguments as written.
    // The pipes stay open: a `conhost` handed an input that is at its end closes at once.
    const conhost = Bun.spawn([action.execute, action.arguments], {
      cwd: folder,
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    const bystander = Bun.spawn([bun, "--no-env-file", other], {
      stdio: ["ignore", "ignore", "ignore"],
      windowsHide: true,
    });
    try {
      await until(() => existsSync(`${mine}.up`) && existsSync(`${other}.up`), 30_000);
      expect(JSON.parse(readFileSync(`${mine}.up`, "utf8"))).toEqual([mine]);
      expect(taskProgramProcesses(realRunner, program)).toHaveLength(1);
      const { ended, left } = endTaskProgram(realRunner, program);
      expect(ended).toHaveLength(1);
      expect(left).toEqual([]);
      expect(taskProgramProcesses(realRunner, program)).toEqual([]);
      // `conhost` ends with its program, and with 0 although the program was killed: the task's
      // last result says nothing. Another script of the same Bun is left alone.
      expect(await conhost.exited).toBe(0);
      expect(bystander.exitCode).toBeNull();
    } finally {
      conhost.kill();
      bystander.kill();
      await Promise.all([conhost.exited, bystander.exited]);
    }
  }, 60_000);

  test("the program that listens on a port is this one", () => {
    const server = Bun.serve({ fetch: () => new Response(), hostname: "127.0.0.1", port: 0 });
    try {
      const port = server.port as number;
      expect(portHolderFrom(realRunner(portHolderQuery(port)))).toBe(`bun (pid ${process.pid})`);
    } finally {
      server.stop(true);
    }
  }, 60_000);
});

describe("work done while a task is switched off", () => {
  /** The order of everything the helper does, by name. */
  function recorded(
    over: Partial<Parameters<typeof whileTaskIsOff>[2]> = {},
    refused: null | string = null,
  ) {
    const events: string[] = [];
    const runner = (cmd: string[]) => {
      const verb = cmd.at(-1)?.split("-ScheduledTask")[0]?.toLowerCase() ?? "";
      events.push(verb);
      return { exitCode: verb === refused ? 1 : 0, output: "" };
    };
    const run = () =>
      whileTaskIsOff(runner, "t", {
        free: async () => {
          events.push("free");
          return null;
        },
        note: { off: () => events.push("note off"), on: () => events.push("note on") },
        start: () => events.push("start"),
        startAfterFailure: false,
        stop: true,
        switchOff: true,
        work: () => {
          events.push("work");
          return null;
        },
        ...over,
      });
    return { events, run };
  }

  test("off, stop, end the program and wait, work, on, start; noted around it", async () => {
    const { events, run } = recorded();
    expect(await run()).toBeNull();
    expect(events).toEqual([
      "note off",
      "disable",
      "stop",
      "free",
      "work",
      "enable",
      "note on",
      "start",
    ]);
  });

  test("no work when the program cannot be freed; the task is on again", async () => {
    const { events, run } = recorded({ free: async () => "it still runs" });
    expect(await run()).toBe("it still runs");
    expect(events).toEqual(["note off", "disable", "stop", "enable", "note on"]);
    const again = recorded({ free: async () => "it still runs", startAfterFailure: true });
    await again.run();
    expect(again.events.slice(-3)).toEqual(["enable", "note on", "start"]);
  });

  test("a refused switch-off or start leaves no note; a refused switch-on does", async () => {
    const off = recorded({}, "disable");
    await expect(off.run()).rejects.toThrow("switching off the task t");
    expect(off.events).toEqual(["note off", "disable", "enable", "note on"]);
    const start = recorded({
      start: () => {
        throw new Error("refused");
      },
    });
    await expect(start.run()).rejects.toThrow("refused");
    expect(start.events.slice(-2)).toEqual(["enable", "note on"]);
    const on = recorded({}, "enable");
    await expect(on.run()).rejects.toThrow("switching on the task t");
    expect(on.events).not.toContain("note on");
  });

  test("a work that throws: the task is on again, and the error goes on", async () => {
    const { events, run } = recorded({
      work: () => {
        throw new Error("boom");
      },
    });
    await expect(run()).rejects.toThrow("boom");
    expect(events.slice(-2)).toEqual(["enable", "note on"]);
  });

  test("with offAfterFailure, only work that is done switches it on again", async () => {
    const failed = recorded({ offAfterFailure: true, startAfterFailure: true, work: () => "no" });
    expect(await failed.run()).toBe("no");
    expect(failed.events).toEqual(["note off", "disable", "stop", "free"]);
    const done = recorded({ offAfterFailure: true });
    expect(await done.run()).toBeNull();
    expect(done.events.slice(-3)).toEqual(["enable", "note on", "start"]);
  });

  test("a work that never returns leaves the note, and the task off", async () => {
    // As a killed process: nothing after the work runs.
    const { events, run } = recorded({ work: () => new Promise(() => {}) });
    void run();
    await Bun.sleep(1);
    expect(events).toEqual(["note off", "disable", "stop", "free"]);
  });

  test("a task that is not there, or does not run, is not switched or stopped", async () => {
    const { events, run } = recorded({ note: undefined, stop: false, switchOff: false });
    await run();
    expect(events).toEqual(["free", "work", "start"]);
  });
});
