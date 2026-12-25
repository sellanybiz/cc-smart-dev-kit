/**
 * The `/proc` readers of a job's group (`ancestry.ts`): the stat fields after the command name,
 * the members of a group, the cgroup path. The parent walk is tested with the launcher
 * (`launch.test.ts`); the file and pid readers and the start time are `src/machine/proc.test.ts`.
 * Every expected value is written by hand.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { procPids, readProcFile } from "../machine/proc";
import { tempDir } from "../testing/temp";
import {
  cgroupPathFrom,
  commandNameFromStat,
  groupMembers,
  parentPidFromStat,
  processAncestors,
  processGroupFromStat,
  readProcStat,
} from "./ancestry";

describe("the stat fields after the command name", () => {
  test("the group is the field after the parent, whatever the name holds", () => {
    expect(processGroupFromStat("100 (tsgo) S 99 77 1 0")).toBe(77);
    expect(processGroupFromStat("100 (a) S 7 (b) R 5) S 42 88 1 0")).toBe(88);
    expect(parentPidFromStat("100 (a) S 7 (b) R 5) S 42 88 1 0")).toBe(42);
  });

  test("a line with no name, no group or a group that is no number gives null", () => {
    expect(processGroupFromStat("garbage")).toBeNull();
    expect(processGroupFromStat("100 (tsgo) S 99")).toBeNull();
    expect(processGroupFromStat("100 (tsgo) S 99 x 1")).toBeNull();
    expect(processGroupFromStat("100 (tsgo) S 99 -4 1")).toBeNull();
  });

  test("the command name is what stands between the first bracket and the last", () => {
    expect(commandNameFromStat("100 (sleep) S 1 1 1")).toBe("sleep");
    expect(commandNameFromStat("100 (a (b) c) S 1 1 1")).toBe("a (b) c");
    expect(commandNameFromStat("100 () S 1 1 1")).toBe("");
    expect(commandNameFromStat("garbage")).toBeNull();
  });
});

describe("groupMembers", () => {
  const stats: Record<number, string> = {
    10: "10 (sh) S 1 10 10 0 -1",
    11: "11 (sleep) S 10 10 10 0 -1",
    12: "12 (tsc) S 11 10 10 0 -1",
    20: "20 (other) S 1 20 20 0 -1",
    30: "30 (bad) S 1",
    40: "40 () S 1 40 40 0 -1",
  };
  const facts = (pids: number[]) => ({
    pids: () => pids,
    readStat: (pid: number) => stats[pid] ?? null,
  });

  test("lists the processes whose group is the job's, by stat, with their names", () => {
    expect(groupMembers(10, facts([10, 11, 12, 20, 30]))).toEqual([
      { name: "sh", pid: 10 },
      { name: "sleep", pid: 11 },
      { name: "tsc", pid: 12 },
    ]);
  });

  test("a process gone between the list and the read is no member", () => {
    expect(groupMembers(10, facts([11, 99, 12]))).toEqual([
      { name: "sleep", pid: 11 },
      { name: "tsc", pid: 12 },
    ]);
  });

  test("a process with an empty command name is a member with an empty name", () => {
    expect(groupMembers(40, facts([40, 41]))).toEqual([{ name: "", pid: 40 }]);
  });

  test("a group nobody is in has no members", () => {
    expect(groupMembers(77, facts([10, 11]))).toEqual([]);
  });
});

describe("cgroupPathFrom", () => {
  test("is the path of the cgroup v2 line", () => {
    expect(cgroupPathFrom("0::/user.slice/user-1000.slice/session-3.scope\n")).toBe(
      "/user.slice/user-1000.slice/session-3.scope",
    );
    // Hybrid: the v1 lines come first, and are no path of ours.
    expect(cgroupPathFrom("12:cpu:/a\n1:name=systemd:/b\n0::/c/d.service\n")).toBe("/c/d.service");
  });

  test("a cgroup that was removed keeps its path, without the mark", () => {
    expect(cgroupPathFrom("0::/app.slice/run-r1.scope (deleted)\n")).toBe(
      "/app.slice/run-r1.scope",
    );
  });

  test("a machine on cgroup v1 alone, or an empty file, has none", () => {
    expect(cgroupPathFrom("12:cpu:/a\n1:name=systemd:/b\n")).toBeNull();
    expect(cgroupPathFrom("")).toBeNull();
  });
});

describe.if(process.platform === "linux")("the real /proc", () => {
  test("this process is in the group its own stat names, and in the list of pids", () => {
    const stat = readProcStat(process.pid);
    const group = stat === null ? null : processGroupFromStat(stat);
    expect(group).not.toBeNull();
    expect(procPids()).toContain(process.pid);
    const members = groupMembers(group ?? -1, { pids: procPids, readStat: readProcStat });
    expect(members.map((member) => member.pid)).toContain(process.pid);
  });

  test("its cgroup file is a v2 path, or none on a machine without cgroup v2", () => {
    const text = readProcFile(process.pid, "cgroup");
    expect(text).not.toBeNull();
    const path = cgroupPathFrom(text ?? "");
    expect(path === null || path.startsWith("/")).toBe(true);
  });
});

/*
 * Windows. A Claude session (50, started at 100, under terminal 40) ran a script in Git Bash:
 * the script (sh, 70) kept a parent that has ended (60), and runs bun (80).
 */
const CUT: Record<number, number> = { 80: 70, 70: 60, 50: 40 };
const WHOLE: Record<number, number> = { 80: 70, 70: 50, 50: 40 };
const STARTED: Record<number, string> = { 40: "50", 50: "100", 70: "200", 80: "300" };

function windows(
  change: {
    parents?: Record<number, number>;
    started?: Record<number, string>;
    /** The start time Claude Code recorded for 50; null writes no record. */
    recorded?: string | null;
    env?: Record<string, string>;
  } = {},
) {
  const { parents = CUT, started = STARTED, recorded = "100" } = change;
  const dir = tempDir("ancestry");
  mkdirSync(join(dir, "sessions"));
  if (recorded !== null) {
    writeFileSync(
      join(dir, "sessions", "50.json"),
      JSON.stringify({ pid: 50, sessionId: "s", cwd: "/work", procStart: recorded }),
    );
  }
  return {
    env: change.env ?? { CLAUDE_PID: "50" },
    claudeConfigDir: dir,
    snapshot: () => (pid: number) => parents[pid] ?? null,
    startTicks: (pid: number) => started[pid] ?? null,
    // A process with no start time here has ended.
    running: (pid: number) => pid in started,
  };
}

const noListing = () => {
  throw new Error("kernel32 answered: no listing");
};
const above = (facts: ReturnType<typeof windows>) =>
  processAncestors(80, "win32", noListing, facts);

describe("the ancestors on Windows", () => {
  test("a whole chain is read as it is, with or without CLAUDE_PID", () => {
    expect(above(windows({ parents: WHOLE }))).toEqual([70, 50, 40]);
    expect(above(windows({ parents: WHOLE, env: {} }))).toEqual([70, 50, 40]);
  });

  test("a cut chain is joined to the session CLAUDE_PID names, and to its ancestors", () => {
    expect(above(windows())).toEqual([70, 60, 50, 40]);
  });

  test("a cut chain stays cut with no CLAUDE_PID, or one that names no process", () => {
    expect(above(windows({ env: {} }))).toEqual([70, 60]);
    expect(above(windows({ env: { CLAUDE_PID: "soon" } }))).toEqual([70, 60]);
  });

  test("CLAUDE_PID is refused when its process has ended", () => {
    const { 50: _ended, ...left } = STARTED;
    expect(above(windows({ started: left }))).toEqual([70, 60]);
  });

  test("CLAUDE_PID is refused when its process has another start time than the record", () => {
    expect(above(windows({ recorded: "99" }))).toEqual([70, 60]);
  });

  test("CLAUDE_PID is refused with no session record, or one with no start time", () => {
    expect(above(windows({ recorded: null }))).toEqual([70, 60]);
    const facts = windows();
    writeFileSync(
      join(facts.claudeConfigDir, "sessions", "50.json"),
      JSON.stringify({ pid: 50, sessionId: "s", cwd: "/work" }),
    );
    expect(above(facts)).toEqual([70, 60]);
    writeFileSync(join(facts.claudeConfigDir, "sessions", "50.json"), "{half");
    expect(above(facts)).toEqual([70, 60]);
  });

  test("CLAUDE_PID is refused when it is younger than the top of the chain", () => {
    expect(above(windows({ started: { ...STARTED, 50: "250" }, recorded: "250" }))).toEqual([
      70, 60,
    ]);
  });

  test("a whole chain up to the desktop refuses a CLAUDE_PID another terminal left", () => {
    // 70 is a shell under the desktop (30), which started before any session.
    const facts = windows({
      parents: { 80: 70, 70: 30, 30: 20 },
      started: { ...STARTED, 30: "10" },
    });
    expect(above(facts)).toEqual([70, 30, 20]);
  });

  test("an unreadable start time joins nothing", () => {
    const unread = (pid: number) => {
      const facts = windows();
      return {
        ...facts,
        startTicks: (one: number) => (one === pid ? null : facts.startTicks(one)),
      };
    };
    // The top of the chain, then the session's own.
    expect(above(unread(70))).toEqual([70, 60]);
    expect(above(unread(50))).toEqual([70, 60]);
  });

  test("where kernel32 cannot be asked, the chain comes from one listing", () => {
    let listings = 0;
    const programs = () => {
      listings += 1;
      return Object.entries(WHOLE).map(([pid, parentPid]) => ({
        pid: Number(pid),
        parentPid,
        path: "program",
      }));
    };
    const facts = { ...windows(), snapshot: () => null };
    expect(processAncestors(80, "win32", programs, facts)).toEqual([70, 50, 40]);
    expect(listings).toBe(1);
    expect(processAncestors(80, "win32", () => "unknown", facts)).toEqual([]);
  });
});
