/**
 * A fake Task Scheduler: it holds a task's state and answers the PowerShell scripts of the one
 * driver (`src/machine/windows-task.ts`), as Windows was measured to. What a start runs, and
 * every other script (processes, the port), is the test's own.
 */
import { readFileSync } from "node:fs";

export interface FakeTask {
  action: null | { arguments: string; execute: string; workingDirectory: string };
  /** The task's own setting. A disable ends nothing, so a running task still says Running. */
  enabled: boolean;
  lastResult: number;
  registered: boolean;
  state: string;
}

/** A task that is not there yet. */
export const fakeTask = (): FakeTask => ({
  action: null,
  enabled: true,
  lastResult: 267011, // "has not run yet"
  registered: false,
  state: "Ready",
});

type Verb = "disable" | "enable" | "query" | "register" | "start" | "stop" | "unregister";

/** The answer to `windowsTaskQuery`. */
function facts(task: FakeTask): string {
  if (!task.registered) return "registered=false\n";
  return [
    "registered=true",
    `state=${task.state}`,
    `enabled=${task.enabled ? "True" : "False"}`,
    `last=${task.lastResult}`,
    `execute=${task.action?.execute ?? ""}`,
    `arguments=${task.action?.arguments ?? ""}`,
    `working=${task.action?.workingDirectory ?? ""}`,
    "",
  ].join("\n");
}

/** The action in the definition file `register` names: what Windows holds is what was written. */
function actionIn(script: string): FakeTask["action"] {
  const file = /-LiteralPath '((?:[^']|'')+)'/.exec(script)?.[1] ?? "";
  const xml = readFileSync(file.replace(/(['‘’‚‛])\1/g, "$1"), "utf8");
  const tag = (name: string) =>
    (new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? "")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  return {
    arguments: tag("Arguments"),
    execute: tag("Command"),
    workingDirectory: tag("WorkingDirectory"),
  };
}

/** The script's step and its task's name; null when it is not about a task. */
export function taskStep(script: string): null | { name: string; verb: Verb } {
  const query = /^\$n='([^']+)';\$t=Get-ScheduledTask /.exec(script);
  if (query !== null) return { name: query[1] ?? "", verb: "query" };
  const step =
    /^(Disable|Enable|Register|Start|Stop|Unregister)-ScheduledTask -TaskName '([^']+)'/.exec(
      script,
    );
  if (step === null) return null;
  return { name: step[2] ?? "", verb: (step[1] ?? "").toLowerCase() as Verb };
}

/** Does one step to `task`, and answers as PowerShell does. */
export function runTaskStep(
  verb: Verb,
  task: FakeTask,
  script: string,
): { exitCode: number; output: string } {
  switch (verb) {
    case "query":
      return { exitCode: 0, output: facts(task) };
    case "register":
      Object.assign(task, { action: actionIn(script), enabled: true, registered: true });
      task.state = "Ready";
      break;
    case "start":
      if (!task.registered || !task.enabled) return { exitCode: 1, output: "the task is disabled" };
      task.state = "Running";
      break;
    case "stop":
      task.state = task.enabled ? "Ready" : "Disabled";
      break;
    case "disable":
      task.enabled = false;
      if (task.state !== "Running") task.state = "Disabled";
      break;
    case "enable":
      task.enabled = true;
      if (task.state === "Disabled") task.state = "Ready";
      break;
    case "unregister":
      Object.assign(task, fakeTask());
      break;
  }
  return { exitCode: 0, output: "" };
}
