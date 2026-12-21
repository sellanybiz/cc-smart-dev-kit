/**
 * The script-file reader (`script-file.ts`): temp folders only, every expected value written by
 * hand.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { MAX_SCRIPT_BYTES, readScriptText } from "./script-file";

describe("readScriptText", () => {
  test("gives the text of a plain file", () => {
    const file = join(tempDir("script-file"), "wrap.sh");
    writeFileSync(file, '#!/bin/sh\nexec "$@"\n');
    expect(readScriptText(file)).toBe('#!/bin/sh\nexec "$@"\n');
  });

  test("gives null for a file that is not there", () => {
    expect(readScriptText(join(tempDir("script-file"), "missing.sh"))).toBeNull();
  });

  test("gives null for a folder, which cannot be read as text", () => {
    expect(readScriptText(tempDir("script-file"))).toBeNull();
  });

  test("gives null for a binary file: a NUL byte anywhere in it", () => {
    const file = join(tempDir("script-file"), "program");
    writeFileSync(file, "bun test\n\u0000\u0001binary");
    expect(readScriptText(file)).toBeNull();
  });

  test("reads a file of exactly the size cap, and gives null for one byte more", () => {
    const dir = tempDir("script-file");
    const atCap = join(dir, "at-cap.sh");
    const over = join(dir, "over.sh");
    writeFileSync(atCap, "#".repeat(MAX_SCRIPT_BYTES));
    writeFileSync(over, "#".repeat(MAX_SCRIPT_BYTES + 1));
    expect(readScriptText(atCap)?.length).toBe(MAX_SCRIPT_BYTES);
    expect(readScriptText(over)).toBeNull();
  });
});
