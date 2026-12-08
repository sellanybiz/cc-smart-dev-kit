/**
 * The one home of the resume contract: how a Claude session in a Herdr terminal tells the core
 * to bring it back (`claude --resume <id>`, hc's OSC 7577 report), the command that does it, the
 * child's launch facts, and the record that lets `herdr` find the session after a restart.
 * Pure and free of zod: the `herdr-resume` hook imports it, so it must stay light.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isOlder } from "../build-info/semver";
import { messageOf } from "../error-message";
import { stringField } from "../hooks/io";
import { LockBusyError, withLock } from "../setup/lock";
import { writePrivate } from "./brief";

/** The first hc core that resumes a program from an OSC 7577 report. `hc.ts` re-exports it. */
export const RESUME_HC_VERSION = "0.1.23";

/** Whether `version` is a plain `x.y.z` that is `minimum` or newer: the one version gate for hc. */
export function hcVersionAtLeast(version: string, minimum: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(version) && !isOlder(version, minimum);
}

/** Resume needs hc's report, which Windows has no pty for, and a core at `RESUME_HC_VERSION` or newer. */
export function resumeSupported(platform: NodeJS.Platform, coreVersion: string): boolean {
  return platform !== "win32" && hcVersionAtLeast(coreVersion, RESUME_HC_VERSION);
}

/** What hc reads: at most this many bytes of one report, and this many argv elements. */
const MAX_FRAME_BYTES = 8192;
const MAX_ARGV = 64;
/** C0, DEL and C1: hc refuses a decoded value that holds one. */
const CONTROL_CHARACTER = /\p{Cc}/u;

function base64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

export interface Osc7577Report {
  pid: number;
  /** Unix seconds: hc refuses a report more than 60 s off its own clock. */
  time: number;
  argv: readonly string[];
  /** The folder to resume in; the spec leaves it out when the program has no need of one. */
  cwd?: string;
  /** The terminal's `OSC7577_TOKEN`: hashed here, never written anywhere. */
  token: string;
}

/**
 * The report hc wants, as the exact bytes to write to the pty: `ESC ] 7577 ; <body> ESC \`, the
 * body's `mac` the SHA-256 of the rest of the body, a colon and the token (OSC 7577 spec). Null
 * when hc would refuse it: no argv, more than 64 elements, a value with a control character, a
 * `cwd` that is not absolute, or a frame past 8192 bytes.
 */
export function osc7577Report(report: Osc7577Report): string | null {
  const { argv, cwd } = report;
  if (argv.length === 0 || argv.length > MAX_ARGV) return null;
  if (cwd !== undefined && !isAbsolute(cwd)) return null;
  if ([...argv, cwd ?? ""].some((value) => CONTROL_CHARACTER.test(value))) return null;
  const argvField = `argv=${argv.map(base64).join(",")}`;
  const cwdField = cwd === undefined ? "" : `:cwd=${base64(cwd)}`;
  const body = `pid=${String(report.pid)}:time=${String(report.time)}:${argvField}${cwdField}`;
  const mac = createHash("sha256").update(`${body}:${report.token}`).digest("hex");
  const frame = `\x1b]7577;${body}:mac=${mac}\x1b\\`;
  return Buffer.byteLength(frame) > MAX_FRAME_BYTES ? null : frame;
}

/** The variable that carries a kit child's launch facts to the hook (`HerdrChildLaunch`, as JSON). */
export const KIT_HERDR_CHILD = "KIT_HERDR_CHILD";

/**
 * What a child's resume command needs that `claude --resume` does not restore: the folder it was
 * given with `--add-dir`, the launch model and effort (a child killed before its first reply has
 * no recorded model), and its worktree, which the report names as the folder to resume in.
 * Its terminal name and kit labels (`KIT_LABELS`: lead, plan, task) ride along, so the hook writes
 * them into the record at the first report: a record the first `herdr list` has not filled in yet
 * still says what the terminal was called and whose child it is. The permission mode is left out:
 * Claude restores it. The whole value is one argv element of the report, which hc caps at
 * `MAX_FRAME_BYTES` for the frame: the name adds a few dozen bytes.
 */
export interface HerdrChildLaunch {
  v: 1;
  addDir: string;
  model: string;
  effort: string;
  worktree?: string;
  name?: string;
  labels?: Record<string, string>;
}

export function encodeChildLaunch(child: HerdrChildLaunch): string {
  return JSON.stringify(child);
}

/** The `env` word that hands a child's launch facts to the hook: the one place it is built. */
export function childLaunchEnv(child: HerdrChildLaunch): string {
  return `${KIT_HERDR_CHILD}=${encodeChildLaunch(child)}`;
}

function childLaunchOf(value: unknown): HerdrChildLaunch | null {
  if (typeof value !== "object" || value === null) return null;
  const fields = value as Record<string, unknown>;
  const addDir = stringField(fields.addDir);
  const model = stringField(fields.model);
  const effort = stringField(fields.effort);
  if (fields.v !== 1 || addDir === null || model === null || effort === null) return null;
  const worktree = fields.worktree === undefined ? undefined : stringField(fields.worktree);
  const name = fields.name === undefined ? undefined : stringField(fields.name);
  const { labels } = fields;
  if (worktree === null || name === null || (labels !== undefined && !isTextMap(labels)))
    return null;
  return {
    v: 1,
    addDir,
    model,
    effort,
    ...(worktree === undefined ? {} : { worktree }),
    ...(name === undefined ? {} : { name }),
    ...(labels === undefined ? {} : { labels }),
  };
}

/** A child's launch facts from `KIT_HERDR_CHILD`, or null for a missing or malformed value. */
export function parseChildLaunch(value: string | undefined): HerdrChildLaunch | null {
  if (value === undefined) return null;
  try {
    return childLaunchOf(JSON.parse(value));
  } catch {
    return null; // not JSON: no kit child launched this session
  }
}

/** Claude Code's own variables: a cut-off turn continues, and this is the message it sends. */
export const RESUME_TURN_ENV = "CLAUDE_CODE_RESUME_INTERRUPTED_TURN";
export const RESUME_PROMPT_ENV = "CLAUDE_CODE_RESUME_PROMPT";

/** What a session cut off mid-turn is told when Claude Code continues it. One line. */
export const RESUME_NOTE =
  "Continue from where you left off. This session was resumed after a restart or power cut: commands and agents it had running stopped; check their state and start again what is still needed.";

/** The one turn a session takes when its background agents were running at the cut. One line. */
export const BACKGROUND_NOTE =
  "This session was resumed after a restart or power cut while its background agents were running; they stopped. Check what they finished (git, your tasks) and start again what is still needed. If nothing was left, say so in one line and wait.";

/** The flags every kit child's `claude` gets, at a first start and at a resume: the one builder. */
export function childClaudeFlags(child: HerdrChildLaunch): string[] {
  return ["--add-dir", child.addDir, "--model", child.model, "--effort", child.effort];
}

/**
 * The command hc runs to bring a session back: bare names only (`env`, `claude`), so a plugin
 * update never breaks a saved command. A kit child also carries its launch facts and flags.
 * Without background agents a session cut off mid-turn continues with `RESUME_NOTE` and an idle
 * one comes back idle; with them it takes one turn on `BACKGROUND_NOTE`, since a finished turn
 * with agents running would not continue by itself. A lead's start that continues the plan's
 * conversation gives `restart` instead: this call's permission mode, and its own first message
 * (the lead's current brief) in place of both notes.
 */
export function resumeArgv(
  sessionId: string,
  child: HerdrChildLaunch | null,
  background: boolean,
  restart?: { permissionMode: string; prompt: string },
): string[] {
  const noted = !background && restart === undefined;
  return [
    "env",
    ...(child ? [childLaunchEnv(child)] : []),
    ...(noted ? [`${RESUME_TURN_ENV}=1`, `${RESUME_PROMPT_ENV}=${RESUME_NOTE}`] : []),
    "claude",
    "--resume",
    sessionId,
    ...(child ? childClaudeFlags(child) : []),
    ...(restart
      ? ["--permission-mode", restart.permissionMode, restart.prompt]
      : background
        ? [BACKGROUND_NOTE]
        : []),
  ];
}

/**
 * One terminal's record: what `herdr` needs to resume its session when hc no longer shows it.
 * Similar to `src/herdr/launch-record.ts:LaunchRecord`; not shared yet: both are a private,
 * hashed-key JSON file under `<stateDir>/herdr/`, but this one is changed under a lock by two
 * writers and that one is written once (code-structure § 5).
 */
export interface ResumeRecord {
  sessionId: string;
  /** The folder the report names: a kit child's worktree root, else the session's folder. */
  cwd: string;
  /** When the hook last wrote it, in milliseconds. */
  at: number;
  /** The Claude process the report was made for. */
  pid: number;
  /** `HC_TERMINAL_SOCKET`: the core that holds the terminal, so a reader outside Herdr asks the right one. */
  socket: string;
  address: string;
  name: string | null;
  labels: Record<string, string>;
  child: HerdrChildLaunch | null;
  /** The ids of the session's running subagents. */
  agents: string[];
  /**
   * The command hc was last told for this session: `plain` (no agents running), `background`, or
   * null when nothing was sent or the last send failed. The next event sends again whenever the
   * command it wants differs, so a lost report heals at the next event.
   */
  reported: ReportedCommand | null;
}

export type ReportedCommand = "plain" | "background";

/** A record older than this, whose terminal its core no longer lists, is pruned. */
export const RESUME_RECORD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const RECORD_SUFFIX = ".json";

/** A short hash of a core's socket path: records of two cores on one machine never mix. */
export function coreKey(socket: string): string {
  return createHash("sha256").update(socket).digest("hex").slice(0, 16);
}

function resumeRecordsFolder(stateDir: string): string {
  return join(stateDir, "herdr", "resume");
}

/** The file of one terminal's record, or null for an address on another core (it holds a `/`). */
export function resumeRecordPath(stateDir: string, socket: string, address: string): string | null {
  if (address.includes("/")) return null;
  return join(resumeRecordsFolder(stateDir), `${coreKey(socket)}-${address}${RECORD_SUFFIX}`);
}

function isTextMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((one) => typeof one === "string")
  );
}

function resumeRecordOf(text: string): ResumeRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null; // a half-written or foreign file is no record
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const fields = parsed as Record<string, unknown>;
  const sessionId = stringField(fields.sessionId);
  const cwd = stringField(fields.cwd);
  const socket = stringField(fields.socket);
  const address = stringField(fields.address);
  const { at, pid, name, labels, child, agents, reported } = fields;
  const launch = child === null ? null : childLaunchOf(child);
  if (
    sessionId === null ||
    cwd === null ||
    typeof at !== "number" ||
    typeof pid !== "number" ||
    socket === null ||
    address === null ||
    (name !== null && typeof name !== "string") ||
    !isTextMap(labels) ||
    (child !== null && launch === null) ||
    !Array.isArray(agents) ||
    !agents.every((one) => typeof one === "string") ||
    (reported !== null && reported !== "plain" && reported !== "background")
  )
    return null;
  return {
    sessionId,
    cwd,
    at,
    pid,
    socket,
    address,
    name,
    labels,
    child: launch,
    agents,
    reported,
  };
}

function recordFileOf(stateDir: string, socket: string, address: string): string {
  const file = resumeRecordPath(stateDir, socket, address);
  if (file === null)
    throw new Error(`The address ${address} is on another core: no resume record is kept.`);
  return file;
}

async function writeRecordFile(file: string, record: ResumeRecord): Promise<void> {
  await writePrivate(file, `${JSON.stringify(record)}\n`);
}

/**
 * How long a record's lock may be held before it is judged gone when its holder cannot be judged
 * by its process (`setup/lock.ts`). A hold is a read, a write and one `write()` to a terminal:
 * milliseconds.
 */
export const RECORD_LOCK_STALE_MS = 30_000;
/** How long a command waits for another run's hold on a record (`updateResumeRecord`). */
export const RECORD_LOCK_WAIT_MS = 5_000;

/**
 * The folder that holds one record's lock: beside the file, never named like a record. It is per
 * record, so the hooks of different terminals never wait for each other. Only
 * `pruneResumeRecords` removes it (a run that waits makes the folder once, before it waits, and
 * fails if it is gone when the lock is freed).
 */
export function resumeLockFolder(stateDir: string, socket: string, address: string): string {
  return join(resumeRecordsFolder(stateDir), `${coreKey(socket)}-${address}.lock`);
}

/** What a change to a record decides: the record to write, and what to do once it is written. */
export interface RecordChange<T> {
  /** The record to keep; null leaves the file as it is. */
  record: ResumeRecord | null;
  /**
   * Runs while the lock is still held, after the write: the hook's report. Its `answer` is
   * returned; its `update` is the record to write once more, for what the run found out (the
   * report went out, or did not).
   */
  afterWrite?: () => { answer: T; update?: ResumeRecord };
}

/**
 * What `afterWrite` found out could not be written to the record: the work after the first write
 * (the hook's report) happened, and the record does not say so.
 */
export class RecordNoteError extends Error {
  override name = "RecordNoteError";
}

/**
 * Reads one terminal's record, lets `change` decide, writes what it returns and runs its
 * `afterWrite`, all under a lock on that record. The hooks of one session run in parallel
 * and the commands run beside them, so a read, change and write without it loses a change: with
 * it they go one after the other, and the last report matches the last record. Waits at most
 * `options.waitMs` and then throws `LockBusyError`; a lock whose holder died is taken over. When
 * the second write fails, it throws `RecordNoteError`: the first write and `afterWrite` happened.
 */
export async function updateResumeRecord<T>(
  stateDir: string,
  socket: string,
  address: string,
  change: (current: ResumeRecord | null) => RecordChange<T>,
  options: { waitMs?: number } = {},
): Promise<T | null> {
  const file = recordFileOf(stateDir, socket, address);
  mkdirSync(resumeRecordsFolder(stateDir), { recursive: true, mode: 0o700 });
  return await withLock(
    resumeLockFolder(stateDir, socket, address),
    async () => {
      const { record, afterWrite } = change(readRecordFile(file));
      if (record !== null) await writeRecordFile(file, record);
      const after = afterWrite?.();
      if (after?.update) {
        try {
          await writeRecordFile(file, after.update);
        } catch (error) {
          throw new RecordNoteError(messageOf(error), { cause: error });
        }
      }
      return after?.answer ?? null;
    },
    { waitMs: options.waitMs ?? RECORD_LOCK_WAIT_MS, fallbackStaleMs: RECORD_LOCK_STALE_MS },
  );
}

function readRecordFile(file: string): ResumeRecord | null {
  try {
    return resumeRecordOf(readFileSync(file, "utf8"));
  } catch {
    return null; // no file: nothing was recorded
  }
}

/** The record of one terminal, or null when there is none or the file is not a record. */
export function readResumeRecord(
  stateDir: string,
  socket: string,
  address: string,
): ResumeRecord | null {
  const file = resumeRecordPath(stateDir, socket, address);
  return file === null ? null : readRecordFile(file);
}

function recordFiles(stateDir: string): string[] {
  const folder = resumeRecordsFolder(stateDir);
  try {
    return readdirSync(folder)
      .filter((name) => name.endsWith(RECORD_SUFFIX))
      .map((name) => join(folder, name));
  } catch {
    return []; // no folder: no record was ever written
  }
}

/** Every record on the machine, whatever core it belongs to. */
export function listResumeRecords(stateDir: string): ResumeRecord[] {
  return recordFiles(stateDir).flatMap((file) => readRecordFile(file) ?? []);
}

/**
 * The newest record of this core's terminal called `name`, for a terminal the core no longer
 * lists: the person gives its name, and a record is kept by address.
 */
export function readResumeRecordNamed(
  stateDir: string,
  socket: string,
  name: string,
): ResumeRecord | null {
  const key = coreKey(socket);
  const named = listResumeRecords(stateDir).filter(
    (record) => record.name === name && coreKey(record.socket) === key,
  );
  return named.sort((a, b) => b.at - a.at)[0] ?? null;
}

/**
 * Removes one terminal's record, under its lock: a hook that is writing it finishes first. The
 * lock's folder stays: a hook of a dying Claude may still be queued for it.
 */
export async function removeResumeRecord(
  stateDir: string,
  socket: string,
  address: string,
): Promise<void> {
  const file = resumeRecordPath(stateDir, socket, address);
  if (file === null) return;
  mkdirSync(resumeRecordsFolder(stateDir), { recursive: true, mode: 0o700 });
  await withLock(resumeLockFolder(stateDir, socket, address), () => rmSync(file, { force: true }), {
    waitMs: RECORD_LOCK_WAIT_MS,
    fallbackStaleMs: RECORD_LOCK_STALE_MS,
  });
}

function removeLockFolder(folder: string): void {
  try {
    rmdirSync(folder);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY") throw error; // none made, or a run holds it
  }
}

/**
 * Removes the lock folders of this core that have no record and whose terminal the core does not
 * list: what a `herdr stop` or a relaunch leaves, since they keep the folder. A folder with a lock
 * held in it is not empty, and stays.
 */
function removeOrphanLockFolders(
  stateDir: string,
  socket: string,
  listed: ReadonlySet<string>,
): void {
  const folder = resumeRecordsFolder(stateDir);
  const prefix = `${coreKey(socket)}-`;
  const suffix = ".lock";
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return; // no folder: nothing was ever kept
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
    const address = name.slice(prefix.length, name.length - suffix.length);
    if (listed.has(address) || existsSync(join(folder, `${prefix}${address}${RECORD_SUFFIX}`)))
      continue;
    removeLockFolder(join(folder, name));
  }
}

/**
 * Removes the records of this core's terminals that the core no longer lists (`listed`: their
 * addresses) and that are older than `maxAgeMs`. Another core's records and a file that is not a
 * record stay. A prune that finds a record's lock kept stops removing records there (waiting for
 * each would cost the lock's whole wait apiece), and the next one takes the rest.
 *
 * It then removes the lock folders of this core that have no record and whose terminal is not
 * listed (the ones just emptied, and those a stop or a relaunch left). A terminal the core no
 * longer lists runs no Claude, so no new hook needs the lock. A hook that was already waiting
 * when the terminal ended may fail on the missing folder: one stderr line and no report, for a
 * terminal that is gone.
 */
export async function pruneResumeRecords(
  stateDir: string,
  socket: string,
  listed: ReadonlySet<string>,
  now: number,
  maxAgeMs: number,
): Promise<void> {
  const key = coreKey(socket);
  for (const record of listResumeRecords(stateDir)) {
    if (coreKey(record.socket) !== key || listed.has(record.address)) continue;
    if (now - record.at <= maxAgeMs) continue;
    try {
      await removeResumeRecord(stateDir, record.socket, record.address);
    } catch (error) {
      if (error instanceof LockBusyError) break;
      throw error;
    }
  }
  removeOrphanLockFolders(stateDir, socket, listed);
}
