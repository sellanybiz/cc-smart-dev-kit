/**
 * What the kit asks user32: whether Windows is shutting down or signing the person out
 * (`GetSystemMetrics(SM_SHUTTINGDOWN)`, as Herdr's core asks it), and which process is the
 * desktop's shell.
 *
 * Its own module, not `windows-process.ts`: `user32.dll` is loaded only by the calls here. The
 * first load of USER32 during a shutdown can interrupt the exit (the core's source warns of it),
 * so the SessionEnd hook asks only after its record is written. Whether it is safe there is not
 * proved live yet.
 */
import { type Ffi, windowsLibrary } from "./windows-ffi";

/** The shutdown question's call; a test passes its own. */
export interface User32 {
  GetSystemMetrics(index: number): number;
}

/** The shell question's calls; a test passes its own. A window is a 64-bit handle, 0 for none. */
export interface ShellWindow {
  GetShellWindow(): bigint;
  GetWindowThreadProcessId(window: bigint, pid: Uint32Array): number;
}

const SM_SHUTTINGDOWN = 0x2000;

function bindUser32({ dlopen }: Ffi): User32 {
  return dlopen("user32.dll", { GetSystemMetrics: { args: ["i32"], returns: "i32" } }).symbols;
}

function bindShellWindow({ dlopen }: Ffi): ShellWindow {
  return dlopen("user32.dll", {
    GetShellWindow: { args: [], returns: "i64" },
    GetWindowThreadProcessId: { args: ["i64", "ptr"], returns: "u32" },
  }).symbols;
}

/** True while Windows shuts down or signs out; null when it cannot be asked. Never throws. */
export function shuttingDown(
  platform: NodeJS.Platform = process.platform,
  bind: (ffi: Ffi) => User32 = bindUser32,
): boolean | null {
  const user32 = windowsLibrary(platform, bind)();
  return user32 === null ? null : user32.GetSystemMetrics(SM_SHUTTINGDOWN) !== 0;
}

/** The pid of the desktop's shell; null where there is none yet, or it cannot be asked. */
export function shellProcessId(
  platform: NodeJS.Platform = process.platform,
  bind: (ffi: Ffi) => ShellWindow = bindShellWindow,
): number | null {
  const user32 = windowsLibrary(platform, bind)();
  if (user32 === null) return null;
  const window = user32.GetShellWindow();
  if (!window) return null;
  const pid = new Uint32Array(1);
  user32.GetWindowThreadProcessId(window, pid);
  return pid[0] || null;
}
