/**
 * The shutdown question, with a fake user32 on any system; on Windows also the real call, which
 * only reads this machine's state.
 */
import { describe, expect, test } from "bun:test";
import { shuttingDown, type User32 } from "./windows-shutdown";

/** A user32 that answers `value`, and keeps what it was asked. */
function fake(value: number) {
  const asked: number[] = [];
  const user32: User32 = {
    GetSystemMetrics: (index) => {
      asked.push(index);
      return value;
    },
  };
  return { asked, bind: () => user32 };
}

describe("shuttingDown", () => {
  test("asks SM_SHUTTINGDOWN, and reads any value but 0 as a shutdown", () => {
    const off = fake(0);
    expect(shuttingDown("win32", off.bind)).toBe(false);
    // 0x2000, the number the Windows headers give SM_SHUTTINGDOWN.
    expect(off.asked).toEqual([8192]);
    expect(shuttingDown("win32", fake(1).bind)).toBe(true);
  });

  test("off Windows nothing is loaded and there is no answer", () => {
    let loaded = false;
    const bind = () => {
      loaded = true;
      return fake(1).bind();
    };
    expect(shuttingDown("linux", bind)).toBeNull();
    expect(shuttingDown("darwin", bind)).toBeNull();
    expect(loaded).toBe(false);
  });

  test("a library that does not load is no answer, never a throw", () => {
    const broken = () => {
      throw new Error("no bun:ffi here");
    };
    expect(shuttingDown("win32", broken)).toBeNull();
  });

  test.skipIf(process.platform !== "win32")("this Windows is not shutting down", () => {
    expect(shuttingDown()).toBe(false);
  });
});
