/**
 * Proves the sign-in task on a real Windows, with the built CLI:
 *
 *   bun scripts/windows-signin-proof.ts
 *
 * `signin on` registers the task, a run with nothing to bring back opens no window and keeps its
 * record, and `signin off` removes the task. The task starts the launcher, which finds the plugin
 * in Claude Code's install record, so the proof writes both as a set-up machine has them.
 *
 * **It changes the machine**, so it runs on GitHub's Windows only (`windows-proof.ts`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PLUGIN_ID } from "../src/build-info";
import { switchedOff } from "../src/machine/windows-task";
import { installLauncherCmd } from "../src/setup/launcher-cmd";
import { readLastRun } from "../src/signin/state";
import { SIGNIN_TASK_NAME, signinTaskFacts, taskProblem } from "../src/signin/task";
import { check, kit, paths, powershell, run, visibleWindows, waitFor } from "./windows-proof";

/** A run with nothing to bring back still waits for what may come up at sign-in. */
const RUN_MS = 5 * 60_000;

const task = () => signinTaskFacts(run);

installLauncherCmd(paths.binDir, { bunPath: process.execPath, stateDir: paths.stateDir });
mkdirSync(dirname(paths.installedPluginsFile), { recursive: true });
writeFileSync(
  paths.installedPluginsFile,
  JSON.stringify({
    plugins: {
      [PLUGIN_ID]: [{ installPath: join(import.meta.dir, "..", "plugin"), scope: "user" }],
    },
  }),
);

kit(["signin", "on"]);
check(
  "signin on registers the task, switched on",
  task().registered && !switchedOff(task()),
  task(),
);
const problem = taskProblem(paths, process.env, task());
check("the kit finds nothing wrong with it", problem === null, problem);

const before = visibleWindows();
const opened = new Set<string>();
const look = (): void => {
  for (const window of visibleWindows()) if (!before.includes(window)) opened.add(window);
};
powershell(`Start-ScheduledTask -TaskName '${SIGNIN_TASK_NAME}'`);
await waitFor(
  "the run ends and keeps its record",
  async () => {
    look();
    return readLastRun(paths.stateDir) !== null && task().state !== "Running";
  },
  RUN_MS,
);
check("the run opens no window", opened.size === 0, [...opened]);
// Not the task's last result: `conhost` ends with 0 whatever its program did.
const last = readLastRun(paths.stateDir);
check(
  "the run ended well, by its own record",
  last !== null &&
    last !== "damaged" &&
    last.lines.length > 0 &&
    last.lines.every((line) => line.mark !== "warn"),
  last,
);
console.log(kit(["signin", "status"]));

kit(["signin", "off"]);
check("signin off removes the task", !task().registered, task());
console.log("The sign-in task on Windows: every step proved.");
