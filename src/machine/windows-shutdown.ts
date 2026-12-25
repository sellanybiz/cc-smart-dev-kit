/**
 * Whether Windows is shutting down or signing the person out:
 * `GetSystemMetrics(SM_SHUTTINGDOWN)` through `bun:ffi`, as Herdr's core asks it.
 *
 * Its own module, not `windows-process.ts`: this one loads `user32.dll`, which only the
 * SessionEnd hook may load, and only after its record is written. The first load of USER32
 * during a shutdown can interrupt the exit (the core's source warns of it). Whether it is
 * safe here is not proved yet (`docs/claude-code-contract.md` holds the live proofs).
 */

/** The one user32 call; a test passes its own. */
export interface User32 {
  GetSystemMetrics(index: number): number;
}

const SM_SHUTTINGDOWN = 0x2000;

function bindUser32(): User32 {
  // Required here, not imported at the top: only the one caller that asks pays for it.
  const { dlopen }: typeof import("bun:ffi") = require("bun:ffi");
  return dlopen("user32.dll", { GetSystemMetrics: { args: ["i32"], returns: "i32" } }).symbols;
}

/** True while Windows shuts down or signs out; null when it cannot be asked. Never throws. */
export function shuttingDown(
  platform: NodeJS.Platform = process.platform,
  bind: () => User32 = bindUser32,
): boolean | null {
  if (platform !== "win32") return null;
  try {
    return bind().GetSystemMetrics(SM_SHUTTINGDOWN) !== 0;
  } catch {
    // Windows on ARM has no `bun:ffi`: the end stays unknown.
    return null;
  }
}
