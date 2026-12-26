import { describe, expect, test } from "bun:test";
import {
  type ClaudeLaunch,
  LOGIN_SHELL_SCRIPT,
  launchArgv,
  loginShellArgv,
  terminalArgv,
} from "./launch-argv";

const LAUNCH: ClaudeLaunch = {
  env: { KIT_HERDR_CHILD: '{"v":1}' },
  head: ["--resume", "abc"],
  readFolder: "/work/app",
  args: ["--model", "sonnet", "Read your brief."],
};

/** The value of the one `--settings` flag, as Claude Code reads it. */
function settingsText(argv: string[]): string {
  return argv[argv.indexOf("--settings") + 1] ?? "";
}

describe("Linux and macOS", () => {
  test("env words, then claude, the head, the read rule and the rest", () => {
    for (const platform of ["linux", "darwin"] as const)
      expect(launchArgv(platform, LAUNCH)).toEqual([
        "env",
        'KIT_HERDR_CHILD={"v":1}',
        "claude",
        "--resume",
        "abc",
        "--settings",
        '{"permissions":{"allow":["Read(//work/app/**)"]}}',
        "--model",
        "sonnet",
        "Read your brief.",
      ]);
  });

  test("no variables set at all: claude alone; an empty set: a bare env", () => {
    const bare = { env: null, head: [], readFolder: null, args: ["x"] };
    expect(launchArgv("linux", bare)).toEqual(["claude", "x"]);
    expect(launchArgv("linux", { ...bare, env: {} })).toEqual(["env", "claude", "x"]);
  });

  test("a start and a relaunch go through the login shell", () => {
    expect(terminalArgv("linux", ["env", "claude"])).toEqual([
      "sh",
      "-c",
      LOGIN_SHELL_SCRIPT,
      "kit",
      "env",
      "claude",
    ]);
    expect(terminalArgv("darwin", ["claude"])).toEqual(loginShellArgv("claude"));
  });
});

describe("Windows", () => {
  test("claude itself, with the variables and the read rule in one settings value", () => {
    const argv = launchArgv("win32", LAUNCH);
    expect(argv).toEqual([
      "claude",
      "--resume",
      "abc",
      "--settings",
      '{"env":{"KIT_HERDR_CHILD":"{\\"v\\":1}"},"permissions":{"allow":["Read(//work/app/**)"]}}',
      "--model",
      "sonnet",
      "Read your brief.",
    ]);
    expect(terminalArgv("win32", argv)).toEqual(argv);
  });

  test("nothing to set, no settings flag", () => {
    for (const env of [null, {}])
      expect(launchArgv("win32", { env, head: [], readFolder: null, args: ["x"] })).toEqual([
        "claude",
        "x",
      ]);
  });

  test("what a command line could act on, or cannot carry, is escaped and reads back the same", () => {
    const value = "100% sure! a&b; <in> ^up |pipe José 漢字 😀 \u007f";
    const text = settingsText(
      launchArgv("win32", {
        env: { NOTE: value },
        head: [],
        readFolder: "C:\\Users\\O'Brien & co",
        args: [],
      }),
    );
    expect(text).toMatch(/^[\x20-\x7e]+$/);
    expect(text).not.toMatch(/[!%&;<>^|]/);
    expect(JSON.parse(text)).toEqual({
      env: { NOTE: value },
      permissions: { allow: ["Read(//c/Users/O'Brien & co/**)"] },
    });
  });
});

describe("the read rule of a folder", () => {
  const ruleFor = (readFolder: string) =>
    JSON.parse(
      settingsText(launchArgv("linux", { env: null, head: [], readFolder, args: [] })),
    ) as unknown;

  test("a folder name with a space, a comma, a quote or a parenthesis stays one rule", () => {
    expect(ruleFor('/home/a "b", (x) dir/briefs')).toEqual({
      permissions: { allow: ['Read(//home/a "b", (x) dir/briefs/**)'] },
    });
  });

  test("a gitignore pattern character in the folder's name is escaped", () => {
    expect(ruleFor("/home/a[b]*?\\c/briefs")).toEqual({
      permissions: { allow: ["Read(//home/a\\[b\\]\\*\\?\\\\c/briefs/**)"] },
    });
  });
});
