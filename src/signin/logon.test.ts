/** How long ago this sign-in began, from the shell's start time. What Windows says is faked. */
import { describe, expect, test } from "bun:test";
import { signedInFor } from "./logon";

/** FILETIME text, `seconds` after a fixed start. */
const at = (seconds: number) => String(134_000_000_000_000_000n + BigInt(seconds) * 10_000_000n);

const facts = (starts: Record<number, string>, shell: number | null) => ({
  pid: 1,
  uptimeSeconds: 5,
  shellPid: () => shell,
  startTicks: (pid: number) => starts[pid] ?? null,
});

describe("the sign-in's age", () => {
  test("is the shell's age", () => {
    expect(signedInFor(facts({ 1: at(100), 2: at(40) }, 2))).toBe(65_000);
  });

  test("is this run's own where there is no shell, or one that started after it", () => {
    expect(signedInFor(facts({ 1: at(100) }, null))).toBe(5_000);
    expect(signedInFor(facts({ 1: at(100), 2: at(500) }, 2))).toBe(5_000);
    expect(signedInFor(facts({ 1: at(100) }, 2))).toBe(5_000);
  });

  test("is unknown when no start time can be read", () => {
    expect(signedInFor(facts({}, 2))).toBeNull();
  });

  // Asks this machine's user32 and kernel32; it starts nothing.
  test.skipIf(process.platform !== "win32")("on Windows is at least this process's age", () => {
    expect(signedInFor()).toBeGreaterThanOrEqual(Math.floor(process.uptime() * 1000) - 1000);
  });
});
