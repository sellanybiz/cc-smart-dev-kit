/**
 * `signin on | off | status | skip`, and what it says where it cannot work. The runner is a
 * fake, so no test reaches Task Scheduler.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { createOut, textSink } from "../cli/ui/out";
import { detectTerminal } from "../cli/ui/terminal";
import type { Runner } from "../gateway/service";
import { tempDir } from "../testing/temp";
import { runSignin, type SigninDeps } from "./command";
import type { RunDeps } from "./run";
import { skipAsked, writeLastRun } from "./state";
import { signinTaskAction } from "./task";

const PLAIN = detectTerminal({ env: {}, isTTY: false, platform: "linux" });

function world(platform: NodeJS.Platform = "win32") {
  const home = tempDir("signin-command");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const wanted = signinTaskAction({
    binDir: paths.binDir,
    home: paths.home,
    systemRoot: "C:\\Windows",
  });
  const task = {
    registered: false,
    arguments: wanted.arguments,
    state: "Ready",
    enabled: "True",
    last: 0,
    ran: "",
  };
  const scripts: string[] = [];
  const runner: Runner = (argv) => {
    const script = argv.at(-1) ?? "";
    scripts.push(script);
    if (script.startsWith("Register-ScheduledTask")) task.registered = true;
    if (script.startsWith("Unregister-ScheduledTask")) task.registered = false;
    if (script.includes("WindowsIdentity")) return { exitCode: 0, output: "PC\\asked\n" };
    if (!script.includes("'registered=false'")) return { exitCode: 0, output: "" };
    const output = task.registered
      ? `registered=true\nstate=${task.state}\nenabled=${task.enabled}\nlast=${task.last}\nran=${task.ran}\nexecute=${wanted.execute}\narguments=${task.arguments}\nworking=${wanted.workingDirectory}`
      : "registered=false";
    return { exitCode: 0, output };
  };
  let text = "";
  const deps: SigninDeps = {
    platform,
    env: { SystemRoot: "C:\\Windows" },
    account: null,
    runner,
    // Only `run` reads these, and `run.test.ts` tests it.
    run: {} as RunDeps,
    out: createOut(
      PLAIN,
      textSink((part) => {
        text += part;
      }),
    ),
  };
  const run = async (...args: string[]) => {
    text = "";
    const code = await runSignin(paths, args, deps);
    return { code, text };
  };
  return { paths, run, scripts, task };
}

describe("signin", () => {
  test("on, status, off: each says what is so", async () => {
    const w = world();
    expect((await w.run("status")).text).toBe(
      "· Signin is off. Turn it on with: cc-smart-dev-kit signin on\n· No sign-in run yet.\n",
    );
    const on = await w.run("on");
    expect(on.code).toBe(0);
    expect(on.text).toContain("Signin is on");
    // With no account in the environment, Windows is asked.
    expect(w.scripts.some((script) => script.includes("WindowsIdentity"))).toBe(true);
    expect((await w.run("status")).text).toContain(
      "✓ Signin is on: task cc-smart-dev-kit-signin, Ready.",
    );
    expect((await w.run("off")).text).toBe("✓ Signin is off.\n");
    expect((await w.run("off")).text).toBe("✓ Signin was already off.\n");
  });

  test("status says when the task runs something else, and what the last run did", async () => {
    const w = world();
    await w.run("on");
    w.task.arguments = "--headless something else";
    writeLastRun(w.paths.stateDir, {
      at: Date.UTC(2026, 11, 26, 8),
      lines: [{ mark: "warn", text: "Not opened: notes (C:\\x): its folder C:\\x is gone." }],
    });
    const { text } = await w.run("status");
    expect(text).toContain("! Signin is on, but its task does not run what this version writes.");
    expect(text).toContain("Fix: cc-smart-dev-kit signin on");
    expect(text).toContain("its folder C:\\x is gone.");
  });

  test("status shows no tick for a disabled task or one that failed to run", async () => {
    const w = world();
    await w.run("on");
    // Disabled while its run works: Windows still says Running.
    w.task.state = "Running";
    w.task.enabled = "False";
    const disabled = await w.run("status");
    expect(disabled.text).toContain("! Signin is on, but its task is disabled.");
    expect(disabled.text).not.toContain("✓");
    w.task.state = "Ready";
    w.task.enabled = "True";
    w.task.last = 2147942402;
    const failed = await w.run("status");
    expect(failed.text).toContain("! Signin is on, but its last run failed (result 0x80070002).");
    expect(failed.text).toContain("Fix: cc-smart-dev-kit setup");
  });

  test("status warns when the task it turned on is gone", async () => {
    const w = world();
    await w.run("on");
    w.task.registered = false;
    const { code, text } = await w.run("status");
    expect(code).toBe(0);
    expect(text).toContain("! Signin is off: its task is gone, though it was on.");
    expect(text).toContain("Fix: cc-smart-dev-kit signin on");
    expect(text).not.toContain("Turn it on with");
  });

  test("status warns about a start that left no record", async () => {
    const w = world();
    await w.run("on");
    w.task.ran = "2020-01-02T08:00:00.0000000Z";
    const { text } = await w.run("status");
    expect(text).toContain("! Signin is on, but Windows started it at ");
    expect(text).toContain("and the run left no record.");
    expect(text).toContain("Fix: cc-smart-dev-kit setup");
  });

  test("skip marks the next run, and status says so", async () => {
    const w = world();
    expect((await w.run("skip")).code).toBe(0);
    expect(skipAsked(w.paths.stateDir)).toBe(true);
    expect((await w.run("status")).text).toContain("The next run is passed over.");
  });

  test("on another system it says it is for Windows and does nothing", async () => {
    const w = world("linux");
    for (const verb of ["on", "off", "status", "skip", "run"]) {
      const { code, text } = await w.run(verb);
      expect(code).toBe(1);
      expect(text).toContain("Signin is for Windows only.");
    }
    expect(w.scripts).toEqual([]);
  });

  test("a wrong verb or option is exit 2", async () => {
    const w = world();
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await w.run()).code).toBe(2);
      expect((await w.run("onn")).code).toBe(2);
      expect((await w.run("on", "--dry-run")).code).toBe(2);
      expect((await w.run("run", "--now")).code).toBe(2);
      expect(error.mock.calls.at(-1)?.[0]).toContain("signin run [--dry-run]");
    } finally {
      error.mockRestore();
    }
    expect(w.scripts).toEqual([]);
  });
});
