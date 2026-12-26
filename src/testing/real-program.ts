import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { shellQuote } from "../shell/quote";
import { writeFakeProgram } from "./fake-program";

/**
 * Puts the real program `real` into the fake PATH folder `dir` under `name`, and nothing else of
 * the folder it lives in. A symlink; on Windows, which gives no right to make one by default, a
 * fake program that runs it.
 */
export function linkProgram(dir: string, name: string, real: string): void {
  if (process.platform === "win32") {
    writeFakeProgram(dir, name, `exec ${shellQuote(real)} "$@"`);
  } else symlinkSync(real, join(dir, name));
}
