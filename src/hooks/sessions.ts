/**
 * The Claude sessions running on this machine, from Claude Code's own records:
 * `<config folder>/sessions/<pid>.json`, one per running session, with the folder it works
 * in (`cwd`, which follows it into a worktree), its id and its name (the one ListAgents
 * shows). Not a documented format: `docs/claude-code-contract.md` § Session records.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";
import type { StatReader } from "../jobs/ancestry";
import { readProcFile, startTimeFromStat } from "../machine/proc";
import { refusedProgram, startTicks } from "../machine/windows-process";
import { programName } from "../shell/program-name";

export interface SessionRecord {
  pid: number;
  sessionId: string;
  cwd: string;
  name: string;
  /** `interactive` for a session a person sees, as Claude Code writes it; absent when it says none. */
  kind?: string;
  procStart?: string;
}

/** One record file's text, or null when it is not a record. */
export function parseSessionRecord(json: string): SessionRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { cwd, name, pid, sessionId, kind, procStart } = value as Record<string, unknown>;
  if (typeof cwd !== "string" || typeof pid !== "number" || typeof sessionId !== "string") {
    return null;
  }
  return {
    pid,
    sessionId,
    cwd,
    name: typeof name === "string" ? name : sessionId.slice(0, 8),
    ...(typeof kind === "string" ? { kind } : {}),
    ...(typeof procStart === "string" ? { procStart } : {}),
  };
}

type SessionIdentityFacts = {
  readStat?: StatReader;
  platform?: NodeJS.Platform;
  /** Windows: a process's creation time (`startTicks`); tests fake it. */
  startTicks?: (pid: number) => string | null;
};

/**
 * A process's start time as Claude Code writes `procStart`: clock ticks from `/proc` on Linux,
 * a bare FILETIME on Windows. Undefined on macOS, or when it cannot be read: that is "unknown",
 * never "gone". Windows has no PowerShell fallback here: hooks ask this at every prompt.
 */
export function processStart(pid: number, facts: SessionIdentityFacts): string | undefined {
  const platform = facts.platform ?? process.platform;
  if (platform === "win32") return (facts.startTicks ?? startTicks)(pid) ?? undefined;
  if (platform !== "linux") return undefined;
  const stat = facts.readStat === undefined ? readProcFile(pid, "stat") : facts.readStat(pid);
  return (stat === null ? null : startTimeFromStat(stat)) ?? undefined;
}

/** A live record is identified only when its saved start matches the running process. */
export function sessionIdentityProved(
  record: SessionRecord,
  facts: SessionIdentityFacts = {},
): boolean {
  return record.procStart !== undefined && processStart(record.pid, facts) === record.procStart;
}

/** Whether a process with this pid runs, ours or another user's. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // It exists, and belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export type ProcessFacts = SessionIdentityFacts & {
  running?: (pid: number) => boolean;
  /** Windows: the program of a process Windows will not open (`refusedProgram`); tests fake it. */
  refusedProgram?: (pid: number) => string | null;
  uptimeSeconds?: number;
};

/** The programs a Claude session runs as on Windows: its own, or npm's through node or bun. */
const CLAUDE_PROGRAMS = new Set(["claude", "node", "bun"]);

/** A start time on Windows: a FILETIME, 100 ns ticks since 1601, as decimal text. */
const FILETIME_TEXT = /^\d{17,19}$/;

/**
 * Whether a recorded start and the one read now prove two processes. On Windows only two
 * FILETIMEs compare: `procStart` in another form, as a later Claude Code might write it, proves
 * nothing, and reading it as a mismatch would end every running session.
 */
function startsDiffer(recorded: string, actual: string, platform: NodeJS.Platform): boolean {
  if (platform === "win32" && !(FILETIME_TEXT.test(recorded) && FILETIME_TEXT.test(actual))) {
    return false;
  }
  return recorded !== actual;
}

/**
 * Whether the process a holder names is proved gone: the one rule for a task claim, a running
 * session's record and an open-session record. No process has its pid, or the one that has it
 * started at another time. When that start cannot be read, Linux and macOS say nothing. Windows:
 * - The holder was written (`at`) before this boot: gone, whatever has its pid now.
 * - It will not open the process, and the holder recorded a start: gone, unless the program is one
 *   that can be Claude. A system program that took the pid is the usual case.
 * Anything else is unknown, never gone: a wrong "gone" opens a second copy of a running session.
 */
export function processGone(
  holder: { pid: number; procStart: string | null; at?: number },
  facts: ProcessFacts = {},
): boolean {
  if (!(facts.running ?? isRunning)(holder.pid)) return true;
  const platform = facts.platform ?? process.platform;
  const start = processStart(holder.pid, facts);
  if (start !== undefined) {
    return holder.procStart !== null && startsDiffer(holder.procStart, start, platform);
  }
  if (platform !== "win32") return false;
  const bootedAt = Date.now() - (facts.uptimeSeconds ?? uptime()) * 1000;
  if (holder.at !== undefined && holder.at < bootedAt) return true;
  const program = (facts.refusedProgram ?? refusedProgram)(holder.pid);
  return (
    program !== null && holder.procStart !== null && !CLAUDE_PROGRAMS.has(programName(program))
  );
}

/**
 * The record of one running session, or null when that pid has none that counts: no file, a
 * process that is gone, a record written before the machine started (its pid may now be another
 * program's), or a process that is not the one the record names (`processGone`). An unproved
 * identity stays live: absence needs proof before adoption or cleanup.
 *
 * Throws when a RUNNING process's record cannot be read: then nobody can say where that
 * session works, and a caller that needs to know must not guess.
 */
export function sessionRecordOf(
  claudeConfigDir: string,
  pid: number,
  facts: ProcessFacts = {},
): SessionRecord | null {
  if (!(facts.running ?? isRunning)(pid)) return null;
  const dir = join(claudeConfigDir, "sessions");
  const file = join(dir, `${pid}.json`);
  const bootedAt = Date.now() - uptime() * 1000;
  let text: string;
  try {
    if (statSync(file).mtimeMs < bootedAt) return null;
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`the record of running session ${pid} cannot be read; retry`);
  }
  const record = parseSessionRecord(text);
  if (record === null) {
    throw new Error(
      `the record of running session ${pid} in ${dir} cannot be read, so it is unknown where it works`,
    );
  }
  if (record.procStart !== undefined && processGone({ pid, procStart: record.procStart }, facts)) {
    return null;
  }
  return record;
}

/**
 * The records of the running sessions (`sessionRecordOf`, for each record file). Throws when a
 * running process's record cannot be read.
 */
export function liveSessions(claudeConfigDir: string, facts: ProcessFacts = {}): SessionRecord[] {
  const dir = join(claudeConfigDir, "sessions");
  if (!existsSync(dir)) return [];
  const live: SessionRecord[] = [];
  for (const file of readdirSync(dir)) {
    const pid = Number(file.replace(/\.json$/, ""));
    if (!file.endsWith(".json") || !Number.isInteger(pid)) continue;
    const record = sessionRecordOf(claudeConfigDir, pid, facts);
    if (record !== null) live.push(record);
  }
  return live;
}
