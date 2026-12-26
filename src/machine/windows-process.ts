/**
 * What Windows knows about a process. One process is asked of kernel32 through `bun:ffi`: when it
 * started, which process made it, the program of one it will not open, and writing to its console.
 * No `/proc`, no `ps`, no PowerShell: a start time takes under a millisecond here, against half a
 * second or more for PowerShell.
 *
 * kernel32 is bound on the first call (`windows-ffi.ts`), so a hook that imports this module
 * pays nothing. Every kernel32 answer is `null` or `false` when something fails (a missing
 * `bun:ffi`, a process it may not open, a gone process): the caller keeps its own fallback.
 * Nothing here throws.
 *
 * The list of every process with its command line is PowerShell's (`processListCommand`), since
 * kernel32 gives no command line.
 */

import { type Ffi, windowsLibrary } from "./windows-ffi";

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

/** PowerShell writes a pipe in the console's code page by default, which loses other letters. */
export const UTF8_OUTPUT = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8";

/**
 * The command that prints one line for each running process, from `Win32_Process`: the one listing
 * every reader of Windows' processes asks with. Each reader parses its own line, and says itself
 * what a failure means. `select` narrows the list (`-Filter …`, or a pipeline step); `line` is the
 * line about one process `$_`, as the inside of a double-quoted PowerShell string.
 */
export function processListCommand(select: string, line: string): string[] {
  return [
    "powershell",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `${UTF8_OUTPUT};Get-CimInstance Win32_Process ${select} | ForEach-Object { "${line}" }`,
  ];
}

/** The calls, or `null` where they cannot be made. */
export type Kernel32Source = () => Kernel32 | null;

function bindKernel32({ dlopen }: Ffi): Kernel32 {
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

const realKernel32 = windowsLibrary(process.platform, bindKernel32);

const NO_HANDLE = 0n;
const INVALID_HANDLE = -1n;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
/** The exit code of a process that has not ended. */
const STILL_ACTIVE = 259;
const TH32CS_SNAPPROCESS = 0x2;
/** `PROCESSENTRY32W` in a 64-bit program: its size, and where the pids and the name sit in it. */
const ENTRY_BYTES = 568;
const ENTRY_PID = 8;
const ENTRY_PARENT_PID = 32;
/** The program's file name: 260 UTF-16 units, ended by a zero. */
const ENTRY_NAME = 44;
const ENTRY_NAME_BYTES = 520;
const GENERIC_READ_WRITE = 0xc0000000;
const FILE_SHARE_READ_WRITE = 0x3;
const OPEN_EXISTING = 3;
const ENABLE_PROCESSED_OUTPUT = 0x1;
const ENABLE_VIRTUAL_TERMINAL_PROCESSING = 0x4;

/** Milliseconds from 1601, where a Windows FILETIME starts, to 1970. */
const FILETIME_EPOCH_MS = 11_644_473_600_000n;

/** A decimal FILETIME (`startTicks`) as milliseconds since 1970; null for any other text. */
export function filetimeMs(filetime: string): number | null {
  return /^\d+$/.test(filetime) ? Number(BigInt(filetime) / 10_000n - FILETIME_EPOCH_MS) : null;
}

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

/**
 * The program of a process Windows will not open (another account's, or a protected one), from a
 * snapshot, which names a process without opening it. Null for a process that opens, and where
 * nothing can be told: no such process, or no kernel32.
 */
export function refusedProgram(pid: number, load: Kernel32Source = realKernel32): string | null {
  const kernel = load();
  if (kernel === null) return null;
  try {
    const handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (handle !== NO_HANDLE) {
      kernel.CloseHandle(handle);
      return null;
    }
    return snapshotProcesses(kernel)?.get(pid)?.program ?? null;
  } catch {
    return null;
  }
}

/** What a snapshot says of one process. */
interface ListedProcess {
  parent: number;
  program: string;
}

/** Each running process, from one snapshot; null when it gives none. */
function snapshotProcesses(kernel: Kernel32): Map<number, ListedProcess> | null {
  const snapshot = kernel.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot === INVALID_HANDLE) return null;
  try {
    const bytes = new Uint8Array(ENTRY_BYTES);
    const entry = new DataView(bytes.buffer);
    entry.setUint32(0, ENTRY_BYTES, true);
    const name = Buffer.from(bytes.buffer, ENTRY_NAME, ENTRY_NAME_BYTES);
    const listed = new Map<number, ListedProcess>();
    for (
      let more = kernel.Process32FirstW(snapshot, bytes);
      more;
      more = kernel.Process32NextW(snapshot, bytes)
    ) {
      listed.set(entry.getUint32(ENTRY_PID, true), {
        parent: entry.getUint32(ENTRY_PARENT_PID, true),
        program: name.toString("utf16le").split("\0", 1)[0] ?? "",
      });
    }
    return listed.size === 0 ? null : listed;
  } finally {
    kernel.CloseHandle(snapshot);
  }
}

/**
 * Whether `parent` started after `child`. Windows keeps a parent's number after the parent ends
 * and then gives it to a new process, so such a "parent" is that newer process, not the one that
 * made the child. A start that cannot be read proves nothing.
 */
export function startedAfter(
  parent: number,
  child: number,
  ticksOf: (pid: number) => string | null,
): boolean {
  const own = ticksOf(child);
  const other = ticksOf(parent);
  return own !== null && other !== null && BigInt(other) > BigInt(own);
}

/**
 * Which process made each process, from one snapshot taken now, so a whole chain costs one.
 * The answer is `null` for a parent that cannot be told, or that is a newer process with the
 * parent's number (`startedAfter`). No reader at all where Windows cannot be asked.
 */
export function parentReader(
  load: Kernel32Source = realKernel32,
): ((pid: number) => number | null) | null {
  const kernel = load();
  if (kernel === null) return null;
  let taken: Map<number, ListedProcess> | null;
  try {
    taken = snapshotProcesses(kernel);
  } catch {
    return null;
  }
  if (taken === null) return null;
  const listed = taken;
  return (pid) => {
    const parent = listed.get(pid)?.parent;
    if (parent === undefined || parent === 0) return null;
    return startedAfter(parent, pid, (one) => startTicks(one, load)) ? null : parent;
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
