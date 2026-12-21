/**
 * Script files the classifier reads: the text of one (a git hook, a wrapper a line hands its
 * arguments to), and which step of a line runs one.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";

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
