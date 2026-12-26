import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, parse } from "node:path";
import { pathForm } from "../path-compare";
import { NO_TASK_RECORDS } from "../testing/task-records";
import { cleanGitEnv, git, tempDir } from "../testing/temp";
import * as machineFacts from "./machine-facts";
import { isParkedWorktree, parkedOriginal } from "./scan";
import { finishParked, finishStrays, strayKeptWhy, strayParkedFolders } from "./scan-parked";

const ROOT = "/work/app/.claude/worktrees";
const QUIET = { containers: [], programs: [], sessions: [], mounts: [] };

describe("leftover folder marks", () => {
  test("recognizes only 13-digit move times and repeated marks", () => {
    const good = `${ROOT}/agent-B1-help-removing-1761300000000`;
    expect(isParkedWorktree(good)).toBe(true);
    expect(parkedOriginal(good)).toBe(`${ROOT}/agent-B1-help`);
    expect(parkedOriginal(`${good}-removing-1761300090000`)).toBe(`${ROOT}/agent-B1-help`);
    for (const path of [
      `${ROOT}/agent-B1-removing-2`,
      "/work/app-wt-x-removing-3",
      `${ROOT}/agent-B1-help-removing-176130000000`,
      `${ROOT}/agent-B1-help-removing-17613000000000`,
    ]) {
      expect(isParkedWorktree(path)).toBe(false);
      expect(parkedOriginal(path)).toBeNull();
    }
  });

  test("does not list a short mark as a stray", () => {
    const repo = tempDir("leftover-repo");
    git(repo, "init", "-b", "main");
    mkdirSync(join(repo, ".claude", "worktrees"), { recursive: true });
    const unsafe = join(repo, ".claude", "worktrees", "agent-B1-removing-2");
    const safe = join(repo, ".claude", "worktrees", "agent-B1-help-removing-1761300000000");
    mkdirSync(unsafe);
    mkdirSync(safe);
    expect(strayParkedFolders(repo, cleanGitEnv()).map((one) => one.path)).toEqual([safe]);
  });
});

describe("mount points", () => {
  test("a registered parked worktree with unknown mounts stays", () => {
    const repo = tempDir("unknown-registered-mount");
    git(repo, "init", "-b", "main");
    writeFileSync(join(repo, "file.txt"), "x\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "initial");
    const parked = pathForm(
      join(repo, ".claude", "worktrees", "agent-x-removing-1761300000000"),
      false,
    );
    git(repo, "worktree", "add", "-b", "fix/x", parked);
    const pass = finishParked(
      repo,
      [parked],
      {
        against: { label: "main", ref: "main" },
        base: "main",
        claudeConfigDir: tempDir("config"),
        recorded: NO_TASK_RECORDS,
        env: cleanGitEnv(),
        facts: { ...QUIET, mounts: "unknown" },
        idleLimit: 0,
      },
      () => {},
    );
    expect(pass.removed).toEqual([]);
    expect(pass.kept).toEqual([
      {
        path: parked,
        why: "its mount points could not be read, so it cannot be shown that nothing is mounted in it",
      },
    ]);
    expect(readFileSync(join(parked, "file.txt"), "utf8")).toBe("x\n");
  });

  test("a registered parked scan failure is a refusal, not an empty success", () => {
    const repo = tempDir("parked-scan-failure");
    git(repo, "init", "-b", "main");
    writeFileSync(join(repo, "file.txt"), "x\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "initial");
    const parked = pathForm(
      join(repo, ".claude", "worktrees", "agent-x-removing-1761300000000"),
      false,
    );
    git(repo, "worktree", "add", "-b", "fix/x", parked);
    const said: string[] = [];
    const pass = finishParked(
      repo,
      [parked],
      {
        against: { label: "missing-base", ref: "refs/heads/missing-base" },
        base: "missing-base",
        claudeConfigDir: tempDir("config"),
        recorded: NO_TASK_RECORDS,
        env: cleanGitEnv(),
        facts: QUIET,
        idleLimit: 0,
      },
      (line) => said.push(line),
    );
    expect(pass).toEqual({
      kept: [{ path: parked, why: "it could not be judged: missing-base is not known here" }],
      removed: [],
      said: [],
    });
    expect(said).toEqual([]);
    expect(existsSync(parked)).toBe(true);
  });

  test("a registered parked worktree with a bind mount stays", () => {
    const repo = tempDir("registered-mount");
    git(repo, "init", "-b", "main");
    writeFileSync(join(repo, "file.txt"), "x\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "initial");
    const parked = pathForm(
      join(repo, ".claude", "worktrees", "agent-x-removing-1761300000000"),
      false,
    );
    git(repo, "worktree", "add", "-b", "fix/x", parked);
    const pass = finishParked(
      repo,
      [parked],
      {
        against: { label: "main", ref: "main" },
        base: "main",
        claudeConfigDir: tempDir("config"),
        recorded: NO_TASK_RECORDS,
        env: cleanGitEnv(),
        facts: { ...QUIET, mounts: [join(parked, "bound")] },
        idleLimit: 0,
      },
      () => {},
    );
    expect(existsSync(parked)).toBe(true);
    expect(pass.kept).toEqual([
      { path: parked, why: `a mount point lies inside it: ${join(parked, "bound")}` },
    ]);
  });
  test("parses and decodes mountinfo paths", () => {
    const text = [
      "1 0 8:1 / / rw - ext4 /dev/sda1 rw",
      "2 1 0:1 / /dev rw - devtmpfs devtmpfs rw",
      "3 1 0:2 / /proc rw - proc proc rw",
      "4 1 0:3 / /work/heavy\\040jobs rw - tmpfs tmpfs rw",
      "5 1 0:4 / /work/slash\\134name rw - tmpfs tmpfs rw",
    ].join("\n");
    expect(machineFacts.parseMountPoints(text)).toEqual([
      "/",
      "/dev",
      "/proc",
      "/work/heavy jobs",
      "/work/slash\\name",
    ]);
  });

  test("rejects incomplete mount information", () => {
    expect(machineFacts.parseMountPoints("")).toBeNull();
    expect(machineFacts.parseMountPoints("broken")).toBeNull();
    expect(machineFacts.parseMountPoints("1 0 8:1 / / rw - ext4 disk rw\ninvalid")).toBeNull();
    expect(machineFacts.mountPoints("darwin")).toBe("unknown");
  });

  test("keeps a leftover whose files cannot be inspected", () => {
    const root = tempDir("unreadable-leftover");
    expect(strayKeptWhy({ path: join(root, "missing"), parkedAt: Date.now() }, QUIET)).toBe(
      "its files could not all be read",
    );
  });

  // mountinfo names mounts by `/` paths from the root, which a Windows folder is not.
  test.skipIf(process.platform === "win32")("detects a same-disk bind mount from mountinfo", () => {
    const dir = tempDir("bind-mount");
    const mounts = machineFacts.parseMountPoints(
      `1 0 8:1 / / rw - ext4 /dev/sda1 rw\n2 1 8:1 /source ${dir}/bound rw - ext4 /dev/sda1 rw\n`,
    );
    expect(mounts).toEqual(["/", `${dir}/bound`]);
    expect(
      strayKeptWhy({ path: dir, parkedAt: Date.now() }, { ...QUIET, mounts: mounts ?? "unknown" }),
    ).toBe(`a mount point lies inside it: ${dir}/bound`);
  });

  test("keeps a stray for a mount inside it, but not one above it", () => {
    const dir = tempDir("mount-why");
    const stray = { path: dir, parkedAt: Date.now() };
    const machine = { ...QUIET, mounts: ["/", join(dir, "sub")] };
    expect(strayKeptWhy(stray, machine)).toBe(`a mount point lies inside it: ${join(dir, "sub")}`);
    expect(strayKeptWhy(stray, { ...QUIET, mounts: [dir] })).toBe(
      `a mount point lies inside it: ${dir}`,
    );
    expect(strayKeptWhy(stray, { ...QUIET, mounts: ["/", join(dir, "..")] })).toBeNull();
    expect(strayKeptWhy(stray, { ...QUIET, mounts: "unknown" })).toBe(
      "its mount points could not be read, so it cannot be shown that nothing is mounted in it",
    );
  });

  test("finishStrays keeps mounted folders and removes folders with no mounts", () => {
    const repo = tempDir("mount-finish");
    const folder = join(repo, "stray");
    mkdirSync(folder);
    writeFileSync(join(folder, "left.txt"), "left\n");
    const stray = { path: folder, parkedAt: Date.now() };
    const kept = finishStrays(
      repo,
      {
        base: "main",
        claudeConfigDir: repo,
        env: cleanGitEnv(),
        facts: { ...QUIET, mounts: ["/", join(folder, "sub")] },
      },
      () => undefined,
      [stray],
    );
    expect(kept.kept).toEqual([
      { path: folder, why: `a mount point lies inside it: ${join(folder, "sub")}` },
    ]);
    expect(readFileSync(join(folder, "left.txt"), "utf8")).toBe("left\n");
    expect(existsSync(folder)).toBe(true);
    const removed = finishStrays(
      repo,
      { base: "main", claudeConfigDir: repo, env: cleanGitEnv(), facts: { ...QUIET, mounts: [] } },
      () => undefined,
      [stray],
    );
    expect(removed.removed).toEqual([folder]);
    expect(existsSync(folder)).toBe(false);
  });

  test.skipIf(process.platform !== "linux")("reads the Linux mount list", () => {
    expect(machineFacts.mountPoints()).toContain("/");
  });
});

const WINDOWS = process.platform === "win32";

/** A folder to walk, and another beside it that nothing may touch. */
function linkWorld(): { folder: string; outside: string } {
  const root = tempDir("links");
  const folder = join(root, "worktree");
  const outside = join(root, "outside");
  mkdirSync(join(folder, "src"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "keep.txt"), "keep\n");
  return { folder, outside };
}

/** A folder link: a junction on Windows, which needs no right; a symlink elsewhere. */
function link(target: string, path: string): void {
  symlinkSync(target, path, "junction");
}

describe("folder links inside a worktree", () => {
  test("a link leading out keeps it, wherever it stands", () => {
    const { folder, outside } = linkWorld();
    link(outside, join(folder, "src", "shared"));
    expect(machineFacts.linksLeadingOut(folder)).toEqual([join(folder, "src", "shared")]);
    expect(machineFacts.mountKeptWhy(folder, machineFacts.linksLeadingOut)).toBe(
      `a mount point lies inside it: ${join(folder, "src", "shared")}`,
    );
  });

  test("a link inside the folder, and a node_modules link, keep nothing", () => {
    const { folder, outside } = linkWorld();
    link(join(folder, "src"), join(folder, "also-src"));
    link(outside, join(folder, "node_modules"));
    link(outside, join(folder, "src", "node_modules"));
    expect(machineFacts.linksLeadingOut(folder)).toEqual([]);
    expect(machineFacts.mountKeptWhy(folder, machineFacts.linksLeadingOut)).toBeNull();
  });

  test("a dependency folder is not read", () => {
    const { folder, outside } = linkWorld();
    mkdirSync(join(folder, "node_modules", "pkg"), { recursive: true });
    link(outside, join(folder, "node_modules", "pkg", "linked"));
    expect(machineFacts.linksLeadingOut(folder)).toEqual([]);
  });

  test("a folder that cannot be read is unknown", () => {
    const { folder } = linkWorld();
    expect(machineFacts.linksLeadingOut(join(folder, "missing"))).toBe("unknown");
  });

  test("a link whose target is not there is judged by where it points", () => {
    const { folder, outside } = linkWorld();
    link(join(outside, "gone"), join(folder, "dangling"));
    expect(machineFacts.linksLeadingOut(folder)).toEqual([join(folder, "dangling")]);
  });

  // Windows names a mounted volume by its GUID. A junction to a folder under that name reads
  // to Node as a volume mounted on a folder does, and needs no administrator.
  test.skipIf(!WINDOWS)("a volume mounted on a folder keeps it, under any name", () => {
    const { folder, outside } = linkWorld();
    const drive = parse(outside).root;
    const listed = Bun.spawnSync(["mountvol", drive, "/L"], { windowsHide: true });
    const volume = `${listed.stdout.toString().trim()}${outside.slice(drive.length)}`;
    const mounted = join(folder, "node_modules");
    const made = Bun.spawnSync(["cmd", "/d", "/c", "mklink", "/J", mounted, volume], {
      windowsHide: true,
    });
    expect(made.exitCode).toBe(0);
    try {
      expect(machineFacts.linksLeadingOut(folder)).toEqual([mounted]);
    } finally {
      // The link alone goes, before the temp folders are cleared.
      rmdirSync(mounted);
    }
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
  });

  test("a stray goes with its links, and their targets stay", () => {
    const { folder, outside } = linkWorld();
    mkdirSync(join(folder, "node_modules", "pkg"), { recursive: true });
    link(outside, join(folder, "node_modules", "pkg", "linked"));
    link(outside, join(folder, "node_modules", ".cache"));
    utimesSync(join(outside, "keep.txt"), new Date(0), new Date(0));
    const removed = finishStrays(
      folder,
      {
        base: "main",
        claudeConfigDir: tempDir("config"),
        env: cleanGitEnv(),
        facts: { ...QUIET, mounts: machineFacts.linksLeadingOut },
      },
      () => undefined,
      [{ path: folder, parkedAt: Date.now() + 60_000 }],
    );
    expect(removed).toEqual({ kept: [], removed: [folder] });
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
  });

  test("on Windows a stray whose link cannot be taken out stays, with its files", () => {
    const { folder, outside } = linkWorld();
    writeFileSync(join(folder, "src", "left.txt"), "left\n");
    mkdirSync(join(folder, "node_modules", "pkg"), { recursive: true });
    const stuck = join(folder, "node_modules", "pkg", "linked");
    link(outside, stuck);
    const pass = finishStrays(
      folder,
      {
        base: "main",
        claudeConfigDir: tempDir("config"),
        env: cleanGitEnv(),
        facts: {
          ...QUIET,
          mounts: machineFacts.linksLeadingOut,
          platform: "win32",
          unlink: () => {
            throw Object.assign(new Error("refused"), { code: "EPERM" });
          },
        },
      },
      () => undefined,
      [{ path: folder, parkedAt: Date.now() + 60_000 }],
    );
    expect(pass).toEqual({
      kept: [{ path: folder, why: `a folder link in it could not be taken out: ${stuck} (EPERM)` }],
      removed: [],
    });
    expect(readFileSync(join(folder, "src", "left.txt"), "utf8")).toBe("left\n");
  });

  test("this machine's own answer is the folder's links on Windows", () => {
    expect(machineFacts.mountPoints("win32")).toBe(machineFacts.linksLeadingOut);
  });
});
