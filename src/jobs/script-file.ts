/**
 * Script files the classifier reads: the text of one (a git hook, a wrapper a line hands its
 * arguments to), which step of a line runs one, and whether it runs the words it is given.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { movedTo } from "../shell/change-dir";
import {
  type Invocation,
  invocationOf,
  nonRedirectionIndices,
  runsAsAnotherUser,
  SHELLS,
  shellArgsOf,
  shellSteps,
  withoutRedirections,
  wordStarts,
  wordsOf,
} from "../shell/command";
import { programName } from "../shell/program-name";

/**
 * A script larger than this is never read: a hook or a wrapper that runs tests is a few lines;
 * a file this size is a program, and reading it as a shell line would prove nothing.
 */
export const MAX_SCRIPT_BYTES = 256 * 1024;

/**
 * The text of a script file, or null when it is not text the classifier can read: it cannot be
 * read, it is larger than `MAX_SCRIPT_BYTES`, or it holds a NUL byte (a compiled program).
 */
export function readScriptText(file: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const size = statSync(file).size;
    if (size > MAX_SCRIPT_BYTES) return null;
    const buffer = Buffer.alloc(size);
    const read = readSync(fd, buffer, 0, size, 0);
    const bytes = buffer.subarray(0, read);
    return bytes.includes(0) ? null : bytes.toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * The file a script path names, as a line wrote it (`./wrap.sh`), run from `folder`: the rule of
 * a `cd` to it (`movedTo`, the shell reader's own). A path that starts with `~/` is read from
 * `home`: the shell fills it in, and no `home` means no file. Null when the path is not written
 * out (a variable or a glob). A script the shell finds on its own `PATH` (`bash wrap.sh` from
 * another folder) is not found here: nothing says where it is.
 */
export function scriptFileIn(
  folder: string,
  path: string,
  home: string | undefined,
): string | null {
  return movedTo("cd", folder, [path], home === undefined ? {} : { home });
}

/** `readScriptText` of the file `scriptFileIn` finds; null when there is none or it is no text. */
export function readScriptIn(
  folder: string,
  path: string,
  home: string | undefined,
): string | null {
  const file = scriptFileIn(folder, path, home);
  return file === null ? null : readScriptText(file);
}

/** A step that hands words to a script file: the file, and the words after it, as written. */
export interface ScriptRun {
  file: string;
  args: string[];
}

/** The words a script is given, without redirections and without one leading `--`. */
function scriptWords(args: readonly string[]): string[] {
  const plain = withoutRedirections(args);
  return plain[0] === "--" ? plain.slice(1) : plain;
}

/** The file a shell is given, and the words after it; undefined when it runs no file. */
function shellScript(args: readonly string[]): ScriptRun | undefined {
  const { command, operand, stdin } = shellArgsOf(args);
  if (command || stdin || operand === undefined) return undefined;
  return { args: scriptWords(args.slice(operand + 1)), file: args[operand] ?? "" };
}

/**
 * The script file a step runs and the words it is given, or undefined when it runs none: a
 * shell with no `-c` and no script on standard input (`bash -e -o pipefail x.sh tsc`), or a
 * program written as a path (`./x.sh`, `scripts/x.sh`, `/opt/x`). The path is the program's
 * own word (`Invocation.word`), since `programName` drops the folder. Never `source`, `.` or an
 * interpreter (`node x.js`): they name no path of their own, and a word they are given is
 * not a file to read here.
 */
export function scriptRunOf(invocation: Invocation): ScriptRun | undefined {
  if (invocation.computed) return undefined;
  if (SHELLS.has(invocation.program)) return shellScript(invocation.args);
  const { word } = invocation;
  if (!word.includes("/") || programName(word) !== invocation.program) return undefined;
  return { args: scriptWords(invocation.args), file: word };
}

/** The words that stand for all of a script's own words: `$@`, `$*` and their braced forms. */
const ARGUMENT_WORD = /^\$(?:[@*]|\{[@*]\})$/;

/** A word that hands all the script's words, or a slice of them, on: `$@`, `${@}`, `${@:2}`. */
const FORWARDED_WORDS = /^\$(?:[@*]|\{[@*][^}]*\})$/;

/** Programs and shell words that only read or print the words they are given. */
const READS_WORDS: ReadonlySet<string> = new Set([
  "[",
  "[[",
  "case",
  "echo",
  "for",
  "printf",
  "test",
]);

/**
 * True when these words are the script's own words run as a command: the command word, past the
 * prefixes the reader steps over (`exec`, `time -v`, `env X=1`), is `"$@"`, `"${@}"`, `$@`,
 * `$*` or `"$*"` (the reader gives the quotes' text), and no program that runs it as another user
 * (`sudo "$@"`) stands before it.
 */
export function runsArgumentWord(words: readonly string[]): boolean {
  const invocation = invocationOf(words);
  return (
    invocation !== undefined &&
    ARGUMENT_WORD.test(invocation.word) &&
    !runsAsAnotherUser(invocation)
  );
}

/**
 * True when `set` gives the script other words: after `--`, or a word that is no option
 * (`set bun test`). An option leaves them (`-e`, `-eou pipefail`: an `o` takes the next word).
 *
 * Similar to src/shell/command.ts:shellArgsOf; not shared yet: a shell's own words hold long
 * options, a command string and redirections too (code-structure § 5).
 */
function setsArguments(args: readonly string[]): boolean {
  const words = withoutRedirections(args);
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--") return true;
    if (word === "-") return index + 1 < words.length;
    if (!/^[-+]/.test(word)) return true;
    if (word.includes("o")) index++;
  }
  return false;
}

/** A step that changes the words a script has left to run: `shift`, `getopts`, `set` with words. */
function changesArguments(program: string, args: readonly string[]): boolean {
  return program === "shift" || program === "getopts" || (program === "set" && setsArguments(args));
}

/**
 * True when a script's text runs the words it is given as a command, and nothing but that: a
 * plain wrapper. A step runs them as its command word, and they reach it unchanged: no `shift`,
 * `set` with words, `getopts` or a run of a slice of them (`"${@:2}"`) before it (the words would be fewer
 * or others), and no other program is handed them (`"$here/ci/run-queued.sh" "$@"`, `sudo -u x "$@"`: it
 * does something of its own with them first). A bash array's list runs nothing (`args=("$@")`).
 * A function's `"$@"` is the words of its call (`run() { "$@"; }; run bun test`), so its body is
 * not read; one whose end the reader cannot find leaves the rest unknown, and the answer is no.
 * A script that takes mode words (`./release.sh vitest`) does not run them, and a program
 * written as a path (`/usr/bin/pkill vitest`) is no script at all: both are no wrapper.
 */
export function runsItsArguments(text: string): boolean {
  const steps = shellSteps(text, { blindWhenOpen: true, dialect: "bash", joinLines: true });
  if (steps.at(-1)?.inFunction === true) return false;
  let runs = false;
  let changed = false;
  for (const step of steps) {
    if (step.inFunction === true || step.subshell?.array === true) continue;
    const words = wordsOf(step.text);
    const invocation = invocationOf(words);
    if (invocation === undefined) continue;
    if (ARGUMENT_WORD.test(invocation.word)) {
      if (runsAsAnotherUser(invocation)) return false;
      runs ||= !changed;
    } else if (
      FORWARDED_WORDS.test(invocation.word) ||
      changesArguments(invocation.program, invocation.args)
    ) {
      changed = true;
    } else if (
      invocation.args.some((word) => FORWARDED_WORDS.test(word)) &&
      !READS_WORDS.has(invocation.program)
    ) {
      return false;
    }
  }
  return runs;
}

/**
 * The offset in a step's text where the first of the script's words (`ScriptRun.args`) starts,
 * as the step wrote it, or null when the step does not end in exactly those words: the reader
 * rewrote its words (`env -S './x.sh tsc'`), so they are not in the text one by one.
 */
export function firstArgumentAt(step: string, args: readonly string[]): number | null {
  const words = wordsOf(step);
  const kept = nonRedirectionIndices(words);
  const given = kept.slice(Math.max(0, kept.length - args.length));
  const first = given[0];
  if (first === undefined || given.length !== args.length) return null;
  if (!given.every((index, at) => words[index] === args[at])) return null;
  return wordStarts(step)[first] ?? null;
}
