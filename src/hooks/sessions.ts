/**
 * The Claude sessions running on this machine, from Claude Code's own records:
 * `<config folder>/sessions/<pid>.json`, one per running session, with the folder it works
 * in (`cwd`, which follows it into a worktree), its id and its name (the one ListAgents
 * shows). Not a documented format: `docs/claude-code-contract.md` § Session records.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";
import { readProcStat, type StatReader } from "../jobs/ancestry";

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

type SessionIdentityFacts = { readStat?: StatReader; platform?: NodeJS.Platform };

/** A process's start time from `/proc` on Linux; undefined elsewhere, or when it cannot be read. */
export function processStart(pid: number, facts: SessionIdentityFacts): string | undefined {
  if ((facts.platform ?? process.platform) !== "linux") return undefined;
  const stat = (facts.readStat ?? readProcStat)(pid);
  const end = stat?.lastIndexOf(")") ?? -1;
  const start =
    end < 0
      ? undefined
      : stat
          ?.slice(end + 1)
          .trim()
          .split(/\s+/)[19];
  return start !== undefined && /^\d+$/.test(start) ? start : undefined;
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

type LiveFacts = {
  running?: (pid: number) => boolean;
  readStat?: StatReader;
  platform?: NodeJS.Platform;
};

/**
 * The record of one running session, or null when that pid has none that counts: no file, a
 * process that is gone, a record written before the machine started (its pid may now be another
 * program's), or, on Linux, a proved process-start mismatch. An unproved identity stays live:
 * absence needs proof before adoption or cleanup.
 *
 * Throws when a RUNNING process's record cannot be read: then nobody can say where that
 * session works, and a caller that needs to know must not guess.
 */
export function sessionRecordOf(
  claudeConfigDir: string,
  pid: number,
  facts: LiveFacts = {},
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
  if ((facts.platform ?? process.platform) === "linux" && record.procStart !== undefined) {
    const start = processStart(pid, facts);
    // Only a proved mismatch establishes pid reuse. An unproved identity stays live.
    if (start !== undefined && record.procStart !== start) return null;
  }
  return record;
}

/**
 * The records of the running sessions (`sessionRecordOf`, for each record file). Throws when a
 * running process's record cannot be read.
 */
export function liveSessions(claudeConfigDir: string, facts: LiveFacts = {}): SessionRecord[] {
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
