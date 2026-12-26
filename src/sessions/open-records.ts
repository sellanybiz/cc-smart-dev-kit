/**
 * The record of each Claude session open in a plain terminal (not Herdr):
 * `<stateDir>/open-sessions/<session id>.json`. The `herdr-resume` hook writes it and marks how
 * the session ended; `sessions --open` reads it to know which to bring back, where file times
 * can only guess.
 *
 * A record belongs to one Claude process (its pid and start time). One lock holds the whole
 * folder, since a write also removes the records its process replaced. The lock and the private
 * write are the Herdr resume record's (`herdr/resume.ts`). Light and free of zod: the hook
 * imports it.
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";
import { writePrivate } from "../herdr/brief";
import { RECORD_LOCK_STALE_MS, RECORD_LOCK_WAIT_MS } from "../herdr/resume";
import { stringField } from "../hooks/io";
import { isRunning, processStart } from "../hooks/sessions";
import { withLock } from "../setup/lock";
import { isSessionId } from "./saved-sessions";

/** How a session ended. */
export interface OpenEnd {
  at: number;
  /** Claude Code's SessionEnd reason, or `gone` for a process that ended without one. */
  reason: string;
  /**
   * Whether Windows was shutting down or signing out. Null when nothing answered: a system with
   * no such question, a Windows end that was cut off before the answer, or a `gone` end. A later
   * sweep that finds the PC still on answers false (on Linux and macOS for a `gone` end only).
   */
  shutdown: boolean | null;
}

/**
 * One plain session's record. Similar to `src/herdr/resume.ts:ResumeRecord`; not shared yet: the
 * lock and the private write are one already, and each reader checks its own fields
 * (code-structure § 5).
 */
export interface OpenRecord {
  sessionId: string;
  /** The Claude process that holds the session. */
  pid: number;
  /** Its start time (`processStart`); null where none can be read. */
  procStart: string | null;
  /** When the hook last wrote the record, in milliseconds. */
  at: number;
  cwd: string;
  /** The project's main checkout; null outside git. */
  mainCheckout: string | null;
  name: string;
  /** As in the Herdr resume record (`ResumeRecord`): the permission mode last seen. */
  mode: string | null;
  model: string | null;
  finished: boolean;
  /** A turn of the session runs: a prompt started it and no Stop has ended it. */
  turn: boolean;
  /**
   * The session was used: it had a prompt, or it is a resumed conversation. Kept after that. One
   * that was never used has no conversation to bring back.
   */
  used: boolean;
  agents: string[];
  tasks: number;
  /** `ANTHROPIC_BASE_URL` as the session had it (`keptBaseUrl`): what tells its launch route. */
  baseUrl: string | null;
  /** Null while the session is open, and after an end nothing saw. */
  end: OpenEnd | null;
}

/** What is asked of the machine to judge whether a record's process still runs. */
export type OpenProcessFacts = NonNullable<Parameters<typeof processStart>[1]> & {
  platform: NodeJS.Platform;
  running?: (pid: number) => boolean;
  uptimeSeconds?: number;
};

/**
 * A `gone` end counts as closed only when a sweep this much later finds the PC still on: a
 * process killed by a shutdown is gone before the shutdown is over.
 */
const GONE_CONFIRM_MS = 60_000;

/** A record whose process is gone is dropped this long after its end, or its last write. */
const OPEN_RECORD_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** Kept in place of a base URL that must not be written down: its route cannot be rebuilt. */
const UNKEPT_BASE_URL = "not kept";

/**
 * The base URL a record may keep. One that names a login or carries a query is never written
 * down: it may hold a secret.
 */
export function keptBaseUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const { username, password, search, hash } = new URL(url);
    return username || password || search || hash ? UNKEPT_BASE_URL : url;
  } catch {
    return UNKEPT_BASE_URL;
  }
}

function recordsFolder(stateDir: string): string {
  return join(stateDir, "open-sessions");
}

/** The file of one session's record, or null for a text that is no session id. */
export function openRecordPath(stateDir: string, sessionId: string): string | null {
  return isSessionId(sessionId) ? join(recordsFolder(stateDir), `${sessionId}.json`) : null;
}

function openEndOf(value: unknown): OpenEnd | null {
  if (typeof value !== "object" || value === null) return null;
  const { at, reason, shutdown } = value as Record<string, unknown>;
  const why = stringField(reason);
  if (typeof at !== "number" || why === null) return null;
  if (shutdown !== null && typeof shutdown !== "boolean") return null;
  return { at, reason: why, shutdown };
}

function isText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function openRecordOf(text: string): OpenRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const fields = parsed as Record<string, unknown>;
  const { sessionId, pid, procStart, at, cwd, mainCheckout, name, mode, model } = fields;
  const { finished, turn, agents, tasks, baseUrl } = fields;
  // A record an older build wrote has no `used`: a finished or a running turn says it was.
  const used = fields.used ?? (finished === true || turn === true);
  const end = fields.end === null ? null : openEndOf(fields.end);
  if (
    typeof sessionId !== "string" ||
    !isSessionId(sessionId) ||
    typeof pid !== "number" ||
    !isText(procStart) ||
    typeof at !== "number" ||
    typeof cwd !== "string" ||
    !isText(mainCheckout) ||
    typeof name !== "string" ||
    !isText(mode) ||
    !isText(model) ||
    typeof finished !== "boolean" ||
    typeof turn !== "boolean" ||
    typeof used !== "boolean" ||
    !Array.isArray(agents) ||
    !agents.every((one) => typeof one === "string") ||
    typeof tasks !== "number" ||
    !isText(baseUrl) ||
    (fields.end !== null && end === null)
  )
    return null;
  return {
    sessionId,
    pid,
    procStart,
    at,
    cwd,
    mainCheckout,
    name,
    mode,
    model,
    finished,
    turn,
    used,
    agents,
    tasks,
    baseUrl,
    end,
  };
}

/** One record file: the record, `damaged` for a file that is none, or null for no file. */
function readRecordFile(file: string): OpenRecord | "damaged" | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "damaged";
  }
  return openRecordOf(text) ?? "damaged";
}

/** The record of one session, or null when there is none or the file is damaged. */
export function readOpenRecord(stateDir: string, sessionId: string): OpenRecord | null {
  const file = openRecordPath(stateDir, sessionId);
  const read = file === null ? null : readRecordFile(file);
  return read === "damaged" ? null : read;
}

/** Every record, and the files that are damaged, so a command can name them. */
export function listOpenRecords(stateDir: string): { records: OpenRecord[]; damaged: string[] } {
  const records: OpenRecord[] = [];
  const damaged: string[] = [];
  let names: string[];
  try {
    names = readdirSync(recordsFolder(stateDir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { records, damaged }; // no folder: no record was ever written
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = join(recordsFolder(stateDir), name);
    const read = readRecordFile(file);
    if (read === "damaged") damaged.push(file);
    else if (read !== null) records.push(read);
  }
  return { records, damaged };
}

/** Runs `change` with the folder held. Throws `LockBusyError` after `waitMs`. */
export async function withOpenRecords<T>(
  stateDir: string,
  change: () => T | Promise<T>,
  waitMs: number = RECORD_LOCK_WAIT_MS,
): Promise<T> {
  return await withLock(join(stateDir, "open-sessions.lock"), change, {
    waitMs,
    fallbackStaleMs: RECORD_LOCK_STALE_MS,
  });
}

/** Writes a record. Call it inside `withOpenRecords`. */
export async function writeOpenRecord(stateDir: string, record: OpenRecord): Promise<void> {
  const file = openRecordPath(stateDir, record.sessionId);
  if (file === null) return;
  await writePrivate(file, `${JSON.stringify(record)}\n`);
}

/** Removes a session's record. Call it inside `withOpenRecords`. */
export function removeOpenRecord(stateDir: string, sessionId: string): void {
  const file = openRecordPath(stateDir, sessionId);
  if (file !== null) rmSync(file, { force: true });
}

/**
 * Whether the record's process is gone: no process has its pid, or the one that has it started
 * at another time. A start time that cannot be read is unknown, never gone.
 */
export function openProcessGone(record: OpenRecord, facts: OpenProcessFacts): boolean {
  if (!(facts.running ?? isRunning)(record.pid)) return true;
  if (record.procStart === null) return false;
  const start = processStart(record.pid, facts);
  return start !== undefined && start !== record.procStart;
}

/**
 * Whether a record is of this same Claude process, so a new session of it replaces the record.
 * With no start time to compare, a record from before `bootedAt` may hold a reused pid.
 */
export function sameProcess(
  record: OpenRecord,
  pid: number,
  procStart: string | null,
  bootedAt: number,
): boolean {
  return (
    record.pid === pid &&
    record.procStart === procStart &&
    (procStart !== null || record.at >= bootedAt)
  );
}

/** Whether a record is too old to matter. Ask it only of a record whose process is gone. */
export function openRecordExpired(record: OpenRecord, now: number): boolean {
  return now - (record.end?.at ?? record.at) > OPEN_RECORD_MAX_AGE_MS;
}

/**
 * What a record says of a session whose process is gone: bring it `back`, leave it `closed`, or
 * nothing, so that the caller's own `guess` decides.
 */
export function returnOf(
  record: OpenRecord,
  platform: NodeJS.Platform,
): "back" | "closed" | "guess" {
  if (record.end === null || record.end.shutdown === true) return "back";
  if (record.end.shutdown === false) return "closed";
  // No answer yet: on Windows a shutdown may have cut the question off, and no later sweep has
  // found the PC still on, so the session comes back. Elsewhere nothing asks, and the files decide.
  return platform === "win32" ? "back" : "guess";
}

/** Milliseconds from 1601, where a Windows FILETIME starts, to 1970. */
const FILETIME_EPOCH_MS = 11_644_473_600_000;

function filetimeMs(filetime: string): number | null {
  return /^\d+$/.test(filetime) ? Number(BigInt(filetime) / 10_000n) - FILETIME_EPOCH_MS : null;
}

/** What a sweep knows: the time, and the session whose hook runs it. */
export interface SweepFacts extends OpenProcessFacts {
  now: number;
  ownPid: number | null;
}

/**
 * The time since which this PC has stayed on with the person signed in, or null when nothing
 * proves one. On Windows, Fast Startup keeps the uptime across a shutdown, so only a process
 * that still runs proves it: the calling session's own, or another record's.
 */
function stayedOnSince(records: readonly OpenRecord[], facts: SweepFacts): number | null {
  if (facts.platform !== "win32") return facts.now - (facts.uptimeSeconds ?? uptime()) * 1000;
  const own = facts.ownPid === null ? undefined : processStart(facts.ownPid, facts);
  const others = records.flatMap((record) =>
    record.procStart !== null && processStart(record.pid, facts) === record.procStart
      ? [record.procStart]
      : [],
  );
  const starts = [...(own === undefined ? [] : [own]), ...others].flatMap(
    (start) => filetimeMs(start) ?? [],
  );
  return starts.length === 0 ? null : Math.min(...starts);
}

interface SweepChange {
  sessionId: string;
  /** The record to write, or null to remove the file. */
  next: OpenRecord | null;
}

function sweepChanges(records: readonly OpenRecord[], facts: SweepFacts): SweepChange[] {
  const gone = records.filter((record) => openProcessGone(record, facts));
  if (gone.length === 0) return [];
  const since = stayedOnSince(records, facts);
  return gone.flatMap((record): SweepChange[] => {
    const { sessionId } = record;
    if (openRecordExpired(record, facts.now)) return [{ sessionId, next: null }];
    // Written after `since`, so its process ran while the PC stayed on. An older record may be
    // a restart's, and keeps what it has.
    if (since === null || record.at <= since) return [];
    const { end } = record;
    if (end === null) {
      const seen = { at: facts.now, reason: "gone", shutdown: null };
      return [{ sessionId, next: { ...record, end: seen } }];
    }
    // Only Windows asks at a SessionEnd, so only there is its missing answer one that was cut off.
    const unanswered = facts.platform === "win32" || end.reason === "gone";
    if (!unanswered || end.shutdown !== null || facts.now - end.at < GONE_CONFIRM_MS) return [];
    return [{ sessionId, next: { ...record, end: { ...end, shutdown: false } } }];
  });
}

/**
 * Gives an end to each record whose process died while the PC stayed on (a closed window, a
 * kill: the person's to reopen, not a restart's), in two sightings: the first marks it `gone`,
 * with no answer about a shutdown, and one `GONE_CONFIRM_MS` later closes it. On Windows the same
 * second sighting closes a SessionEnd's end whose shutdown answer never came (the hook was cut
 * off). Drops the expired ones. Takes the lock only when there is something to change.
 */
export async function sweepOpenRecords(
  stateDir: string,
  facts: SweepFacts,
  waitMs: number,
): Promise<void> {
  const changes = () => sweepChanges(listOpenRecords(stateDir).records, facts);
  if (changes().length === 0) return;
  await withOpenRecords(
    stateDir,
    async () => {
      for (const { sessionId, next } of changes()) {
        if (next === null) removeOpenRecord(stateDir, sessionId);
        else await writeOpenRecord(stateDir, next);
      }
    },
    waitMs,
  );
}
