import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, parse } from "node:path";
import { staleSocket } from "../testing/links";
import { tempDir } from "../testing/temp";
import { type Disk, entryKind, removeLinksAndEmptyFolders, takeOutLinks } from "./folder-links";

/** What a folder listing says of an entry. */
function listed(as: "file" | "folder" | "link") {
  return { isDirectory: () => as === "folder", isSymbolicLink: () => as === "link" };
}

const PATH = join("/w/app", "entry");

describe("what a listed entry is", () => {
  /** A disk that reads the one entry as `as`, resolving to `resolvesTo`, else to itself. */
  const onDisk = (as: "file" | "folder" | "link", resolvesTo?: string): Disk => ({
    lstat: () => listed(as),
    realpath: (path) => (path === PATH ? (resolvesTo ?? path) : path),
    attributes: () => {
      throw new Error("asked");
    },
  });

  test("a plain file or folder is taken at the listing's word, with no second look", () => {
    const never: Disk = {
      lstat: () => {
        throw new Error("looked");
      },
      realpath: () => {
        throw new Error("looked");
      },
      attributes: () => {
        throw new Error("looked");
      },
    };
    expect(entryKind(PATH, listed("file"), never)).toBe("file");
    expect(entryKind(PATH, listed("folder"), never)).toBe("folder");
  });

  test("a junction or a symbolic link is a link", () => {
    expect(entryKind(PATH, listed("link"), onDisk("link", "/elsewhere"))).toBe("link");
  });

  // OneDrive's own folders are reparse points: the listing calls them links, `lstat` does not.
  test("a reparse point that resolves to itself is what it holds", () => {
    expect(entryKind(PATH, listed("link"), onDisk("folder"))).toBe("folder");
    expect(entryKind(PATH, listed("link"), onDisk("file"))).toBe("file");
  });

  test("a folder that is a reparse point and resolves elsewhere is a mounted volume", () => {
    expect(entryKind(PATH, listed("link"), onDisk("folder", "/volume/root"))).toBe("mount");
  });

  /** A disk whose `lstat` refuses the entry, as Windows does a Unix socket file. */
  const refusing = (attributes: number | null): Disk => ({
    lstat: () => {
      throw Object.assign(new Error("refused"), { code: "EACCES" });
    },
    realpath: (path) => path,
    attributes: () => attributes,
  });

  test("an entry `lstat` refuses, with no folder bit, is a file", () => {
    // What Windows says of a socket file: a reparse point and nothing of a folder.
    expect(entryKind(PATH, listed("link"), refusing(0x420))).toBe("file");
  });

  test.each([0x410, null])(
    "an entry `lstat` refuses stays unread when it is a folder or unknown (attributes %p)",
    (attributes) => {
      expect(() => entryKind(PATH, listed("link"), refusing(attributes))).toThrow("refused");
    },
  );

  test.skipIf(process.platform !== "win32")("a real Unix socket file is a file", () => {
    const folder = tempDir("socket");
    staleSocket(join(folder, "app.sock"));
    expect(takeOutLinks(folder)).toBeNull();
    const [entry] = readdirSync(folder, { withFileTypes: true });
    if (entry === undefined) throw new Error("no socket file");
    expect(entryKind(join(folder, entry.name), entry)).toBe("file");
  });
});

describe("taking the folder links out", () => {
  /** A folder with a link inside a dependency folder, and the link's target outside it. */
  function world() {
    const root = tempDir("take-out");
    const folder = join(root, "worktree");
    const outside = join(root, "outside");
    mkdirSync(join(folder, "node_modules", "pkg"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "keep\n");
    const link = join(folder, "node_modules", "pkg", "linked");
    symlinkSync(outside, link, "junction");
    return { folder, link, outside };
  }

  test("every link goes, its target and every file stay", () => {
    const { folder, link, outside } = world();
    writeFileSync(join(folder, "node_modules", "pkg", "index.js"), "file\n");
    expect(takeOutLinks(folder)).toBeNull();
    expect(existsSync(link)).toBe(false);
    expect(existsSync(join(folder, "node_modules", "pkg", "index.js"))).toBe(true);
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
  });

  test("a link that `stays` names is left", () => {
    const { folder, link } = world();
    expect(takeOutLinks(folder, { stays: (path) => path === link })).toBeNull();
    expect(existsSync(link)).toBe(true);
  });

  test("a folder that cannot be read is said", () => {
    const { folder } = world();
    const missing = join(folder, "missing");
    expect(takeOutLinks(missing)).toBe(`a folder in it could not be read: ${missing} (ENOENT)`);
  });

  // Windows names a mounted volume by its GUID. A junction to a folder under that name reads
  // to Node as a volume mounted on a folder does, and needs no administrator.
  test.skipIf(process.platform !== "win32")(
    "a volume mounted in a dependency folder stays, and is said",
    () => {
      const { folder, outside } = world();
      const drive = parse(outside).root;
      const volumes = Bun.spawnSync(["mountvol", drive, "/L"], { windowsHide: true });
      const volume = `${volumes.stdout.toString().trim()}${outside.slice(drive.length)}`;
      const mounted = join(folder, "node_modules", "disk");
      const made = Bun.spawnSync(["cmd", "/d", "/c", "mklink", "/J", mounted, volume], {
        windowsHide: true,
      });
      expect(made.exitCode).toBe(0);
      try {
        expect(takeOutLinks(folder)).toBe(`a disk is mounted in it: ${mounted}`);
        expect(existsSync(mounted)).toBe(true);
      } finally {
        // The link alone goes, before the temp folders are cleared.
        rmdirSync(mounted);
      }
      expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
    },
  );

  test("the empty folders go after the links, and no file does", () => {
    const { folder, outside } = world();
    expect(removeLinksAndEmptyFolders(folder)).toBe(true);
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
  });

  test("a file keeps its folder", () => {
    const { folder, link } = world();
    writeFileSync(join(folder, "left.txt"), "left\n");
    expect(removeLinksAndEmptyFolders(folder)).toBe(false);
    expect(readFileSync(join(folder, "left.txt"), "utf8")).toBe("left\n");
    expect(existsSync(link)).toBe(false);
    expect(existsSync(join(folder, "node_modules"))).toBe(false);
  });
});
