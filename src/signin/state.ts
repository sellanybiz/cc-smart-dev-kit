/**
 * What `signin` keeps in the kit's state folder, `<stateDir>/signin/`: the answer to setup's
 * question, the task's definition, the pass-over mark, the cut-off turns it continued, the last
 * run's lines and one log. The kit's own files, not the person's: written whole, no backup.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite } from "../setup/write";

/** The log is cut back to this half once it grows past it twice. */
const LOG_KEPT = 64 * 1024;

export function signinFiles(stateDir: string) {
  const folder = join(stateDir, "signin");
  return {
    folder,
    /** `yes` or `no`: what the person answered setup, or last said with `on` and `off`. */
    answer: join(folder, "answer"),
    /** The task's definition as registered: it is there only when the kit wrote a task. */
    task: join(folder, "task.xml"),
    skip: join(folder, "skip"),
    continued: join(folder, "continued.json"),
    lastRun: join(folder, "last-run.json"),
    log: join(folder, "signin.log"),
    /** One settings file for each session a tab resumes. */
    settings: join(folder, "settings"),
  };
}

/** A file's text, or null when there is none. Any other read error is the caller's. */
export function textOf(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function write(file: string, text: string): void {
  atomicWrite(file, text, 0o600);
}

export type Answer = "no" | "yes";

export function readAnswer(stateDir: string): Answer | null {
  const text = textOf(signinFiles(stateDir).answer)?.trim();
  return text === "yes" || text === "no" ? text : null;
}

export function writeAnswer(stateDir: string, answer: Answer): void {
  write(signinFiles(stateDir).answer, `${answer}\n`);
}

/** Passes over the next run. */
export function askToSkip(stateDir: string): void {
  write(signinFiles(stateDir).skip, "skip\n");
}

export function skipAsked(stateDir: string): boolean {
  return existsSync(signinFiles(stateDir).skip);
}

export function clearSkip(stateDir: string): void {
  rmSync(signinFiles(stateDir).skip, { force: true });
}

/**
 * When each cut-off session was continued, by session id. A damaged file reads as empty: the
 * worst case is one session continued once more.
 */
export function readContinued(stateDir: string): Map<string, number> {
  const text = textOf(signinFiles(stateDir).continued);
  if (text === null) return new Map();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new Map();
  }
  if (typeof parsed !== "object" || parsed === null) return new Map();
  return new Map(
    Object.entries(parsed).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
  );
}

export function writeContinued(stateDir: string, continued: ReadonlyMap<string, number>): void {
  write(signinFiles(stateDir).continued, `${JSON.stringify(Object.fromEntries(continued))}\n`);
}

/** One line a run said, as it is printed, logged and shown by `status`. */
export interface RunLine {
  mark: "info" | "ok" | "warn";
  text: string;
}

export interface LastRun {
  at: number;
  lines: RunLine[];
}

function runLineOf(value: unknown): value is RunLine {
  if (typeof value !== "object" || value === null) return false;
  const { mark, text } = value as Record<string, unknown>;
  return (mark === "info" || mark === "ok" || mark === "warn") && typeof text === "string";
}

/** The last run, `damaged` for a file that is none, or null before the first run. */
export function readLastRun(stateDir: string): LastRun | "damaged" | null {
  const text = textOf(signinFiles(stateDir).lastRun);
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "damaged";
  }
  if (typeof parsed !== "object" || parsed === null) return "damaged";
  const { at, lines } = parsed as Record<string, unknown>;
  if (typeof at !== "number" || !Array.isArray(lines) || !lines.every(runLineOf)) return "damaged";
  return { at, lines };
}

/** Keeps a run for `status`. */
export function writeLastRun(stateDir: string, run: LastRun): void {
  write(signinFiles(stateDir).lastRun, `${JSON.stringify(run)}\n`);
}

/** Adds lines to the one log, and cuts it back when it has grown. */
export function appendLog(stateDir: string, at: number, lines: readonly RunLine[]): void {
  const { log } = signinFiles(stateDir);
  const stamp = new Date(at).toISOString();
  const added = lines.map((line) => `${stamp} ${line.text}\n`).join("");
  const before = textOf(log) ?? "";
  const kept =
    before.length > 2 * LOG_KEPT
      ? before.slice(before.indexOf("\n", before.length - LOG_KEPT) + 1)
      : before;
  write(log, `${kept}${added}`);
}
