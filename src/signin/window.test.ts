/** What Windows Terminal's settings say of its start. */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { restoresTabs } from "./window";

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
