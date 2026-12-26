/**
 * How long ago this sign-in to Windows began: the age of the desktop's shell, `explorer.exe`, which
 * starts with it. No program is started: user32 names the shell's process and Windows gives both
 * start times. A test fakes what is asked of the machine.
 */
import { startTicks } from "../machine/windows-process";

export interface LogonFacts {
  /** The pid of the desktop's shell, or null where there is none yet. */
  shellPid?: () => number | null;
  startTicks?: (pid: number) => string | null;
  /** This process, and how long it has run. */
  pid?: number;
  uptimeSeconds?: number;
}

function shellPid(): number | null {
  try {
    // Required here, not imported at the top: only the sign-in run pays for it.
    const { dlopen }: typeof import("bun:ffi") = require("bun:ffi");
    const { symbols } = dlopen("user32.dll", {
      GetShellWindow: { args: [], returns: "i64" },
      GetWindowThreadProcessId: { args: ["i64", "ptr"], returns: "u32" },
    });
    const window = symbols.GetShellWindow();
    if (!window) return null;
    const pid = new Uint32Array(1);
    symbols.GetWindowThreadProcessId(window, pid);
    return pid[0] || null;
  } catch {
    return null; // no `bun:ffi` (Windows on ARM), or no user32
  }
}

/**
 * The sign-in's age in milliseconds, or null when no start time can be read. Where there is no
 * shell yet, or it started again after this run did, the run's own age stands for it: the sign-in
 * is at least that old.
 */
export function signedInFor(facts: LogonFacts = {}): number | null {
  const ticks = facts.startTicks ?? startTicks;
  const own = ticks(facts.pid ?? process.pid);
  if (own === null) return null;
  const ownAge = (facts.uptimeSeconds ?? process.uptime()) * 1000;
  const shell = (facts.shellPid ?? shellPid)();
  const started = shell === null ? null : ticks(shell);
  // Two FILETIMEs, in steps of 100 nanoseconds: only their difference is used.
  const before = started === null ? 0 : Number((BigInt(own) - BigInt(started)) / 10_000n);
  return ownAge + Math.max(0, before);
}
