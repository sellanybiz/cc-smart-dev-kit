/** Launch a plain child and forward its signals and exit code. */
import { spawn } from "node:child_process";
import { constants } from "node:os";
import { cgroupPathFrom, groupMembers, type ProcFacts, realProcFacts } from "./ancestry";
import { isInSlice, JOBS_SLICE, type ScopeHandle, unitOfCgroup } from "./limits";
import { endJobTree, processIsGone, realWindowsFacts, type WindowsFacts } from "./windows";

export function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  if (signal === null) return 1;
  const number: number | undefined = constants.signals[signal];
  return 128 + (number ?? 0);
}

/**
 * How one run of a job ended, as `job run` reports it: what it must say when the job's
 * output went down a pipe, where the shell's status is the pipe's own, not the job's.
 */
export interface JobEnd {
  /** The exit code, as a shell reports it: the code, 128 + n for a signal death, 127 when it cannot start. */
  code: number;
  /**
   * The signal that ended the job's own process, or null when it exited by itself. Another
   * process may have sent it: the kernel's OOM killer sends SIGKILL.
   */
  signal: NodeJS.Signals | null;
  /**
   * That signal was this wrapper's own stop: it sent on the one it caught, while the job
   * still ran. False when the job shrugged the signal off and ended by itself, and false
   * when another process sent the signal.
   */
  sentOn: boolean;
  /**
   * This wrapper had to stop processes the job left behind, after the job's own process was
   * gone. A fact of its own: a job can die of the wrapper's signal and still leave a
   * process that has to be stopped.
   */
  leftovers: boolean;
}

export interface SignalSource {
  on: (signal: NodeJS.Signals, listener: () => void) => unknown;
  off: (signal: NodeJS.Signals, listener: () => void) => unknown;
}

export interface SpawnOptions {
  /**
   * The job's systemd scope (`limits.ts`), or null. A signal the wrapper catches goes to the
   * process group only. The leftover stop also goes through the scope, which reaches a worker
   * that left the group; the job is over only once the scope is empty too.
   */
  scope?: ScopeHandle | null;
  /** How long leftovers get to end by themselves after the job's first process ended. */
  leftoverGraceMs?: number;
  /** How long after SIGTERM before SIGKILL, and after SIGKILL before giving up. */
  killWaitMs?: number;
  /** How often to look whether the group is empty. */
  pollMs?: number;
  /** How this system stops the job's processes: the default is this process's platform. */
  platform?: NodeJS.Platform;
  /** Windows: one PowerShell call for a start time, and `taskkill`. Default: the real ones. */
  windows?: WindowsFacts;
  /** Linux: what the look at the job's group reads (`/proc`). Default: the real one. */
  proc?: ProcFacts;
  /** The slice a member of the job's group must be inside: its scope's, or the outer job's. Default: the jobs' slice. */
  slice?: string;
  /** How often the job's group is looked at for a member outside the slice. */
  escapeCheckMs?: number;
}

const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** How often a job's group is looked at for a member outside the heavy jobs' slice. */
export const ESCAPE_CHECK_MS = 2_000;

const LEFTOVER_GRACE_MS = 2_000;
const KILL_WAIT_MS = 5_000;
const GROUP_POLL_MS = 50;

/** Signals every process in group `pgid`. A group that is gone is nothing to signal. */
function signalGroup(pgid: number, signal: NodeJS.Signals | 0): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    // ESRCH: the group is empty. EPERM: a member we may not signal (a setuid program);
    // the scope's kill, or the bounded wait, deals with it.
  }
}

/** True when group `pgid` has no process left. */
function groupIsEmpty(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** A process of a job's group that runs outside the heavy jobs' slice. */
export interface EscapedProcess {
  pid: number;
  /** The command name; empty when the process has none. */
  name: string;
  /** The unit it runs in (`run-r1a2b.scope`). */
  unit: string;
}

/**
 * The members of group `pgid` whose cgroup is not inside `slice`: a process the job's own scope
 * (in a nested job, its outer job's) does not hold, so the memory cap, the CPU quota and the
 * scope's out-of-memory policy do not reach it, nor the slice's watchdog (the kill mark, an
 * inherited `oom_score_adj`, still does). A member whose cgroup cannot be read (it ended, or
 * cgroup v1) is not judged, and neither is one still in `home`, the cgroup this wrapper itself
 * runs in: it has not left anything. The job's first process is there until `systemd-run` has put
 * it in the scope.
 */
export function escapedMembers(
  pgid: number,
  slice: string,
  proc: ProcFacts,
  home: string | null = null,
): EscapedProcess[] {
  const escaped: EscapedProcess[] = [];
  for (const member of groupMembers(pgid, proc)) {
    const text = proc.readCgroup(member.pid);
    const path = text === null ? null : cgroupPathFrom(text);
    if (path === null || path === home || isInSlice(path, slice)) continue;
    escaped.push({ ...member, unit: unitOfCgroup(path) });
  }
  return escaped;
}

/** The one line that tells the person a process of the job escaped the slice, and the fix. */
export function escapeLine(one: EscapedProcess, slice: string): string {
  const name = one.name === "" ? "" : ` (${one.name})`;
  return `process ${String(one.pid)}${name} runs in ${one.unit}, outside the heavy jobs' memory cap and CPU quota, until the job ends: a wrapper that starts its own systemd scope should pass --slice=${slice}, or run without a scope of its own`;
}

/**
 * Starts `argv` with this process's stdin, stdout, stderr and environment. On Linux and macOS it
 * gets a process group of its own, and SIGINT, SIGTERM and SIGHUP are sent on to the whole group.
 * On Windows it shares this process's console, its tree is ended with `taskkill` instead, and
 * only its first process is watched. It resolves with how the job ended (`JobEnd`): the exit code
 * of the first process (a signal death: 128 + n; a command that cannot start: 127, as a shell
 * says), the signal when one ended it, and this wrapper's own stop when it made one — and only once the group and the scope are
 * empty: leftovers are stopped, in the group and in the scope.
 *
 * On Linux with a scope, or with no scope when this wrapper itself runs in the heavy jobs' slice (a
 * nested job), every `ESCAPE_CHECK_MS` the job's group is looked at for a member whose cgroup is
 * outside that slice (`escapedMembers`), and the first one is warned about, once. Nothing is
 * killed or moved while the job runs: the leftover stop reaches it.
 */
export function spawnAndWait(
  argv: readonly [string, ...string[]],
  signals: SignalSource = process,
  say: (line: string) => void = () => undefined,
  options: SpawnOptions = {},
): Promise<JobEnd> {
  const [program, ...args] = argv;
  const scope = options.scope ?? null;
  const pollMs = options.pollMs ?? GROUP_POLL_MS;
  // Windows has no signals and no process groups to signal (`windows.ts`).
  const platform = options.platform ?? process.platform;
  const windows = platform === "win32";
  const windowsFacts = options.windows ?? realWindowsFacts;
  return new Promise((resolve) => {
    // Detached, a Windows process has no console, and each console program the job starts then
    // opens a window of its own that takes the keyboard focus. `windowsHide` hides the window a
    // job would get when this process has no console; in a console, the job prints there.
    const child = spawn(program, args, { stdio: "inherit", detached: !windows, windowsHide: true });
    const pgid = child.pid;
    /** The signals this wrapper sent on while the job still ran: its own stops. */
    const sentSignals = new Set<NodeJS.Signals>();
    /**
     * Forwards one signal the wrapper caught: to the job's process group only. Not through the
     * scope as well: the scope holds the group's processes that did not leave it, and a nested
     * `job run` sits in it with a group of its own that its own wrapper forwards to, so a scope
     * kill would deliver the signal twice to a nested job, and a tool that reads a second Ctrl+C
     * as "force quit" would quit.
     */
    const forward = (signal: NodeJS.Signals) => {
      if (pgid === undefined) return;
      if (windows) endJobTree(pgid, windowsFacts);
      else signalGroup(pgid, signal);
    };
    /** The leftover stop: the group and the scope both, so a worker that left the group is reached. */
    const sendAll = (signal: NodeJS.Signals) => {
      if (pgid !== undefined) {
        if (windows) endJobTree(pgid, windowsFacts);
        else signalGroup(pgid, signal);
      }
      scope?.kill(signal);
    };
    const isEmpty = () =>
      (pgid === undefined || (windows ? processIsGone(pgid) : groupIsEmpty(pgid))) &&
      (scope?.isEmpty() ?? true);
    /** Waits up to `ms` for the group and the scope to empty; true when they did. */
    const emptyWithin = async (ms: number): Promise<boolean> => {
      const end = Date.now() + ms;
      for (;;) {
        if (isEmpty()) return true;
        if (Date.now() >= end) return false;
        await Bun.sleep(pollMs);
      }
    };
    let finished = false;
    const listeners = FORWARDED.map(
      (signal) =>
        [
          signal,
          () => {
            // The job was still running: this stop is the wrapper's own. A signal that
            // arrives while the leftovers end is not — the job itself is over already.
            if (!finished) sentSignals.add(signal);
            forward(signal);
          },
        ] as const,
    );
    for (const [signal, listener] of listeners) signals.on(signal, listener);
    // A process of the group in a scope of its own (a wrapper's `systemd-run --scope`) runs with
    // no cap: warned once, never killed or moved while the job runs. The leftover stop reaches
    // it through the group when the job is over (`sendAll`).
    let escapeTimer: ReturnType<typeof setInterval> | undefined;
    if (platform === "linux" && pgid !== undefined) {
      const slice = options.slice ?? JOBS_SLICE;
      const proc = options.proc ?? realProcFacts;
      const homeText = proc.readCgroup(process.pid);
      const home = homeText === null ? null : cgroupPathFrom(homeText);
      // A nested job makes no scope: the one its outer job made holds it, and a member that
      // leaves that scope escapes just the same.
      if (scope !== null || (home !== null && isInSlice(home, slice))) {
        escapeTimer = setInterval(() => {
          const [first] = escapedMembers(pgid, slice, proc, home);
          if (first === undefined) return;
          say(escapeLine(first, slice));
          clearInterval(escapeTimer);
        }, options.escapeCheckMs ?? ESCAPE_CHECK_MS);
      }
    }
    const done = async (end: JobEnd) => {
      if (finished) return;
      finished = true;
      clearInterval(escapeTimer);
      let leftovers = false;
      // Signals still go on while the leftovers end.
      if (!(await emptyWithin(options.leftoverGraceMs ?? LEFTOVER_GRACE_MS))) {
        const killWaitMs = options.killWaitMs ?? KILL_WAIT_MS;
        leftovers = true;
        say("the job left processes running: stopping them, so its memory is free");
        sendAll("SIGTERM");
        if (!(await emptyWithin(killWaitMs))) {
          sendAll("SIGKILL");
          if (!(await emptyWithin(killWaitMs))) {
            say("some of the job's processes still run: its memory is given back anyway");
          }
        }
      }
      for (const [signal, listener] of listeners) signals.off(signal, listener);
      // A signal the wrapper sent on counts as its own stop only when the job died of that
      // same one: a job that shrugged it off and ended by itself ended by itself. The
      // leftover stop is a fact of its own, true even then.
      const sentOn = end.signal !== null && sentSignals.has(end.signal);
      resolve({ ...end, sentOn, leftovers });
    };
    child.once("error", (error: NodeJS.ErrnoException) => {
      say(`could not start ${program}: ${error.code ?? error.message}`);
      void done({ code: 127, leftovers: false, sentOn: false, signal: null });
    });
    child.once("exit", (code, signal) => {
      void done({ code: exitCodeOf(code, signal), leftovers: false, sentOn: false, signal });
    });
  });
}
