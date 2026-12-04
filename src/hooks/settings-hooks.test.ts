import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, wireProjectHook } from "../testing/hooks";
import { tempDir } from "../testing/temp";
import {
  allWiredHandlers,
  matcherSelects,
  projectSettingsFiles,
  strongestSetting,
  wiredHandlers,
} from "./settings-hooks";

describe("matcherSelects: Claude Code's matcher rules", () => {
  test.each([
    [undefined, "Bash", true],
    ["", "Bash", true],
    ["*", "Bash", true],
    ["Bash", "Bash", true],
    ["Bash", "PowerShell", false],
    ["Bash|PowerShell", "PowerShell", true],
    ["Edit, Write", "Write", true],
    ["Edit, Write", "NotebookEdit", false],
    // Exact names: "Edit" is not "NotebookEdit".
    ["Edit|Write", "NotebookEdit", false],
    // A regular expression, not anchored: "Edit.*" also selects "NotebookEdit".
    ["Edit.*", "NotebookEdit", true],
    ["^Edit$", "NotebookEdit", false],
    ["mcp__memory__.*", "mcp__memory__read", true],
    // Only exact-name characters: compared as a name, so no MCP tool matches it.
    ["mcp__memory", "mcp__memory__read", false],
    ["startup|resume", "compact", false],
    ["startup|resume", "resume", true],
    ["(", "Bash", false],
  ])("matcher %j and %j: %j", (matcher, subject, expected) => {
    expect(matcherSelects(matcher, subject)).toBe(expected);
  });

  test("an event without matchers: every matcher counts", () => {
    expect(matcherSelects("anything", null)).toBe(true);
  });

  test("a matcher that is not a string selects nothing", () => {
    expect(matcherSelects(5, "Bash")).toBe(false);
  });
});

describe("wiredHandlers", () => {
  test("names each handler of the matching groups: exec form joined, a shell string as is", () => {
    const dir = tempDir("settings");
    const file = join(dir, "settings.json");
    writeFileSync(
      file,
      JSON.stringify({
        hooks: {
          PreToolUse: [
            { matcher: "Bash", hooks: [{ type: "command", command: "bun", args: ["g.js", "x"] }] },
            { matcher: "Edit", hooks: [{ type: "command", command: "edit-check" }] },
            {
              hooks: [
                { type: "prompt", prompt: "is this safe?" },
                { type: "command", command: "all" },
              ],
            },
          ],
        },
      }),
    );
    expect(wiredHandlers(file, "PreToolUse", "Bash")).toEqual([
      { file, command: "bun g.js x" },
      { file, command: "(a prompt hook)" },
      { file, command: "all" },
    ]);
    expect(wiredHandlers(file, "PreToolUse", "Edit").map((handler) => handler.command)).toEqual([
      "edit-check",
      "(a prompt hook)",
      "all",
    ]);
    expect(wiredHandlers(file, "PostToolUse", "Bash")).toEqual([]);
  });

  test("a hook for the event and a matching tool counts; another tool or event does not", () => {
    const file = wireProjectHook(makeRepo(), "PreToolUse", "Bash");
    expect(wiredHandlers(file, "PreToolUse", "Bash")).toEqual([{ file, command: "true" }]);
    expect(wiredHandlers(file, "PreToolUse", "Edit")).toEqual([]);
    expect(wiredHandlers(file, "PostToolUse", "Bash")).toEqual([]);
  });

  test("a group with no handlers, a missing file and a broken file wire nothing", () => {
    const dir = tempDir("settings");
    const empty = join(dir, "empty.json");
    writeFileSync(empty, JSON.stringify({ hooks: { WorktreeCreate: [{ hooks: [] }] } }));
    expect(wiredHandlers(empty, "WorktreeCreate", null)).toEqual([]);
    expect(wiredHandlers(join(dir, "missing.json"), "WorktreeCreate", null)).toEqual([]);
    const broken = join(dir, "broken.json");
    writeFileSync(broken, "{ not json");
    expect(wiredHandlers(broken, "WorktreeCreate", null)).toEqual([]);
  });

  test("a file saved with a byte order mark (Windows Notepad) wires its hooks, as Claude Code reads it", () => {
    const file = join(tempDir("settings"), "settings.json");
    const hooks = { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "x" }] }] };
    writeFileSync(file, `\uFEFF${JSON.stringify({ hooks })}`);
    expect(wiredHandlers(file, "PreToolUse", "Bash")).toEqual([{ file, command: "x" }]);
    expect(allWiredHandlers(file)).toEqual([{ file, command: "x" }]);
  });
});

test("projectSettingsFiles: the project's settings.json and settings.local.json", () => {
  expect(projectSettingsFiles("/p")).toEqual([
    join("/p", ".claude", "settings.json"),
    join("/p", ".claude", "settings.local.json"),
  ]);
});

describe("strongestSetting: the value of the strongest settings file that has one", () => {
  const files = ["user", "shared", "local"];
  const fromTable = (table: Record<string, string>) => (file: string) => table[file];

  test("the last file with a value wins, and the answer names it", () => {
    expect(strongestSetting(files, fromTable({ user: "u", shared: "s" }))).toEqual({
      file: "shared",
      value: "s",
    });
    expect(strongestSetting(files, fromTable({ user: "u", shared: "s", local: "l" }))).toEqual({
      file: "local",
      value: "l",
    });
  });

  test("a file with no value is skipped, and none at all is null", () => {
    expect(strongestSetting(files, fromTable({ user: "u" }))).toEqual({ file: "user", value: "u" });
    expect(strongestSetting(files, fromTable({}))).toBeNull();
    expect(strongestSetting([], fromTable({ user: "u" }))).toBeNull();
  });

  test("an empty or false value is still a value", () => {
    expect(strongestSetting(files, (file) => (file === "local" ? "" : "u"))).toEqual({
      file: "local",
      value: "",
    });
    expect(strongestSetting(files, (file) => file !== "local")).toEqual({
      file: "local",
      value: false,
    });
  });

  test("it stops at the first file that answers and leaves the list as it was", () => {
    const asked: string[] = [];
    strongestSetting(files, (file) => {
      asked.push(file);
      return file === "shared" ? "s" : undefined;
    });
    expect(asked).toEqual(["local", "shared"]);
    expect(files).toEqual(["user", "shared", "local"]);
  });
});
