/**
 * The folder links of a worktree: what an entry of a folder really is, and taking the links out
 * before anything deletes the folder.
 *
 * WHY THE LINKS GO FIRST
 *   Git for Windows before 2.54 follows a junction in `git worktree remove` and empties what it
 *   points to: a `node_modules` shared with the main checkout, a package linked from another
 *   repo. A link that is already gone cannot be followed, on any version.
 */
import {
  type Dirent,
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  type Stats,
  unlinkSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { samePath } from "../path-compare";

/** What `entryKind` reads from disk; a test fakes it. */
export interface Disk {
  lstat: (path: string) => Pick<Stats, "isDirectory" | "isSymbolicLink">;
  /** The system's own answer (`realpathSync.native`): the other one reads no mounted volume. */
  realpath: (path: string) => string;
}

const DISK: Disk = { lstat: lstatSync, realpath: realpathSync.native };

/** A "mount" is a volume mounted on a folder, or a junction that names its target as one does. */
export type EntryKind = "file" | "folder" | "link" | "mount";

/**
 * What the listed entry at `path` is. On Windows the listing calls every reparse point a link,
 * and `lstat` calls only a symbolic link and a junction to a drive's path one. Any other reparse
 * point reads to `lstat` as what it holds: a folder or a file that resolves to itself (OneDrive's
 * own), or a mounted volume, which resolves to somewhere else. Elsewhere the two agree.
 */
export function entryKind(
  path: string,
  listed: Pick<Dirent, "isDirectory" | "isSymbolicLink">,
  disk: Disk = DISK,
): EntryKind {
  if (!listed.isSymbolicLink()) return listed.isDirectory() ? "folder" : "file";
  const stat = disk.lstat(path);
  if (stat.isSymbolicLink()) return "link";
  if (!stat.isDirectory()) return "file";
  const own = join(disk.realpath(dirname(path)), basename(path));
  return samePath(disk.realpath(path), own) ? "folder" : "mount";
}

export interface TakeOut {
  /** A link to leave where it is. */
  stays?: (path: string) => boolean;
  /** A test makes one fail; the default is the system's own. */
  unlink?: ((path: string) => void) | undefined;
  /** Gets each folder that was read, a folder before the folders in it. */
  read?: string[];
}

function codeOf(error: unknown): string {
  return (error as NodeJS.ErrnoException).code ?? String(error);
}

/**
 * Takes every folder link under `folder` out with unlink, which leaves its target, and follows
 * none. Real `node_modules` folders are read too. Returns null when done, else why not: then
 * nothing may delete the folder.
 */
export function takeOutLinks(folder: string, options: TakeOut = {}): null | string {
  const unlink = options.unlink ?? unlinkSync;
  const folders = [folder];
  for (let at = folders.pop(); at !== undefined; at = folders.pop()) {
    options.read?.push(at);
    let entries: Dirent[];
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch (error) {
      return `a folder in it could not be read: ${at} (${codeOf(error)})`;
    }
    for (const entry of entries) {
      const path = join(at, entry.name);
      try {
        const kind = entryKind(path, entry);
        if (kind === "mount") return `a disk is mounted in it: ${path}`;
        if (kind === "folder") folders.push(path);
        else if (kind === "link" && options.stays?.(path) !== true) unlink(path);
      } catch (error) {
        return `a folder link in it could not be taken out: ${path} (${codeOf(error)})`;
      }
    }
  }
  return null;
}

/**
 * Takes the links out of what git left of a worktree, then each folder that is left empty. No
 * file is deleted. True when `folder` itself is gone.
 */
export function removeEmptyFolders(folder: string): boolean {
  const read: string[] = [];
  // What stays in the way keeps its folder, and the caller says that one stays.
  takeOutLinks(folder, { read });
  for (const at of read.reverse()) {
    try {
      rmdirSync(at);
    } catch {
      // Not empty, or in use.
    }
  }
  return !existsSync(folder);
}
