/**
 * The sign-in task: what it runs, and what `on` and `off` ask of Windows. The runner is a fake:
 * no test reaches Task Scheduler.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import type { Runner } from "../gateway/service";
import { tempDir } from "../testing/temp";
import { readAnswer, signinFiles } from "./state";
import { registerSigninTask, removeSigninTask, SIGNIN_TASK_NAME, signinTaskAction } from "./task";

const WINDOWS = { systemRoot: "C:\\Windows", home: "C:\\Users\\a b", account: "PC\\user" };

function world(registered = false) {
  const home = tempDir("signin-task");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const commands: string[] = [];
  let present = registered;
  const runner: Runner = (argv) => {
    const script = argv.at(-1) ?? "";
    commands.push(script);
    if (script.includes("Register-ScheduledTask")) present = true;
    if (script.includes("Unregister-ScheduledTask")) present = false;
    if (script.includes("'registered=false'")) {
      return {
        exitCode: 0,
        output: present ? "registered=true\nstate=Ready\nlast=0" : "registered=false",
      };
    }
    return { exitCode: 0, output: "" };
  };
  return { paths, runner, commands, present: () => present };
}

describe("the sign-in task", () => {
  test("is named after the command", () => {
    expect(SIGNIN_TASK_NAME).toBe("cc-smart-dev-kit-signin");
  });

  test("runs the launcher's signin run with no window", () => {
    expect(signinTaskAction({ ...WINDOWS, binDir: "C:\\Users\\a b\\.local\\bin" })).toEqual({
      execute: "C:\\Windows\\System32\\conhost.exe",
      arguments:
        '--headless "C:\\Windows\\System32\\cmd.exe" /d /c call "C:\\Users\\a b\\.local\\bin\\cc-smart-dev-kit.cmd" signin run',
      workingDirectory: "C:\\Users\\a b",
    });
  });

  test("on registers it at logon with normal priority and no restart rule, and keeps the yes", () => {
    const w = world();
    registerSigninTask(w.paths, w.runner, WINDOWS);
    const xml = readFileSync(signinFiles(w.paths.stateDir).task, "utf8");
    expect(xml).toContain("<LogonTrigger>");
    expect(xml).toContain("<UserId>PC\\user</UserId>");
    expect(xml).toContain("<Priority>5</Priority>");
    expect(xml).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    expect(xml).not.toContain("RestartOnFailure");
    expect(w.commands).toHaveLength(1);
    expect(w.commands[0]).toContain("Register-ScheduledTask -TaskName 'cc-smart-dev-kit-signin'");
    expect(readAnswer(w.paths.stateDir)).toBe("yes");
  });

  test("off removes the task and its definition, and keeps the no", () => {
    const w = world();
    registerSigninTask(w.paths, w.runner, WINDOWS);
    expect(removeSigninTask(w.paths, w.runner)).toBe("removed");
    expect(w.present()).toBe(false);
    expect(existsSync(signinFiles(w.paths.stateDir).task)).toBe(false);
    expect(readAnswer(w.paths.stateDir)).toBe("no");
  });

  test("off with no task removes nothing and still keeps the no", () => {
    const w = world();
    expect(removeSigninTask(w.paths, w.runner)).toBe("absent");
    expect(w.commands.some((script) => script.includes("Unregister-ScheduledTask"))).toBe(false);
    expect(readAnswer(w.paths.stateDir)).toBe("no");
  });

  test("a registration Windows refuses keeps no answer and says why", () => {
    const w = world();
    const refused: Runner = () => ({ exitCode: 1, output: "Access is denied." });
    expect(() => registerSigninTask(w.paths, refused, WINDOWS)).toThrow("Access is denied.");
    expect(readAnswer(w.paths.stateDir)).toBeNull();
  });
});
