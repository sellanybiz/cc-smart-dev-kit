/**
 * What `signin` keeps in the kit's state folder, `<stateDir>/signin/`: the answer to setup's
 * question, the task's definition, the pass-over mark, the last run's lines and one log. The
 * kit's own files, not the person's: written whole, no backup.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, readCurrent } from "../setup/write";
import { appendLogLine } from "../update/state";

export function signinFiles(stateDir: string) {
  const folder = join(stateDir, "signin");
  return {
    folder,
    /** `yes` or `no`: what the person answered setup, or last said with `on` and `off`. */
    answer: join(folder, "answer"),
    /** The task's definition as registered: it is there only when the kit wrote a task. */
    task: join(folder, "task.xml"),
    skip: join(folder, "skip"),
    lastRun: join(folder, "last-run.json"),
    log: join(folder, "signin.log"),
    /** One settings file for each session a tab resumes. */
    settings: join(folder, "settings"),
  };
}

function write(file: string, text: string): void {
  atomicWrite(file, text, 0o600);
}

export type Answer = "no" | "yes";

export function readAnswer(stateDir: string): Answer | null {
  const text = readCurrent(signinFiles(stateDir).answer)?.trim();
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
  const text = readCurrent(signinFiles(stateDir).lastRun);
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

/** What `status` and `doctor` say when there is no record of a run, or it does not read. */
export const NO_RUN_YET = "No sign-in run yet.";
export const DAMAGED_RUN = "The record of the last run is damaged.";

/** When a run was, as `status` and `doctor` print it. */
export function lastRunDate(at: number): string {
  return new Date(at).toLocaleString("en-GB");
}

/** Keeps a run for `status`. */
export function writeLastRun(stateDir: string, run: LastRun): void {
  write(signinFiles(stateDir).lastRun, `${JSON.stringify(run)}\n`);
}

/** Adds a run's lines to the one log. */
export function appendLog(stateDir: string, at: number, lines: readonly RunLine[]): void {
  const { log } = signinFiles(stateDir);
  for (const line of lines) appendLogLine(log, line.text, at);
}
