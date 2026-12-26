/**
 * OmniRoute's Scheduled Task on Windows, against a fake Task Scheduler and a fake process table:
 * no test registers a task, ends a process or runs a package manager. Two tests on Windows only
 * ask the real system, and change nothing: Task Scheduler's parser reads the definition, and
 * PowerShell lists the processes.
 */
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { saveConfig } from "../gateway/config";
import { headlessAction, processTable } from "../machine/windows-task";
import { tempDir } from "../testing/temp";
import { type OmnirouteContext, readState, runOmniroute, stateFile } from "./commands";
import { findOmniroute } from "./install";
import {
  OMNIROUTE_TASK_NAME,
  omnirouteProgram,
  omnirouteTaskDoctorLine,
  omnirouteTaskFile,
  removeOmnirouteTask,
  renderOmnirouteTask,
  setUpOmnirouteTask,
} from "./service-windows";

const DAY = 86_400_000;
const now = Date.parse("2026-10-16T12:00:00Z");
const PORT = 20128;
const CANNOT_CHMOD = process.platform === "win32";

interface FakeProcess {
  pid: number;
  parent: number;
  created: bigint;
  name: string;
  command: string;
}

/** The kernel's start time: the listing's, with the digit the listing drops. */
const ticks = (one: FakeProcess): string => String(one.created + 5n);

function registryBody(): string {
  return JSON.stringify({
    time: {
      "3.8.51": new Date(now - 10 * DAY).toISOString(),
      "3.9.0": new Date(now - 4 * DAY).toISOString(),
    },
    versions: { "3.8.51": {}, "3.9.0": {} },
  });
}

const unescapeXml = (text: string): string =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

/** A Windows machine with a global npm install of OmniRoute, in a temp home. */
function windows() {
  const home = tempDir("omniroute-windows");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const appData = join(home, "AppData", "Roaming");
  const prefix = join(appData, "npm");
  const folder = join(prefix, "node_modules", "omniroute");
  const entry = join(folder, "bin", "omniroute.mjs");
  const server = join(folder, "dist", "server-ws.mjs");
  mkdirSync(join(folder, "bin"), { recursive: true });
  const setVersion = (version: string) =>
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "omniroute", version }));
  setVersion("3.8.51");
  writeFileSync(entry, "// the program\n");
  writeFileSync(join(prefix, "omniroute.cmd"), "@echo off\r\n");
  writeFileSync(join(prefix, "npm.cmd"), "@echo off\r\n");
  mkdirSync(join(home, "nodejs"), { recursive: true });
  writeFileSync(join(home, "nodejs", "node.exe"), "");
  const node = realpathSync(join(home, "nodejs", "node.exe"));
  saveConfig(paths.gatewayConfigFile, {
    aliases: {},
    anthropicBaseUrl: "https://api.anthropic.com",
    backends: { omniroute: { apiKey: "omni_key_a1b2", baseUrl: `http://127.0.0.1:${PORT}` } },
    port: 20100,
    slots: { "cc-smart-dev-kit-scout": ["omniroute:glm-5.3-flash"] },
    timeouts: { firstByteMs: 60_000 },
    version: 1,
  });

  const clock = { now };
  const events: string[] = [];
  const said: string[] = [];
  const processes: FakeProcess[] = [];
  let nextPid = 100;
  let task: null | { state: string; execute: string; arguments: string; working: string } = null;
  const fail = { install: false };
  /** Another program that holds the port, by pid. */
  let foreignHolder: null | number = null;

  const spawn = (name: string, command: string, parent = 4): FakeProcess => {
    nextPid += 1;
    const one = {
      command,
      created: 133_000_000_000_000_000n + BigInt(nextPid) * 10n,
      name,
      parent,
      pid: nextPid,
    };
    processes.push(one);
    return one;
  };
  const serverChild = (parent: number) =>
    spawn("node.exe", `"${node}" --max-old-space-size=4096 "${server}"`, parent);
  /** `omniroute serve`: a supervisor, and the server it starts. */
  const serve = (command: string) => {
    const supervisor = spawn("node.exe", command);
    serverChild(supervisor.pid);
    // The hidden child's console host, as Windows lists it.
    spawn("conhost.exe", "\\??\\C:\\Windows\\system32\\conhost.exe 0x4", supervisor.pid);
    return supervisor;
  };
  const listening = (): FakeProcess | undefined =>
    processes.find((one) => one.pid === foreignHolder) ??
    processes.find((one) => one.command.includes("server-ws.mjs"));
  const ok = (output = "") => ({ exitCode: 0, output });
  const role = (one: FakeProcess) =>
    one.command.includes("server-ws.mjs") ? "server" : "supervisor";

  const powershell = (script: string) => {
    if (script.includes("Get-ScheduledTask -TaskName $n")) {
      return ok(
        task === null
          ? "registered=false"
          : `registered=true\nstate=${task.state}\nlast=0\nexecute=${task.execute}\narguments=${task.arguments}\nworking=${task.working}`,
      );
    }
    if (script.startsWith("Register-ScheduledTask")) {
      const xml = readFileSync(/-LiteralPath '([^']+)'/.exec(script)?.[1] ?? "", "utf8");
      const tag = (name: string) =>
        unescapeXml(new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? "");
      events.push("register");
      task = {
        arguments: tag("Arguments"),
        execute: tag("Command"),
        state: "Ready",
        working: tag("WorkingDirectory"),
      };
      return ok();
    }
    if (script.startsWith("Start-ScheduledTask")) {
      events.push("start");
      if (task === null || task.state === "Disabled") return { exitCode: 1, output: "disabled" };
      task.state = "Running";
      const [, execute, rest] = /^--headless "([^"]+)" (.*)$/.exec(task.arguments) ?? [];
      serve(`"${execute}" ${rest}`);
      return ok();
    }
    for (const [command, event, state] of [
      ["Stop-ScheduledTask", "stop", "Ready"],
      ["Disable-ScheduledTask", "disable", "Disabled"],
      ["Enable-ScheduledTask", "enable", "Ready"],
    ] as const) {
      if (!script.startsWith(command)) continue;
      events.push(event);
      if (task !== null) task.state = state;
      return ok();
    }
    if (script.startsWith("Unregister-ScheduledTask")) {
      events.push("unregister");
      task = null;
      return ok();
    }
    if (script.includes("Win32_Process -Filter")) {
      const image = /Name=''([^']+)''/.exec(script)?.[1];
      return ok(
        processes
          .filter((one) => one.name === image)
          .map((one) => `${one.pid}|${one.created}|${one.command}`)
          .join("\r\n"),
      );
    }
    if (script.includes("Win32_Process")) {
      return ok(
        processes
          .map((one) => `${one.pid}|${one.parent}|${one.created}|${one.name}|${one.command}`)
          .join("\r\n"),
      );
    }
    if (script.startsWith("Get-NetTCPConnection")) {
      const holder = listening();
      return ok(holder === undefined ? "" : `${holder.pid}|${holder.name.replace(".exe", "")}`);
    }
    const pid = Number(/Get-Process -Id (\d+)/.exec(script)?.[1]);
    const at = processes.findIndex((one) => one.pid === pid);
    const one = processes[at];
    if (one === undefined) return ok("gone");
    if (!script.includes(`-eq ${ticks(one)})`)) return ok("left");
    processes.splice(at, 1);
    events.push(`end ${role(one)}`);
    // A supervisor that still runs starts its server again.
    if (role(one) === "server" && processes.some((other) => other.pid === one.parent)) {
      serverChild(one.parent);
    }
    return ok("ended");
  };

  const ctx: OmnirouteContext = {
    confirm: null,
    env: { APPDATA: appData, HOME: home, USERDOMAIN: "MACHINE", USERNAME: "me" },
    health: async (url) => {
      if (listening() === undefined) throw new Error("Unable to connect.");
      return url.endsWith("/v1/models")
        ? Response.json({ data: [{ id: "glm-5.3-flash" }] })
        : Response.json({ choices: [{ message: { content: "ready" } }] });
    },
    now: () => clock.now,
    paths,
    platform: "win32",
    registry: async () => new Response(registryBody()),
    runner: (cmd) => {
      if (cmd[0] === "powershell") return powershell(cmd.at(-1) ?? "");
      events.push("install");
      if (fail.install) {
        fail.install = false;
        return { exitCode: 1, output: "npm error EPERM" };
      }
      setVersion(cmd.at(-1)?.split("@").at(-1) ?? "");
      return ok("changed 1 package");
    },
    say: (line) => said.push(line),
    sleep: async (ms) => {
      clock.now += ms;
    },
    startTicks: (pid) => {
      const one = processes.find((other) => other.pid === pid);
      return one === undefined ? null : ticks(one);
    },
    systemd: false,
    systemFolders: [],
    which: (command) =>
      command === "node" ? node : command === "powershell" ? "powershell" : null,
  };

  return {
    ctx,
    entry,
    events,
    fail,
    folder,
    home,
    node,
    paths,
    processes,
    said,
    serve,
    spawn,
    task: () => task,
    /** Another program on the port. */
    holdPort: () => {
      foreignHolder = spawn("other.exe", "C:\\other\\other.exe").pid;
    },
    /** As a person would by hand, in Task Scheduler. */
    switchOff: () => {
      if (task !== null) task.state = "Disabled";
    },
    text: () => said.join("\n"),
    /** The task made and running, with the events of making it forgotten. */
    installTask: async () => {
      expect(await setUpOmnirouteTask(ctx)).toBe("written");
      events.length = 0;
      said.length = 0;
    },
  };
}

/** The pids running OmniRoute's files. */
const running = (world: ReturnType<typeof windows>): number[] =>
  world.processes.filter((one) => one.command.includes("omniroute")).map((one) => one.pid);

describe("finding it on Windows", () => {
  test("npm's global folder under APPDATA, with npm.cmd as the manager", () => {
    const world = windows();
    const found = findOmniroute({
      env: world.ctx.env,
      paths: world.paths,
      systemFolders: [],
      which: () => null,
    });
    expect(found.install).toEqual({
      folder: world.folder,
      kind: "npm",
      manager: join(world.folder, "..", "..", "npm.cmd"),
      version: "3.8.51",
    });
  });

  test("another npm prefix, found by the omniroute.cmd on PATH", () => {
    const world = windows();
    const found = findOmniroute({
      env: {},
      paths: world.paths,
      systemFolders: [],
      which: (command) =>
        command === "omniroute" ? join(world.folder, "..", "..", "omniroute.cmd") : null,
    });
    expect(found.install?.folder).toBe(realpathSync(world.folder));
  });
});

describe("setting the task up", () => {
  test("a headless task with Node, at sign-in and every minute, started at once", async () => {
    const world = windows();
    expect(await setUpOmnirouteTask(world.ctx)).toBe("written");
    expect(OMNIROUTE_TASK_NAME).toBe("cc-smart-dev-kit-omniroute");
    const xml = readFileSync(omnirouteTaskFile(world.paths), "utf8");
    expect(xml).toContain("<LogonTrigger>");
    expect(xml).toContain("<Interval>PT1M</Interval>");
    expect(xml).toContain("<UserId>MACHINE\\me</UserId>");
    expect(world.task()?.execute).toBe("C:\\Windows\\System32\\conhost.exe");
    expect(world.task()?.arguments).toBe(
      `--headless "${world.node}" --title=cc-smart-dev-kit-omniroute "${world.entry}" serve --no-open --no-tray`,
    );
    expect(world.events).toEqual(["register", "start"]);
    expect(world.text()).toContain("+ the task cc-smart-dev-kit-omniroute");
  });

  test("a second run changes nothing", async () => {
    const world = windows();
    await world.installTask();
    expect(await setUpOmnirouteTask(world.ctx)).toBe("unchanged");
    expect(world.events).toEqual([]);
  });

  test("a dry run writes no file and registers nothing", async () => {
    const world = windows();
    expect(await setUpOmnirouteTask(world.ctx, { dryRun: true })).toBe("written");
    expect(existsSync(omnirouteTaskFile(world.paths))).toBe(false);
    expect(world.events).toEqual([]);
  });

  test("it switches on a task the person switched off; status does not", async () => {
    const world = windows();
    await world.installTask();
    world.switchOff();
    await runOmniroute(["status"], world.ctx);
    expect(world.task()?.state).toBe("Disabled");
    expect(await setUpOmnirouteTask(world.ctx)).toBe("written");
    expect(world.task()?.state).not.toBe("Disabled");
  });

  test("an OmniRoute started another way is left alone, and no task is made", async () => {
    const world = windows();
    // npm's shim writes a doubled backslash, and no Node option of the kit's.
    world.serve(`"${world.node}" "${world.entry.replace("node_modules", "\\node_modules")}" serve`);
    const before = running(world);
    expect(await setUpOmnirouteTask(world.ctx)).toBe("left-alone");
    expect(world.task()).toBeNull();
    expect(world.events).toEqual([]);
    expect(running(world)).toEqual(before);
    expect(world.text()).toContain("left alone");
  });

  test("another program on the port: nothing is made", async () => {
    const world = windows();
    world.holdPort();
    expect(await setUpOmnirouteTask(world.ctx)).toBe("left-alone");
    expect(world.task()).toBeNull();
  });

  test("with no install, or no Node, there is nothing to start", async () => {
    const world = windows();
    expect(await setUpOmnirouteTask({ ...world.ctx, env: {} })).toBe("no-install");
    expect(await setUpOmnirouteTask({ ...world.ctx, which: () => null })).toBe("no-node");
    expect(world.events).toEqual([]);
  });
});

describe("update and rollback with the task", () => {
  test("stop, end the program and then its server, install, start, check", async () => {
    const world = windows();
    await world.installTask();
    const other = world.spawn("node.exe", '"node" C:\\app\\server.js').pid;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.events).toEqual([
      "disable",
      "stop",
      "end supervisor",
      "end server",
      "install",
      "enable",
      "start",
    ]);
    expect(world.text()).toContain("and the task cc-smart-dev-kit-omniroute restarts");
    expect(world.text()).toContain('health: ✓ glm-5.3-flash answered "ready"');
    expect(world.text()).toContain("OmniRoute 3.9.0 is running.");
    expect(world.processes.map((one) => one.pid)).toContain(other);
    expect(world.task()?.state).toBe("Running");
  });

  test("a process that only holds a reused parent pid is not ended", async () => {
    const world = windows();
    await world.installTask();
    const supervisor = world.processes.find((one) => one.command.includes("--title="));
    const old = world.spawn("node.exe", '"node" C:\\old\\job.js', supervisor?.pid ?? 0);
    old.created = 1n;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.processes).toContain(old);
  });

  test("a failed install starts the old one again, and the old version goes back", async () => {
    const world = windows();
    await world.installTask();
    world.fail.install = true;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("npm error EPERM");
    expect(world.text()).toContain("OmniRoute 3.8.51 is running again.");
    expect(world.events.filter((event) => event === "start")).toHaveLength(2);
    expect(world.task()?.state).toBe("Running");
  });

  test("a port that stays held after the stop: nothing is installed", async () => {
    const world = windows();
    await world.installTask();
    // The port is free for the question, and taken before the stop ends.
    const ctx: OmnirouteContext = {
      ...world.ctx,
      confirm: () => {
        world.holdPort();
        return true;
      },
    };
    expect(await runOmniroute(["update"], ctx)).toBe(1);
    expect(world.text()).toContain(`127.0.0.1:${PORT} is still held by other (pid`);
    expect(world.events).not.toContain("install");
    expect(world.task()?.state).not.toBe("Disabled");
  });

  test("a process that cannot be proved is left running, and said", async () => {
    const world = windows();
    await world.installTask();
    const ctx: OmnirouteContext = { ...world.ctx, startTicks: () => null };
    expect(await runOmniroute(["update", "--yes"], ctx)).toBe(1);
    expect(world.events).not.toContain("end supervisor");
    expect(world.text()).toContain("could not be proved to be the task's OmniRoute");
  });

  test("one started another way refuses the update before anything runs", async () => {
    const world = windows();
    world.serve(`"${world.node}" "${world.entry}" serve`);
    const before = running(world);
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("OmniRoute also runs, started another way (node.exe pid");
    expect(world.events).toEqual([]);
    expect(running(world)).toEqual(before);
    expect(readState(stateFile(world.paths)).previous).toBeNull();
  });

  test("another program on the port while the task's does not run: refused", async () => {
    const world = windows();
    await world.installTask();
    world.processes.length = 0;
    world.holdPort();
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("which is not the program of the task");
    expect(world.events).toEqual([]);
  });

  test("a task that runs another install is written again by setup, not by an update", async () => {
    const world = windows();
    await world.installTask();
    const task = world.task();
    if (task !== null) task.arguments = task.arguments.replaceAll("node_modules", "gone");
    world.processes.length = 0;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("does not run this install of OmniRoute");
    expect(world.events).toEqual([]);
  });

  test("a switched-off task stays off: install only, no start and no check", async () => {
    const world = windows();
    await world.installTask();
    world.switchOff();
    world.processes.length = 0;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.events).toEqual(["install"]);
    expect(world.task()?.state).toBe("Disabled");
    expect(world.text()).toContain("is switched off, so OmniRoute was not started");
    expect(world.text()).not.toContain("health:");
  });

  test("a switched-off task whose program still runs is refused", async () => {
    const world = windows();
    await world.installTask();
    world.switchOff();
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("is switched off but its OmniRoute still runs");
    expect(world.events).toEqual([]);
  });

  test("with no task and nothing running: install, and the person starts it", async () => {
    const world = windows();
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.events).toEqual(["install"]);
    expect(world.text()).toContain("no task of the kit's to restart");
  });

  test("rollback stops and starts the task the same way", async () => {
    const world = windows();
    await world.installTask();
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    world.events.length = 0;
    expect(await runOmniroute(["rollback", "--yes"], world.ctx)).toBe(0);
    expect(world.events).toEqual([
      "disable",
      "stop",
      "end supervisor",
      "end server",
      "install",
      "enable",
      "start",
    ]);
  });

  test("with neither systemd nor Task Scheduler, update says what it needs", async () => {
    const world = windows();
    expect(await runOmniroute(["update", "--yes"], { ...world.ctx, platform: "darwin" })).toBe(1);
    expect(world.text()).toContain("need systemd (Linux) or Task Scheduler (Windows)");
    expect(world.events).toEqual([]);
  });

  test.skipIf(CANNOT_CHMOD)("a folder this user cannot write names no sudo", async () => {
    const world = windows();
    chmodSync(world.folder, 0o555);
    try {
      expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
      expect(world.text()).toContain("in a Command Prompt opened as administrator");
      expect(world.text()).not.toContain("sudo");
    } finally {
      chmodSync(world.folder, 0o755);
    }
  });
});

describe("status, doctor and restore", () => {
  const status = async (world: ReturnType<typeof windows>) => {
    world.said.length = 0;
    expect(await runOmniroute(["status"], world.ctx)).toBe(0);
    return world.text();
  };

  test("status names the task and what it found", async () => {
    const world = windows();
    expect(await status(world)).toContain("no task starts it at sign-in");
    await world.installTask();
    const made = await status(world);
    expect(made).toContain("the task cc-smart-dev-kit-omniroute: running");
    expect(made).not.toContain("systemd");
    expect(made).not.toContain("another way");
    world.switchOff();
    expect(await status(world)).toContain("switched off");
    world.processes.length = 0;
    world.holdPort();
    expect(await status(world)).toContain("not the task's program, so it is left alone");
    world.serve(`"${world.node}" "${world.entry}" serve`);
    expect(await status(world)).toContain("runs, started another way (node.exe pid");
  });

  test("doctor's line: none, fine, switched off, another install", async () => {
    const world = windows();
    expect(omnirouteTaskDoctorLine({ ...world.ctx, env: {} })).toBeNull();
    expect(omnirouteTaskDoctorLine(world.ctx)).toMatchObject({ info: true, ok: true });
    await world.installTask();
    expect(omnirouteTaskDoctorLine(world.ctx)).toEqual({
      ok: true,
      text: "the task cc-smart-dev-kit-omniroute starts OmniRoute at sign-in (running)",
    });
    world.switchOff();
    expect(omnirouteTaskDoctorLine(world.ctx)?.text).toContain("is switched off");
    const task = world.task();
    if (task !== null) task.arguments = task.arguments.replaceAll("node_modules", "gone");
    expect(omnirouteTaskDoctorLine(world.ctx)).toMatchObject({
      fix: "cc-smart-dev-kit setup",
      ok: false,
    });
  });

  test("restore removes the task and ends its program and server, and no other", async () => {
    const world = windows();
    await world.installTask();
    const other = world.spawn("node.exe", '"node" C:\\app\\server.js').pid;
    expect(removeOmnirouteTask(world.ctx)).toBe(true);
    expect(world.events).toEqual(["stop", "unregister", "end supervisor", "end server"]);
    expect(world.task()).toBeNull();
    expect(running(world)).toEqual([]);
    expect(world.processes.map((one) => one.pid)).toContain(other);
    expect(removeOmnirouteTask(world.ctx)).toBe(false);
  });
});

describe.skipIf(process.platform !== "win32")("the real Windows, read only", () => {
  const powershell = (cmd: string[], input?: string) => {
    const run = Bun.spawnSync(cmd, {
      stdin: new TextEncoder().encode(input ?? ""),
      windowsHide: true,
    });
    return { exitCode: run.exitCode, output: `${run.stdout}${run.stderr}` };
  };

  test("the process list holds this process with its parent and its command line", () => {
    const own = processTable((cmd) => powershell(cmd)).find((row) => row.pid === process.pid);
    expect(own?.parent).toBe(process.ppid);
    expect(own?.name.toLowerCase()).toBe("bun.exe");
    expect(own?.command).toContain("test");
  });

  test("Task Scheduler's own parser reads the definition, and registers nothing", () => {
    const program = omnirouteProgram("C:\\node\\node.exe", "C:\\npm\\node_modules\\omniroute");
    const action = headlessAction({ ...program, workingDirectory: "C:\\Users\\me" }, "C:\\Windows");
    const script = [
      "$x=[Console]::In.ReadToEnd()",
      "$s=New-Object -ComObject Schedule.Service",
      "$s.Connect()",
      "$t=$s.NewTask(0)",
      "$t.XmlText=$x",
      "'arguments='+@($t.Actions)[0].Arguments",
    ].join(";");
    const run = powershell(
      ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
      renderOmnirouteTask("MACHINE\\me", action),
    );
    expect(run.exitCode).toBe(0);
    expect(run.output.split(/\r?\n/)).toContain(`arguments=${action.arguments}`);
  });
});
