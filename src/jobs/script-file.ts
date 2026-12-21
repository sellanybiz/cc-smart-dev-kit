/**
 * Script files the classifier reads: the text of one (a git hook, a wrapper a line hands its
 * arguments to), which step of a line runs one, and whether it runs the words it is given.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Invocation,
  invocationOf,
  nonRedirectionIndices,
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
 * `readScriptText` of a script as a line wrote it (`./wrap.sh`), read from the folder it runs in.
 * A path that starts with `~/` is read from `home`: the shell fills it in, and no `home` means no
 * file to read. A script the shell finds on its own `PATH` (`bash wrap.sh` from another folder)
 * is not found here: nothing says where it is.
 */
export function readScriptIn(
  folder: string,
  path: string,
  home: string | undefined,
): string | null {
  if (!path.startsWith("~/")) return readScriptText(resolve(folder, path));
  return home === undefined ? null : readScriptText(resolve(home, path.slice(2)));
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

/**
 * True when a script's text runs the words it is given as a command: a step of it whose command
 * word, past the prefixes the reader steps over (`exec`, `time -v`, `env X=1`), is `"$@"`,
 * `"${@}"`, `$@`, `$*` or `"$*"` (the reader gives the quotes' text). Only such a script is a
 * wrapper. One that takes mode words (`./release.sh vitest`) does not run them, and a program
 * written as a path (`/usr/bin/pkill vitest`) is no script at all.
 */
export function runsItsArguments(text: string): boolean {
  return shellSteps(text, { blindWhenOpen: true, dialect: "bash", joinLines: true }).some(
    (step) => {
      const invocation = invocationOf(wordsOf(step.text));
      return invocation !== undefined && ARGUMENT_WORD.test(invocation.word);
    },
  );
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
