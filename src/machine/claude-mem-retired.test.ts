/**
 * What an older setup left in claude-mem's settings, and taking it back. Every take-over is
 * written into `owned.json` by hand (`own`), in the shape the reader still knows: the writer
 * that made them is gone.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import type { OwnedRecord } from "../setup/managed-json";
import { tempDir } from "../testing/temp";
import { claudeMemLeftovers } from "./claude-mem-retired";

/** One machine: a temp home, its paths, and the files a test reads and writes. */
function machine() {
  const home = tempDir("claude-mem-retired");
  const configDir = join(home, ".claude");
  const paths = cliPaths({ HOME: home, CLAUDE_CONFIG_DIR: configDir });
  mkdirSync(paths.stateDir, { recursive: true });
  const file = join(home, ".claude-mem", "settings.json");
  const choicesFile = join(paths.stateDir, "claude-mem-choices.json");
  /** Writes `owned.json`: each file's records, as the older writer left them. */
  const own = (owned: Record<string, unknown[]>) =>
    writeFileSync(join(paths.stateDir, "owned.json"), `${JSON.stringify(owned, null, 2)}\n`);
  /** Writes a settings file as claude-mem keeps it. */
  const settingsAt = (target: string, settings: unknown) => {
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, `${JSON.stringify(settings, null, 2)}\n`);
  };
  return { choicesFile, file, home, own, paths, settingsAt };
}

const START_BLOCKS = [
  "CLAUDE_MEM_WORK_STATE_ENABLED",
  "CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED",
] as const;

/** A key setup wrote: the record holds the value. */
const wrote = (key: string, value: unknown): OwnedRecord => ({ path: [key], value });

describe("what an older setup left", () => {
  test("a record whose key starts with CLAUDE_MEM_ counts, in each file, and only that record", () => {
    const w = machine();
    const moved = join(w.home, "elsewhere", "settings.json");
    w.own({
      [w.file]: [
        wrote("CLAUDE_MEM_PROVIDER", "openai-compatible"),
        { path: ["model"], value: "opus" },
      ],
      [moved]: [{ path: ["env", "CLAUDE_MEM_MODEL"], value: "m" }],
      [join(w.home, "other.json")]: [{ path: ["theme"], value: "dark" }],
    });
    expect(claudeMemLeftovers(w.paths)).toEqual({
      choicesFile: null,
      files: [
        { file: w.file, records: [wrote("CLAUDE_MEM_PROVIDER", "openai-compatible")] },
        { file: moved, records: [{ path: ["env", "CLAUDE_MEM_MODEL"], value: "m" }] },
      ],
    });
  });

  test("the choices file counts, with no record at all", () => {
    const w = machine();
    writeFileSync(w.choicesFile, "{}\n");
    expect(claudeMemLeftovers(w.paths)).toEqual({ choicesFile: w.choicesFile, files: [] });
  });

  test("a clean machine has nothing: no owned.json, no choices file", () => {
    const w = machine();
    expect(claudeMemLeftovers(w.paths)).toEqual({ choicesFile: null, files: [] });
  });

  test("a record under the older paths-only form is read like the others", () => {
    const w = machine();
    w.own({ [w.file]: [[START_BLOCKS[0]]] });
    expect(claudeMemLeftovers(w.paths).files).toEqual([
      { file: w.file, records: [{ path: [START_BLOCKS[0]] }] },
    ]);
  });
});
