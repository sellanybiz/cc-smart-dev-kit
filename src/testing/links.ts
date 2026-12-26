/**
 * Whether this run may make a symbolic link to a file. Linux and macOS always may. Windows asks
 * for a right an ordinary account lacks (Developer Mode or an elevated run), so a test of a
 * linked file is skipped where the right is missing. A linked folder needs no right: make it
 * with the type `"junction"`, which every other system ignores.
 */
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tempDir } from "./temp";

function canLinkFiles(): boolean {
  const dir = mkdtempSync(join(tmpdir(), "cc-smart-dev-kit-link-"));
  try {
    writeFileSync(join(dir, "target"), "");
    symlinkSync(join(dir, "target"), join(dir, "link"), "file");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return false;
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const CAN_LINK_FILES = canLinkFiles();

/**
 * A Unix socket file at `path` that no program listens on, as a killed daemon leaves it. Windows
 * keeps one as a reparse point that `lstat` refuses. It is made under a short name (a socket's
 * address holds about 100 characters) and moved, since `stop` removes the name it made.
 */
export function staleSocket(path: string): void {
  const made = join(tempDir("sock"), "s");
  const server = Bun.listen({ unix: made, socket: { data: () => undefined } });
  renameSync(made, path);
  server.stop();
}
