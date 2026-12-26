import { sep } from "node:path";

/** A path a test writes by hand with `/`, as this system writes it: with `\` on Windows. */
export function nativePath(path: string): string {
  return path.split("/").join(sep);
}

/**
 * A line a test writes by hand, with each `~/…` path in it as this system writes it. A person
 * reads `~\.claude\…` on Windows; the rest of the line stays as written.
 */
export function nativeHomePaths(text: string): string {
  return text.replace(/~\/[^\s"'`:;,()]*/g, nativePath);
}
