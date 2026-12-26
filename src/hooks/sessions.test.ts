import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import {
  liveSessions,
  parseSessionRecord,
  processGone,
  sessionIdentityProved,
  sessionRecordOf,
} from "./sessions";

test("session identity is proved only by a matching readable start", () => {
  const noStart = { pid: 300, sessionId: "lead", cwd: "/project", name: "lead" };
  const record = { ...noStart, procStart: "10" };
  const facts = {
    platform: "linux" as const,
    readStat: () => "300 (session name) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 0",
  };
  expect(sessionIdentityProved(record, facts)).toBe(true);
  expect(sessionIdentityProved(noStart, facts)).toBe(false);
  expect(sessionIdentityProved(record, { ...facts, readStat: () => null })).toBe(false);
  expect(sessionIdentityProved({ ...record, procStart: "11" }, facts)).toBe(false);
  expect(sessionIdentityProved(record, { ...facts, platform: "darwin" })).toBe(false);
});

/** A creation time as Claude Code writes it on Windows: FILETIME units, no prefix. */
const WINDOWS_START = "134091234567890123";
const OTHER_START = "134091234567899999";

test("on Windows the start time is the process's FILETIME, compared as a string", () => {
  const record = {
    pid: 300,
    sessionId: "lead",
    cwd: "/project",
    name: "lead",
    procStart: WINDOWS_START,
  };
  const facts = { platform: "win32" as const, startTicks: () => WINDOWS_START };
  expect(sessionIdentityProved(record, facts)).toBe(true);
  expect(sessionIdentityProved(record, { ...facts, startTicks: () => "1" })).toBe(false);
  // Unreadable: nothing is proved either way.
  expect(sessionIdentityProved(record, { ...facts, startTicks: () => null })).toBe(false);
});

test("on Windows a reused pid is not a live session, and an unreadable start time keeps it", () => {
  const config = tempDir("session-windows");
  mkdirSync(join(config, "sessions"));
  writeFileSync(
    join(config, "sessions", "300.json"),
    JSON.stringify({
      pid: 300,
      sessionId: "old-lead",
      cwd: "/project",
      name: "lead",
      procStart: WINDOWS_START,
    }),
  );
  const facts = { platform: "win32" as const, running: () => true, refusedProgram: () => null };
  expect(sessionRecordOf(config, 300, { ...facts, startTicks: () => OTHER_START })).toBeNull();
  expect(
    sessionRecordOf(config, 300, { ...facts, startTicks: () => WINDOWS_START }),
  ).not.toBeNull();
  expect(sessionRecordOf(config, 300, { ...facts, startTicks: () => null })).not.toBeNull();
  // Windows refuses to open the pid: a system program took it, but Claude may be what it names.
  const refused = { ...facts, startTicks: () => null };
  expect(
    sessionRecordOf(config, 300, { ...refused, refusedProgram: () => "spoolsv.exe" }),
  ).toBeNull();
  expect(
    sessionRecordOf(config, 300, { ...refused, refusedProgram: () => "claude.exe" }),
  ).not.toBeNull();
});

const HOUR_SECONDS = 3600;

/** A Windows holder of a running pid whose start time nobody can read. */
const unreadable = (program: string | null) => ({
  platform: "win32" as const,
  running: () => true,
  startTicks: () => null,
  refusedProgram: () => program,
  uptimeSeconds: HOUR_SECONDS,
});
const beforeBoot = () => Date.now() - 2 * HOUR_SECONDS * 1000;
const sinceBoot = () => Date.now() - (HOUR_SECONDS / 2) * 1000;

test("on Windows a refused process counts as gone, unless it is a program that can be Claude", () => {
  const holder = { pid: 300, procStart: WINDOWS_START, at: sinceBoot() };
  expect(processGone(holder, unreadable("svchost.exe"))).toBe(true);
  expect(processGone(holder, unreadable("System"))).toBe(true);
  for (const program of ["claude.exe", "Claude.EXE", "node.exe", "bun.exe"]) {
    // A running session is never judged gone: that would open a second copy of it.
    expect(processGone(holder, unreadable(program))).toBe(false);
  }
  // With no recorded start there was never one to compare: unknown.
  expect(processGone({ ...holder, procStart: null }, unreadable("svchost.exe"))).toBe(false);
  // No process lives through a boot: an older record's own time proves it.
  expect(processGone({ ...holder, at: beforeBoot() }, unreadable("node.exe"))).toBe(true);
});

test("on Windows, where nothing can be asked, only a holder written before this boot is gone", () => {
  const holder = { pid: 300, procStart: WINDOWS_START };
  expect(processGone({ ...holder, at: beforeBoot() }, unreadable(null))).toBe(true);
  expect(processGone({ ...holder, procStart: null, at: beforeBoot() }, unreadable(null))).toBe(
    true,
  );
  // A running session wrote its record since the boot, so it stays.
  expect(processGone({ ...holder, at: sinceBoot() }, unreadable(null))).toBe(false);
  // A claim carries no time: unknown.
  expect(processGone(holder, unreadable(null))).toBe(false);
  // Linux and macOS say nothing about an unread start.
  expect(
    processGone(
      { ...holder, at: beforeBoot() },
      { ...unreadable(null), platform: "linux", readStat: () => null },
    ),
  ).toBe(false);
  expect(
    processGone({ ...holder, at: beforeBoot() }, { ...unreadable(null), platform: "darwin" }),
  ).toBe(false);
});

test("on Windows a start written in another form proves nothing", () => {
  const holder = { pid: 300, procStart: "2026-12-26T09:00:00Z" };
  expect(processGone(holder, { ...unreadable(null), startTicks: () => WINDOWS_START })).toBe(false);
  // Two FILETIMEs do compare.
  expect(
    processGone(
      { pid: 300, procStart: OTHER_START },
      { ...unreadable(null), startTicks: () => WINDOWS_START },
    ),
  ).toBe(true);
  const config = tempDir("session-windows-form");
  mkdirSync(join(config, "sessions"));
  writeFileSync(
    join(config, "sessions", "300.json"),
    JSON.stringify({ pid: 300, sessionId: "lead", cwd: "/project", procStart: holder.procStart }),
  );
  const live = liveSessions(config, { ...unreadable(null), startTicks: () => WINDOWS_START });
  expect(live.map((one) => one.sessionId)).toEqual(["lead"]);
});

test("a stat line with no closing bracket proves no identity and does not throw", () => {
  const record = { pid: 300, sessionId: "lead", cwd: "/project", name: "lead", procStart: "10" };
  const readStat = () => "300 (session name S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 0";
  expect(sessionIdentityProved(record, { platform: "linux", readStat })).toBe(false);
});

test("a running session without a start identity stays live", () => {
  const config = tempDir("session-identity");
  mkdirSync(join(config, "sessions"));
  writeFileSync(
    join(config, "sessions", "300.json"),
    JSON.stringify({ pid: 300, sessionId: "legacy-lead", cwd: "/home/user/my-app" }),
  );
  expect(
    liveSessions(config, {
      platform: "linux",
      running: () => true,
      readStat: () => "300 (session name) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 11 0",
    }),
  ).toEqual([{ pid: 300, sessionId: "legacy-lead", cwd: "/home/user/my-app", name: "legacy-l" }]);
});

test("a reused pid with another procStart is not a live lead", () => {
  const config = tempDir("session-identity");
  mkdirSync(join(config, "sessions"));
  const json = JSON.stringify({
    pid: 300,
    sessionId: "old-lead",
    cwd: "/project",
    name: "lead",
    procStart: "10",
  });
  writeFileSync(join(config, "sessions", "300.json"), json);
  expect(parseSessionRecord(json)?.procStart).toBe("10");
  const facts = {
    platform: "linux" as const,
    running: () => true,
    readStat: () => "300 (session name) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 11 0",
  };
  expect(liveSessions(config, facts)).toEqual([]);
  expect(
    liveSessions(config, {
      ...facts,
      readStat: () => "300 (session name) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 0",
    }),
  ).toHaveLength(1);
});

test.each([
  null,
  "300 (session) S",
  "300 (session) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 invalid 0",
])("a running session stays live when its stat start cannot be read or parsed: %s", (stat) => {
  const config = tempDir("session-stat");
  mkdirSync(join(config, "sessions"));
  writeFileSync(
    join(config, "sessions", "300.json"),
    JSON.stringify({
      pid: 300,
      sessionId: "unproved-session",
      cwd: "/project",
      name: "lead",
      procStart: "10",
    }),
  );
  expect(
    liveSessions(config, { platform: "linux", running: () => true, readStat: () => stat }),
  ).toEqual([
    { pid: 300, sessionId: "unproved-session", cwd: "/project", name: "lead", procStart: "10" },
  ]);
});

test("sessionRecordOf reads one pid's record: null for a pid with none, throws for its own broken one", () => {
  const config = tempDir("session-record-of");
  mkdirSync(join(config, "sessions"));
  writeFileSync(
    join(config, "sessions", "300.json"),
    JSON.stringify({ pid: 300, sessionId: "lead", cwd: "/home/user/my-app", procStart: "10" }),
  );
  writeFileSync(join(config, "sessions", "301.json"), "{not json");
  const facts = {
    platform: "linux" as const,
    running: () => true,
    readStat: () => "300 (session name) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 0",
  };
  expect(sessionRecordOf(config, 300, facts)).toEqual({
    pid: 300,
    sessionId: "lead",
    cwd: "/home/user/my-app",
    name: "lead",
    procStart: "10",
  });
  // No file for the pid, a process that is gone, and a proved start mismatch: no record.
  expect(sessionRecordOf(config, 302, facts)).toBeNull();
  expect(sessionRecordOf(config, 300, { ...facts, running: () => false })).toBeNull();
  expect(
    sessionRecordOf(config, 300, {
      ...facts,
      readStat: () => "300 (session name) S 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 11 0",
    }),
  ).toBeNull();
  // A running process whose record cannot be read: the caller must not guess.
  expect(() => sessionRecordOf(config, 301, facts)).toThrow("the record of running session 301 in");
  // The list throws for the same record: one reading, one home.
  expect(() => liveSessions(config, facts)).toThrow("the record of running session 301 in");
});
