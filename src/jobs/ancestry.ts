/**
 * Is this job running INSIDE another heavy job?
 *
 * WHY
 *   Some heavy commands start others: a project script that runs the type check, then
 *   the build, each through `cc-smart-dev-kit job run`. The outer job already holds its
 *   slot. If the inner one queued too, it could wait for a slot the outer job holds (when
 *   every slot is taken), while the outer job waits for the inner one to end: neither would
 *   ever move. So an inner job runs its command directly: no queue, no new memory group (it
 *   already lives in the outer job's, with its kill mark).
 *
 * HOW: no environment variable
 *   The job must get exactly the environment it was given, so nothing is passed down to
 *   say "you are nested". Instead `job run` walks its own parent chain, from
 *   `/proc/<pid>/stat`, and looks for a process that holds a lease on this machine.
 *
 * Linux only. Elsewhere the check says "not nested": there, heavy jobs must not be nested
 * through `cc-smart-dev-kit job run` (docs/jobs.md § Limits).
 */

import { readFileSync } from "node:fs";
import { procPids, type RunningProgram, runningPrograms } from "../worktrees/machine-facts";

/** The text of `/proc/<pid>/stat`, or null when that process is gone or unreadable. */
export type StatReader = (pid: number) => string | null;

/** Where the start time sits in the fields after the command name: field 22, after 3 before them. */
const START_TIME_INDEX = 22 - 3;

/** A parent chain longer than this is a loop in bad data, not a real process tree. */
export const MAX_DEPTH = 128;

/**
 * The fields of a `/proc/<pid>/stat` line after the command name: `pid (comm) state ppid pgrp
 * …` gives `state`, `ppid`, `pgrp`, … The command name may hold spaces and brackets, so they
 * are read after the LAST `)`. Null when the line has none.
 */
function fieldsAfterName(stat: string): string[] | null {
  const end = stat.lastIndexOf(")");
  if (end === -1) return null;
  return stat
    .slice(end + 1)
    .trim()
    .split(/\s+/);
}

/** The whole number at `index` of the fields after the command name, or null. */
function numberAfterName(stat: string, index: number): number | null {
  const value = Number(fieldsAfterName(stat)?.[index]);
  return Number.isInteger(value) && value >= 0 ? value : null;
}

/** The parent pid in a `/proc/<pid>/stat` line: `pid (comm) state ppid …`. */
export function parentPidFromStat(stat: string): number | null {
  return numberAfterName(stat, 1);
}

/** The process group in a `/proc/<pid>/stat` line: `pid (comm) state ppid pgrp …`. */
export function processGroupFromStat(stat: string): number | null {
  return numberAfterName(stat, 2);
}

/**
 * The start time in a `/proc/<pid>/stat` line: field 22, in clock ticks after boot. It is the
 * same for one process and differs when its pid was reused. Null when the line has none.
 */
export function startTimeFromStat(stat: string): string | null {
  const field = fieldsAfterName(stat)?.[START_TIME_INDEX];
  return field !== undefined && /^\d+$/.test(field) ? field : null;
}

/** The command name in a `/proc/<pid>/stat` line: what is between the first `(` and the last `)`. */
export function commandNameFromStat(stat: string): string | null {
  const start = stat.indexOf("(");
  const end = stat.lastIndexOf(")");
  return start === -1 || end < start ? null : stat.slice(start + 1, end);
}

/** One process's parent pid, or null when that process is gone or cannot be read. */
export type ParentReader = (pid: number) => number | null;

/**
 * Every ancestor of `pid`, nearest first, up to (not including) pid 0, by `parentOf`: the one
 * walk, whatever reads the parents (`ancestorPids` reads them from `/proc`). A chain that
 * comes back to a pid it holds, or runs past `MAX_DEPTH`, ends there.
 */
export function ancestorsBy(pid: number, parentOf: ParentReader): number[] {
  const ancestors: number[] = [];
  const seen = new Set<number>([pid]);
  let current = pid;
  while (ancestors.length < MAX_DEPTH) {
    const parent = parentOf(current);
    if (parent === null || parent === 0 || seen.has(parent)) break;
    ancestors.push(parent);
    seen.add(parent);
    current = parent;
  }
  return ancestors;
}

/** Every ancestor of `pid`, nearest first, up to (not including) pid 0, from `/proc` stat lines. */
export function ancestorPids(pid: number, readStat: StatReader): number[] {
  return ancestorsBy(pid, (one) => {
    const stat = readStat(one);
    return stat === null ? null : parentPidFromStat(stat);
  });
}

/**
 * Every ancestor of `pid`, nearest first: from `/proc` on Linux, from the process list
 * (`runningPrograms`) elsewhere. An unreadable process list gives none.
 */
export function processAncestors(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  programs: () => "unknown" | RunningProgram[] = runningPrograms,
): number[] {
  if (platform === "linux") return ancestorPids(pid, readProcStat);
  const rows = programs();
  if (rows === "unknown") return [];
  const parents = new Map(rows.map((p) => [p.pid, p.parentPid]));
  return ancestorsBy(pid, (p) => parents.get(p) ?? null);
}

export interface NestingFacts {
  platform: NodeJS.Platform;
  /** This process's own pid. */
  pid: number;
  readStat: StatReader;
  /** The pids that hold a lease on this machine right now. */
  holderPids: () => Promise<ReadonlySet<number>>;
}

/** True when an ancestor of this process holds a heavy-job lease (Linux only). */
export async function isInsideHeavyJob(facts: NestingFacts): Promise<boolean> {
  if (facts.platform !== "linux") return false;
  const ancestors = ancestorPids(facts.pid, facts.readStat);
  if (ancestors.length === 0) return false;
  const holders = await facts.holderPids();
  return ancestors.some((ancestor) => holders.has(ancestor));
}

/**
 * The text of `/proc/<pid>/<name>` (`stat`, `cgroup`), or null when that process is gone or not
 * ours to read: a parent chain stops there, which reads as "not nested", and a member that ended
 * between the list and the read is not judged.
 */
export function readProcFile(pid: number, name: "stat" | "cgroup"): string | null {
  try {
    return readFileSync(`/proc/${String(pid)}/${name}`, "utf8");
  } catch {
    return null;
  }
}

/** The real `StatReader`: the text of `/proc/<pid>/stat`. */
export const readProcStat: StatReader = (pid) => readProcFile(pid, "stat");

/**
 * The cgroup (v2) path in the text of `/proc/<pid>/cgroup`: the `0::<path>` line. Null with no
 * such line (cgroup v1 only), where nothing can be said. A process whose cgroup is gone has a
 * ` (deleted)` mark after the path, which is no part of it.
 */
export function cgroupPathFrom(text: string): string | null {
  const line = text.split("\n").find((one) => one.startsWith("0::"));
  return line === undefined ? null : line.slice(3).replace(/ \(deleted\)$/, "");
}

/** What a look at a job's group reads from `/proc`: faked in the tests, the real one is `realProcFacts`. */
export interface ProcFacts {
  /** Every process id there is. */
  pids: () => number[];
  readStat: StatReader;
  /** The text of a process's `cgroup` file, or null when it is gone. */
  readCgroup: (pid: number) => string | null;
}

export const realProcFacts: ProcFacts = {
  pids: procPids,
  readCgroup: (pid) => readProcFile(pid, "cgroup"),
  readStat: readProcStat,
};

/** A process of a job's group. */
export interface GroupMember {
  pid: number;
  /** The command name (`comm`): at most 15 characters, as the kernel keeps it. */
  name: string;
}

/**
 * The processes whose process group is `pgid`, by their `/proc/<pid>/stat`. A process that
 * ends between the list and the read is no member.
 */
export function groupMembers(
  pgid: number,
  facts: Pick<ProcFacts, "pids" | "readStat">,
): GroupMember[] {
  const members: GroupMember[] = [];
  for (const pid of facts.pids()) {
    const stat = facts.readStat(pid);
    if (stat === null || processGroupFromStat(stat) !== pgid) continue;
    members.push({ name: commandNameFromStat(stat) ?? String(pid), pid });
  }
  return members;
}
