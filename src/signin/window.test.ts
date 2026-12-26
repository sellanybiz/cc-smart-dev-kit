/**
 * The windows the run opens: what Windows Terminal's settings say of its start, and the line that
 * gives a program its own window. No program is started: the spawner is a fake.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { restoresTabs, startInOwnWindow } from "./window";

const STORE = ["Packages", "Microsoft.WindowsTerminal_8wekyb3d8bbwe", "LocalState"];
const UNPACKAGED = ["Microsoft", "Windows Terminal"];

function local(folder: string[], settings: string) {
  const dir = tempDir("signin-terminal");
  mkdirSync(join(dir, ...folder), { recursive: true });
  writeFileSync(join(dir, ...folder, "settings.json"), settings);
  return { LOCALAPPDATA: dir };
}

describe("Windows Terminal's start", () => {
  test.each([
    ["the Store's", STORE, "persistedWindowLayout"],
    ["the unpackaged one", UNPACKAGED, "persistedLayoutAndContent"],
    ["the Store's", STORE, "persistedLayout"],
  ])("%s settings that restore tabs: %s %s", (_name, folder, value) => {
    const text = `\uFEFF// mine\n{ /* c */ "firstWindowPreference": "${value}", "x": "//not", }`;
    expect(restoresTabs(local(folder, text))).toBe(true);
  });

  test("the default, a comment, a broken file and no file restore nothing", () => {
    expect(restoresTabs(local(STORE, '{ "firstWindowPreference": "defaultProfile" }'))).toBe(false);
    expect(
      restoresTabs(local(STORE, '{\n// "firstWindowPreference": "persistedWindowLayout"\n}')),
    ).toBe(false);
    expect(restoresTabs(local(STORE, "{"))).toBe(false);
    expect(restoresTabs({ LOCALAPPDATA: tempDir("signin-none") })).toBe(false);
    expect(restoresTabs({})).toBe(false);
  });
});

describe("a window of its own", () => {
  test("start without /b, the outer cmd hidden, the line handed over as it is", () => {
    const calls: unknown[][] = [];
    const spawn = ((...args: unknown[]) => {
      calls.push(args);
      return { exitCode: 0 };
    }) as unknown as typeof Bun.spawnSync;
    const argv = ["C:\\Windows\\System32\\conhost.exe", "C:\\claude.exe", "--resume", "x"];
    expect(startInOwnWindow(argv, { cwd: "C:\\a b", env: {} }, spawn)).toBeNull();
    expect(calls).toEqual([
      [
        [
          "cmd",
          "/d",
          "/s",
          "/v:off",
          "/c",
          '"start "" "C:\\Windows\\System32\\conhost.exe" "C:\\claude.exe" "--resume" "x""',
        ],
        {
          cwd: "C:\\a b",
          env: {},
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          windowsHide: true,
          windowsVerbatimArguments: true,
        },
      ],
    ]);
  });

  test("says why nothing started", () => {
    const spawn = (() => ({ exitCode: 1 })) as unknown as typeof Bun.spawnSync;
    const at = { cwd: "C:\\", env: {} };
    expect(startInOwnWindow(["a%b"], at, spawn)).toContain("cmd.exe cannot carry");
    expect(startInOwnWindow(["a"], at, spawn)).toContain("exit 1");
  });
});
