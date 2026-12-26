/**
 * OmniRoute's Scheduled Task on Windows, against a fake Task Scheduler and a fake process table:
 * no test registers a task, ends a process or runs a package manager. Two tests on Windows only
 * ask the real system, and change nothing: Task Scheduler's parser reads the definition, and
 * PowerShell lists the processes.
 */
import { describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { doctorChecks } from "../cli/doctor";
import { cliPaths } from "../cli/paths";
import { runRestore } from "../cli/restore";
import type { Prompts } from "../cli/ui/prompt";
import { type GatewayContext, runGateway } from "../gateway/commands";
import { loadConfigFile, saveConfig } from "../gateway/config";
import type { HealthProbe } from "../gateway/health";
import { headlessAction, processTable } from "../machine/windows-task";
import { omnirouteRow } from "../portal/facts";
import { withLock } from "../setup/lock";
import { world as setupWorld } from "../testing/fake-machine";
import { type FakeTask, fakeTask, runTaskStep, taskStep } from "../testing/fake-task-scheduler";
import { tempDir } from "../testing/temp";
import {
  commandPromptLine,
  installArgv,
  type OmnirouteContext,
  readState,
  runOmniroute,
  stateFile,
  writeState,
} from "./commands";
import { findOmniroute } from "./install";
import {
  OMNIROUTE_TASK_NAME,
  omnirouteProgram,
  omnirouteTaskDoctorLine,
  omnirouteTaskOffFile,
  removeOmnirouteTask,
  renderOmnirouteTask,
  restartAround,
  setUpOmnirouteTask,
} from "./service-windows";

const DAY = 86_400_000;
const now = Date.parse("2026-10-16T12:00:00Z");
const PORT = 20128;
/** The router's port in this file's config: never the live router's. */
const ROUTER_PORT = 29100;
const ROUTER_TASK = "cc-smart-dev-kit-router";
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
    port: ROUTER_PORT,
    slots: { "cc-smart-dev-kit-scout": ["omniroute:glm-5.3-flash"] },
    timeouts: { firstByteMs: 60_000 },
    version: 1,
  });

  const clock = { now };
  const events: string[] = [];
  const said: string[] = [];
  const processes: FakeProcess[] = [];
  let nextPid = 100;
  /** Task Scheduler's tasks by name: OmniRoute's, and the router's under `gateway setup`. */
  const tasks = new Map<string, FakeTask>();
  /** `install`: how many installs from now on fail. */
  const fail = { disable: false, install: 0, query: false, register: false };
  /** The names of the tasks PowerShell was asked about. */
  const queried: string[] = [];
  /** Each command's own time limit, by the program run. */
  const limits: [string, number | undefined][] = [];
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
    const asked = taskStep(script);
    if (asked !== null) {
      const { name, verb } = asked;
      if (verb === "query") {
        queried.push(name);
        if (fail.query) return { exitCode: 1, output: "Access is denied." };
      } else if (verb === "register" && fail.register && name === OMNIROUTE_TASK_NAME) {
        return { exitCode: 1, output: "Access is denied." };
      } else if (verb === "disable" && fail.disable) {
        return { exitCode: 1, output: "Access is denied." };
      } else {
        // The router's task is noted apart, so OmniRoute's steps read alone.
        events.push(name === ROUTER_TASK ? `router ${verb}` : verb);
      }
      const task = tasks.get(name) ?? fakeTask();
      const answer = runTaskStep(verb, task, script);
      if (task.registered) tasks.set(name, task);
      else tasks.delete(name);
      if (verb === "start" && answer.exitCode === 0 && name !== ROUTER_TASK) {
        const [, execute, rest] =
          /^--headless "([^"]+)" (.*)$/.exec(task.action?.arguments ?? "") ?? [];
        serve(`"${execute}" ${rest}`);
      }
      return answer;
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
      const holder = script.includes(`-LocalPort ${PORT} `) ? listening() : undefined;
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
    runner: (cmd, timeoutMs) => {
      limits.push([basename(cmd[0] ?? ""), timeoutMs]);
      if (cmd[0] === "powershell") return powershell(cmd.at(-1) ?? "");
      // Node says where it is; a shim that is no Node does not answer.
      if (cmd[1] === "-p") {
        // Its warnings come after the answer, as with `NODE_OPTIONS=--inspect`.
        return basename(cmd[0] ?? "") === "node.exe"
          ? ok(
              `${node}\nDebugger listening on ws://127.0.0.1:9229\nFor help, see: https://nodejs.org`,
            )
          : { exitCode: 1, output: "" };
      }
      events.push("install");
      if (fail.install > 0) {
        fail.install -= 1;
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

  /** The config's OmniRoute at another address; null: no backend at all. */
  const useBackend = (baseUrl: null | string) => {
    const config = loadConfigFile(paths.gatewayConfigFile);
    saveConfig(paths.gatewayConfigFile, {
      ...config,
      backends: baseUrl === null ? {} : { omniroute: { apiKey: "omni_key_a1b2", baseUrl } },
      slots: {},
    });
  };

  return {
    ctx,
    entry,
    events,
    fail,
    folder,
    home,
    limits,
    node,
    paths,
    processes,
    queried,
    said,
    serve,
    spawn,
    tasks,
    task: () => tasks.get(OMNIROUTE_TASK_NAME) ?? null,
    useBackend,
    /** Another program on the port. */
    holdPort: () => {
      foreignHolder = spawn("other.exe", "C:\\other\\other.exe").pid;
    },
    /** As a person would by hand, in Task Scheduler. */
    switchOff: () => {
      const task = tasks.get(OMNIROUTE_TASK_NAME);
      if (task === undefined) return;
      task.enabled = false;
      if (task.state !== "Running") task.state = "Disabled";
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
    const xml = readFileSync(world.paths.omnirouteTaskFile, "utf8");
    expect(xml).toContain("<LogonTrigger>");
    expect(xml).toContain("<Interval>PT1M</Interval>");
    expect(xml).toContain("<UserId>MACHINE\\me</UserId>");
    expect(world.task()?.action?.execute).toBe("C:\\Windows\\System32\\conhost.exe");
    expect(world.task()?.action?.arguments).toBe(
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

  test("an unchanged task that is not running is started, and says so", async () => {
    const world = windows();
    await world.installTask();
    world.processes.length = 0;
    const task = world.task();
    if (task !== null) task.state = "Ready";
    expect(await setUpOmnirouteTask(world.ctx)).toBe("unchanged");
    expect(world.events).toEqual(["start"]);
    expect(world.said).toEqual(["+ the task cc-smart-dev-kit-omniroute: started"]);
  });

  test("it switches on a task the person switched off; status does not", async () => {
    const world = windows();
    await world.installTask();
    world.switchOff();
    await runOmniroute(["status"], world.ctx);
    expect(world.task()?.enabled).toBe(false);
    world.said.length = 0;
    expect(await setUpOmnirouteTask(world.ctx)).toBe("written");
    expect(world.task()).toMatchObject({ enabled: true, state: "Running" });
    expect(world.said).toContain(
      "~ the task cc-smart-dev-kit-omniroute: was switched off; it is on again",
    );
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
    world.fail.install = 1;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("npm error EPERM");
    expect(world.text()).toContain("OmniRoute 3.8.51 is running again.");
    expect(world.events.filter((event) => event === "start")).toHaveLength(2);
    expect(world.task()?.state).toBe("Running");
  });

  test("the same version asked for by name goes back to itself, never to an older one", async () => {
    const world = windows();
    await world.installTask();
    writeState(stateFile(world.paths), {
      previous: { at: new Date(now).toISOString(), version: "3.8.50" },
      version: 1,
    });
    world.fail.install = 1;
    expect(await runOmniroute(["update", "--to", "3.8.51", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("Putting 3.8.51 back.");
    expect(world.text()).toContain("OmniRoute 3.8.51 is running again.");
  });

  test("bun writes a cut install again in full; npm needs no word for it", () => {
    const install = { folder: "/g/omniroute", manager: "bun", version: "3.9.0" };
    expect(installArgv({ ...install, kind: "bun" }, "3.9.0", true)).toEqual([
      ...["bun", "add", "--global", "--force", "omniroute@3.9.0"],
    ]);
    expect(installArgv({ ...install, kind: "npm", manager: "npm" }, "3.9.0", true)).toEqual([
      ...["npm", "install", "--global", "omniroute@3.9.0"],
    ]);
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
    expect(world.task()?.enabled).toBe(true);
    // Nothing was replaced, so a rollback has nothing new to go back to.
    expect(existsSync(stateFile(world.paths))).toBe(false);
  });

  test("a process that cannot be proved is left running, and nothing is installed", async () => {
    // With a port to wait for, and with no OmniRoute backend at all.
    for (const backend of [true, false]) {
      const world = windows();
      await world.installTask();
      if (!backend) world.useBackend(null);
      const ctx: OmnirouteContext = { ...world.ctx, startTicks: () => null };
      expect(await runOmniroute(["update", "--yes"], ctx)).toBe(1);
      expect(world.events).not.toContain("end supervisor");
      expect(world.events).not.toContain("install");
      expect(world.text()).toContain("could not be proved to be the task's OmniRoute");
      expect(world.text()).toMatch(/still runs, so nothing was installed/);
      // Nothing was installed, so there is nothing to put back.
      expect(world.text()).not.toContain("Putting");
      expect(world.task()?.enabled).toBe(true);
    }
  });

  test("setup does not say the task is written while the old program keeps the port", async () => {
    const world = windows();
    await world.installTask();
    const task = world.task();
    if (task?.action) task.action.workingDirectory = "C:\\elsewhere";
    world.holdPort();
    await expect(setUpOmnirouteTask(world.ctx)).rejects.toThrow(
      /is still held by other \(pid \d+\) after 10 s, so the task was not written/,
    );
    expect(world.events).not.toContain("register");
    expect(world.said).toEqual([]);
    expect(world.task()?.enabled).toBe(true);

    const unproved = windows();
    await unproved.installTask();
    const other = unproved.task();
    if (other?.action) other.action.workingDirectory = "C:\\elsewhere";
    await expect(setUpOmnirouteTask({ ...unproved.ctx, startTicks: () => null })).rejects.toThrow(
      /still runs, so the task was not written/,
    );
    expect(unproved.events).not.toContain("register");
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
    if (task?.action)
      task.action.arguments = task.action.arguments.replaceAll("node_modules", "gone");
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
    expect(world.task()?.enabled).toBe(false);
    expect(world.text()).toContain("is switched off, so OmniRoute was not started");
    expect(world.text()).toContain("OmniRoute 3.9.0 is installed; it was not started.");
    expect(world.text()).not.toContain("is running");
    expect(world.text()).not.toContain("health:");
    world.said.length = 0;
    expect(await runOmniroute(["rollback", "--yes"], world.ctx)).toBe(0);
    expect(world.task()?.enabled).toBe(false);
    expect(world.text()).toContain("OmniRoute 3.8.51 is installed; it was not started.");
    expect(world.text()).not.toContain("is running");
  });

  test("a program of this install that serves nothing stops no task and no status", async () => {
    const world = windows();
    const bridge = world.spawn("node.exe", `"${world.node}" "${world.entry}" --mcp`);
    expect(await setUpOmnirouteTask(world.ctx)).toBe("written");
    world.said.length = 0;
    expect(await runOmniroute(["status"], world.ctx)).toBe(0);
    expect(world.text()).not.toContain("another way");
    expect(omnirouteTaskDoctorLine(world.ctx)?.text).toContain("(running)");
    // An install over files it uses still cannot run, and the refusal shows what it is.
    world.said.length = 0;
    world.events.length = 0;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain(`node.exe pid ${bridge.pid} (omniroute.mjs --mcp)`);
    expect(world.events).toEqual([]);
  });

  test("a program of this install that holds the port serves, whatever its line says", async () => {
    const world = windows();
    world.spawn("node.exe", `"${world.node}" "${join(world.folder, "dist", "server-ws.mjs")}"`);
    expect(await setUpOmnirouteTask(world.ctx)).toBe("left-alone");
    expect(world.task()).toBeNull();
  });

  test("a node that is a shim is asked where Node really is", async () => {
    const world = windows();
    const shim = join(world.home, "node.cmd");
    writeFileSync(shim, "@echo off\r\n");
    const ctx: OmnirouteContext = {
      ...world.ctx,
      runner: (cmd, timeoutMs) =>
        cmd[0] === realpathSync(shim)
          ? { exitCode: 0, output: `${world.node}\r\n` }
          : world.ctx.runner(cmd, timeoutMs),
      which: (command) => (command === "node" ? shim : world.ctx.which(command)),
    };
    expect(await setUpOmnirouteTask(ctx)).toBe("written");
    expect(world.task()?.action?.arguments).toStartWith(`--headless "${world.node}" `);
    // One that does not answer is no Node: a task cannot run a shim's window.
    const silent = windows();
    expect(
      await setUpOmnirouteTask({
        ...silent.ctx,
        which: (command) => (command === "node" ? shim : silent.ctx.which(command)),
      }),
    ).toBe("no-node");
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

  test("a task that says Running with no program listed: status and doctor agree", async () => {
    const world = windows();
    await world.installTask();
    world.processes.length = 0;
    expect(await status(world)).toContain("the task cc-smart-dev-kit-omniroute: running");
    expect(omnirouteTaskDoctorLine(world.ctx)?.text).toContain("(running)");
  });

  test("the command for an administrator quotes what Command Prompt would split", () => {
    const npm = "C:\\Users\\A&B\\AppData\\Roaming\\npm\\npm.cmd";
    expect(commandPromptLine([npm, "install", "--global", "omniroute@3.9.0"])).toBe(
      `"${npm}" install --global omniroute@3.9.0`,
    );
    expect(commandPromptLine(["C:\\100%\\npm.cmd", "install"])).toBe(
      "C:\\100%\\npm.cmd install   (Command Prompt reads % in this path its own way: type it with care)",
    );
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
    if (task?.action)
      task.action.arguments = task.action.arguments.replaceAll("node_modules", "gone");
    expect(omnirouteTaskDoctorLine(world.ctx)).toMatchObject({
      fix: "cc-smart-dev-kit gateway setup",
      ok: false,
    });
  });

  test("doctor says nothing when the gateway has no OmniRoute of this machine", async () => {
    const world = windows();
    await world.installTask();
    world.useBackend("https://omniroute.example.com");
    expect(omnirouteTaskDoctorLine(world.ctx)).toBeNull();
    world.useBackend(null);
    expect(omnirouteTaskDoctorLine(world.ctx)).toBeNull();
  });

  test("doctor says it when Windows does not answer about the task", async () => {
    const world = windows();
    await world.installTask();
    world.fail.query = true;
    expect(omnirouteTaskDoctorLine(world.ctx)).toEqual({
      fix: "open Task Scheduler and look at cc-smart-dev-kit-omniroute, then run: cc-smart-dev-kit doctor",
      ok: false,
      text: "could not ask Windows about the task cc-smart-dev-kit-omniroute (exit 1): Access is denied.",
    });
  });

  test("restore removes the task and ends its program and server, and no other", async () => {
    const world = windows();
    await world.installTask();
    const other = world.spawn("node.exe", '"node" C:\\app\\server.js').pid;
    expect(removeOmnirouteTask(world.ctx)).toEqual({
      lines: [
        "- the task cc-smart-dev-kit-omniroute: removed",
        "  OmniRoute was ended, and nothing starts it at sign-in now. To start it again: omniroute serve",
      ],
      ok: true,
    });
    expect(world.events).toEqual(["stop", "unregister", "end supervisor", "end server"]);
    expect(world.task()).toBeNull();
    expect(running(world)).toEqual([]);
    expect(world.processes.map((one) => one.pid)).toContain(other);
    expect(removeOmnirouteTask(world.ctx)).toEqual({ lines: [], ok: true });
  });

  test("restore fails with a fix that works when the program is left running", async () => {
    const world = windows();
    await world.installTask();
    const unproved = removeOmnirouteTask({ ...world.ctx, startTicks: () => null });
    expect(unproved.ok).toBe(false);
    expect(unproved.lines.at(-1)).toMatch(
      /^! process \d+(, \d+)* still runs\. Fix: end it in Task Manager$/,
    );

    const silent = windows();
    await silent.installTask();
    const failed = removeOmnirouteTask({
      ...silent.ctx,
      runner: (cmd) =>
        cmd.at(-1)?.includes("Win32_Process") === true
          ? { exitCode: 1, output: "no answer" }
          : silent.ctx.runner(cmd),
    });
    expect(silent.task()).toBeNull();
    expect(failed.ok).toBe(false);
    expect(failed.lines.at(-1)).toContain(
      "its OmniRoute may still run. Fix: end its node.exe in Task Manager",
    );
  });
});

describe("an update that did not finish", () => {
  const note = (world: ReturnType<typeof windows>) => omnirouteTaskOffFile(world.paths.stateDir);

  /** An update that is ended while it installs: the work never returns. */
  async function ended(by: "rollback" | "update" = "update") {
    const world = windows();
    await world.installTask();
    void restartAround(world.ctx, PORT, by, () => new Promise<null>(() => {}));
    await Bun.sleep(5);
    expect(world.task()?.enabled).toBe(false);
    expect(running(world)).toEqual([]);
    expect(existsSync(note(world))).toBe(true);
    world.events.length = 0;
    world.said.length = 0;
    return world;
  }

  const CUT = "an install of OmniRoute did not finish, so it may be half written";
  const UPDATE = "cc-smart-dev-kit omniroute update";
  const taskOffOnThePage = async (world: ReturnType<typeof windows>) => {
    const portal = {
      machine: { platform: "win32" as const },
      runRead: async (cmd: string[]) => world.ctx.runner(cmd),
      which: world.ctx.which,
    };
    return (await omnirouteRow(world.ctx, () => false, portal)).taskOff;
  };
  /** The version the folder says: package.json is in place before the rest of an install. */
  const says = (world: ReturnType<typeof windows>, version: string) =>
    writeFileSync(
      join(world.folder, "package.json"),
      JSON.stringify({ name: "omniroute", version }),
    );
  const replaced = (world: ReturnType<typeof windows>, version: string) =>
    writeState(stateFile(world.paths), {
      previous: { at: new Date(now).toISOString(), version },
      version: 1,
    });

  test("status, doctor and the Machine page say so, with the fix", async () => {
    const world = await ended();
    expect(await runOmniroute(["status"], world.ctx)).toBe(1);
    expect(world.text()).toContain(`✗ ${CUT}. Fix: ${UPDATE}`);
    expect(omnirouteTaskDoctorLine(world.ctx)).toEqual({ fix: UPDATE, ok: false, text: CUT });
    expect(await taskOffOnThePage(world)).toBe(`${CUT}. Fix: ${UPDATE}`);
  });

  test("while the update still runs, nothing is a failure and nothing is touched", async () => {
    const world = await ended();
    says(world, "3.9.0");
    await withLock(world.paths.stateDir, async () => {
      expect(await runOmniroute(["status"], world.ctx)).toBe(0);
      expect(omnirouteTaskDoctorLine(world.ctx)).toMatchObject({ info: true, ok: true });
      expect(await taskOffOnThePage(world)).toContain("while an update or a setup of the kit runs");
      world.said.length = 0;
      expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
      expect(world.text()).toBe(
        "the task cc-smart-dev-kit-omniroute is off while an update or a setup of the kit runs: wait for it, then run cc-smart-dev-kit omniroute status.",
      );
    });
    expect(world.events).toEqual([]);
    expect(existsSync(note(world))).toBe(true);
  });

  test("gateway setup does not start a half-written install: it names the update", async () => {
    const world = await ended();
    expect(await setUpOmnirouteTask(world.ctx)).toBe("cut-install");
    expect(world.text()).toBe(`! ${CUT}. Fix: ${UPDATE}`);
    expect(world.events).toEqual([]);
    expect(existsSync(note(world))).toBe(true);
  });

  test("gateway setup writes a cut install's task again when its Node is gone, and leaves it off", async () => {
    const world = await ended();
    const task = world.task();
    if (task?.action) {
      task.action.arguments = task.action.arguments.replace(
        world.node,
        join(world.home, "old.exe"),
      );
    }
    expect(await setUpOmnirouteTask(world.ctx)).toBe("cut-install");
    expect(world.events).toEqual(["register", "disable"]);
    expect(world.task()?.action?.arguments).toContain(world.node);
    expect(existsSync(note(world))).toBe(true);
    // So the update that finishes the install is not refused.
    says(world, "3.9.0");
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.task()).toMatchObject({ enabled: true, state: "Running" });
  });

  test("a cut rollback names the rollback, never the update that would undo it", async () => {
    const world = await ended("rollback");
    const fix = "cc-smart-dev-kit omniroute rollback";
    expect(omnirouteTaskDoctorLine(world.ctx)).toEqual({ fix, ok: false, text: CUT });
    replaced(world, "3.8.51");
    expect(await runOmniroute(["rollback", "--yes"], world.ctx)).toBe(0);
    expect(omnirouteTaskDoctorLine(world.ctx)?.ok).toBe(true);
  });

  test("a task switched on by hand does not make a cut install whole", async () => {
    const world = await ended();
    says(world, "3.9.0");
    const task = world.task();
    if (task !== null) Object.assign(task, { enabled: true, state: "Ready" });
    expect(omnirouteTaskDoctorLine(world.ctx)).toEqual({ fix: UPDATE, ok: false, text: CUT });
    expect(await setUpOmnirouteTask(world.ctx)).toBe("cut-install");
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.events).toEqual(["disable", "install", "enable", "start"]);
    expect(omnirouteTaskDoctorLine(world.ctx)?.ok).toBe(true);
  });

  test("while no install succeeds, the task stays off and the cut stays known", async () => {
    const failed = await ended();
    says(failed, "3.9.0");
    replaced(failed, "3.8.51");
    failed.fail.install = 2;
    const refused = await ended();
    says(refused, "3.9.0");
    refused.fail.disable = true;
    for (const world of [failed, refused]) {
      expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
      expect(world.task()?.enabled).toBe(false);
      expect(world.events).not.toContain("start");
      expect(omnirouteTaskDoctorLine(world.ctx)).toEqual({ fix: UPDATE, ok: false, text: CUT });
    }
  });

  test("a newer release over a cut one keeps the record of the version that last ran", async () => {
    const world = await ended();
    replaced(world, "3.8.50");
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.text()).toContain("OmniRoute 3.8.51 → 3.9.0");
    expect(readState(stateFile(world.paths)).previous?.version).toBe("3.8.50");
  });

  test("a setup that was cut is finished by a setup", async () => {
    const world = windows();
    await world.installTask();
    world.switchOff();
    mkdirSync(world.paths.stateDir, { recursive: true });
    writeFileSync(note(world), "setup: cut\n");
    expect(omnirouteTaskDoctorLine(world.ctx)?.fix).toBe("cc-smart-dev-kit gateway setup");
    expect(await setUpOmnirouteTask(world.ctx)).toBe("written");
    expect(world.task()).toMatchObject({ enabled: true, state: "Running" });
    expect(existsSync(note(world))).toBe(false);
  });

  test("the next update and the next rollback take the task as the kit's", async () => {
    for (const command of ["update", "rollback"]) {
      const world = await ended();
      replaced(world, "3.8.51");
      expect(await runOmniroute([command, "--yes"], world.ctx)).toBe(0);
      expect(world.task()).toMatchObject({ enabled: true, state: "Running" });
      expect(existsSync(note(world))).toBe(false);
    }
  });

  test("an update with nothing newer installs the cut version again, and checks it", async () => {
    const world = await ended();
    says(world, "3.9.0");
    replaced(world, "3.8.51");
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.events).toEqual(["disable", "install", "enable", "start"]);
    expect(world.text()).toContain("OmniRoute 3.9.0 is installed again, and the task");
    expect(world.text()).toContain("health: ✓");
    expect(existsSync(note(world))).toBe(false);
    // The version before the cut update is still the one a rollback goes to.
    expect(readState(stateFile(world.paths)).previous?.version).toBe("3.8.51");
  });

  test("when that install fails too, the version before it goes back", async () => {
    const world = await ended();
    says(world, "3.9.0");
    replaced(world, "3.8.51");
    world.fail.install = 1;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(1);
    expect(world.text()).toContain("Putting 3.8.51 back.");
    expect(world.text()).toContain("OmniRoute 3.8.51 is running again.");
  });

  test("restore removes the note with the task", async () => {
    const world = await ended();
    expect(removeOmnirouteTask(world.ctx).ok).toBe(true);
    expect(existsSync(note(world))).toBe(false);
  });
});

/** The router as this file's Task Scheduler runs it: it answers while its task runs. */
function routerProbe(world: ReturnType<typeof windows>): HealthProbe {
  let clock = now;
  return {
    fetch: async () => {
      if (world.tasks.get(ROUTER_TASK)?.state === "Running") {
        return Response.json({ ok: true, port: ROUTER_PORT });
      }
      throw Object.assign(new TypeError("Unable to connect."), { code: "ConnectionRefused" });
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  };
}

/**
 * `gateway setup` (or another `command`) on this machine, as the command runs it. `answer`: a
 * terminal, and what the person says to a yes/no question; left out, there is no terminal.
 */
async function gatewaySetup(
  world: ReturnType<typeof windows>,
  how: {
    args?: string[];
    answer?: boolean;
    command?: string;
    service?: GatewayContext["service"];
  } = {},
): Promise<{ asked: string[]; code: number; lines: string[] }> {
  const asked: string[] = [];
  const lines: string[] = [];
  const { answer } = how;
  const prompts: Prompts = {
    ask: (question, options) => {
      asked.push(`${question} [${options.default}]`);
      return options.default;
    },
    confirm: (question, fallback = false) => {
      asked.push(`${question} ${fallback ? "[Y/n]" : "[y/N]"}`);
      return answer ?? fallback;
    },
    secret: async () => "",
  };
  const bundle = join(world.home, "router-bundle.js");
  writeFileSync(bundle, "// router\n");
  const code = await runGateway([how.command ?? "setup", ...(how.args ?? [])], {
    account: "MACHINE\\me",
    apiFetch: async () => Response.json({ data: [{ id: "glm-5.3-flash" }] }),
    bunPath: process.execPath,
    bunVersion: Bun.version,
    bundle,
    // The router's own restart question: a terminal says yes to it.
    confirm: answer === undefined ? null : () => true,
    error: (line) => lines.push(line),
    omniroute: {
      env: world.ctx.env,
      startTicks: world.ctx.startTicks,
      systemFolders: [],
      which: world.ctx.which,
    },
    paths: world.paths,
    platform: "win32",
    print: (line) => lines.push(line),
    probe: routerProbe(world),
    ...(answer === undefined ? {} : { prompts }),
    readStdin: async () => "",
    runner: world.ctx.runner,
    service: how.service ?? "scheduled-task",
  });
  return { asked, code, lines };
}

/** The lines that name OmniRoute's task. */
const aboutTask = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("cc-smart-dev-kit-omniroute"));

const QUESTION =
  "Set up the task cc-smart-dev-kit-omniroute, so OmniRoute starts at sign-in and again within a minute when it ends? [Y/n]";
const MADE =
  "+ the task cc-smart-dev-kit-omniroute: starts OmniRoute at sign-in, and again within a minute when it ends";

describe("gateway setup and the task", () => {
  test("on a terminal: asked with the other questions, default yes, made after the router", async () => {
    const world = windows();
    const done = await gatewaySetup(world, { answer: true });
    expect(done.code).toBe(0);
    expect(done.asked).toEqual([`OmniRoute's address [http://127.0.0.1:${PORT}]`, QUESTION]);
    expect(world.events).toEqual(["router register", "router start", "register", "start"]);
    expect(aboutTask(done.lines)).toEqual([MADE]);
    expect(world.task()?.state).toBe("Running");
  });

  test("a no makes no task and writes no file; the router is set up all the same", async () => {
    const world = windows();
    const done = await gatewaySetup(world, { answer: false });
    expect(done.code).toBe(0);
    expect(world.events).toEqual(["router register", "router start"]);
    expect(world.task()).toBeNull();
    expect(existsSync(world.paths.omnirouteTaskFile)).toBe(false);
    expect(aboutTask(done.lines)).toEqual([
      "· the task cc-smart-dev-kit-omniroute was not set up: `cc-smart-dev-kit gateway setup` asks again",
    ]);
  });

  test("--yes takes yes, and says what it will set up before it changes anything", async () => {
    const world = windows();
    const done = await gatewaySetup(world, { args: ["--yes"] });
    expect(done.code).toBe(0);
    expect(done.asked).toEqual([]);
    const task = aboutTask(done.lines);
    expect(task).toEqual([
      "~ the task cc-smart-dev-kit-omniroute: will be set up, to start OmniRoute at sign-in and again within a minute when it ends",
      MADE,
    ]);
    expect(done.lines.indexOf(task[0] ?? "")).toBe(0);
    expect(world.task()?.state).toBe("Running");
  });

  test("with no terminal and no --yes: not made, and one line says so", async () => {
    const world = windows();
    const done = await gatewaySetup(world);
    expect(done.code).toBe(0);
    expect(world.task()).toBeNull();
    expect(aboutTask(done.lines)).toEqual([
      "· the task cc-smart-dev-kit-omniroute was not set up: there is no terminal to ask on. Run `cc-smart-dev-kit gateway setup` in a terminal, or with --yes",
    ]);
  });

  test("an unchanged, running task asks and prints nothing", async () => {
    const world = windows();
    await gatewaySetup(world, { args: ["--yes"] });
    world.events.length = 0;
    const again = await gatewaySetup(world, { answer: true });
    expect(again.code).toBe(0);
    expect(again.asked).toEqual([`OmniRoute's address [http://127.0.0.1:${PORT}]`]);
    expect(aboutTask(again.lines)).toEqual([]);
    expect(world.events.filter((event) => !event.startsWith("router "))).toEqual([]);
  });

  test("a task that is rewritten while its OmniRoute runs says it restarts it", async () => {
    const world = windows();
    await world.installTask();
    const task = world.task();
    // The definition on disk is gone, as after an older setup: it is written again.
    if (task?.action) task.action.workingDirectory = "C:\\elsewhere";
    const done = await gatewaySetup(world, { answer: false });
    expect(done.asked[1]).toBe(
      "Set up the task cc-smart-dev-kit-omniroute, so OmniRoute starts at sign-in and again within a minute when it ends (this restarts the OmniRoute that runs now)? [Y/n]",
    );
  });

  test("an OmniRoute elsewhere, or none installed: not a word, and no question", async () => {
    const remote = windows();
    remote.useBackend("https://omniroute.example.com");
    const away = await gatewaySetup(remote, { args: ["--yes"] });
    expect(away.code).toBe(0);
    expect(aboutTask(away.lines)).toEqual([]);
    expect(remote.queried).not.toContain(OMNIROUTE_TASK_NAME);

    const bare = windows();
    bare.ctx.env.APPDATA = join(bare.home, "nothing");
    const none = await gatewaySetup(bare, { answer: true });
    expect(none.code).toBe(0);
    expect(none.asked).toEqual([`OmniRoute's address [http://127.0.0.1:${PORT}]`]);
    expect(aboutTask(none.lines)).toEqual([]);
    expect(bare.task()).toBeNull();
  });

  test("an OmniRoute started another way: no question, and it is said after the router", async () => {
    const world = windows();
    world.serve(`"${world.node}" "${world.entry}" serve`);
    const done = await gatewaySetup(world, { answer: true });
    expect(done.code).toBe(0);
    expect(done.asked).toEqual([`OmniRoute's address [http://127.0.0.1:${PORT}]`]);
    expect(done.lines.join("\n")).toContain("OmniRoute is left alone");
    expect(world.task()).toBeNull();
  });

  test("a task Windows refuses: the router is set up, and the command says what is not", async () => {
    const world = windows();
    world.fail.register = true;
    const done = await gatewaySetup(world, { args: ["--yes"] });
    expect(done.code).toBe(1);
    expect(done.lines.at(-1)).toContain(
      "Access is denied.: the router is set up, the task cc-smart-dev-kit-omniroute is not. Fix that, then run: cc-smart-dev-kit gateway setup",
    );
    expect(world.tasks.get(ROUTER_TASK)?.state).toBe("Running");
  });

  // A unit file takes no Windows path, so the router cannot be set up under systemd there.
  test.skipIf(process.platform === "win32")("on systemd nothing of this runs", async () => {
    const world = windows();
    const ran = new Set<string>();
    world.ctx.runner = (cmd) => {
      ran.add(cmd[0] ?? "");
      return { exitCode: 0, output: "active" };
    };
    // The fake health page answers while this says Running, as for a unit that runs.
    world.tasks.set(ROUTER_TASK, { ...fakeTask(), registered: true, state: "Running" });
    const done = await gatewaySetup(world, { args: ["--yes"], service: "systemd" });
    expect(done.code).toBe(0);
    expect(aboutTask(done.lines)).toEqual([]);
    expect([...ran]).toEqual(["systemctl"]);
  });
});

describe("restore and the task", () => {
  /** `restore` on this machine, with what it prints; `yes: false` with no terminal to ask on. */
  async function restore(world: ReturnType<typeof windows>, now = false, yes = true) {
    const printed: string[] = [];
    const log = spyOn(console, "log").mockImplementation((...parts: unknown[]) => {
      printed.push(parts.join(" "));
    });
    try {
      const code = await runRestore(world.paths, {
        cliBundle: join(world.home, "cli.js"),
        confirm: null,
        now,
        probe: routerProbe(world),
        runner: world.ctx.runner,
        service: "scheduled-task",
        startTicks: world.ctx.startTicks,
        which: () => null,
        yes,
      });
      return { code, printed };
    } finally {
      log.mockRestore();
    }
  }

  test("it goes with its program, and a restore of nothing else is not 'nothing'", async () => {
    const world = windows();
    await world.installTask();
    const done = await restore(world);
    expect(done.code).toBe(0);
    expect(done.printed).toContain("- the task cc-smart-dev-kit-omniroute: removed");
    expect(done.printed.join("\n")).not.toContain("Nothing to restore");
    expect(world.task()).toBeNull();
    expect(running(world)).toEqual([]);
  });

  const WARNING =
    "The kit's task runs OmniRoute, which stops too, and nothing starts it at sign-in after this.";

  test("it asks first when only OmniRoute runs, and says after that it was ended", async () => {
    const world = windows();
    await world.installTask();
    const refused = await restore(world, false, false);
    expect(refused.code).toBe(1);
    expect(refused.printed.join("\n")).toContain(WARNING);
    expect(world.events).toEqual([]);
    expect(world.task()).not.toBeNull();
    const done = await restore(world);
    expect(done.printed.join("\n")).toContain("To start it again: omniroute serve");
  });

  test("the router's own question names it too; a task that runs nothing asks nothing", async () => {
    const world = windows();
    await gatewaySetup(world, { args: ["--yes"] });
    const refused = await restore(world, false, false);
    expect(refused.code).toBe(1);
    expect(refused.printed.join("\n")).toContain("cc-smart-dev-kit-router is running.");
    expect(refused.printed.join("\n")).toContain(WARNING);

    const idle = windows();
    await idle.installTask();
    idle.processes.length = 0;
    const done = await restore(idle, false, false);
    expect(done.code).toBe(0);
    expect(done.printed.join("\n")).not.toContain("omniroute serve");
  });

  test("the first stage keeps it: the router still answers from it", async () => {
    const world = windows();
    await gatewaySetup(world, { args: ["--yes"] });
    expect((await gatewaySetup(world, { command: "on" })).code).toBe(0);
    const first = await restore(world);
    expect(first.printed.join("\n")).toContain("restore");
    expect(world.task()?.state).toBe("Running");
    expect(world.tasks.has(ROUTER_TASK)).toBe(true);
    const second = await restore(world);
    expect(second.code).toBe(0);
    expect(second.printed).toContain("- the task cc-smart-dev-kit-omniroute: removed");
    expect(world.task()).toBeNull();
  });

  test("a router's task removed by hand: its router is ended, and no removal is claimed", async () => {
    const world = windows();
    await gatewaySetup(world, { args: ["--yes"] });
    world.tasks.delete(ROUTER_TASK);
    world.spawn(
      basename(process.execPath),
      `"${process.execPath}" --no-env-file "${world.paths.routerCopy}"`,
    );
    const done = await restore(world);
    expect(done.code).toBe(0);
    expect(done.printed).toContain(
      `- the task cc-smart-dev-kit-router was already gone; the router it left running: ended (port ${ROUTER_PORT} closed)`,
    );
    expect(done.printed.join("\n")).not.toContain("the task cc-smart-dev-kit-router: removed");
    expect(world.processes.some((one) => one.command.includes("router.js"))).toBe(false);
  });

  test("a router's task removed by hand with no router left: nothing is said to be removed", async () => {
    const world = windows();
    await gatewaySetup(world, { args: ["--yes"] });
    world.tasks.delete(ROUTER_TASK);
    const done = await restore(world);
    expect(done.code).toBe(0);
    expect(done.printed).toContain(
      "  the task cc-smart-dev-kit-router was already gone, and no router of it runs",
    );
    expect(done.printed.join("\n")).not.toContain("the task cc-smart-dev-kit-router: removed");
  });

  test("a PowerShell that fails is named and counted", async () => {
    const world = windows();
    await world.installTask();
    world.fail.query = true;
    const done = await restore(world);
    expect(done.code).toBe(1);
    expect(done.printed).toContain(
      "! could not ask Windows about the task cc-smart-dev-kit-omniroute (exit 1): Access is denied.: the task cc-smart-dev-kit-omniroute may still be there. Fix: run restore again, or delete cc-smart-dev-kit-omniroute in Task Scheduler",
    );
  });
});

describe("doctor and the portal see the task", () => {
  /** The whole doctor on a Windows gateway; `read` as the portal passes one. */
  async function doctorLines(world: ReturnType<typeof windows>, portal: boolean) {
    const nothing = () => ({ exitCode: 1, output: "" });
    const checks = await doctorChecks(world.paths, world.ctx.env, {
      bun: { path: process.execPath, version: Bun.version },
      gateway: {
        bundle: join(world.home, "router.js"),
        fetch: async () => new Response(registryBody()),
        machine: { ...setupWorld().machine, platform: "win32", which: world.ctx.which },
        runner: world.ctx.runner,
        service: "scheduled-task",
        systemFolders: [],
        ...(portal ? { read: nothing } : {}),
      },
      live: null,
      local: { cwd: world.home, instructionsSource: join(world.home, "none") },
      nowMs: now,
      project: null,
      read: nothing,
    });
    return checks
      .filter((check) => check.group === "gateway")
      .filter((check) => check.text.includes("cc-smart-dev-kit-omniroute"))
      .map((check) => check.text);
  }

  test("the gateway group has the task's line, and the portal's doctor does not ask", async () => {
    const world = windows();
    await world.installTask();
    expect(await doctorLines(world, false)).toEqual([
      "the task cc-smart-dev-kit-omniroute starts OmniRoute at sign-in (running)",
    ]);
    world.queried.length = 0;
    expect(await doctorLines(world, true)).toEqual([]);
    expect(world.queried).not.toContain(OMNIROUTE_TASK_NAME);
  });

  test("the Machine page's row names the task while it is registered and on", async () => {
    const world = windows();
    const portal = {
      machine: { platform: "win32" as const },
      runRead: async (cmd: string[]) => world.ctx.runner(cmd),
      which: world.ctx.which,
    };
    const unit = async () => (await omnirouteRow(world.ctx, () => false, portal)).unit;
    expect(await unit()).toBeNull();
    await world.installTask();
    expect(await unit()).toBe("the task cc-smart-dev-kit-omniroute");
    world.fail.query = true;
    expect(await unit()).toBeNull();
    world.fail.query = false;
    world.switchOff();
    expect(await unit()).toBeNull();
    expect((await omnirouteRow(world.ctx, () => false, portal)).taskOff).toBe(
      "the task cc-smart-dev-kit-omniroute is switched off, so an update installs the new version and does not start it. To switch it on: cc-smart-dev-kit gateway setup",
    );
  });
});

describe("the install's time limit", () => {
  test("the package install has 15 minutes and says so; every other command keeps the runner's", async () => {
    const world = windows();
    await world.installTask();
    world.limits.length = 0;
    expect(await runOmniroute(["update", "--yes"], world.ctx)).toBe(0);
    expect(world.limits.filter(([program]) => program === "npm.cmd")).toEqual([
      ["npm.cmd", 900_000],
    ]);
    const others = world.limits.filter(([program]) => program !== "npm.cmd");
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter(([, limit]) => limit !== undefined)).toEqual([]);
    const at = world.said.findIndex((line) => line.startsWith("$ "));
    expect(world.said[at + 1]).toBe(
      "  installing can take some minutes: nothing more is shown until it ends",
    );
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
