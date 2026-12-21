/**
 * Script files the classifier reads: the text of one (a git hook, a wrapper a line hands its
 * arguments to), and which step of a line runs one.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { type Invocation, SHELLS, shellTakesStdin, withoutRedirections } from "../shell/command";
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

/** `readScriptText` of a script as a line wrote it (`./wrap.sh`), read from the folder it runs in. */
export function readScriptIn(folder: string, path: string): string | null {
  return readScriptText(resolve(folder, path));
}

/** A step that hands words to a script file: the file, and the words after it, as written. */
export interface ScriptRun {
  file: string;
  args: string[];
}

/** A shell's own options that take the next word as their value (`-o pipefail`, `-O extglob`). */
const VALUED_SHELL_OPTION = /^[-+][A-Za-z]*[oO]$/;

/** A shell's long options that take the next word as their value. */
const VALUED_LONG_OPTIONS: ReadonlySet<string> = new Set(["--init-file", "--rcfile"]);

/** The file a shell is given, and the words after it; undefined when it runs no file. */
function shellScript(args: readonly string[]): ScriptRun | undefined {
  const plain = withoutRedirections(args);
  for (let index = 0; index < plain.length; index++) {
    const arg = plain[index] ?? "";
    if (arg === "--") {
      const file = plain[index + 1];
      return file === undefined ? undefined : { args: plain.slice(index + 2), file };
    }
    if (/^-[A-Za-z]*c/.test(arg)) return undefined;
    if (VALUED_SHELL_OPTION.test(arg) || VALUED_LONG_OPTIONS.has(arg)) index++;
    else if (!arg.startsWith("-") && !arg.startsWith("+")) {
      return { args: plain.slice(index + 1), file: arg };
    }
  }
  return undefined;
}

/**
 * The script file a step runs and the words it is given, or undefined when it runs none: a
 * shell with no `-c` and no script on standard input (`bash -e -o pipefail x.sh tsc`), or a
 * program written as a path (`./x.sh`, `scripts/x.sh`, `/opt/x`). The path is read from the
 * word as written (`words`), since `programName` drops the folder. Never `source`, `.` or an
 * interpreter (`node x.js`): they name no path of their own, and a word they are given is
 * not a file to read here.
 */
export function scriptRunOf(
  words: readonly string[],
  invocation: Invocation,
): ScriptRun | undefined {
  if (invocation.computed) return undefined;
  if (SHELLS.has(invocation.program)) {
    return shellTakesStdin(invocation.args) ? undefined : shellScript(invocation.args);
  }
  const written = words[invocation.prefix.length];
  if (written === undefined || !written.includes("/")) return undefined;
  if (programName(written) !== invocation.program) return undefined;
  return { args: withoutRedirections(invocation.args), file: written };
}
