/**
 * `atomicWrite`'s rename (`write.ts`): tried again on Windows while the target is held open.
 * The rename and the platform are faked, so the cases run on any system.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { atomicWrite, retryByTimer } from "./write";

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
    "%s twice, then the write lands, with beforeRename run once",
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
      expect(compared).toBe(1);
    },
  );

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
