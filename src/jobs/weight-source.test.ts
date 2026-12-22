/**
 * The disk readers behind `runWeight` (`weight-source.ts`): temp folders only, expected values
 * written by hand.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { diskWeightSource } from "./weight-source";

describe("diskWeightSource: a script file", () => {
  test("is read once for the life of the source: one route call asks about a line up to four times", () => {
    const dir = tempDir("weight-source");
    const file = join(dir, "wrap.sh");
    writeFileSync(file, 'exec "$@"\n');
    const source = diskWeightSource(dir, dir);
    expect(source.scriptText?.(dir, "./wrap.sh")).toBe('exec "$@"\n');
    writeFileSync(file, "echo changed\n");
    // The same file under another spelling is the same read.
    expect(source.scriptText?.(dir, "wrap.sh")).toBe('exec "$@"\n');
    expect(diskWeightSource(dir, dir).scriptText?.(dir, "wrap.sh")).toBe("echo changed\n");
  });

  test("a file that is not there is remembered as missing too", () => {
    const dir = tempDir("weight-source");
    const source = diskWeightSource(dir, dir);
    expect(source.scriptText?.(dir, "late.sh")).toBeNull();
    writeFileSync(join(dir, "late.sh"), "echo late\n");
    expect(source.scriptText?.(dir, "late.sh")).toBeNull();
  });

  test("under ~/ is read from the home the source was given", () => {
    const home = tempDir("weight-source-home");
    const dir = tempDir("weight-source");
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "q.sh"), "from home\n");
    expect(diskWeightSource(dir, home).scriptText?.(dir, "~/bin/q.sh")).toBe("from home\n");
    expect(diskWeightSource(dir, dir).scriptText?.(dir, "~/bin/q.sh")).toBeNull();
  });
});
