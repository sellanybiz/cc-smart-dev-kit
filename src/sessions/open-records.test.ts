/**
 * The records of the open plain-terminal sessions: real files in temp folders, and fake
 * processes, so every case runs on any system.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import {
  keptBaseUrl,
  listOpenRecords,
  type OpenRecord,
  openProcessGone,
  openRecordPath,
  readOpenRecord,
  removeOpenRecord,
  returnOf,
  type SweepFacts,
  sweepOpenRecords,
  withOpenRecords,
  writeOpenRecord,
} from "./open-records";

const ONE = "11111111-2222-3333-4444-555555555555";
const TWO = "66666666-7777-8888-9999-000000000000";
/** 2026-01-01T00:00:00Z, and the same moment as a Windows FILETIME. */
const MIDNIGHT = 1_767_225_600_000;
const MIDNIGHT_FILETIME = "134116992000000000";
/** Eleven hours after `MIDNIGHT`, as a Windows FILETIME. */
const ELEVEN_FILETIME = "134117388000000000";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function record(over: Partial<OpenRecord> = {}): OpenRecord {
  return {
    sessionId: ONE,
    pid: 100,
    procStart: MIDNIGHT_FILETIME,
    at: MIDNIGHT + 6 * HOUR,
    cwd: "/work/my-app",
    mainCheckout: "/work/my-app",
    name: "Fix the login bug",
    mode: null,
    model: null,
    finished: true,
    turn: false,
    used: true,
    agents: [],
    tasks: 0,
    baseUrl: null,
    end: null,
    ...over,
  };
}

async function stateWith(...records: OpenRecord[]): Promise<string> {
  const stateDir = tempDir("open-records");
  await withOpenRecords(stateDir, async () => {
    for (const one of records) await writeOpenRecord(stateDir, one);
  });
  return stateDir;
}

describe("the record files", () => {
  test("a record written reads back whole, and a removed one is gone", async () => {
    const written = record({
      mode: "plan",
      model: "claude-opus-4-5[1m]",
      turn: true,
      agents: ["a1"],
      tasks: 2,
      baseUrl: "http://127.0.0.1:20100",
      end: { at: MIDNIGHT + 7 * HOUR, reason: "other", shutdown: true },
    });
    const stateDir = await stateWith(written);
    expect(readOpenRecord(stateDir, ONE)).toEqual(written);
    expect(openRecordPath(stateDir, ONE)).toBe(join(stateDir, "open-sessions", `${ONE}.json`));
    removeOpenRecord(stateDir, ONE);
    expect(readOpenRecord(stateDir, ONE)).toBeNull();
    expect(listOpenRecords(stateDir)).toEqual({ records: [], damaged: [] });
  });

  test("a record an older build wrote says it was used when a turn finished or runs", async () => {
    const stateDir = await stateWith(record());
    for (const [finished, turn, used] of [
      [true, false, true],
      [false, true, true],
      [false, false, false],
    ] as const) {
      const { used: _none, ...older } = record({ finished, turn });
      writeFileSync(openRecordPath(stateDir, ONE) ?? "", JSON.stringify(older));
      expect(readOpenRecord(stateDir, ONE)?.used).toBe(used);
    }
  });

  test("a damaged file is named and skipped, and the others are read", async () => {
    const stateDir = await stateWith(record());
    const half = join(stateDir, "open-sessions", `${TWO}.json`);
    writeFileSync(half, '{"sessionId":');
    const wrong = join(stateDir, "open-sessions", "aaaaaaaa.json");
    writeFileSync(wrong, JSON.stringify({ ...record(), pid: "100" }));
    const listed = listOpenRecords(stateDir);
    expect(listed.records.map((one) => one.sessionId)).toEqual([ONE]);
    expect(listed.damaged.sort()).toEqual([half, wrong].sort());
    expect(readOpenRecord(stateDir, TWO)).toBeNull();
  });

  test("a text that is no session id names no file", () => {
    expect(openRecordPath("/state", "../../escape")).toBeNull();
    expect(openRecordPath("/state", "short")).toBeNull();
  });

  test("no folder yet: nothing is listed", () => {
    expect(listOpenRecords(tempDir("open-none"))).toEqual({ records: [], damaged: [] });
  });

  test("a base URL that may hold a secret is never written down", () => {
    expect(keptBaseUrl(undefined)).toBeNull();
    expect(keptBaseUrl("")).toBeNull();
    expect(keptBaseUrl("http://127.0.0.1:20100/p/cheap")).toBe("http://127.0.0.1:20100/p/cheap");
    for (const url of [
      "https://user:dummy-password@gateway.example.com",
      "https://gateway.example.com/?key=dummy",
      "not a url",
    ]) {
      expect(keptBaseUrl(url)).toBe("not kept");
    }
  });
});

describe("whether a record's process is gone", () => {
  const facts = (start: string | null, alive = true) => ({
    platform: "win32" as const,
    running: () => alive,
    startTicks: () => start,
    refusedProgram: () => null as string | null,
    uptimeSeconds: 60,
  });

  test("no process, or one that started at another time", () => {
    expect(openProcessGone(record(), facts(MIDNIGHT_FILETIME, false))).toBe(true);
    expect(openProcessGone(record(), facts("134116992000000001"))).toBe(true);
    expect(openProcessGone(record(), facts(MIDNIGHT_FILETIME))).toBe(false);
  });

  test("a start time that cannot be read is unknown for a record written since the boot", () => {
    const written = record({ at: Date.now() - 1000 });
    expect(openProcessGone(written, facts(null))).toBe(false);
    // Written before this boot: no process of that time runs now.
    expect(openProcessGone(record(), facts(null))).toBe(true);
  });

  test("Windows refuses the pid: gone for a system program, never for one that can be Claude", () => {
    const written = record({ at: Date.now() - 1000 });
    const refused = (program: string) => ({ ...facts(null), refusedProgram: () => program });
    expect(openProcessGone(written, refused("spoolsv.exe"))).toBe(true);
    expect(openProcessGone(written, refused("claude.exe"))).toBe(false);
  });

  test("a record with no start time is judged by its pid", () => {
    expect(openProcessGone(record({ procStart: null }), facts(MIDNIGHT_FILETIME))).toBe(false);
  });
});

test.each([
  ["no end was seen", null, "back", "back"],
  ["a shutdown ended it", true, "back", "back"],
  ["the person closed it", false, "closed", "closed"],
  ["nothing answered at the end", null, "back", "guess"],
] as const)("what a record says of a gone session: %s", (name, shutdown, windows, linux) => {
  const end = name === "no end was seen" ? null : { at: 1, reason: "other", shutdown };
  expect(returnOf(record({ end }), "win32")).toBe(windows);
  expect(returnOf(record({ end }), "linux")).toBe(linux);
});

describe("the sweep", () => {
  const NOW = MIDNIGHT + 10 * HOUR;
  /** The pids that run, with their start times; every other pid has no process. */
  function facts(running: Record<number, string>, over: Partial<SweepFacts> = {}): SweepFacts {
    return {
      platform: "win32",
      now: NOW,
      ownPid: null,
      running: (pid) => pid in running,
      startTicks: (pid) => running[pid] ?? null,
      ...over,
    };
  }
  const sweep = (stateDir: string, known: SweepFacts) => sweepOpenRecords(stateDir, known, 1000);
  /** A first sighting: gone, with nothing yet known of a shutdown. */
  const seen = { at: NOW, reason: "gone", shutdown: null };
  const own = (over: Partial<SweepFacts> = {}) =>
    facts({ 7: MIDNIGHT_FILETIME }, { ownPid: 7, ...over });

  test("Windows: the first sighting marks a record gone, and leaves open whether a shutdown did it", async () => {
    const stateDir = await stateWith(record());
    await sweep(stateDir, own());
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual(seen);
  });

  test("Windows: a sweep 60 s later, the PC still on, confirms the person closed it", async () => {
    const stateDir = await stateWith(record());
    await sweep(stateDir, own());
    await sweep(stateDir, own({ now: NOW + 60_000 }));
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual({
      at: NOW,
      reason: "gone",
      shutdown: false,
    });
  });

  test("Windows: 59 s later it is not confirmed yet", async () => {
    const stateDir = await stateWith(record());
    await sweep(stateDir, own());
    await sweep(stateDir, own({ now: NOW + 59_000 }));
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual(seen);
  });

  test("Windows: a restart between the two sightings keeps the session coming back", async () => {
    const stateDir = await stateWith(record());
    await sweep(stateDir, own());
    // The only process that runs now started after the sighting.
    await sweep(stateDir, facts({ 8: ELEVEN_FILETIME }, { ownPid: 8, now: NOW + 2 * HOUR }));
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual(seen);
  });

  test("Windows: another open record that still runs proves it too", async () => {
    const other = record({ sessionId: TWO, pid: 200 });
    const stateDir = await stateWith(record(), other);
    await sweep(stateDir, facts({ 200: MIDNIGHT_FILETIME }));
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual(seen);
    expect(readOpenRecord(stateDir, TWO)).toEqual(other);
  });

  test("Windows: a record written before every running process stays without an end", async () => {
    // Fast Startup: the uptime says the PC never stopped, and it did.
    const before = record({ at: MIDNIGHT - HOUR });
    const stateDir = await stateWith(before);
    await sweep(stateDir, own({ uptimeSeconds: 10 * 24 * 3600 }));
    await sweep(stateDir, own({ uptimeSeconds: 10 * 24 * 3600, now: NOW + 60_000 }));
    expect(readOpenRecord(stateDir, ONE)).toEqual(before);
  });

  test("Windows: with no process to prove anything, no record gets an end", async () => {
    const stateDir = await stateWith(record());
    await sweep(stateDir, facts({}));
    expect(readOpenRecord(stateDir, ONE)?.end).toBeNull();
  });

  test("elsewhere the uptime tells: written since the start of the machine, or before it", async () => {
    const stateDir = await stateWith(
      record({ at: NOW - HOUR }),
      record({ sessionId: TWO, pid: 200, at: NOW - 3 * HOUR }),
    );
    await sweep(stateDir, facts({}, { platform: "linux", uptimeSeconds: 2 * 3600 }));
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual(seen);
    expect(readOpenRecord(stateDir, TWO)?.end).toBeNull();
  });

  test("Linux and macOS: the files decide between the two sightings, then it is closed", async () => {
    const stateDir = await stateWith(record({ at: NOW - HOUR }));
    const linux = { platform: "linux" as const, uptimeSeconds: 2 * 3600 };
    const says = () => returnOf(readOpenRecord(stateDir, ONE) ?? record(), "linux");
    await sweep(stateDir, facts({}, linux));
    expect(says()).toBe("guess");
    await sweep(stateDir, facts({}, { ...linux, now: NOW + 60_000 }));
    expect(says()).toBe("closed");
  });

  test("Linux and macOS: a record from before the start still comes back, as with no sweep", async () => {
    const before = record({ at: NOW - 3 * HOUR });
    const stateDir = await stateWith(before);
    const linux = { platform: "linux" as const, uptimeSeconds: 2 * 3600 };
    await sweep(stateDir, facts({}, linux));
    await sweep(stateDir, facts({}, { ...linux, now: NOW + 60_000 }));
    expect(readOpenRecord(stateDir, ONE)).toEqual(before);
    expect(returnOf(before, "linux")).toBe("back");
  });

  test("an end SessionEnd wrote with its answer is never changed", async () => {
    const written = record({ end: { at: MIDNIGHT + 7 * HOUR, reason: "other", shutdown: true } });
    const stateDir = await stateWith(written);
    await sweep(stateDir, own());
    await sweep(stateDir, own({ now: NOW + 60_000 }));
    expect(readOpenRecord(stateDir, ONE)).toEqual(written);
  });

  test("Windows: an end whose shutdown answer never came is closed once the PC is seen still on", async () => {
    // The X of a window: the hook was cut off after the end was on disk, before Windows answered.
    const cut = { at: MIDNIGHT + 7 * HOUR, reason: "other", shutdown: null };
    const stateDir = await stateWith(record({ at: cut.at, end: cut }));
    await sweep(stateDir, own());
    expect(readOpenRecord(stateDir, ONE)?.end).toEqual({ ...cut, shutdown: false });
  });

  test("Linux and macOS: an end with no answer stays for the files to decide", async () => {
    const end = { at: NOW - HOUR, reason: "other", shutdown: null };
    const written = record({ at: end.at, end });
    const stateDir = await stateWith(written);
    const linux = { platform: "linux" as const, uptimeSeconds: 2 * 3600 };
    await sweep(stateDir, facts({}, linux));
    expect(readOpenRecord(stateDir, ONE)).toEqual(written);
  });

  test("a gone process's record goes after 14 days; a running one's stays however old", async () => {
    const old = NOW - 14 * DAY - HOUR;
    const stateDir = await stateWith(
      record({ at: old }),
      record({ sessionId: TWO, pid: 200, at: old }),
      record({
        sessionId: "aaaaaaaa-1111",
        pid: 300,
        at: old,
        end: { at: NOW - 13 * DAY, reason: "other", shutdown: true },
      }),
    );
    await sweep(stateDir, facts({ 200: MIDNIGHT_FILETIME }));
    expect(
      listOpenRecords(stateDir)
        .records.map((one) => one.sessionId)
        .sort(),
    ).toEqual([TWO, "aaaaaaaa-1111"]);
  });

  test("with nothing to change, no lock is taken and no file is written", async () => {
    const stateDir = tempDir("open-quiet");
    await sweep(stateDir, facts({}));
    expect(existsSync(join(stateDir, "open-sessions.lock"))).toBe(false);
    mkdirSync(join(stateDir, "open-sessions"));
    const text = `${JSON.stringify(record({ pid: 200 }))}\n`;
    writeFileSync(join(stateDir, "open-sessions", `${ONE}.json`), text);
    await sweep(stateDir, facts({ 200: MIDNIGHT_FILETIME }));
    expect(readFileSync(join(stateDir, "open-sessions", `${ONE}.json`), "utf8")).toBe(text);
    expect(existsSync(join(stateDir, "open-sessions.lock"))).toBe(false);
  });
});
