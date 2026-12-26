/**
 * Proves the router's Scheduled Task on a real Windows, with the built CLI:
 *
 *   bun scripts/windows-router-proof.ts
 *
 * The unit tests use a fake Task Scheduler. This one registers the real task, ends the router and
 * waits for it to come back, switches the task off and waits for it to stay down, and restores.
 *
 * **It changes the machine**: it runs `gateway setup` and `restore` for the user it runs as. So it
 * runs on GitHub's machine only, which is thrown away after the job.
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../src/cli/paths";
import { routerHealth } from "../src/gateway/health";
import { readGatewayConfig } from "../src/gateway/project-state";
import { TASK_NAME, taskAction, taskFacts } from "../src/gateway/service-windows";
import {
  headlessProgram,
  type ProgramProcess,
  type TaskProgram,
  taskProgramProcesses,
} from "../src/machine/windows-task";

if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") {
  throw new Error(
    "This script sets the gateway up and restores: it runs on GitHub's Windows only.",
  );
}

const CLI = join(import.meta.dir, "..", "plugin", "dist", "cli.js");
/** The task's trigger comes each minute; the router then needs a moment to answer. */
const NEXT_MINUTE_MS = 90_000;
const paths = cliPaths(process.env);

function run(cmd: string[]): { exitCode: number; output: string } {
  const done = Bun.spawnSync(cmd, {
    stderr: "pipe",
    stdin: "ignore",
    stdout: "pipe",
    windowsHide: true,
  });
  return { exitCode: done.exitCode, output: `${done.stdout.toString()}${done.stderr.toString()}` };
}

function powershell(script: string): string {
  const done = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
  if (done.exitCode !== 0) throw new Error(`PowerShell failed: ${done.output}`);
  return done.output.trim();
}

/** Runs the kit's command; `exits` is the exit code it must end with (null: any). */
function kit(args: string[], exits: null | number = 0): string {
  const done = run([process.execPath, CLI, ...args]);
  console.log(`$ cc-smart-dev-kit ${args.join(" ")}\n${done.output.trimEnd()}`);
  if (exits !== null && done.exitCode !== exits) {
    throw new Error(`${args.join(" ")} ended with ${done.exitCode}, not ${exits}`);
  }
  return done.output;
}

function check(what: string, holds: boolean, seen: unknown): void {
  if (!holds) throw new Error(`NOT PROVED: ${what}. Seen: ${JSON.stringify(seen)}`);
  console.log(`proved: ${what}`);
}

/** Every window a person can see now, by its handle. */
function visibleWindows(): string[] {
  const listed = powershell(
    `Add-Type -TypeDefinition 'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Seen { delegate bool Each(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
public static string[] All() { var a = new List<string>(); EnumWindows((h, l) => { if (IsWindowVisible(h)) { var s = new StringBuilder(256); GetClassName(h, s, 256); a.Add(h + " " + s); } return true; }, IntPtr.Zero); return a.ToArray(); } }'; [Seen]::All()`,
  );
  return listed.split(/\r?\n/).filter(Boolean);
}

function router(): TaskProgram {
  const action = taskAction({
    bunPath: process.execPath,
    copyPath: paths.routerCopy,
    home: paths.home,
  });
  const program = headlessProgram(action);
  if (program === null) throw new Error("the router's action is not a headless one");
  return program;
}

function routers(): ProgramProcess[] {
  return taskProgramProcesses(run, router());
}

function port(): number {
  const { config } = readGatewayConfig(paths.gatewayConfigFile);
  if (config === null) throw new Error("no gateway config after setup");
  return config.port;
}

async function answers(): Promise<boolean> {
  return "body" in (await routerHealth(port()));
}

async function waitFor(what: string, holds: () => Promise<boolean>, ms: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await holds()) {
      console.log(`proved: ${what} (${Math.round((Date.now() - start) / 1000)} s)`);
      return;
    }
    await Bun.sleep(1_000);
  }
  throw new Error(`NOT PROVED in ${ms / 1000} s: ${what}`);
}

function endRouters(): void {
  for (const { pid } of routers()) process.kill(pid);
}

function only(): number {
  const found = routers();
  check("exactly one router runs", found.length === 1, found);
  return (found[0] as ProgramProcess).pid;
}

const before = visibleWindows();
kit(["gateway", "setup", "--yes", "--no-backend-key"]);
await waitFor("setup registers the task and the router answers", answers, 15_000);
const opened = visibleWindows().filter((window) => !before.includes(window));
check("the task opens no window", opened.length === 0, opened);
const triggers = powershell(
  `(Get-ScheduledTask -TaskName '${TASK_NAME}').Triggers | ForEach-Object { $_.CimClass.CimClassName + ' ' + $_.Repetition.Interval }`,
);
check(
  "the task starts at sign-in and each minute",
  /MSFT_TaskLogonTrigger/.test(triggers) && /MSFT_TaskTimeTrigger PT1M/.test(triggers),
  triggers,
);

const first = only();
kit(["gateway", "setup", "--yes", "--no-backend-key"]);
check("a second setup leaves the running router alone", only() === first, routers());

endRouters();
await waitFor("a router that ended is back by itself", answers, NEXT_MINUTE_MS);

powershell(`Stop-ScheduledTask -TaskName '${TASK_NAME}'`);
check("a stopped task leaves the router running", routers().length === 1, routers());
await Bun.sleep(NEXT_MINUTE_MS);
only();
check("the router still answers after the next minute's start", await answers(), routers());

const old = only();
appendFileSync(paths.routerCopy, "\n// changed by the proof\n");
kit(["gateway", "setup", "--yes", "--no-backend-key"]);
await waitFor("a changed router is replaced and answers", answers, 15_000);
check("the old router is gone", only() !== old, old);

powershell(`Disable-ScheduledTask -TaskName '${TASK_NAME}' | Out-Null`);
endRouters();
await Bun.sleep(NEXT_MINUTE_MS);
check("a task the person switched off starts nothing", routers().length === 0, routers());
check("it stays switched off", taskFacts(run).state === "Disabled", taskFacts(run));

const holder = Bun.serve({
  fetch: () => new Response("another program"),
  hostname: "127.0.0.1",
  port: port(),
});
powershell(`Enable-ScheduledTask -TaskName '${TASK_NAME}' | Out-Null`);
await Bun.sleep(NEXT_MINUTE_MS);
check("no router stays while another program holds the port", routers().length === 0, routers());
const said = kit(["doctor"], null);
check("doctor names the program that holds the port", said.includes(`(pid ${process.pid})`), "");
await holder.stop(true);
await waitFor("the router is back once the port is free", answers, NEXT_MINUTE_MS);

const last = port();
kit(["restore", "--yes"]);
check("restore removes the task", !taskFacts(run).registered, taskFacts(run));
await Bun.sleep(NEXT_MINUTE_MS);
check("restore ends the router, and nothing starts it again", routers().length === 0, routers());
const left = await routerHealth(last);
check("the port is free", "error" in left, left);
console.log("The router's task on Windows: every step proved.");
