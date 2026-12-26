import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../../testing/temp";
import { callerOf, claimGone, claimLive, sessionEnded } from "./identity";
import { claimHeldBy, resumedClaim } from "./queries";

test("identity re-reads a live record after clear and worktree move", () => {
  const dir = tempDir();
  mkdirSync(join(dir, "sessions"));
  const file = join(dir, "sessions", "10.json");
  const stat = (pid: number) =>
    `${pid} (process) S ${pid === 20 ? 10 : 1} ${Array(17).fill("0").join(" ")} 100`;
  writeFileSync(
    file,
    JSON.stringify({ pid: 10, sessionId: "old", cwd: "/old", name: "Name", procStart: "100" }),
  );
  const facts = {
    claudeConfigDir: dir,
    pid: 20,
    platform: "linux" as const,
    readStat: stat,
    running: () => true,
    env: {},
  };
  expect(callerOf(facts)?.sessionId).toBe("old");
  writeFileSync(
    file,
    JSON.stringify({ pid: 10, sessionId: "new", cwd: "/new", name: "Name", procStart: "100" }),
  );
  expect(callerOf(facts)?.sessionId).toBe("new");
  expect(callerOf(facts)?.cwd).toBe("/new");
  expect(
    callerOf({
      ...facts,
      readStat: () => null,
      running: () => false,
      env: { CLAUDE_CODE_SESSION_ID: "fallback" },
      cwd: dir,
    })?.sessionId,
  ).toBe("fallback");
});

test("an unrelated session's broken record never blanks the caller; the caller's own still throws", () => {
  const dir = tempDir();
  mkdirSync(join(dir, "sessions"));
  // Process 20 (the caller) runs under process 10, the Claude process that has the record.
  const stat = (pid: number) =>
    `${pid} (process) S ${pid === 20 ? 10 : 1} ${Array(17).fill("0").join(" ")} 100`;
  const own = join(dir, "sessions", "10.json");
  writeFileSync(
    own,
    JSON.stringify({ pid: 10, sessionId: "mine", cwd: "/work", name: "Name", procStart: "100" }),
  );
  // Another running session's record, caught mid-write.
  writeFileSync(join(dir, "sessions", "77.json"), '{"pid": 77, "sessionId": "oth');
  const facts = {
    claudeConfigDir: dir,
    pid: 20,
    platform: "linux" as const,
    readStat: stat,
    running: () => true,
    env: {},
  };
  expect(callerOf(facts)?.sessionId).toBe("mine");
  // Again, now through the remembered process: still unaffected.
  expect(callerOf(facts)?.sessionId).toBe("mine");
  writeFileSync(own, "{not json");
  expect(() => callerOf(facts)).toThrow("the record of running session 10 in");
});

test("the caller's own broken record throws on the first walk too, with no remembered process", () => {
  const dir = tempDir();
  mkdirSync(join(dir, "sessions"));
  writeFileSync(join(dir, "sessions", "10.json"), "{not json");
  // A healthy record of another session beside it changes nothing.
  writeFileSync(
    join(dir, "sessions", "77.json"),
    JSON.stringify({ pid: 77, sessionId: "other", cwd: "/work", name: "Name", procStart: "100" }),
  );
  expect(() =>
    callerOf({
      claudeConfigDir: dir,
      pid: 20,
      platform: "linux",
      readStat: (pid) =>
        `${pid} (process) S ${pid === 20 ? 10 : 1} ${Array(17).fill("0").join(" ")} 100`,
      running: () => true,
      env: {},
    }),
  ).toThrow("the record of running session 10 in");
});

test("claimGone: only a proved end; a running process that cannot be proved either way is not gone", () => {
  const stat = (start: string) => () => `7 (claude) S 1 ${Array(17).fill("0").join(" ")} ${start}`;
  const claim = { pid: 7, procStart: "100", sessionId: "s" };
  // The pid no longer runs: gone, on any platform.
  expect(claimGone(claim, { running: () => false, platform: "linux" })).toBe(true);
  expect(claimGone(claim, { running: () => false, platform: "darwin" })).toBe(true);
  // Linux: the pid runs with another start time (a reused pid): gone.
  expect(claimGone(claim, { running: () => true, platform: "linux", readStat: stat("200") })).toBe(
    true,
  );
  // The same start time: not gone.
  expect(claimGone(claim, { running: () => true, platform: "linux", readStat: stat("100") })).toBe(
    false,
  );
  // No start time on the claim, or `/proc` unreadable: not proved, so not gone.
  expect(
    claimGone(
      { ...claim, procStart: null },
      { running: () => true, platform: "linux", readStat: stat("200") },
    ),
  ).toBe(false);
  expect(claimGone(claim, { running: () => true, platform: "linux", readStat: () => null })).toBe(
    false,
  );
  // Off Linux a running pid is never proved gone.
  expect(claimGone(claim, { running: () => true, platform: "darwin" })).toBe(false);
});

/** A Claude config folder with one session record per `[pid, sessionId]`, and the pids that run. */
function sessionsFolder(records: [number, string][], running: number[]) {
  const dir = tempDir();
  mkdirSync(join(dir, "sessions"));
  for (const [pid, sessionId] of records)
    writeFileSync(
      join(dir, "sessions", `${pid}.json`),
      JSON.stringify({ pid, sessionId, cwd: "/x", name: "n" }),
    );
  return {
    claudeConfigDir: dir,
    platform: "darwin" as const,
    running: (pid: number) => running.includes(pid),
  };
}

test("sessionEnded: the process is gone and no running session carries the id", () => {
  const claim = { pid: 5, procStart: null, sessionId: "child" };
  // Nothing runs: the session is over.
  expect(sessionEnded(claim, sessionsFolder([], []))).toBe(true);
  // Another session runs: not the claim's.
  expect(sessionEnded(claim, sessionsFolder([[9, "other"]], [9]))).toBe(true);
  // The same session id in a new process (a reopened session): the process is gone, the session is not.
  expect(sessionEnded(claim, sessionsFolder([[77, "child"]], [77]))).toBe(false);
  // A record of a process that no longer runs counts for nothing.
  expect(sessionEnded(claim, sessionsFolder([[77, "child"]], []))).toBe(true);
  // A claim whose process still runs is not ended at all.
  expect(sessionEnded(claim, sessionsFolder([], [5]))).toBe(false);
});

test("sessionEnded: a record that cannot be read is not an end, and no session id means the process alone", () => {
  const claim = { pid: 5, procStart: null, sessionId: "child" };
  const folder = sessionsFolder([], [77]);
  // A running process whose record is not valid JSON: its session id cannot be known.
  writeFileSync(join(folder.claudeConfigDir, "sessions", "77.json"), "{ not json");
  expect(sessionEnded(claim, folder)).toBe(false);
  // The records are read only after the process is proved gone, and never for a null session id.
  const reads: string[] = [];
  const sessions = (dir: string) => {
    reads.push(dir);
    throw new Error("must not be read");
  };
  expect(sessionEnded({ ...claim, sessionId: null }, { ...folder, sessions })).toBe(true);
  expect(sessionEnded(claim, { ...folder, running: () => true, sessions })).toBe(false);
  expect(reads).toEqual([]);
});

/** A creation time as Claude Code writes it on Windows: FILETIME units, no prefix. */
const WINDOWS_START = "134091234567890123";
const OTHER_START = "134091234567899999";

/**
 * A Windows caller: pid 20 under process 10, 10 under 9, and so on up. `records` are the
 * processes that are Claude sessions, each named after its pid.
 */
function windowsCaller(records: number[], parents: Record<number, number>) {
  const dir = tempDir();
  mkdirSync(join(dir, "sessions"));
  for (const pid of records)
    writeFileSync(
      join(dir, "sessions", `${pid}.json`),
      JSON.stringify({
        pid,
        sessionId: `session-${pid}`,
        cwd: "/work",
        name: "n",
        procStart: WINDOWS_START,
      }),
    );
  let snapshots = 0;
  let listings = 0;
  return {
    snapshots: () => snapshots,
    listings: () => listings,
    facts: {
      claudeConfigDir: dir,
      pid: 20,
      ppid: 10,
      platform: "win32" as const,
      running: () => true,
      startTicks: (_pid: number): string | null => WINDOWS_START,
      snapshot: (): ((pid: number) => number | null) | null => {
        snapshots += 1;
        return (pid) => parents[pid] ?? null;
      },
      programs: () => {
        listings += 1;
        return Object.entries(parents).map(([pid, parentPid]) => ({
          pid: Number(pid),
          parentPid,
          path: "program",
        }));
      },
      env: {} as Record<string, string>,
    },
  };
}

test("on Windows callerOf walks the whole parent chain, from one snapshot", () => {
  const world = windowsCaller([7], { 20: 10, 10: 9, 9: 8, 8: 7, 7: 6, 6: 5 });
  expect(callerOf(world.facts)).toEqual({
    pid: 7,
    procStart: WINDOWS_START,
    sessionId: "session-7",
    cwd: "/work",
    name: "n",
  });
  expect(world.snapshots()).toBe(1);
  expect(world.listings()).toBe(0);
});

test("a parent that is the session asks Windows for no snapshot", () => {
  const world = windowsCaller([10], { 20: 10, 10: 9 });
  expect(callerOf(world.facts)?.sessionId).toBe("session-10");
  expect(world.snapshots()).toBe(0);
  expect(world.listings()).toBe(0);
});

test("a parent that started after this process took a dead parent's pid: not the session", () => {
  const world = windowsCaller([10], {});
  // This process (20) is older than 10, so the process that made it had 10's number before.
  const startTicks = (pid: number) => (pid === 20 ? "134091234500000000" : WINDOWS_START);
  expect(callerOf({ ...world.facts, startTicks })).toBeNull();
  expect(world.snapshots()).toBe(1);
});

test("an inherited CLAUDE_PID of a session outside a whole chain is refused", () => {
  const world = windowsCaller([77], { 20: 10, 10: 9 });
  // The top of the chain (9, the desktop) is older than the session.
  const startTicks = (pid: number) => (pid === 9 ? "1" : WINDOWS_START);
  expect(callerOf({ ...world.facts, startTicks, env: { CLAUDE_PID: "77" } })).toBeNull();
  expect(world.listings()).toBe(0);
});

test("a chain cut by Git Bash is joined to the session CLAUDE_PID names", () => {
  // 10 is the script's shell; its parent (9) has ended.
  const world = windowsCaller([77], { 20: 10, 10: 9 });
  const startTicks = (pid: number) => (pid === 77 ? WINDOWS_START : OTHER_START);
  const facts = {
    ...world.facts,
    startTicks,
    running: (pid: number) => pid !== 9,
    env: { CLAUDE_PID: "77" },
  };
  expect(callerOf(facts)?.sessionId).toBe("session-77");
});

test("CLAUDE_PID of an outer session never wins over the nearer one", () => {
  // A nested claude (9) inside an outer one (7) may inherit the outer value.
  const world = windowsCaller([9, 7], { 20: 10, 10: 9, 9: 8, 8: 7 });
  expect(callerOf({ ...world.facts, env: { CLAUDE_PID: "7" } })?.sessionId).toBe("session-9");
});

test("where kernel32 cannot be asked, one listing gives the whole chain", () => {
  const world = windowsCaller([7], { 20: 10, 10: 9, 9: 8, 8: 7 });
  const facts = { ...world.facts, snapshot: () => null };
  expect(callerOf(facts)?.sessionId).toBe("session-7");
  expect(world.listings()).toBe(1);
});

test("a chain that loops ends without a session", () => {
  const world = windowsCaller([], { 20: 10, 10: 9, 9: 10 });
  expect(callerOf(world.facts)).toBeNull();
});

test("on Windows a claim is live or gone by its process's start time, as on Linux", () => {
  const claim = { pid: 7, procStart: WINDOWS_START, sessionId: "s" };
  const windows = (start: string | null) => ({
    platform: "win32" as const,
    running: () => true,
    startTicks: () => start,
    refusedProgram: () => null,
  });
  // The same start: the claimer's own process.
  expect(claimLive(claim, windows(WINDOWS_START))).toBe(true);
  expect(claimGone(claim, windows(WINDOWS_START))).toBe(false);
  // Another start: the pid was reused.
  expect(claimLive(claim, windows(OTHER_START))).toBe(false);
  expect(claimGone(claim, windows(OTHER_START))).toBe(true);
  // Unreadable is unknown, never gone.
  expect(claimLive(claim, windows(null))).toBe(true);
  expect(claimGone(claim, windows(null))).toBe(false);
  // An older claim holds no start time: judged by its pid.
  const older = { ...claim, procStart: null };
  expect(claimLive(older, windows(OTHER_START))).toBe(true);
  expect(claimGone(older, windows(OTHER_START))).toBe(false);
  expect(claimLive(older, { ...windows(OTHER_START), running: () => false })).toBe(false);
  expect(claimGone(older, { ...windows(OTHER_START), running: () => false })).toBe(true);
  // Windows refuses to open the pid: a system program took it.
  const refused = (program: string) => ({ ...windows(null), refusedProgram: () => program });
  expect(claimGone(claim, refused("svchost.exe"))).toBe(true);
  expect(claimGone(claim, refused("claude.exe"))).toBe(false);
});

test("on Windows a claim stays with its process across /clear, and moves to a resumed one", () => {
  const claim = { pid: 7, procStart: WINDOWS_START, sessionId: "before" };
  const cleared = { sessionId: "after", pid: 7, procStart: WINDOWS_START, crewId: null };
  expect(claimHeldBy(claim, cleared)).toBe(true);
  // A resume keeps the session id in a new process. Here Windows gave it no new pid to tell
  // them apart, only the start time.
  const resumed = { sessionId: "before", pid: 7, procStart: OTHER_START, crewId: null };
  const isGone = (one: Parameters<typeof claimGone>[0]) =>
    claimGone(one, { platform: "win32", running: () => true, startTicks: () => OTHER_START });
  expect(claimHeldBy(claim, resumed)).toBe(false);
  expect(resumedClaim(claim, resumed, isGone)).toBe(true);
});

test("sessionEnded on Windows: a reused pid ends the claim, unless the session runs again", () => {
  const claim = { pid: 5, procStart: WINDOWS_START, sessionId: "child" };
  const facts = (folder: ReturnType<typeof sessionsFolder>) => ({
    ...folder,
    platform: "win32" as const,
    startTicks: () => OTHER_START,
  });
  expect(sessionEnded(claim, facts(sessionsFolder([], [5])))).toBe(true);
  expect(sessionEnded(claim, facts(sessionsFolder([[77, "child"]], [5, 77])))).toBe(false);
});
