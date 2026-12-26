/**
 * `doctor`'s sign-in line: each state of the task and of the last run. The runner is a fake.
 */
import { describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { checkLine } from "../cli/doctor";
import { cliPaths } from "../cli/paths";
import type { Runner } from "../gateway/service";
import { tempDir } from "../testing/temp";
import { signinChecks } from "./doctor";
import { appendLog, signinFiles, writeAnswer, writeLastRun } from "./state";
import { signinTaskAction } from "./task";

function world() {
  const home = tempDir("signin-doctor");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const wanted = signinTaskAction({
    binDir: paths.binDir,
    home: paths.home,
    systemRoot: "C:\\Windows",
  });
  const task = {
    registered: true,
    state: "Ready",
    enabled: "True",
    arguments: wanted.arguments,
    broken: false,
  };
  const result = { last: 0, ran: "" };
  let asked = 0;
  const runner: Runner = () => {
    asked += 1;
    if (task.broken) return { exitCode: 1, output: "Access is denied" };
    const output = task.registered
      ? `registered=true\nstate=${task.state}\nenabled=${task.enabled}\nlast=${result.last}\nran=${result.ran}\nexecute=${wanted.execute}\narguments=${task.arguments}\nworking=${wanted.workingDirectory}`
      : "registered=false";
    return { exitCode: 0, output };
  };
  const lines = (platform: NodeJS.Platform = "win32") =>
    signinChecks(paths, { SystemRoot: "C:\\Windows" }, { platform, runner }).map(checkLine);
  return { asked: () => asked, lines, paths, result, task };
}

describe("doctor: the sign-in task", () => {
  test("on: not run yet, then the last run, then what it left to read", () => {
    const w = world();
    expect(w.lines()).toEqual(["✓ Sign-in: on. No sign-in run yet."]);
    const at = Date.UTC(2026, 11, 26, 8);
    writeLastRun(w.paths.stateDir, { at, lines: [{ mark: "ok", text: "Opened a." }] });
    expect(w.lines()[0]).toStartWith("✓ Sign-in: on. Last run ");
    writeLastRun(w.paths.stateDir, { at, lines: [{ mark: "warn", text: "Not opened: a." }] });
    expect(w.lines()[0]).toContain("left 1 thing(s) to read");
    expect(w.lines()[0]).toContain("cc-smart-dev-kit signin status");
  });

  test("off is a note; a task that went missing after a yes is a warning", () => {
    const w = world();
    w.task.registered = false;
    expect(w.lines()[0]).toStartWith("· Sign-in: off");
    writeAnswer(w.paths.stateDir, "yes");
    expect(w.lines()[0]).toStartWith("! Sign-in: off");
    expect(w.lines()[0]).toContain("its task is gone, though it was on.");
    expect(w.lines()[0]).toContain("cc-smart-dev-kit signin on");
  });

  test("a disabled task and another command are warnings", () => {
    const w = world();
    // Disabled while its run works: Windows still says Running.
    w.task.state = "Running";
    w.task.enabled = "False";
    expect(w.lines()[0]).toContain("its task is disabled");
    w.task.state = "Ready";
    w.task.enabled = "True";
    w.task.arguments = "something else";
    expect(w.lines()[0]).toContain("does not run what this version writes");
  });

  test("a last run that failed is a warning; running and not yet run are none", () => {
    const w = world();
    w.result.last = 2147942402;
    expect(w.lines()[0]).toStartWith("! Sign-in: on, but its last run failed (result 0x80070002).");
    for (const last of [0x41301, 0x41303]) {
      w.result.last = last;
      expect(w.lines()[0]).toStartWith("✓ Sign-in: on.");
    }
  });

  test("a start that left no line in the log is a warning, though its result is 0", () => {
    const w = world();
    w.result.ran = "2020-01-02T08:00:00.0000000Z";
    const lost = "the run left no record.";
    expect(w.lines()[0]).toStartWith("! Sign-in: on, but Windows started it at ");
    expect(w.lines()[0]).toContain(lost);
    expect(w.lines()[0]).toContain("cc-smart-dev-kit setup");
    // Only an older run left a line.
    appendLog(w.paths.stateDir, 0, [{ mark: "ok", text: "Opened a." }]);
    const { log } = signinFiles(w.paths.stateDir);
    utimesSync(log, new Date("2020-01-01T08:00:00Z"), new Date("2020-01-01T08:00:00Z"));
    expect(w.lines()[0]).toContain(lost);
    // A run that only found another at work writes this one line.
    utimesSync(log, new Date("2020-01-02T08:00:01Z"), new Date("2020-01-02T08:00:01Z"));
    expect(w.lines()[0]).toStartWith("✓ Sign-in: on.");
  });

  test("a run that may still write its line is not lost", () => {
    const w = world();
    w.result.ran = new Date(Date.now() - 60_000).toISOString();
    expect(w.lines()[0]).toStartWith("✓ Sign-in: on.");
    w.result.ran = "2020-01-02T08:00:00.0000000Z";
    w.task.state = "Running";
    expect(w.lines()[0]).toStartWith("✓ Sign-in: on.");
  });

  test("a task that cannot be read is not checked, and another system has no line", () => {
    const w = world();
    expect(w.lines("linux")).toEqual([]);
    expect(w.asked()).toBe(0);
    w.task.broken = true;
    expect(w.lines()[0]).toStartWith("· Sign-in: not checked, ");
  });
});
