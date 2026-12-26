import { readdirSync, readFileSync, realpathSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { worktreeAdminDir } from "../hooks/git";
import {
  ancestorsBy,
  type ParentReader,
  parentPidFromStat,
  processAncestors,
  readProcStat,
} from "../jobs/ancestry";
import { filetimeMs } from "../machine/windows-process";
import { samePath } from "../path-compare";
import { PROC_START_PREFIX, type processStartTime, WINDOWS_START_PREFIX } from "../setup/lock";

export interface ClaudeLock {
  kind: "agent" | "session";
  name: string;
  pid: number;
  start: string | null;
}

/** Claude Code's lock grammar, including locks whose start lookup timed out. */
export function parseClaudeLock(reason: string): ClaudeLock | null {
  const match = /^claude (agent|session) (.{1,255}) \(pid (\d{1,10})(?: start (.{1,255}))?\)$/.exec(
    reason,
  );
  if (match === null) return null;
  const pid = Number(match[3]);
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const kind = match[1];
  const name = match[2];
  if ((kind !== "agent" && kind !== "session") || name === undefined) return null;
  return { kind, name, pid, start: match[4] ?? null };
}

const procParentOf: ParentReader = (pid) => {
  const stat = readProcStat(pid);
  return stat === null ? null : parentPidFromStat(stat);
};

/**
 * The parents of this process's own chain, the only one a lock proof walks: from `/proc`, or
 * on Windows from one look at the chain (`processAncestors`, which also joins the chain Git
 * Bash cuts below the Claude session). Looked up on the first question.
 */
export function callerParentOf(
  claudeConfigDir: string,
  platform: NodeJS.Platform = process.platform,
  ancestors: typeof processAncestors = processAncestors,
): ParentReader {
  if (platform !== "win32") return procParentOf;
  let chain: Map<number, number> | undefined;
  return (pid) => {
    if (chain === undefined) {
      const up = [process.pid, ...ancestors(process.pid, platform, undefined, { claudeConfigDir })];
      chain = new Map(up.slice(1).map((parent, at) => [up[at] ?? 0, parent]));
    }
    return chain.get(pid) ?? null;
  };
}

function lockFile(worktree: string): string | null {
  const admin = worktreeAdminDir(worktree);
  return admin === null ? null : join(admin, "locked");
}

/** When the lock file of the worktree at `worktree` was written, in ms; null when unreadable. */
export function lockWrittenAt(worktree: string): number | null {
  const file = lockFile(worktree);
  if (file === null) return null;
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Puts `writtenAt` (from `lockWrittenAt`) back as the lock file's time, for a lock written a
 * second time: on Windows that time is what says the lock's pid still has its owner
 * (`lockerIs`). False when it cannot be set.
 */
export function setLockWrittenAt(worktree: string, writtenAt: number): boolean {
  const file = lockFile(worktree);
  if (file === null) return false;
  try {
    utimesSync(file, writtenAt / 1000, writtenAt / 1000);
    return true;
  } catch {
    return false;
  }
}

/**
 * Was the lock written by another system than the Windows that reads it: Claude Code in WSL or
 * a container, on a repo both see? Its pid and its start say nothing about a process here.
 */
export function writtenElsewhere(lock: ClaudeLock, platform: NodeJS.Platform): boolean {
  if (platform !== "win32" || lock.start === null) return false;
  // A creation time Windows wrote counts from 1601, so it is after 1970. `/proc` ticks since a
  // boot, read as one, come out long before that.
  const written = filetimeMs(lock.start);
  return written === null || written < 0;
}

/** A file's time and a process's start come from one clock, read at slightly different grain. */
const CLOCK_SLACK_MS = 2_000;

/**
 * Is the process running at the lock's pid the one that wrote the lock? Null when it cannot
 * be told, as for a lock another system wrote. A lock that records its start is compared with
 * it (`/proc` ticks, or a Windows creation time). Claude Code records none on Windows: there a
 * process that started after the lock file was written only took the pid.
 */
export function lockerIs(
  lock: ClaudeLock,
  startTime: typeof processStartTime,
  writtenAt: () => number | null,
  platform: NodeJS.Platform,
): boolean | null {
  if (writtenElsewhere(lock, platform)) return null;
  const prefix = platform === "win32" ? WINDOWS_START_PREFIX : PROC_START_PREFIX;
  if (lock.start !== null && /^\d+$/.test(lock.start)) {
    const actual = startTime(lock.pid, `${prefix}${lock.start}`);
    return actual === null ? null : actual === `${prefix}${lock.start}`;
  }
  if (platform !== "win32" || lock.start !== null) return null;
  const actual = startTime(lock.pid, prefix);
  const written = writtenAt();
  if (actual === null || !actual.startsWith(prefix) || written === null) return null;
  const started = filetimeMs(actual.slice(prefix.length));
  return started === null ? null : started <= written + CLOCK_SLACK_MS;
}

/**
 * Is the caller's own session the one that holds this lock? Call only where the lock proofs
 * hold, and only for explicit removal.
 */
export function ownsClaudeLock(
  lock: ClaudeLock,
  callerPid: number,
  parent: ParentReader,
  startTime: typeof processStartTime,
  writtenAt: () => number | null = () => null,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (![callerPid, ...ancestorsBy(callerPid, parent)].includes(lock.pid)) return false;
  return lockerIs(lock, startTime, writtenAt, platform) === true;
}

/**
 * Claude Code writes finished at completion and clears it before revival. Only that marker
 * and its worktree path are used; task text and other fields never leave this reader.
 */
export function agentFinished(
  agentId: string,
  worktreePath: string,
  claudeConfigDir?: string,
): boolean {
  if (claudeConfigDir === undefined || !/^[A-Za-z0-9_-]+$/.test(agentId)) return false;
  try {
    const target = realpathSync(worktreePath);
    const projects = join(claudeConfigDir, "projects");
    let found = false;
    for (const project of readdirSync(projects, { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const folder = join(projects, project.name);
      for (const session of readdirSync(folder, { withFileTypes: true })) {
        if (!session.isDirectory()) continue;
        const file = join(folder, session.name, "subagents", `agent-${agentId}.meta.json`);
        let text: string;
        try {
          text = readFileSync(file, "utf8");
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
          return false;
        }
        const parsed: unknown = JSON.parse(text);
        if (
          parsed === null ||
          typeof parsed !== "object" ||
          !("finished" in parsed) ||
          parsed.finished !== true ||
          !("worktreePath" in parsed) ||
          typeof parsed.worktreePath !== "string" ||
          !samePath(realpathSync(parsed.worktreePath), target)
        )
          return false;
        found = true;
      }
    }
    return found;
  } catch {
    // Missing, unreadable, malformed or ambiguous evidence never releases a builder.
    return false;
  }
}
