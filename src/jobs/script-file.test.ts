/**
 * The script-file reader (`script-file.ts`): temp folders only, every expected value written by
 * hand.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { invocationOf, wordsOf } from "../shell/command";
import { tempDir } from "../testing/temp";
import {
  firstArgumentAt,
  MAX_SCRIPT_BYTES,
  readScriptIn,
  readScriptText,
  runsItsArguments,
  scriptRunOf,
} from "./script-file";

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
    expect(readScriptIn(dir, "./wrap.sh", undefined)).toBe('exec "$@"\n');
    expect(readScriptIn(dir, "wrap.sh", undefined)).toBe('exec "$@"\n');
    expect(readScriptIn(dir, join(dir, "wrap.sh"), undefined)).toBe('exec "$@"\n');
    expect(readScriptIn(join(dir, "elsewhere"), "./wrap.sh", undefined)).toBeNull();
  });

  test("a path that starts with ~/ is read from the home folder it is given, never the folder", () => {
    const home = tempDir("script-file-home");
    const dir = tempDir("script-file");
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "q.sh"), "from home\n");
    mkdirSync(join(dir, "~"));
    mkdirSync(join(dir, "~", "bin"));
    writeFileSync(join(dir, "~", "bin", "q.sh"), "from the folder\n");
    expect(readScriptIn(dir, "~/bin/q.sh", home)).toBe("from home\n");
    // No home to read from: nothing is read, not a folder named `~`.
    expect(readScriptIn(dir, "~/bin/q.sh", undefined)).toBeNull();
    // Only a leading `~/`: another user's home, or a `~` inside the path, is a plain name.
    expect(readScriptIn(dir, "~other/bin/q.sh", home)).toBeNull();
    expect(readScriptIn(dir, "./~/bin/q.sh", home)).toBe("from the folder\n");
  });
});

describe("scriptRunOf", () => {
  const runOf = (line: string) => {
    const invocation = invocationOf(wordsOf(line));
    return invocation === undefined ? undefined : scriptRunOf(invocation);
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
    ["bash - x.sh a", { args: ["a"], file: "x.sh" }],
    ["sh - ./x.sh a b", { args: ["a", "b"], file: "./x.sh" }],
    ["bash x.sh a 2>&1", { args: ["a"], file: "x.sh" }],
    ["/usr/bin/time -v bash x.sh a", { args: ["a"], file: "x.sh" }],
    ["./x.sh a b", { args: ["a", "b"], file: "./x.sh" }],
    ["scripts/ci/x.sh a", { args: ["a"], file: "scripts/ci/x.sh" }],
    ["FOO=1 /opt/x a", { args: ["a"], file: "/opt/x" }],
    ["timeout 5 ./x.sh a", { args: ["a"], file: "./x.sh" }],
    ["env -S './x.sh a b'", { args: ["a", "b"], file: "./x.sh" }],
    ["./x.sh -- a", { args: ["a"], file: "./x.sh" }],
    ["bash x.sh -- a -- b", { args: ["a", "--", "b"], file: "x.sh" }],
    ["./x.sh --", { args: [], file: "./x.sh" }],
    ["./x.sh -- -- a", { args: ["--", "a"], file: "./x.sh" }],
    ["./x.sh >log a", { args: ["a"], file: "./x.sh" }],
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

describe("runsItsArguments", () => {
  /** The start of a braced expansion, written apart so no plain string holds a placeholder. */
  const BRACE = "${";

  test.each([
    '"$@"',
    "$@",
    `"${BRACE}@}"`,
    "$*",
    '"$*"',
    'exec "$@"',
    '#!/bin/sh\nset -e\n/usr/bin/time -v "$@"\n',
    'nice -n 5 "$@" --extra',
    'env CI=1 "$@"',
    'echo start\n"$@"\necho done',
    'if "$@"; then echo ok; fi',
    'x=$("$@")',
    '"$@" || status=$?',
    'echo "run: $*"\n"$@"',
    'printf "%s\\n" "$@" >&2\n"$@"',
    '"$@"; shift',
    'case "$*" in *--watch*) exit 1;; esac\n"$@"',
    'for word in "$@"; do echo "$word"; done\n"$@"',
    '[ -n "$*" ] && "$@"',
    // Options of `set` leave the words as they are.
    'set -e; "$@"',
    'set -euo pipefail\n"$@"',
    'set -eou pipefail\n"$@"',
    'set -o pipefail; "$@"',
    'set +x; "$@"',
    'set +o posix -e >/dev/null; "$@"',
    'set -; "$@"',
    // What a function does with its own words says nothing about the script's.
    'cleanup() { rm -f "$tmp"; }; trap cleanup EXIT; "$@"',
    'say() { echo "$@"; }\nsay go\n"$@"',
    'drop() { shift; set -- a; }\n"$@"',
    'die() { log "$@"; exit 1; }\n"$@" || die "failed"',
    'f() {\n  if a; then { b; }; fi\n}\n"$@"',
    'f() { if a; then b; fi }; "$@"',
    'f() { case $x in a) b;; esac }; "$@"',
    'f() { [[ -n $x ]] }; "$@"',
    'f() { time { a; }; }; "$@"',
    'f() { x=$( { a; } ); y=`b; c`; }; "$@"',
    'f() ( cd a; run "$@" ); "$@"',
    'function f ( a; b )\n"$@"',
    'f() { a; }>&2; "$@"',
    'usage() {\n  cat <<EOF\n} "$@"\nEOF\n}\n"$@"',
    'f() { a; } >log 2>&1\n"$@"',
    'f() { echo "}"; echo \\}; }; "$@"',
    'if a; then f() { b; }; fi; "$@"',
    'a() { b() { c; }; }; "$@"',
    '{ "$@"; }',
    'a || { "$@"; }',
  ])("%j runs the words it is given", (text) => {
    expect(runsItsArguments(text)).toBe(true);
  });

  test.each([
    "",
    'echo "$@"',
    'case "$1" in vitest) bunx vitest run;; esac',
    'mode="$1"; shift; ./deploy "$mode"',
    '# "$@" would run them',
    "echo '\"$@\"'",
    'bash -c "$@"',
    'eval "$@"',
    'cmd "$@"',
    '"$1" "$@"',
    'label=$1; shift; echo "$label"; "$@"',
    'case "$1" in run) shift; "$@";; esac',
    'set -- "$@" --extra\n"$@"',
    'getopts a opt; "$@"',
    'args=("$@")',
    'local -a args=("$@")',
    'declare -a ARGS=("$@")',
    'sudo "$@"',
    'sudo -u x "$@"',
    '"$here/ci/run-queued.sh" "$@"',
    '"$here/ci/run-queued.sh" "$@" || "$@"',
    'bash x.sh "$@"\n"$@"',
    `cmd "${BRACE}@:2}"\n"$@"`,
    `case "$1" in x) "${BRACE}@:2}";; *) "$@";; esac`,
    'set bun run build; "$@"',
    'set -e bun test; "$@"',
    'set -o pipefail tsc; "$@"',
    'set - tsc; "$@"',
    'set --; "$@"',
    'set $words; "$@"',
    // A function's words are the ones it is handed, never the script's.
    'run() { "$@"; }; run bun run build',
    'run() { echo "+ $*"; "$@"; }\ncase "$1" in vitest) run bunx vitest run ;; esac',
    'run () { "$@"; }; run tsc',
    'run()\n{\n  "$@"\n}\nrun tsc',
    'run() # runs it\n\n{ "$@"; }\nrun tsc',
    'run() \\\n{ "$@"; }\nrun tsc',
    'function run { "$@"; }; run tsc',
    'function run() { "$@"; }; run tsc',
    'function run\n{\n"$@"\n}\nrun tsc',
    'function run () { "$@"; }; run tsc',
    'run() ( "$@" ); run tsc',
    'function run ( "$@" ); run tsc',
    'run() { { a; }; "$@"; }; run tsc',
    'run() { time { a; }; "$@"; }; run tsc',
    'run() { time -p { a; }; "$@"; }; run tsc',
    'run() { if a; then { b; } fi; "$@"; }; run tsc',
    'run() { ( a; b ); "$@"; }; run tsc',
    'run() { echo }; "$@"; }; run tsc',
    'run() { case $x in (a) b;; c) d;; esac; "$@"; }; run tsc',
    `run() { x="${BRACE}y}"; z=$(a); "$@"; }; run tsc`,
    'run() { x=$("$@"); }; run tsc',
    'run() { a; }; again() { "$@"; }; again tsc',
    'if a; then run() { "$@"; }; fi; run tsc',
    'ci-run.all() { "$@"; }; ci-run.all tsc',
    'main() { "$@"; }; main "$@"',
    // A body with no end this reader can find.
    'run() { "$@"',
    '"$@"\nrun() { a',
    'run() if a; then b; fi; "$@"',
    'run() [[ -n $x ]]\n"$@"',
    '"$@"; run()',
  ])("%j does not run them as a command, or not only that", (text) => {
    expect(runsItsArguments(text)).toBe(false);
  });
});

describe("firstArgumentAt", () => {
  test.each([
    ["bash x.sh tsc", ["tsc"], 10],
    ["bash x.sh tsc --noEmit", ["tsc", "--noEmit"], 10],
    ["  bash x.sh tsc", ["tsc"], 12],
    ["bash 'my x.sh' tsc", ["tsc"], 15],
    ['bash "x.sh" "a b" c', ["a b", "c"], 12],
    ["bash x.sh >log tsc", ["tsc"], 15],
    ["bash x.sh > log tsc", ["tsc"], 16],
    ["bash x.sh tsc 2>&1", ["tsc"], 10],
    ["./w.sh -- tsc", ["tsc"], 10],
    ["time -v ./x.sh $'it\\'s' b", ["it's", "b"], 15],
  ])("%s", (step, args, expected) => {
    expect(firstArgumentAt(step, args)).toBe(expected);
  });

  test("a step that does not end in the words: rewritten by the reader, or none", () => {
    expect(firstArgumentAt("env -S './x.sh tsc'", ["tsc"])).toBeNull();
    expect(firstArgumentAt("bash x.sh tsc", [])).toBeNull();
    expect(firstArgumentAt("bash x.sh tsc", ["tsc", "more"])).toBeNull();
    expect(firstArgumentAt("bash x.sh tsc", ["other"])).toBeNull();
  });
});
