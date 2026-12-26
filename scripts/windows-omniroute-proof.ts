/**
 * Proves OmniRoute's Scheduled Task on a real Windows, with the built CLI and a stand-in for
 * OmniRoute:
 *
 *   bun scripts/windows-omniroute-proof.ts
 *
 * The stand-in has the shape that matters: `bin/omniroute.mjs serve` is a supervisor, and a second
 * Node process it starts holds the port. Its `npm.cmd` only writes the version it is asked for, so
 * `omniroute update` reads the real npm registry and installs nothing from it.
 *
 * **It changes the machine**, so it runs on GitHub's Windows only (`windows-proof.ts`).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRunning } from "../src/hooks/sessions";
import { switchedOff, windowsTaskFacts } from "../src/machine/windows-task";
import { lookAtOmniroute, OMNIROUTE_TASK_NAME } from "../src/omniroute/service-windows";
import {
  check,
  kit,
  NEXT_MINUTE_MS,
  paths,
  powershell,
  run,
  visibleWindows,
  waitFor,
} from "./windows-proof";

/** OmniRoute's own default, which `gateway setup` takes when no address is given. */
const PORT = 20128;
const OLD_VERSION = "0.0.1";

const prefix = join(process.env.APPDATA ?? "", "npm");
const folder = join(prefix, "node_modules", "omniroute");
const manifest = join(folder, "package.json");
const entry = join(folder, "bin", "omniroute.mjs");

function writeStandIn(): void {
  mkdirSync(join(folder, "bin"), { recursive: true });
  mkdirSync(join(folder, "dist"), { recursive: true });
  writeFileSync(manifest, JSON.stringify({ name: "omniroute", version: OLD_VERSION }));
  writeFileSync(
    entry,
    `import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const server = fileURLToPath(new URL("../dist/server-ws.mjs", import.meta.url));
const start = () => spawn(process.execPath, [server], { stdio: "ignore" })
  .on("exit", () => setTimeout(start, 1000));
start();
`,
  );
  writeFileSync(
    join(folder, "dist", "server-ws.mjs"),
    `import { createServer } from "node:http";
createServer((_, answer) => {
  answer.setHeader("content-type", "application/json");
  answer.end('{"data":[]}');
}).listen(${PORT}, "127.0.0.1");
`,
  );
  writeFileSync(join(prefix, "omniroute.cmd"), "@echo off\r\n");
  writeFileSync(
    join(prefix, "stand-in-npm.mjs"),
    `import { writeFileSync } from "node:fs";
const version = process.argv.at(-1).split("@")[1];
writeFileSync(${JSON.stringify(manifest)}, JSON.stringify({ name: "omniroute", version }));
console.log("stand-in installed " + version);
`,
  );
  writeFileSync(join(prefix, "npm.cmd"), '@node "%~dp0stand-in-npm.mjs" %*\r\n');
}

const look = () => lookAtOmniroute(run, folder, PORT, paths.stateDir);
const own = () => look().own.map((one) => one.pid);
const installed = () => String(JSON.parse(readFileSync(manifest, "utf8")).version);
const task = () => windowsTaskFacts(run, OMNIROUTE_TASK_NAME);

async function answers(): Promise<boolean> {
  try {
    return (await fetch(`http://127.0.0.1:${PORT}/v1/models`)).ok;
  } catch {
    return false;
  }
}

/** The supervisor and its server, once the port answers. */
async function pair(what: string, ms: number): Promise<number[]> {
  await waitFor(what, async () => (await answers()) && own().length === 2, ms);
  return own();
}

/** Ends the supervisor first: it would start its server again. */
function end(pids: readonly number[]): void {
  for (const pid of pids) if (isRunning(pid)) process.kill(pid);
}

writeStandIn();
const before = visibleWindows();
const setup = kit(
  ["gateway", "setup", "--yes", "--backend-key-stdin", "omniroute", "--save-unchecked"],
  0,
  "not-a-real-key\n",
);
check("setup says what it makes", setup.includes("starts OmniRoute at sign-in"), "");
const first = await pair("the task starts OmniRoute, and its server answers", 30_000);
const opened = visibleWindows().filter((window) => !before.includes(window));
check("the task opens no window", opened.length === 0, opened);
check(
  "the port is held by the task's own server",
  look().holder?.includes(`pid ${first[1]}`) === true,
  look().holder,
);
kit(["gateway", "setup", "--yes"]);
check("a second setup leaves it alone", String(own()) === String(first), own());

process.kill(first[0] as number);
await waitFor(
  "an OmniRoute that ended is back by itself",
  async () => (await answers()) && own().length === 2 && !own().includes(first[0] as number),
  NEXT_MINUTE_MS,
);

const bystanderScript = join(prefix, "bystander.mjs");
writeFileSync(bystanderScript, "setInterval(() => {}, 1000);\n");
const bystander = Bun.spawn(["node", bystanderScript], {
  stderr: "ignore",
  stdin: "ignore",
  stdout: "ignore",
  windowsHide: true,
});
const replaced = own();
kit(["omniroute", "update", "--yes"]);
const newest = installed();
check("the update installed a newer version", newest !== OLD_VERSION, newest);
const updated = await pair("the new version answers", 30_000);
check("the old processes are gone", !replaced.some(isRunning), replaced);
check("the task is on again", task().registered && !switchedOff(task()), task());
check("another Node program was left alone", bystander.exitCode === null, bystander.exitCode);
bystander.kill();

powershell(`Disable-ScheduledTask -TaskName '${OMNIROUTE_TASK_NAME}' | Out-Null`);
const off = task();
console.log(`after a disable Windows reports: state ${off.state}, enabled ${off.enabled}`);
check(
  "a disable ends nothing, and the kit reads the running task as switched off",
  own().length === 2 && switchedOff(off),
  off,
);
end(updated);
await Bun.sleep(NEXT_MINUTE_MS);
check("a task the person switched off starts nothing", own().length === 0, own());
check("status says so", kit(["omniroute", "status"]).includes("switched off"), "");
kit(["omniroute", "rollback", "--yes"]);
check("a rollback installs the version before", installed() === OLD_VERSION, installed());
check("and starts nothing", own().length === 0 && switchedOff(task()), task());
kit(["gateway", "setup", "--yes"]);
end(await pair("setup switches it on again", 30_000));

powershell(
  `Unregister-ScheduledTask -TaskName '${OMNIROUTE_TASK_NAME}' -Confirm:$false; Start-Sleep 1`,
);
end(own());
const byHand = Bun.spawn(["node", entry, "serve"], {
  stderr: "ignore",
  stdin: "ignore",
  stdout: "ignore",
  windowsHide: true,
});
await waitFor("an OmniRoute started by hand answers", answers, 30_000);
check("status knows it", kit(["omniroute", "status"]).includes("started another way"), "");
kit(["omniroute", "update", "--yes"], 1);
check("an update beside it installs nothing", installed() === OLD_VERSION, installed());
check("setup leaves it alone", kit(["gateway", "setup", "--yes"]).includes("left alone"), "");
check("no task was made", !task().registered, task());
check("it still runs", byHand.exitCode === null && (await answers()), byHand.exitCode);
end([byHand.pid, ...look().others.map((one) => one.pid)]);
await waitFor("its port is free", async () => !(await answers()), 30_000);

kit(["gateway", "setup", "--yes"]);
const last = await pair("setup makes the task again", 30_000);
kit(["restore", "--yes"]);
check("restore removes the task", !task().registered, task());
await waitFor("restore ends OmniRoute", async () => !last.some(isRunning), 15_000);
await Bun.sleep(NEXT_MINUTE_MS);
check("nothing starts it again", !(await answers()), look());
console.log("OmniRoute's task on Windows: every step proved.");
