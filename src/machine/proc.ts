/**
 * Linux's `/proc`, read as text: the pids, one process's `stat` or `cgroup` file, and the
 * fields of a `stat` line.
 *
 * A leaf on purpose: it imports only Node's own modules. The setup lock and the session hook
 * read a start time from here, and they must reach nothing else of the kit through it: a lock
 * that imports a module which imports the lock again is a cycle, and a hook's bundle carries
 * everything its imports reach.
 */
import { readdirSync, readFileSync } from "node:fs";

/** The pids under `/proc`, as numbers; none when it cannot be listed. */
export function procPids(): number[] {
  try {
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .map(Number);
  } catch {
    return [];
  }
}

/**
 * The text of `/proc/<pid>/<name>` (`stat`, `cgroup`), or null when that process is gone, not
 * ours to read, or there is no `/proc` (macOS).
 */
export function readProcFile(pid: number, name: "stat" | "cgroup"): string | null {
  try {
    return readFileSync(`/proc/${String(pid)}/${name}`, "utf8");
  } catch {
    return null;
  }
}

/** Where the start time sits in the fields after the command name: field 22, after 3 before them. */
const START_TIME_INDEX = 22 - 3;

/**
 * The fields of a `/proc/<pid>/stat` line after the command name: `pid (comm) state ppid pgrp
 * …` gives `state`, `ppid`, `pgrp`, … The command name may hold spaces and brackets, so they
 * are read after the LAST `)`. Null when the line has none.
 */
export function statFieldsAfterName(stat: string): string[] | null {
  const end = stat.lastIndexOf(")");
  if (end === -1) return null;
  return stat
    .slice(end + 1)
    .trim()
    .split(/\s+/);
}

/**
 * The start time in a `/proc/<pid>/stat` line: field 22, in clock ticks after boot. It is the
 * same for one process and differs when its pid was reused. Null when the line has none.
 */
export function startTimeFromStat(stat: string): string | null {
  const field = statFieldsAfterName(stat)?.[START_TIME_INDEX];
  return field !== undefined && /^\d+$/.test(field) ? field : null;
}
