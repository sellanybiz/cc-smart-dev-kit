/**
 * `doctor`'s sign-in line: each state of the task and of the last run. The runner is a fake.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { checkLine } from "../cli/doctor";
import { cliPaths } from "../cli/paths";
import type { Runner } from "../gateway/service";
import { tempDir } from "../testing/temp";
import { signinChecks } from "./doctor";
import { writeAnswer, writeLastRun } from "./state";
import { signinTaskAction } from "./task";

function world() {
  const home = tempDir("signin-doctor");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const wanted = signinTaskAction({
    binDir: paths.binDir,
    home: paths.home,
    systemRoot: "C:\\Windows",
  });
  const task = { registered: true, state: "Ready", arguments: wanted.arguments, broken: false };
  const result = { last: 0 };
  let asked = 0;
  const runner: Runner = () => {
    asked += 1;
    if (task.broken) return { exitCode: 1, output: "Access is denied" };
    const output = task.registered
      ? `registered=true\nstate=${task.state}\nlast=${result.last}\nexecute=${wanted.execute}\narguments=${task.arguments}\nworking=${wanted.workingDirectory}`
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
    expect(w.lines()).toEqual(["✓ Sign-in: on. It has not run yet."]);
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
    expect(w.lines()[0]).toContain("cc-smart-dev-kit signin on");
  });

  test("a disabled task and another command are warnings", () => {
    const w = world();
    w.task.state = "Disabled";
    expect(w.lines()[0]).toContain("its task is disabled");
    w.task.state = "Ready";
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

  test("a task that cannot be read is not checked, and another system has no line", () => {
    const w = world();
    expect(w.lines("linux")).toEqual([]);
    expect(w.asked()).toBe(0);
    w.task.broken = true;
    expect(w.lines()[0]).toStartWith("· Sign-in: not checked, ");
  });
});
