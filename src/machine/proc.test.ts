/**
 * The `/proc` reads that stand alone (`proc.ts`): the pids, a process's files, the fields of a
 * stat line and the start time. Every expected value is written by hand.
 */
import { describe, expect, test } from "bun:test";
import { procPids, readProcFile, startTimeFromStat, statFieldsAfterName } from "./proc";

describe("statFieldsAfterName", () => {
  test("starts at the state, whatever the command name holds", () => {
    expect(statFieldsAfterName("100 (tsgo) S 99 77 1")).toEqual(["S", "99", "77", "1"]);
    expect(statFieldsAfterName("100 (a (b) c) S 7 (d) R 5")).toEqual(["R", "5"]);
  });

  test("a line with no closing bracket has none", () => {
    expect(statFieldsAfterName("garbage")).toBeNull();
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
    expect(startTimeFromStat(line("", "5"))).toBe("5");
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

describe.if(process.platform === "linux")("the real /proc", () => {
  test("lists this process, and its stat file starts with its pid", () => {
    expect(procPids()).toContain(process.pid);
    expect(readProcFile(process.pid, "stat")?.startsWith(`${String(process.pid)} (`)).toBe(true);
  });

  test("this process's start time is read from its own stat file", () => {
    const stat = readProcFile(process.pid, "stat");
    expect(startTimeFromStat(stat ?? "")).toMatch(/^\d+$/);
  });

  test("a process that does not exist has no file", () => {
    expect(readProcFile(2 ** 31 - 2, "cgroup")).toBeNull();
    expect(readProcFile(2 ** 31 - 2, "stat")).toBeNull();
  });
});
