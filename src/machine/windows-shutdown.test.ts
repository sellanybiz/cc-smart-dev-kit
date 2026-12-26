/**
 * The user32 questions, with a fake user32 on any system; on Windows also the real shutdown call,
 * which only reads this machine's state.
 */
import { describe, expect, test } from "bun:test";
import { type ShellWindow, shellProcessId, shuttingDown, type User32 } from "./windows-shutdown";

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

describe("shellProcessId", () => {
  /** A user32 whose desktop shell has `window`, owned by process 4242. */
  function desktop(window: bigint) {
    const asked: bigint[] = [];
    const calls: ShellWindow = {
      GetShellWindow: () => window,
      GetWindowThreadProcessId: (one, pid) => {
        asked.push(one);
        pid[0] = 4242;
        return 1;
      },
    };
    return { asked, bind: () => calls };
  }

  test("is the process of the shell's window", () => {
    const shell = desktop(65_552n);
    expect(shellProcessId("win32", shell.bind)).toBe(4242);
    expect(shell.asked).toEqual([65_552n]);
  });

  test("is unknown with no shell window yet, off Windows, and with no user32", () => {
    const none = desktop(0n);
    expect(shellProcessId("win32", none.bind)).toBeNull();
    expect(none.asked).toEqual([]);
    expect(shellProcessId("linux", desktop(1n).bind)).toBeNull();
    expect(
      shellProcessId("win32", () => {
        throw new Error("no bun:ffi here");
      }),
    ).toBeNull();
  });
});
