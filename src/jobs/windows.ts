/**
 * The Windows side of the queue: what Linux and macOS read from `/proc`, from `ps` and
 * from process groups, Windows answers through kernel32, PowerShell, `taskkill` and Git Bash.
 *
 * WHY
 *   A lease names its holder — a pid, that process's start time, this host, a pid
 *   namespace (`src/setup/lock.ts`) — and `job run` watches the job's processes while it
 *   ends. Windows has no `/proc` and no signals:
 *
 *   - **A process's start time** is the kernel's own creation time, asked of kernel32
 *     (`src/machine/windows-process.ts`) and, when that gives no answer, of PowerShell:
 *     `(Get-Process -Id <pid>).StartTime.ToFileTimeUtc()`. Both print the same number. The
 *     lease stores it as `win:<ticks>`: the same text for the same process, another text
 *     for another process that took the pid (the pid was reused).
 *   - **Liveness** is `process.kill(pid, 0)`, Node's platform-independent existence test:
 *     it sends nothing, also on Windows, and throws when the process is gone.
 *   - **Stopping a job** is ending its process tree (`taskkill /PID <pid> /T /F`). Windows
 *     has no signals, so every stop there is forceful (Node's own rule for SIGINT,
 *     SIGTERM and SIGKILL), and the tree is where a job's memory lives: its workers too.
 *   - **A job inside a job** (`ancestry.ts` says why it must be known) is told by the parent
 *     chain: kernel32's, and where that finds no holder, Git Bash's too, which keeps the parent
 *     a forked shell loses (`isInsideWindowsJob`).
 *
 * FAIL SAFE: never run a job on top of memory someone may still hold
 *   A start time that cannot be read (no answer from either, or a `bun` Windows will not
 *   open) does NOT mean the holder is gone: the recorded value is handed back, so the holder
 *   counts as alive and a waiting job keeps waiting. A job runner is `bun`: another program
 *   Windows will not open only took the pid, so it answers no start, and the lease's age
 *   decides (no heartbeat for 30 s: `store.ts`). A dead pid is still judged dead at once:
 *   `process.kill(pid, 0)` answers that without PowerShell. (A pid reused inside one
 *   Windows clock tick — about 16 ms — could still look like the same process; that
 *   mistake makes a job wait, never run on top.)
 *
 * Everything here takes its facts as an argument (`WindowsFacts`, `WindowsNesting`), so the
 * tests inject a fake kernel32 answer, a fake PowerShell, a fake `taskkill` and a fake `ps`.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { findGitBash } from "../cli/git-bash";
import { parentReader, refusedProgram, startedAfter, startTicks } from "../machine/windows-process";
import {
  currentHolder,
  processStartTime,
  type StartTimeReader,
  WINDOWS_START_PREFIX,
} from "../setup/lock";
import { programName } from "../shell/program-name";
import { ancestorsBy, type ParentReader } from "./ancestry";

/**
 * How long one PowerShell or `taskkill` call may take. Both answer in a moment on a
 * healthy machine; a call that does not answer must not hang `job status`, a job's wait,
 * or a stop.
 */
const WINDOWS_CALL_TIMEOUT_MS = 10_000;

/** What the queue asks of Windows: the calls it needs. Replaced in the tests. */
export interface WindowsFacts {
  /** The start time from kernel32, in under a millisecond; none or null asks PowerShell. */
  startTicks?: (pid: number) => string | null;
  /** The program of a process Windows will not open (`refusedProgram`); none where it opens. */
  refusedProgram?: (pid: number) => string | null;
  /** One PowerShell call: its stdout when it exited 0, else null. */
  powershell: (script: string) => string | null;
  /** `taskkill`'s exit code: 0 ended the tree, 128 it was already gone, -1 it did not run. */
  taskkill: (pid: number) => number;
}

/** A command's exit code, or -1 when it cannot be started here (or does not answer). */
function exitCode(argv: readonly [string, ...string[]]): number {
  const [program, ...args] = argv;
  try {
    const run = spawnSync(program, args, {
      stdio: "ignore",
      timeout: WINDOWS_CALL_TIMEOUT_MS,
    });
    return run.status ?? -1;
  } catch {
    return -1; // not on this machine (or not startable): the caller falls back
  }
}

export const realWindowsFacts: WindowsFacts = {
  startTicks,
  refusedProgram,
  powershell: (script) => {
    const run = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
      stdio: ["ignore", "pipe", "ignore"],
      timeout: WINDOWS_CALL_TIMEOUT_MS,
    });
    return run.status === 0 ? run.stdout.toString() : null;
  },
  taskkill: (pid) => exitCode(["taskkill", "/PID", String(pid), "/T", "/F"]),
};

/** One PowerShell script: the process's start time in UTC file-time ticks. */
function startTimeScript(pid: number): string {
  return `(Get-Process -Id ${String(pid)} -ErrorAction Stop).StartTime.ToFileTimeUtc()`;
}

/** A Windows process's start time, in ticks, or null when it cannot be read. */
export function windowsStartTicks(pid: number, facts: WindowsFacts): string | null {
  const native = facts.startTicks?.(pid);
  if (native != null) return native;
  const ticks = facts.powershell(startTimeScript(pid))?.trim() ?? "";
  return /^\d+$/.test(ticks) ? ticks : null;
}

/**
 * A pid's start time on Windows, as the lease store judges it. `like` is the value the
 * lease recorded. A reading that cannot be compared counts as ALIVE — the recorded value
 * handed back — so a job waits instead of running on top of a holder that may be there.
 * Null for a pid another program took, one Windows will not open: the lease's age decides.
 */
export function windowsStartTime(
  pid: number,
  like: string | undefined,
  facts: WindowsFacts = realWindowsFacts,
): string | null {
  // A value another system wrote (a Linux or macOS lease) cannot be compared here.
  if (like !== undefined && !like.startsWith(WINDOWS_START_PREFIX)) return like;
  const refused = facts.refusedProgram?.(pid) ?? null;
  if (refused !== null && programName(refused) !== "bun") return null;
  const ticks = windowsStartTicks(pid, facts);
  return ticks === null ? (like ?? null) : `${WINDOWS_START_PREFIX}${ticks}`;
}

/** Reads a pid's start time the way this platform's leases are judged. */
export function startTimeReader(
  platform: NodeJS.Platform,
  facts: WindowsFacts = realWindowsFacts,
): StartTimeReader {
  if (platform !== "win32") return processStartTime;
  return (pid, like) => windowsStartTime(pid, like, facts);
}

/**
 * What a lease records as its holder: this process (pid, host, pid namespace), with its
 * start time — `/proc` or `ps` where there is one, Windows' own creation time there.
 */
export function leaseHolder(
  platform: NodeJS.Platform,
  facts: WindowsFacts = realWindowsFacts,
): ReturnType<typeof currentHolder> {
  const holder = currentHolder();
  if (platform !== "win32") return holder;
  return { ...holder, startTime: windowsStartTime(holder.pid, undefined, facts) };
}

/**
 * Ends a job's whole process tree. Windows has no signals, so SIGINT, SIGTERM and SIGHUP
 * all mean the same thing there: the job ends now, its workers too. 128 from `taskkill`
 * is "no such process" — it is already gone, which is what ending it wanted. Where
 * `taskkill` cannot run at all, Node's own way ends the first process (its workers then
 * live on: that is what the bounded wait in `launch.ts` says out loud).
 */
export function endJobTree(pid: number, facts: WindowsFacts = realWindowsFacts): void {
  const code = facts.taskkill(pid);
  if (code === 0 || code === 128) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Gone already, or not ours to end: the bounded wait in `launch.ts` says what is left.
  }
}

/**
 * True when no process with this pid is left. `signal 0` is Node's existence test, on
 * Windows too: it sends nothing. A process of another user answers EPERM: it is there.
 */
export function processIsGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** How long `ps` may take to list the Git Bash processes before the check goes on without it. */
const PS_TIMEOUT_MS = 5_000;

/** Where Git Bash is, the way Claude Code finds it; null when this machine has none. */
export function gitBash(): string | null {
  return findGitBash(process.env, { exists: existsSync, which: Bun.which }).path;
}

/**
 * Git Bash's `ps -a`: each of its processes with its parent and its Windows pid. Null when
 * there is no `ps` to ask, "unknown" when it failed or took too long (a busy machine).
 */
function msysProcessList(): string | null {
  const bash = gitBash();
  if (bash === null) return null;
  // `bash.exe` is in Git's `bin` or in `usr\bin`; `ps.exe` is in `usr\bin` alone.
  const folder = win32.dirname(bash);
  const ps = [win32.join(folder, "ps.exe"), win32.join(folder, "..", "usr", "bin", "ps.exe")].find(
    existsSync,
  );
  if (ps === undefined) return null;
  const run = spawnSync(ps, ["-a"], {
    stdio: ["ignore", "pipe", "ignore"],
    timeout: PS_TIMEOUT_MS,
    windowsHide: true,
  });
  return run.status === 0 ? run.stdout.toString() : "unknown";
}

/** A row of `ps`: a status letter or none, then PID, PPID, PGID and WINPID. */
const PS_ROW = /^\s*[A-Z]?\s*(\d+)\s+(\d+)\s+\d+\s+(\d+)\s/;

/**
 * Git Bash's own parents over Windows'. A shell that forks and starts another Git Bash program
 * (the kit's `sh` launcher) leaves it with a Windows parent that has ended, while Git Bash still
 * knows the shell that started it. A parent Git Bash does not know (its `1`), or one that started
 * after its child (a number Windows gave out again), is left to Windows.
 */
function msysParents(
  listing: string,
  windowsParent: ParentReader,
  ticksOf: (pid: number) => string | null,
): ParentReader {
  const rows = listing.split("\n").flatMap((line) => {
    const row = PS_ROW.exec(line);
    return row === null ? [] : [{ pid: Number(row[1]), ppid: Number(row[2]), win: Number(row[3]) }];
  });
  const winOf = new Map(rows.map((row) => [row.pid, row.win]));
  const parentOf = new Map(rows.map((row) => [row.win, row.ppid > 1 ? winOf.get(row.ppid) : null]));
  return (pid) => {
    const parent = parentOf.get(pid);
    return parent != null && !startedAfter(parent, pid, ticksOf) ? parent : windowsParent(pid);
  };
}

/** What the Windows nesting check asks; a test fakes it. */
export interface WindowsNesting {
  /** This process's own pid. */
  pid: number;
  /** The pids that hold a lease on this machine right now. */
  holderPids: () => Promise<ReadonlySet<number>>;
  /** The Windows parents, from one snapshot; null where kernel32 cannot be asked. */
  parents?: () => ParentReader | null;
  /** Git Bash's `ps -a`; null when there is none to ask, "unknown" when the look failed. */
  msysList?: () => string | null;
  startTicks?: (pid: number) => string | null;
}

/**
 * True when an ancestor of this process holds a heavy-job lease, on Windows. The parent chain
 * comes from kernel32, and when that finds no holder, from Git Bash's process list too
 * (`msysParents`): a wrong "no" would make a job wait for the slot its own parent holds. A parent
 * that cannot be told, or a loop, ends the chain, and the job queues. "unknown" when the look
 * itself failed: the waiting job asks again (`nestingOf`, `run.ts`).
 */
export async function isInsideWindowsJob({
  pid,
  holderPids,
  parents = parentReader,
  msysList = msysProcessList,
  startTicks: ticksOf = startTicks,
}: WindowsNesting): Promise<boolean | "unknown"> {
  const holders = await holderPids();
  if (holders.size === 0) return false;
  const windowsParent = parents();
  if (windowsParent === null) return "unknown";
  const holds = (parentOf: ParentReader) =>
    ancestorsBy(pid, parentOf).some((ancestor) => holders.has(ancestor));
  if (holds(windowsParent)) return true;
  const listing = msysList();
  if (listing === "unknown") return "unknown";
  return listing !== null && holds(msysParents(listing, windowsParent, ticksOf));
}
