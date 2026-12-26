import { sep } from "node:path";

/**
 * A path a test writes by hand with `/`, with this system's separators: what the kit prints and
 * returns on it (`~\.claude` on Windows, `~/.claude` elsewhere).
 */
export function nativePath(path: string): string {
  return path.replaceAll("/", sep);
}
