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
import { basename, dirname, join, win32 } from "node:path";
import { windowsLibrary } from "../machine/windows-ffi";
import { samePath } from "../path-compare";

/** What `entryKind` reads from disk; a test fakes it. */
export interface Disk {
  lstat: (path: string) => Pick<Stats, "isDirectory" | "isSymbolicLink">;
  /** The system's own answer (`realpathSync.native`): the other one reads no mounted volume. */
  realpath: (path: string) => string;
  /** Is it a Unix socket file, by the tag Windows keeps for it? False with no answer. */
  isSocket: (path: string) => boolean;
}

const kernel32 = windowsLibrary(
  process.platform,
  ({ dlopen }) =>
    dlopen("kernel32.dll", {
      FindClose: { args: ["i64"], returns: "i32" },
      FindFirstFileW: { args: ["ptr", "ptr"], returns: "i64" },
    }).symbols,
);
/** The size of WIN32_FIND_DATAW, and where it holds the attributes and the reparse tag. */
const FIND_DATA = { attributes: 0, bytes: 592, tag: 36 } as const;
const FILE_ATTRIBUTE_DIRECTORY = 0x10;
const FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
const IO_REPARSE_TAG_AF_UNIX = 0x80000023;

function isSocketFile(path: string): boolean {
  const kernel = kernel32();
  if (kernel === null) return false;
  const found = Buffer.alloc(FIND_DATA.bytes);
  const name = Buffer.from(`${win32.toNamespacedPath(path)}\0`, "utf16le");
  const handle = kernel.FindFirstFileW(name, found);
  if (BigInt(handle) === -1n) return false;
  kernel.FindClose(handle);
  const attributes = found.readUInt32LE(FIND_DATA.attributes);
  return (
    (attributes & FILE_ATTRIBUTE_DIRECTORY) === 0 &&
    (attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0 &&
    found.readUInt32LE(FIND_DATA.tag) === IO_REPARSE_TAG_AF_UNIX
  );
}

const DISK: Disk = {
  lstat: lstatSync,
  realpath: realpathSync.native,
  isSocket: isSocketFile,
};

/** A "mount" is a volume mounted on a folder, or a junction that names its target as one does. */
export type EntryKind = "file" | "folder" | "link" | "mount";

/**
 * What the listed entry at `path` is. On Windows the listing calls every reparse point a link,
 * and `lstat` calls only a symbolic link and a junction to a drive's path one. Any other reparse
 * point reads to `lstat` as what it holds: a folder or a file that resolves to itself (OneDrive's
 * own), or a mounted volume, which resolves to somewhere else. Elsewhere the two agree.
 * `lstat` refuses a Unix socket file, a reparse point too (EACCES): it is a file, and holds
 * nothing. Anything else it refuses may be a mount that is offline, or a file whose driver is
 * missing, so that error stands.
 */
export function entryKind(
  path: string,
  listed: Pick<Dirent, "isDirectory" | "isSymbolicLink">,
  disk: Disk = DISK,
): EntryKind {
  if (!listed.isSymbolicLink()) return listed.isDirectory() ? "folder" : "file";
  let stat: ReturnType<Disk["lstat"]>;
  try {
    stat = disk.lstat(path);
  } catch (error) {
    if (disk.isSocket(path)) return "file";
    throw error;
  }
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
      const { code } = error as NodeJS.ErrnoException;
      return `a folder in it could not be read: ${at} (${code})`;
    }
    for (const entry of entries) {
      const path = join(at, entry.name);
      try {
        const kind = entryKind(path, entry);
        if (kind === "mount") return `a disk is mounted in it: ${path}`;
        if (kind === "folder") folders.push(path);
        else if (kind === "link" && options.stays?.(path) !== true) unlink(path);
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        return `a folder link in it could not be taken out: ${path} (${code})`;
      }
    }
  }
  return null;
}

/**
 * Takes the links out of what git left of a worktree, then each folder that is left empty. No
 * file is deleted. True when `folder` itself is gone.
 */
export function removeLinksAndEmptyFolders(folder: string): boolean {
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
