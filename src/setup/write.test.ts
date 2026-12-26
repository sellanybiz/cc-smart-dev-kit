/**
 * `atomicWrite`'s rename (`write.ts`): tried again on Windows while the target is held open.
 * The rename and the platform are faked, so the cases run on any system.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { TEST_HOST_VAR } from "../machine/host";
import { tempDir } from "../testing/temp";
import {
  atomicWrite,
  ConcurrentChangeError,
  listBackups,
  retryByTimer,
  writeManagedFile,
} from "./write";

/** A rename that is refused with `code` for its first `times` calls, then works. */
function refusing(times: number, code: string) {
  let calls = 0;
  return {
    calls: () => calls,
    rename: (from: string, to: string) => {
      calls += 1;
      if (calls <= times) throw Object.assign(new Error(`${code}: rename`), { code });
      renameSync(from, to);
    },
  };
}

/** A folder holding `record` with its old text. */
function folder() {
  const dir = tempDir("atomic-write");
  const file = join(dir, "record");
  writeFileSync(file, "old");
  return { dir, file };
}

describe("atomicWrite's rename on Windows", () => {
  test.each(["EPERM", "EACCES", "EBUSY"])(
    "%s twice, then the write lands, with beforeRename run before every try",
    (code) => {
      const { dir, file } = folder();
      const held = refusing(2, code);
      let compared = 0;
      atomicWrite(
        file,
        "new",
        0o600,
        () => {
          compared += 1;
        },
        { platform: "win32", rename: held.rename },
      );
      expect(readFileSync(file, "utf8")).toBe("new");
      expect(readdirSync(dir)).toEqual(["record"]);
      expect(held.calls()).toBe(3);
      expect(compared).toBe(3);
    },
  );

  test("a compare that cannot read the held file is tried again", () => {
    const { file } = folder();
    let compares = 0;
    const compare = () => {
      compares += 1;
      if (compares === 1) throw Object.assign(new Error("EBUSY: read"), { code: "EBUSY" });
    };
    atomicWrite(file, "new", 0o600, compare, { platform: "win32" });
    expect(readFileSync(file, "utf8")).toBe("new");
    expect(compares).toBe(2);
  });

  // The program that makes Windows refuse the rename holds the target, so it may write it.
  test("a change made while the rename waits is seen, and nothing is renamed over it", () => {
    const { dir, file } = folder();
    let tries = 0;
    const rename = (from: string, to: string) => {
      tries += 1;
      if (tries > 1) return renameSync(from, to);
      writeFileSync(to, "theirs");
      throw Object.assign(new Error("EPERM: rename"), { code: "EPERM" });
    };
    const unchanged = () => {
      if (readFileSync(file, "utf8") !== "old") throw new ConcurrentChangeError("changed");
    };
    expect(() =>
      atomicWrite(file, "ours", 0o600, unchanged, { platform: "win32", rename }),
    ).toThrow(ConcurrentChangeError);
    expect(tries).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("theirs");
    expect(readdirSync(dir)).toEqual(["record"]);
  });

  test("a target that stays held gives the error, and leaves the old file and no temp", () => {
    const { dir, file } = folder();
    const held = refusing(Number.POSITIVE_INFINITY, "EPERM");
    const started = performance.now();
    expect(() =>
      atomicWrite(file, "new", 0o600, undefined, { platform: "win32", rename: held.rename }),
    ).toThrow("EPERM: rename");
    // Bounded: a few tries, well under a second of waiting.
    expect(held.calls()).toBe(7);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(readFileSync(file, "utf8")).toBe("old");
    expect(readdirSync(dir)).toEqual(["record"]);
  });

  test("another error is not tried again", () => {
    const { file } = folder();
    const gone = refusing(1, "ENOENT");
    expect(() =>
      atomicWrite(file, "new", 0o600, undefined, { platform: "win32", rename: gone.rename }),
    ).toThrow("ENOENT");
    expect(gone.calls()).toBe(1);
  });

  test.each(["linux", "darwin"] as const)("on %s nothing is tried again", (platform) => {
    const { dir, file } = folder();
    const refused = refusing(1, "EPERM");
    expect(() =>
      atomicWrite(file, "new", 0o600, undefined, { platform, rename: refused.rename }),
    ).toThrow("EPERM");
    expect(refused.calls()).toBe(1);
    expect(readdirSync(dir)).toEqual(["record"]);
  });
});

describe("a failed write whose clean-up fails too", () => {
  /** Puts a folder where `path` was: a plain removal of it then fails. */
  function blocked(path: string): void {
    unlinkSync(path);
    mkdirSync(path);
  }

  test("throws the first error, not the temp file's", () => {
    const { dir, file } = folder();
    const beforeRename = () => {
      const temp = readdirSync(dir).find((name) => name !== "record") ?? "";
      blocked(join(dir, temp));
      throw new ConcurrentChangeError("changed");
    };
    expect(() => atomicWrite(file, "new", 0o600, beforeRename)).toThrow(ConcurrentChangeError);
  });

  test("throws the first error, not the backup's", () => {
    const { dir, file } = folder();
    const stateDir = join(dir, "state");
    // The first write's backup is the baseline, which stays; the next one is dropped on failure.
    writeManagedFile(file, "one", { stateDir, kind: "whole-file" });
    expect(() =>
      writeManagedFile(file, "two", {
        stateDir,
        kind: "whole-file",
        expectedContent: "one",
        onBeforeCompare: () => {
          blocked(listBackups(stateDir, file).at(-1)?.path ?? "");
          writeFileSync(file, "theirs");
        },
      }),
    ).toThrow(ConcurrentChangeError);
    expect(readFileSync(file, "utf8")).toBe("theirs");
  });
});

describe("a write for a process that serves requests", () => {
  test("with no retry, a held target fails at the first try", () => {
    const { file } = folder();
    const held = refusing(1, "EPERM");
    expect(() =>
      atomicWrite(file, "new", 0o600, undefined, {
        platform: "win32",
        rename: held.rename,
        retry: false,
      }),
    ).toThrow("EPERM");
    expect(held.calls()).toBe(1);
  });

  /** A write that is refused with `code` for its first `times` calls. */
  function writing(times: number, code: string) {
    let calls = 0;
    const write = () => {
      calls += 1;
      if (calls <= times) throw Object.assign(new Error(`${code}: held`), { code });
    };
    return { write, calls: () => calls };
  }
  const settled = (write: () => void, platform: NodeJS.Platform) =>
    new Promise<{ error: unknown } | undefined>((done) => retryByTimer(write, done, platform));

  test("tries again by a timer, so other work runs between the tries", async () => {
    const held = writing(2, "EBUSY");
    let between = 0;
    setTimeout(() => {
      between = held.calls();
    }, 0);
    const done = settled(held.write, "win32");
    // The first try is made at once, and nothing sleeps after it.
    expect(held.calls()).toBe(1);
    expect(await done).toBeUndefined();
    expect(held.calls()).toBe(3);
    expect(between).toBe(1);
  });

  test.each([
    ["a target that stays held", "EPERM", "win32", 7],
    ["another error", "ENOSPC", "win32", 1],
    ["a system that holds no file open against a rename", "EPERM", "linux", 1],
  ] as const)("gives the error: %s", async (_name, code, platform, tries) => {
    const held = writing(Number.POSITIVE_INFINITY, code);
    expect(String((await settled(held.write, platform))?.error)).toContain(code);
    expect(held.calls()).toBe(tries);
  });
});

describe("a mode where the system keeps none", () => {
  afterEach(() => {
    delete process.env[TEST_HOST_VAR];
  });

  /** A file with the wanted text already, and a mode that is not the wanted one. */
  function written(platform: NodeJS.Platform) {
    const { dir, file } = folder();
    process.env[TEST_HOST_VAR] = JSON.stringify({ platform });
    const stateDir = join(dir, "state");
    const result = writeManagedFile(file, "old", { stateDir, kind: "whole-file", mode: 0o755 });
    return { result, stateDir };
  }

  // Windows makes a mode up, so comparing one rewrote the launcher on every setup.
  test("on Windows the same text is no change: no write and no backup", () => {
    const { result, stateDir } = written("win32");
    expect(result).toEqual({ outcome: "unchanged", backup: null });
    expect(existsSync(stateDir)).toBe(false);
  });

  test("elsewhere another mode is a change", () => {
    expect(written("linux").result.outcome).toBe("updated");
  });
});
