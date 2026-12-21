/**
 * The `/proc` readers of a job's group (`ancestry.ts`): the stat fields after the command name,
 * the members of a group, the cgroup path. The parent walk is tested with the launcher
 * (`launch.test.ts`). Every expected value is written by hand.
 */
import { describe, expect, test } from "bun:test";
import { procPids } from "../worktrees/machine-facts";
import {
  cgroupPathFrom,
  commandNameFromStat,
  groupMembers,
  parentPidFromStat,
  processGroupFromStat,
  readProcFile,
  readProcStat,
  startTimeFromStat,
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

describe("the start time in a stat line", () => {
  // Field 22: pid, name, state, ppid, pgrp, session, tty, tpgid, flags, 4 fault counts, 4 times,
  // priority, nice, threads, itrealvalue, then the start time.
  const line = (name: string, start: string) =>
    `100 (${name}) S 1 100 100 0 -1 4194304 10 0 0 0 1 2 0 0 20 0 1 0 ${start} 9000 300`;

  test("is field 22, whatever the command name holds", () => {
    expect(startTimeFromStat(line("tsgo", "123456"))).toBe("123456");
    expect(startTimeFromStat(line("a (b) c", "77"))).toBe("77");
  });

  test("a line with no bracket, too few fields or a start that is no number gives null", () => {
    expect(startTimeFromStat("garbage")).toBeNull();
    expect(
      startTimeFromStat("100 tsgo S 1 100 100 0 -1 4194304 10 0 0 0 1 2 0 0 20 0 1 0 5"),
    ).toBeNull();
    expect(startTimeFromStat("100 (tsgo) S 1 100")).toBeNull();
    expect(startTimeFromStat(line("tsgo", "soon"))).toBeNull();
  });
});

describe("groupMembers", () => {
  const stats: Record<number, string> = {
    10: "10 (sh) S 1 10 10 0 -1",
    11: "11 (sleep) S 10 10 10 0 -1",
    12: "12 (tsc) S 11 10 10 0 -1",
    20: "20 (other) S 1 20 20 0 -1",
    30: "30 (bad) S 1",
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

  test("a process that does not exist has no cgroup file", () => {
    expect(readProcFile(2 ** 31 - 2, "cgroup")).toBeNull();
    expect(readProcFile(2 ** 31 - 2, "stat")).toBeNull();
  });
});
