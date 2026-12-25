import { cliPaths } from "../../cli/paths";
import {
  isRunning,
  liveSessions,
  processStart,
  type SessionRecord,
  sessionIdentityProved,
  sessionRecordOf,
} from "../../hooks/sessions";
import {
  ancestorPids,
  ancestorsBy,
  type ParentReader,
  readProcStat,
  type StatReader,
} from "../../jobs/ancestry";
import { startTicks, parentOf as windowsKernelParentOf } from "../../machine/windows-process";
import { type RunningProgram, runningPrograms } from "../../worktrees/machine-facts";
import type { ClaimProcess, Who, WorkClaim } from "./types";

/**
 * The parent of a process from one listing of the running processes, made on the first question
 * (`runningPrograms`); a listing that fails answers null for every pid. macOS's reader, and
 * Windows' where kernel32 cannot be asked. Linux reads `/proc` instead (`ancestorPids`).
 */
function listedParentOf(
  platform: NodeJS.Platform,
  programs: NonNullable<CallerFacts["programs"]> = () => runningPrograms(platform),
): ParentReader {
  let listed: Map<number, RunningProgram> | null = null;
  return (pid) => {
    if (listed === null) {
      const found = programs();
      listed = new Map(found === "unknown" ? [] : found.map((one) => [one.pid, one]));
    }
    return listed.get(pid)?.parentPid ?? null;
  };
}

export interface ClaimFacts {
  platform?: NodeJS.Platform;
  readStat?: StatReader;
  running?: (pid: number) => boolean;
}

/**
 * Whether a claim's Claude process still runs: the one test the server, the command and the
 * hooks use. On Linux the process's start time must match, so a reused pid is not the claimer;
 * elsewhere the pid alone answers, the same evidence `callerOf` had when the claim was made.
 */
export function claimLive(claim: WorkClaim, facts: ClaimFacts = {}): boolean {
  const platform = facts.platform ?? process.platform;
  if (platform !== "linux") return (facts.running ?? isRunning)(claim.pid);
  return (
    claim.procStart !== null &&
    sessionIdentityProved(
      {
        pid: claim.pid,
        procStart: claim.procStart,
        sessionId: claim.sessionId ?? "",
        cwd: "",
        name: "",
      },
      { platform, ...(facts.readStat ? { readStat: facts.readStat } : {}) },
    )
  );
}
/**
 * Whether a claim's Claude process is proved to have ended: its pid no longer runs, or on Linux
 * the pid now has another start time (a reused pid). A running pid whose start time cannot be
 * compared (none on the claim, or `/proc` unreadable) is not gone: only a proved end lets a
 * resumed session move the claim (`resumedClaim`), so two live processes of one conversation
 * never pass a claim back and forth.
 */
export function claimGone(claim: WorkClaim, facts: ClaimFacts = {}): boolean {
  if (!(facts.running ?? isRunning)(claim.pid)) return true;
  const platform = facts.platform ?? process.platform;
  if (platform !== "linux" || claim.procStart === null) return false;
  const start = processStart(claim.pid, {
    platform,
    ...(facts.readStat ? { readStat: facts.readStat } : {}),
  });
  return start !== undefined && start !== claim.procStart;
}
export interface SessionEndFacts extends ClaimFacts {
  claudeConfigDir?: string;
  env?: Record<string, string | undefined>;
  /** The records of the running sessions in a Claude config folder (`liveSessions`; faked in tests). */
  sessions?: (claudeConfigDir: string) => SessionRecord[];
}
/**
 * Whether a claim's whole session is over: its process is proved gone (`claimGone`) **and** no
 * running Claude session carries its session id. A reopened session (`claude --resume`) keeps its
 * id in a new process that has made no task call yet, so nothing in the store names it: the dead
 * process alone would read as a child that is gone while the child runs. Only the question of
 * "may a second one start or take over" uses this; the caller's own resume (`resumedClaim`,
 * `restampsOf`) keeps `claimGone`, since it carries the same id by definition.
 *
 * The session records are read only after `claimGone` holds, so the common case reads none. A
 * record that cannot be read (`liveSessions` throws) is not proof of an end: the answer is false,
 * so a second child never starts on a failed read. A claim with no session id has nothing to
 * look for: `claimGone` alone.
 */
export function sessionEnded(claim: WorkClaim, facts: SessionEndFacts = {}): boolean {
  if (!claimGone(claim, facts)) return false;
  if (claim.sessionId === null) return true;
  try {
    const dir = facts.claudeConfigDir ?? cliPaths(facts.env ?? process.env).claudeConfigDir;
    const records = facts.sessions
      ? facts.sessions(dir)
      : liveSessions(dir, {
          ...(facts.platform ? { platform: facts.platform } : {}),
          ...(facts.readStat ? { readStat: facts.readStat } : {}),
          ...(facts.running ? { running: facts.running } : {}),
        });
    return !records.some((record) => record.sessionId === claim.sessionId);
  } catch {
    // An unreadable record may be the running session's own: not ended.
    return false;
  }
}
/** The machine's own answers about a claim's process and its session. */
export const CLAIM_PROCESS: ClaimProcess = {
  live: (claim) => claimLive(claim),
  gone: (claim) => claimGone(claim),
  ended: (claim) => sessionEnded(claim),
};
/**
 * The Windows parent reader: kernel32's, about 5 ms a level. Where kernel32 cannot be asked (no
 * `bun:ffi`, as on Windows on ARM: not even this process has a start time), one listing instead.
 */
function windowsParentOf(pid: number, facts: CallerFacts): ParentReader {
  return (facts.startTicks ?? startTicks)(pid) === null
    ? listedParentOf("win32", facts.programs)
    : (facts.parentOf ?? windowsKernelParentOf);
}

/**
 * The record of the nearest session at or above `parent`; a process's parent is asked for only
 * while none is found. The chain alone names the session: `CLAUDE_PID` may be inherited from an
 * outer session this process runs under, and would name that one.
 */
function nearestRecord(
  parent: number,
  parentOf: ParentReader,
  recordOf: (pid: number) => SessionRecord | null,
): SessionRecord | null {
  let record = recordOf(parent);
  ancestorsBy(parent, (child) => {
    if (record !== null) return null;
    const next = parentOf(child);
    if (next !== null && next !== 0) record = recordOf(next);
    return next;
  });
  return record;
}
export interface CallerFacts {
  claudeConfigDir?: string;
  env?: Record<string, string | undefined>;
  pid?: number;
  ppid?: number;
  cwd?: string;
  platform?: NodeJS.Platform;
  readStat?: StatReader;
  /** One process's parent: kernel32's on Windows, or instead of the listing on macOS. */
  parentOf?: ParentReader;
  /** The listing of the running processes (`runningPrograms`). */
  programs?: () => "unknown" | RunningProgram[];
  startTicks?: (pid: number) => string | null;
  running?: (pid: number) => boolean;
}
/** Keep only process identity in the cache; a session record is never cached. */
const cached = new Map<string, { pid: number; procStart: string | null }>();
export function callerOf(
  facts: CallerFacts = {},
): (Who & { cwd: string; name: string | null }) | null {
  const env = facts.env ?? process.env;
  const platform = facts.platform ?? process.platform;
  const pid = facts.pid ?? process.pid;
  const readStat = facts.readStat ?? readProcStat;
  const config = facts.claudeConfigDir ?? cliPaths(env).claudeConfigDir;
  const cacheKey = `${config}:${pid}:${platform}`;
  // Only the caller's own record is read, never every running session's: an unrelated session's
  // record, unreadable at this moment, must not blank the caller's rows. The caller's own
  // unreadable record still throws.
  const recordOf = (p: number) => sessionRecordOf(config, p, { ...facts, readStat, platform });
  const previous = cached.get(cacheKey);
  const remembered = previous ? recordOf(previous.pid) : null;
  let record =
    remembered !== null && (remembered.procStart ?? null) === previous?.procStart
      ? remembered
      : null;
  if (!record) {
    const parent = facts.ppid ?? process.ppid;
    if (platform === "win32") {
      record = nearestRecord(parent, windowsParentOf(pid, facts), recordOf);
    } else {
      const grandparent =
        platform === "linux"
          ? null
          : (facts.parentOf ?? listedParentOf(platform, facts.programs))(parent);
      const pids =
        platform === "linux"
          ? ancestorPids(pid, readStat)
          : [parent, ...(grandparent ? [grandparent] : [])];
      for (const p of pids) {
        record = recordOf(p);
        if (record !== null) break;
      }
    }
  }
  if (record) {
    cached.set(cacheKey, { pid: record.pid, procStart: record.procStart ?? null });
    return {
      sessionId: record.sessionId,
      pid: record.pid,
      procStart: record.procStart ?? null,
      cwd: record.cwd,
      name: record.name,
    };
  }
  cached.delete(cacheKey);
  const sessionId = env.CLAUDE_CODE_SESSION_ID?.trim();
  return sessionId
    ? {
        sessionId,
        pid: null,
        procStart: null,
        cwd: facts.cwd ?? process.cwd(),
        name: null,
      }
    : null;
}
