/**
 * What Windows knows about a process, asked of kernel32 through `bun:ffi`: when it started,
 * which process made it, and writing to its console. No `/proc`, no `ps`, no PowerShell: a
 * start time takes under a millisecond here, against half a second or more for PowerShell.
 *
 * `bun:ffi` is required only on the first call, and only on Windows, so a hook that imports
 * this module pays nothing and Linux never loads it. Every answer is `null` or `false` when
 * something fails (a missing `bun:ffi`, a process it may not open, a gone process): the
 * caller keeps its own fallback. Nothing here throws.
 */

/**
 * The kernel32 calls the answers are made of; a test passes its own. A handle is a 64-bit
 * value: 0 is no handle, -1 an invalid one.
 */
export interface Kernel32 {
  OpenProcess(access: number, inherit: number, pid: number): bigint;
  GetExitCodeProcess(process: bigint, code: Uint32Array): number;
  GetProcessTimes(
    process: bigint,
    creation: BigUint64Array,
    exit: BigUint64Array,
    kernel: BigUint64Array,
    user: BigUint64Array,
  ): number;
  CloseHandle(handle: bigint): number;
  CreateToolhelp32Snapshot(flags: number, pid: number): bigint;
  Process32FirstW(snapshot: bigint, entry: Uint8Array): number;
  Process32NextW(snapshot: bigint, entry: Uint8Array): number;
  FreeConsole(): number;
  AttachConsole(pid: number): number;
  CreateFileW(
    name: Uint8Array,
    access: number,
    share: number,
    security: null,
    disposition: number,
    flags: number,
    template: bigint,
  ): bigint;
  GetConsoleMode(console: bigint, mode: Uint32Array): number;
  SetConsoleMode(console: bigint, mode: number): number;
  WriteConsoleW(
    console: bigint,
    text: Uint8Array,
    length: number,
    written: Uint32Array,
    reserved: null,
  ): number;
}

/** The calls, or `null` where they cannot be made. */
export type Kernel32Source = () => Kernel32 | null;

/** Binds kernel32 the first time it is asked, only on Windows: a failure is not tried again. */
export function kernel32Source(platform: NodeJS.Platform, bind: () => Kernel32): Kernel32Source {
  let loaded: Kernel32 | null | undefined;
  return () => {
    if (loaded === undefined) {
      try {
        loaded = platform === "win32" ? bind() : null;
      } catch {
        // Windows on ARM has no `bun:ffi`: every caller falls back.
        loaded = null;
      }
    }
    return loaded;
  };
}

function bindKernel32(): Kernel32 {
  // Required here, not imported at the top: only a caller that asks pays for it.
  const { dlopen }: typeof import("bun:ffi") = require("bun:ffi");
  return dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "i64" },
    GetExitCodeProcess: { args: ["i64", "ptr"], returns: "i32" },
    GetProcessTimes: { args: ["i64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    CloseHandle: { args: ["i64"], returns: "i32" },
    CreateToolhelp32Snapshot: { args: ["u32", "u32"], returns: "i64" },
    Process32FirstW: { args: ["i64", "ptr"], returns: "i32" },
    Process32NextW: { args: ["i64", "ptr"], returns: "i32" },
    FreeConsole: { args: [], returns: "i32" },
    AttachConsole: { args: ["u32"], returns: "i32" },
    CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "i64"], returns: "i64" },
    GetConsoleMode: { args: ["i64", "ptr"], returns: "i32" },
    SetConsoleMode: { args: ["i64", "u32"], returns: "i32" },
    WriteConsoleW: { args: ["i64", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
  }).symbols;
}

const realKernel32 = kernel32Source(process.platform, bindKernel32);

const NO_HANDLE = 0n;
const INVALID_HANDLE = -1n;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
/** The exit code of a process that has not ended. */
const STILL_ACTIVE = 259;
const TH32CS_SNAPPROCESS = 0x2;
/** `PROCESSENTRY32W` in a 64-bit program: its size, and where the two pids sit in it. */
const ENTRY_BYTES = 568;
const ENTRY_PID = 8;
const ENTRY_PARENT_PID = 32;
const GENERIC_READ_WRITE = 0xc0000000;
const FILE_SHARE_READ_WRITE = 0x3;
const OPEN_EXISTING = 3;
const ENABLE_PROCESSED_OUTPUT = 0x1;
const ENABLE_VIRTUAL_TERMINAL_PROCESSING = 0x4;

const utf16 = (text: string): Uint8Array => Buffer.from(text, "utf16le");

/**
 * When a running process was created, as a decimal FILETIME (100 ns since 1601): the text
 * Claude Code writes as `procStart` on Windows, and what PowerShell's
 * `StartTime.ToFileTimeUtc()` prints. A process that has ended answers `null`, even while
 * Windows still holds it for an open handle.
 */
export function startTicks(pid: number, load: Kernel32Source = realKernel32): string | null {
  const kernel = load();
  if (kernel === null) return null;
  try {
    const handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (handle === NO_HANDLE) return null;
    try {
      const code = new Uint32Array(1);
      if (!kernel.GetExitCodeProcess(handle, code) || code[0] !== STILL_ACTIVE) return null;
      const created = new BigUint64Array(1);
      // The exit, kernel and user times must have somewhere to go; nothing reads them.
      const unread = new BigUint64Array(1);
      if (!kernel.GetProcessTimes(handle, created, unread, unread, unread)) return null;
      return String(created[0]);
    } finally {
      kernel.CloseHandle(handle);
    }
  } catch {
    return null;
  }
}

/** The parent pid Windows recorded for each process, from one snapshot; null when it gives none. */
function recordedParents(kernel: Kernel32): Map<number, number> | null {
  const snapshot = kernel.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot === INVALID_HANDLE) return null;
  try {
    const bytes = new Uint8Array(ENTRY_BYTES);
    const entry = new DataView(bytes.buffer);
    entry.setUint32(0, ENTRY_BYTES, true);
    const parents = new Map<number, number>();
    for (
      let more = kernel.Process32FirstW(snapshot, bytes);
      more;
      more = kernel.Process32NextW(snapshot, bytes)
    ) {
      parents.set(entry.getUint32(ENTRY_PID, true), entry.getUint32(ENTRY_PARENT_PID, true));
    }
    return parents.size === 0 ? null : parents;
  } finally {
    kernel.CloseHandle(snapshot);
  }
}

/**
 * Which process made each process, from one snapshot taken now, so a whole chain costs one.
 * The answer is `null` for a parent that cannot be told. Windows keeps the number after the
 * parent ends and then gives it to a new process: a "parent" that started after its child is
 * that newer process, so it is no parent. No reader at all where Windows cannot be asked.
 */
export function parentReader(
  load: Kernel32Source = realKernel32,
): ((pid: number) => number | null) | null {
  const kernel = load();
  if (kernel === null) return null;
  let recorded: Map<number, number> | null;
  try {
    recorded = recordedParents(kernel);
  } catch {
    return null;
  }
  if (recorded === null) return null;
  const parents = recorded;
  return (pid) => {
    const parent = parents.get(pid);
    if (parent === undefined || parent === 0) return null;
    const child = startTicks(pid, load);
    const older = startTicks(parent, load);
    if (child !== null && older !== null && BigInt(older) > BigInt(child)) return null;
    return parent;
  };
}

/** Writes `text` to the console this process is attached to, escape sequences acted on. */
function writeToAttachedConsole(kernel: Kernel32, text: string): boolean {
  const output = kernel.CreateFileW(
    utf16("CONOUT$\0"),
    GENERIC_READ_WRITE,
    FILE_SHARE_READ_WRITE,
    null,
    OPEN_EXISTING,
    0,
    NO_HANDLE,
  );
  if (output === INVALID_HANDLE) return false;
  try {
    const mode = new Uint32Array(1);
    if (!kernel.GetConsoleMode(output, mode)) return false;
    const [before = 0] = mode;
    // Without this mode the console prints the escape characters instead of obeying them.
    const escapes = (before & ENABLE_VIRTUAL_TERMINAL_PROCESSING) !== 0;
    const wanted = before | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING;
    if (!escapes && !kernel.SetConsoleMode(output, wanted)) return false;
    try {
      const written = new Uint32Array(1);
      return (
        kernel.WriteConsoleW(output, utf16(text), text.length, written, null) !== 0 &&
        written[0] === text.length
      );
    } finally {
      if (!escapes) kernel.SetConsoleMode(output, before);
    }
  } finally {
    kernel.CloseHandle(output);
  }
}

/**
 * Writes `text` to the console of process `pid`, as if that process had printed it: how a
 * hidden hook reaches the terminal of its session. It leaves this process with no console,
 * so only a process whose own output is a pipe may call it.
 */
export function writeToConsoleOf(
  pid: number,
  text: string,
  load: Kernel32Source = realKernel32,
): boolean {
  const kernel = load();
  if (kernel === null) return false;
  try {
    // A process holds one console: its own goes first, or attaching fails.
    kernel.FreeConsole();
    if (!kernel.AttachConsole(pid)) return false;
    try {
      return writeToAttachedConsole(kernel, text);
    } finally {
      kernel.FreeConsole();
    }
  } catch {
    return false;
  }
}
