/**
 * The script-file reader (`script-file.ts`): temp folders only, every expected value written by
 * hand.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { invocationOf, wordsOf } from "../shell/command";
import { tempDir } from "../testing/temp";
import { MAX_SCRIPT_BYTES, readScriptIn, readScriptText, scriptRunOf } from "./script-file";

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

describe("readScriptIn", () => {
  test("reads a path as a line wrote it, from the folder the line runs in", () => {
    const dir = tempDir("script-file");
    writeFileSync(join(dir, "wrap.sh"), 'exec "$@"\n');
    expect(readScriptIn(dir, "./wrap.sh")).toBe('exec "$@"\n');
    expect(readScriptIn(dir, "wrap.sh")).toBe('exec "$@"\n');
    expect(readScriptIn(dir, join(dir, "wrap.sh"))).toBe('exec "$@"\n');
    expect(readScriptIn(join(dir, "elsewhere"), "./wrap.sh")).toBeNull();
  });
});

describe("scriptRunOf", () => {
  const runOf = (line: string) => {
    const words = wordsOf(line);
    const invocation = invocationOf(words);
    return invocation === undefined ? undefined : scriptRunOf(words, invocation);
  };

  test.each([
    ["bash x.sh a b", { args: ["a", "b"], file: "x.sh" }],
    ["sh ./x.sh", { args: [], file: "./x.sh" }],
    ["bash -e -o pipefail x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash -eo pipefail x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash +o pipefail x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash -O extglob x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash --rcfile r x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash --init-file r x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash --norc --login x.sh a", { args: ["a"], file: "x.sh" }],
    ["bash -- x.sh -e", { args: ["-e"], file: "x.sh" }],
    ["bash x.sh a 2>&1", { args: ["a"], file: "x.sh" }],
    ["/usr/bin/time -v bash x.sh a", { args: ["a"], file: "x.sh" }],
    ["./x.sh a b", { args: ["a", "b"], file: "./x.sh" }],
    ["scripts/ci/x.sh a", { args: ["a"], file: "scripts/ci/x.sh" }],
    ["FOO=1 /opt/x a", { args: ["a"], file: "/opt/x" }],
    ["timeout 5 ./x.sh a", { args: ["a"], file: "./x.sh" }],
  ])("%s", (line, expected) => {
    expect(runOf(line)).toEqual(expected);
  });

  test.each([
    "bash",
    "bash -e",
    "bash -c 'x'",
    "bash -ec 'x'",
    "bash -s x.sh",
    "bash -",
    "bash --",
    "x.sh a",
    "source x.sh a",
    ". ./x.sh a",
    "node x.js a",
    "$SHELL x.sh a",
    "$(which bash) x.sh a",
  ])("%s runs no script file", (line) => {
    expect(runOf(line)).toBeUndefined();
  });
});
