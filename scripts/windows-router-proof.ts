/**
 * Proves the router's Scheduled Task on a real Windows, with the built CLI:
 *
 *   bun scripts/windows-router-proof.ts
 *
 * The unit tests use a fake Task Scheduler. This one registers the real task, ends the router and
 * waits for it to come back, switches the task off and waits for it to stay down, and restores.
 *
 * **It changes the machine**, so it runs on GitHub's Windows only (`windows-proof.ts`).
 */
import { appendFileSync } from "node:fs";
import { routerHealth } from "../src/gateway/health";
import { TASK_NAME, taskAction, taskFacts } from "../src/gateway/service-windows";
import {
  headlessProgram,
  type ProgramProcess,
  switchedOff,
  type TaskProgram,
  taskProgramProcesses,
} from "../src/machine/windows-task";
import {
  check,
  kit,
  NEXT_MINUTE_MS,
  paths,
  powershell,
  routerAnswers,
  routerPort,
  run,
  visibleWindows,
  waitFor,
} from "./windows-proof";

/** A start that finds the port taken lives for a moment, so one look could catch it. */
const SETTLE_MS = 15_000;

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
await waitFor("setup registers the task and the router answers", routerAnswers, 15_000);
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
await waitFor("a router that ended is back by itself", routerAnswers, NEXT_MINUTE_MS);

powershell(`Stop-ScheduledTask -TaskName '${TASK_NAME}'`);
check("a stopped task leaves the router running", routers().length === 1, routers());
await Bun.sleep(NEXT_MINUTE_MS);
await waitFor(
  "the next minute's start leaves one router",
  async () => routers().length === 1,
  SETTLE_MS,
);
check("the router still answers after the next minute's start", await routerAnswers(), routers());

const old = only();
appendFileSync(paths.routerCopy, "\n// changed by the proof\n");
kit(["gateway", "setup", "--yes", "--no-backend-key"]);
await waitFor("a changed router is replaced and answers", routerAnswers, 15_000);
check("the old router is gone", only() !== old, old);

powershell(`Disable-ScheduledTask -TaskName '${TASK_NAME}' | Out-Null`);
const off = taskFacts(run);
console.log(`after a disable Windows reports: state ${off.state}, enabled ${off.enabled}`);
check(
  "a disable ends nothing, and the kit reads the running task as switched off",
  routers().length === 1 && switchedOff(off),
  off,
);
endRouters();
await Bun.sleep(NEXT_MINUTE_MS);
check("a task the person switched off starts nothing", routers().length === 0, routers());
check("it stays switched off", switchedOff(taskFacts(run)), taskFacts(run));

const holder = Bun.serve({
  fetch: () => new Response("another program"),
  hostname: "127.0.0.1",
  port: routerPort(),
});
powershell(`Enable-ScheduledTask -TaskName '${TASK_NAME}' | Out-Null`);
await Bun.sleep(NEXT_MINUTE_MS);
await waitFor(
  "no router stays while another program holds the port",
  async () => routers().length === 0,
  SETTLE_MS,
);
const said = kit(["doctor"], null);
check("doctor names the program that holds the port", said.includes(`(pid ${process.pid})`), "");
await holder.stop(true);
await waitFor("the router is back once the port is free", routerAnswers, NEXT_MINUTE_MS);

const last = routerPort();
kit(["restore", "--yes"]);
check("restore removes the task", !taskFacts(run).registered, taskFacts(run));
await Bun.sleep(NEXT_MINUTE_MS);
check("restore ends the router, and nothing starts it again", routers().length === 0, routers());
const left = await routerHealth(last);
check("the port is free", "error" in left, left);
console.log("The router's task on Windows: every step proved.");
