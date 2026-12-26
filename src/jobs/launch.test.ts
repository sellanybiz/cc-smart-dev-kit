import { dlopen } from "bun:ffi";
import { describe, expect, spyOn, test } from "bun:test";
import * as childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import {
  ancestorPids,
  isInsideHeavyJob,
  type ProcFacts,
  parentPidFromStat,
  readProcStat,
  type StatReader,
} from "./ancestry";
import { ESCAPE_CHECK_MS, escapedMembers, type SignalSource, spawnAndWait } from "./launch";
import { JOBS_SLICE, type ScopeHandle } from "./limits";
import type { WindowsFacts } from "./windows";

describe("ancestry: is this job inside another one?", () => {
  test("reads the parent after the LAST bracket, whatever the command name holds", () => {
    expect(parentPidFromStat("100 (tsgo) S 99 100 1 0")).toBe(99);
    expect(parentPidFromStat("100 (a) S 7 (b) R 5) S 42 100 1 0")).toBe(42);
    expect(parentPidFromStat("garbage")).toBeNull();
  });

  test("walks the parent chain to the top, and stops on a loop", () => {
    expect(ancestorPids(50, procTree({ 1: 0, 10: 1, 20: 10, 50: 20 }))).toEqual([20, 10, 1]);
    expect(ancestorPids(5, procTree({ 5: 6, 6: 7, 7: 6 }))).toEqual([6, 7]);
  });

  test("is nested when an ancestor holds a lease; its own lease is not nesting", async () => {
    const readStat = procTree({ 1: 0, 10: 1, 20: 10, 50: 20 });
    const ask = (holders: number[]) =>
      isInsideHeavyJob({
        holderPids: () => Promise.resolve(new Set(holders)),
        pid: 50,
        platform: "linux",
        readStat,
      });
    expect(await ask([10, 999])).toBe(true);
    expect(await ask([50, 999])).toBe(false);
  });

  test("does not look off Linux", async () => {
    let asked = false;
    const nested = await isInsideHeavyJob({
      holderPids: () => {
        asked = true;
        return Promise.resolve(new Set([10]));
      },
      pid: 50,
      platform: "darwin",
      readStat: procTree({ 50: 10, 10: 1 }),
    });
    expect(nested).toBe(false);
    expect(asked).toBe(false);
  });

  test.if(process.platform === "linux")("reads the real /proc: the parent comes first", () => {
    expect(ancestorPids(process.pid, readProcStat)[0]).toBe(process.ppid);
  });
});

/**
 * Windows has no signals and no process groups: `spawnAndWait` ends a job's tree with `taskkill`
 * there (the Windows block below). A test that needs a real one is skipped there, and would leave
 * its shells running.
 */
const NO_SIGNALS = process.platform === "win32";

/** Bun text that writes its own pid into the file it is given. */
const WRITE_PID = `require("node:fs").writeFileSync(process.argv[1], String(process.pid))`;

describe("spawnAndWait: real children", () => {
  test("returns the child's exit code, and no signal", async () => {
    expect(await spawnAndWait(["sh", "-c", "exit 3"], new EventEmitter())).toEqual({
      code: 3,
      leftovers: false,
      sentOn: false,
      signal: null,
    });
  });

  test.skipIf(NO_SIGNALS)(
    "returns 128 + n for a child killed by a signal, and names it",
    async () => {
      expect(await spawnAndWait(["sh", "-c", "kill -TERM $$"], new EventEmitter())).toEqual({
        code: 143,
        leftovers: false,
        sentOn: false, // nobody here sent it on: the job killed itself
        signal: "SIGTERM",
      });
    },
  );

  test("returns 127 for a command that does not exist, and says why", async () => {
    const said: string[] = [];
    expect(
      await spawnAndWait(["cc-smart-dev-kit-no-such-command-xyz"], new EventEmitter(), (line) =>
        said.push(line),
      ),
    ).toEqual({ code: 127, leftovers: false, sentOn: false, signal: null });
    expect(said).toEqual(["could not start cc-smart-dev-kit-no-such-command-xyz: ENOENT"]);
  });

  test.skipIf(NO_SIGNALS)(
    "sends SIGTERM on to the child, and lets go of its listeners after",
    async () => {
      const signals = new EventEmitter();
      const running = spawnAndWait(["sleep", "30"], signals);
      expect(signals.listenerCount("SIGTERM")).toBe(1);
      signals.emit("SIGTERM");
      expect(await running).toEqual({
        code: 143,
        leftovers: false,
        sentOn: true,
        signal: "SIGTERM",
      });
      expect(signals.listenerCount("SIGTERM")).toBe(0);
      expect(signals.listenerCount("SIGHUP")).toBe(0);
      expect(signals.listenerCount("SIGINT")).toBe(0);
    },
  );

  test.skipIf(NO_SIGNALS)("sends SIGHUP on", async () => {
    const signals = new EventEmitter();
    const running = spawnAndWait(["sleep", "30"], signals);
    signals.emit("SIGHUP");
    expect(await running).toEqual({ code: 129, leftovers: false, sentOn: true, signal: "SIGHUP" });
  });

  // In its own session the job no longer gets the terminal's Ctrl+C: `job run` sends it
  // on, once (a test runner reads a second one as "force quit").
  test.skipIf(NO_SIGNALS)("sends SIGINT on, once", async () => {
    const signals: EventEmitter & SignalSource = new EventEmitter();
    const running = spawnAndWait(["sleep", "30"], signals);
    expect(signals.listenerCount("SIGINT")).toBe(1);
    signals.emit("SIGINT");
    expect(await running).toEqual({ code: 130, leftovers: false, sentOn: true, signal: "SIGINT" });
  });

  test.skipIf(NO_SIGNALS)("starts the job in a process group of its own", async () => {
    const dir = tempDir("group");
    const out = join(dir, "ids");
    // ps prints the job's pid and its group: one and the same.
    const { code } = await spawnAndWait(
      ["sh", "-c", `ps -o pid=,pgid= -p $$ > "${out}"`],
      new EventEmitter(),
    );
    expect(code).toBe(0);
    const [pid, pgid] = readFileSync(out, "utf8").trim().split(/\s+/);
    expect(pgid).toBe(pid);
    expect(Number(pgid)).not.toBe(process.pid);
  });

  // A test runner's workers, a build's helpers: they hold the memory too.
  test.skipIf(NO_SIGNALS)(
    "sends a signal to the whole group, workers too, and ends once they are gone",
    async () => {
      const dir = tempDir("group");
      const pidFile = join(dir, "worker");
      const signals = new EventEmitter();
      // A long grace: only the signal to the group can end this test in time.
      const running = spawnAndWait(
        ["sh", "-c", `sleep 30 & echo $! > "${pidFile}"; wait`],
        signals,
        () => undefined,
        { leftoverGraceMs: 60_000 },
      );
      const worker = await waitForPid(pidFile);
      signals.emit("SIGTERM");
      expect(await running).toEqual({
        code: 143,
        leftovers: false,
        sentOn: true,
        signal: "SIGTERM",
      });
      expect(isRunning(worker)).toBe(false);
    },
  );

  test.skipIf(NO_SIGNALS)(
    "a job that died of the signal it was sent, and left a process behind: both facts",
    async () => {
      const dir = tempDir("group");
      const pidFile = join(dir, "worker");
      const signals = new EventEmitter();
      // The job's own process dies of the SIGTERM sent on to its group; the child that
      // ignores SIGTERM lives on, so the memory is only free once it is stopped too. A short
      // grace: only the leftover stop can end this test in time. The child writes its own pid
      // only once its trap is set: a SIGTERM that came sooner (a loaded machine) would end it
      // too, and there would be no leftover to stop.
      const running = spawnAndWait(
        [
          "sh",
          "-c",
          `sh -c 'trap "" TERM; echo $$ > "${pidFile}"; while :; do sleep 1; done' & exec sleep 30`,
        ],
        signals,
        () => undefined,
        { leftoverGraceMs: 100, killWaitMs: 2_000 },
      );
      const worker = await waitForPid(pidFile);
      signals.emit("SIGTERM");
      expect(await running).toEqual({
        code: 143,
        leftovers: true,
        sentOn: true,
        signal: "SIGTERM",
      });
      expect(isRunning(worker)).toBe(false);
    },
  );

  test.skipIf(NO_SIGNALS)(
    "gives back only once the leftovers are gone: stopped after a short grace",
    async () => {
      const dir = tempDir("group");
      const pidFile = join(dir, "worker");
      const said: string[] = [];
      // The first process ends at once; its worker would run on for 30 s.
      const end = await spawnAndWait(
        ["sh", "-c", `sleep 30 & echo $! > "${pidFile}"`],
        new EventEmitter(),
        (line) => said.push(line),
        { leftoverGraceMs: 100, killWaitMs: 2_000 },
      );
      expect(end).toEqual({ code: 0, leftovers: true, sentOn: false, signal: null });
      expect(isRunning(Number(readFileSync(pidFile, "utf8")))).toBe(false);
      expect(said).toEqual([
        "the job left processes running: stopping them, so its memory is free",
      ]);
    },
  );
});

/**
 * A job in a systemd scope (`limits.ts`): the signals go to the process group AND through the
 * scope, and the job is over only once the scope is empty too. The scope here is a fake that
 * records its signals; the real one is proved by `live-systemd.test.ts`.
 */
describe("spawnAndWait in a scope", () => {
  /** A fake scope: `empty` says what `isEmpty` answers; `alsoStops` runs on each kill. */
  function fakeScope(
    options: { empty?: () => boolean; alsoStops?: (s: NodeJS.Signals) => void } = {},
  ) {
    const kills: NodeJS.Signals[] = [];
    const scope: ScopeHandle = {
      kill: (signal) => {
        kills.push(signal);
        options.alsoStops?.(signal);
      },
      isEmpty: options.empty ?? (() => true),
    };
    return { kills, scope };
  }

  test("an exit code passes through, and a scope that is empty is never signalled", async () => {
    for (const code of [0, 1, 130]) {
      const { kills, scope } = fakeScope();
      const end = await spawnAndWait(["sh", "-c", `exit ${code}`], new EventEmitter(), undefined, {
        scope,
      });
      expect(end).toEqual({ code, leftovers: false, sentOn: false, signal: null });
      expect(kills).toEqual([]);
    }
  });

  test.skipIf(NO_SIGNALS)(
    "a job the kernel killed ends with 137 and its signal, with nobody's stop claimed",
    async () => {
      const { scope } = fakeScope();
      const end = await spawnAndWait(["sh", "-c", "kill -KILL $$"], new EventEmitter(), undefined, {
        scope,
      });
      expect(end).toEqual({ code: 137, leftovers: false, sentOn: false, signal: "SIGKILL" });
    },
  );

  /** The job: counts each INT it gets, and ends when `stop` appears. */
  const counting = (pidFile: string, counted: string, stop: string) =>
    `trap 'echo x >> "${counted}"' INT; echo $$ > "${pidFile}"; while [ ! -e "${stop}" ]; do sleep 0.05; done`;
  /** A scope whose kill reaches `pidFile`'s process some milliseconds later, as `systemctl kill` did live. */
  const deliveringScope = (pidFile: string) =>
    fakeScope({
      // A shell merges two signals that arrive together into one trap run; these do not, so a
      // second delivery would count.
      alsoStops: (signal) => {
        setTimeout(() => process.kill(Number(readFileSync(pidFile, "utf8")), signal), 150);
      },
    });

  // A signal sent to both the group and the scope would run a tool's INT handler twice, and a
  // tool that reads a second Ctrl+C as "force quit" would quit. The wrapper forwards to the
  // process group only.
  test.skipIf(NO_SIGNALS)(
    "one forwarded signal reaches the job once, and the scope is not signalled",
    async () => {
      const dir = tempDir("scope-once");
      const [pidFile, counted, stop] = ["pid", "count", "stop"].map((name) => join(dir, name)) as [
        string,
        string,
        string,
      ];
      const { kills, scope } = deliveringScope(pidFile);
      const signals = new EventEmitter();
      const running = spawnAndWait(
        ["sh", "-c", counting(pidFile, counted, stop)],
        signals,
        undefined,
        {
          scope,
        },
      );
      await waitForPid(pidFile);
      signals.emit("SIGINT");
      await Bun.sleep(400); // a second delivery, if there were one, has long arrived
      writeFileSync(stop, "");
      expect(await running).toMatchObject({ code: 0, leftovers: false });
      expect(kills).toEqual([]);
      expect(readFileSync(counted, "utf8")).toBe("x\n");
    },
  );

  // A nested `job run` runs inside the outer job, so the outer scope holds its processes too, and
  // its own wrapper forwards to its own group. A scope kill from the outer wrapper would reach
  // the nested job a second time.
  test.skipIf(NO_SIGNALS)(
    "a nested job run gets one forwarded signal once: the outer wrapper has a scope",
    async () => {
      const dir = tempDir("scope-nested");
      const [pidFile, counted, stop, relay, outerReady] = [
        "pid",
        "count",
        "stop",
        "relay",
        "outer-ready",
      ].map((name) => join(dir, name)) as [string, string, string, string, string];
      // The outer scope holds the nested job: its kill reaches it.
      const { kills, scope } = deliveringScope(pidFile);
      const outerSignals = new EventEmitter();
      const nestedSignals = new EventEmitter();
      // The nested wrapper (no scope) runs the counting job in a group of its own.
      const nested = spawnAndWait(["sh", "-c", counting(pidFile, counted, stop)], nestedSignals);
      // The outer job holds the nested wrapper: it gets the group's INT and the wrapper catches it.
      // The outer job says it is ready only after its INT trap is in place: a signal that reaches a
      // shell before then ends it (the default action), and the relay below is never touched.
      const outer = spawnAndWait(
        [
          "sh",
          "-c",
          `trap 'touch "${relay}"' INT; touch "${outerReady}"; while [ ! -e "${stop}" ]; do sleep 0.05; done`,
        ],
        outerSignals,
        undefined,
        { scope },
      );
      await waitForPid(pidFile);
      expect(await until(() => existsSync(outerReady), 5_000)).toBe(true);
      outerSignals.emit("SIGINT");
      // The INT the outer wrapper sent to its group reaches the nested wrapper, which forwards it.
      expect(await until(() => existsSync(relay), 5_000)).toBe(true);
      nestedSignals.emit("SIGINT");
      await Bun.sleep(400);
      writeFileSync(stop, "");
      await Promise.all([outer, nested]);
      expect(kills).toEqual([]);
      expect(readFileSync(counted, "utf8")).toBe("x\n");
    },
  );

  test.skipIf(NO_SIGNALS)(
    "a process that left the group is stopped through the scope, and the job waits for it",
    async () => {
      // `setsid` puts the worker in a session of its own: no signal to the job's group reaches it.
      const dir = tempDir("scope-leftover");
      const pidFile = join(dir, "worker");
      const worker = () => Number(readFileSync(pidFile, "utf8"));
      const { kills, scope } = fakeScope({
        empty: () => existsSync(pidFile) && !isRunning(worker()),
        alsoStops: (signal) => {
          if (existsSync(pidFile)) process.kill(worker(), signal);
        },
      });
      const said: string[] = [];
      const end = await spawnAndWait(
        ["sh", "-c", `setsid sleep 30 & echo $! > "${pidFile}"`],
        new EventEmitter(),
        (line) => said.push(line),
        { scope, leftoverGraceMs: 100, killWaitMs: 2_000 },
      );
      expect(end).toEqual({ code: 0, leftovers: true, sentOn: false, signal: null });
      expect(kills[0]).toBe("SIGTERM");
      expect(isRunning(worker())).toBe(false);
      expect(said).toEqual([
        "the job left processes running: stopping them, so its memory is free",
      ]);
    },
  );

  test("a scope that never empties: SIGTERM, then SIGKILL, then it gives up with a line", async () => {
    const { kills, scope } = fakeScope({ empty: () => false });
    const said: string[] = [];
    const end = await spawnAndWait(
      ["sh", "-c", "exit 0"],
      new EventEmitter(),
      (line) => said.push(line),
      { scope, leftoverGraceMs: 50, killWaitMs: 100 },
    );
    expect(end).toEqual({ code: 0, leftovers: true, sentOn: false, signal: null });
    expect(kills).toEqual(["SIGTERM", "SIGKILL"]);
    expect(said).toEqual([
      "the job left processes running: stopping them, so its memory is free",
      "some of the job's processes still run: its memory is given back anyway",
    ]);
  });

  test("no scope: the group alone, as before", async () => {
    const end = await spawnAndWait(["sh", "-c", "exit 4"], new EventEmitter(), undefined, {
      scope: null,
    });
    expect(end.code).toBe(4);
  });
});

/**
 * A process of the job's group that runs outside the jobs' slice (`escapedMembers`): a wrapper's
 * own `systemd-run --scope` made a scope beside the slice, so the cap does not hold it. It is
 * warned once and never touched while the job runs; the leftover stop reaches it through the
 * group when the job is over. `/proc` is faked here (the real one is `live-systemd.test.ts`).
 */
describe("a process of the job's group outside the slice", () => {
  const SLICE = "test_jobs.slice";
  const MANAGER = "/user.slice/user-1000.slice/user@1000.service";
  const OUTSIDE = `${MANAGER}/app.slice/run-r42.scope`;
  /** Where the caller of `job run` runs: outside the slice, as a terminal's own scope does. */
  const CALLER = `${MANAGER}/app.slice/terminal.scope`;

  /**
   * Fake `/proc` with one process, `member()`, in group `pgid()`, in the cgroup `path`. This
   * process, the wrapper, runs in the cgroup `self`.
   */
  function fakeProc(
    member: () => number | null,
    pgid: () => number,
    path: string | null,
    name = "sleep",
    self = CALLER,
  ): ProcFacts & { reads: { pids: number; self: number } } {
    const reads = { pids: 0, self: 0 };
    return {
      pids: () => {
        reads.pids += 1;
        const pid = member();
        return pid === null ? [] : [pid];
      },
      readCgroup: (pid) => {
        if (pid === process.pid) {
          reads.self += 1;
          return `0::${self}\n`;
        }
        return path === null ? null : `0::${path}\n`;
      },
      readStat: (pid) => `${pid} (${name}) S 1 ${pgid()} ${pgid()} 0 -1`,
      reads,
    };
  }

  /**
   * A job that writes its own pid (the group's) and then runs for `seconds`. One native process
   * with no children: a faked `linux` starts the job detached, and on a real Windows each program
   * a detached job starts opens a window of its own.
   */
  const lasting = (dir: string, seconds: number): [string, ...string[]] => [
    process.execPath,
    "-e",
    `${WRITE_PID}; await Bun.sleep(${seconds * 1000});`,
    join(dir, "group"),
  ];
  const groupOf = (dir: string) => () => Number(readFileSync(join(dir, "group"), "utf8"));
  const memberOf = (dir: string) => () => (existsSync(join(dir, "group")) ? groupOf(dir)() : null);
  const emptyScope: ScopeHandle = { isEmpty: () => true, kill: () => undefined };

  const lineFor = (pid: number, unit: string) =>
    `process ${pid} (sleep) runs in ${unit}, outside the heavy jobs' memory cap and CPU quota, until the job ends: a wrapper that starts its own systemd scope should pass --slice=${SLICE}, or run without a scope of its own`;

  test("the check runs every two seconds, one named constant", () => {
    expect(ESCAPE_CHECK_MS).toBe(2_000);
  });

  test("a member in a scope outside the slice is warned about once, with the fix", async () => {
    const dir = tempDir("escape");
    const said: string[] = [];
    const proc = fakeProc(memberOf(dir), groupOf(dir), OUTSIDE);
    const end = await spawnAndWait(
      lasting(dir, 0.4),
      new EventEmitter(),
      (line) => said.push(line),
      { escapeCheckMs: 20, platform: "linux", proc, scope: emptyScope, slice: SLICE },
    );
    expect(end.code).toBe(0);
    expect(said).toEqual([lineFor(groupOf(dir)(), "run-r42.scope")]);
  });

  test("a member whose command name is empty is named by its pid alone, never by ()", async () => {
    const dir = tempDir("escape");
    const said: string[] = [];
    const proc = fakeProc(memberOf(dir), groupOf(dir), OUTSIDE, "");
    await spawnAndWait(lasting(dir, 0.4), new EventEmitter(), (line) => said.push(line), {
      escapeCheckMs: 20,
      platform: "linux",
      proc,
      scope: emptyScope,
      slice: SLICE,
    });
    expect(said).toEqual([lineFor(groupOf(dir)(), "run-r42.scope").replace(" (sleep)", "")]);
  });

  test("the slice named is the jobs' slice unless the caller names another", async () => {
    const dir = tempDir("escape");
    const said: string[] = [];
    await spawnAndWait(lasting(dir, 0.3), new EventEmitter(), (line) => said.push(line), {
      escapeCheckMs: 20,
      platform: "linux",
      proc: fakeProc(memberOf(dir), groupOf(dir), OUTSIDE),
      scope: emptyScope,
    });
    expect(said[0]).toContain(`--slice=${JOBS_SLICE} `.trimEnd());
    expect(said[0]).toEndWith("or run without a scope of its own");
  });

  test("members inside the slice are not warned about, in its scope or a sub-scope of it", async () => {
    for (const path of [
      `${MANAGER}/${SLICE}/run-r1.scope`,
      `${MANAGER}/${SLICE}/run-r1.scope/sub/leaf`,
      `${MANAGER}/${SLICE}`,
    ]) {
      const dir = tempDir("escape");
      const said: string[] = [];
      await spawnAndWait(lasting(dir, 0.3), new EventEmitter(), (line) => said.push(line), {
        escapeCheckMs: 20,
        platform: "linux",
        proc: fakeProc(memberOf(dir), groupOf(dir), path),
        scope: emptyScope,
        slice: SLICE,
      });
      expect([path, said]).toEqual([path, []]);
    }
  });

  test("a nested job, whose wrapper already runs in the slice, is checked with no scope of its own", async () => {
    const dir = tempDir("escape");
    const said: string[] = [];
    const inside = `${MANAGER}/${SLICE}/run-r1.scope`;
    const proc = fakeProc(memberOf(dir), groupOf(dir), OUTSIDE, "sleep", inside);
    await spawnAndWait(lasting(dir, 0.4), new EventEmitter(), (line) => said.push(line), {
      escapeCheckMs: 20,
      platform: "linux",
      proc,
      scope: null,
      slice: SLICE,
    });
    expect(said).toEqual([lineFor(groupOf(dir)(), "run-r42.scope")]);
    // The wrapper's own cgroup is read once for the job, not at every look.
    expect(proc.reads.self).toBe(1);
  });

  test("no scope and a wrapper outside the slice: no look at all", async () => {
    const dir = tempDir("escape");
    const proc = fakeProc(memberOf(dir), groupOf(dir), OUTSIDE);
    await spawnAndWait(lasting(dir, 0.3), new EventEmitter(), undefined, {
      escapeCheckMs: 20,
      platform: "linux",
      proc,
      scope: null,
      slice: SLICE,
    });
    expect(proc.reads.pids).toBe(0);
  });

  test("the job's own process, still where the wrapper started it, is not an escape", async () => {
    // systemd-run puts itself in the scope only after it starts: until then the job's first
    // process shares the caller's cgroup, outside the slice.
    const dir = tempDir("escape");
    const said: string[] = [];
    const proc = fakeProc(memberOf(dir), groupOf(dir), CALLER);
    await spawnAndWait(lasting(dir, 0.3), new EventEmitter(), (line) => said.push(line), {
      escapeCheckMs: 20,
      platform: "linux",
      proc,
      scope: emptyScope,
      slice: SLICE,
    });
    expect(proc.reads.pids).toBeGreaterThan(0);
    expect(said).toEqual([]);
  });

  test("a slice whose name only ends the same is another slice", async () => {
    const dir = tempDir("escape");
    const said: string[] = [];
    await spawnAndWait(lasting(dir, 0.3), new EventEmitter(), (line) => said.push(line), {
      escapeCheckMs: 20,
      platform: "linux",
      proc: fakeProc(memberOf(dir), groupOf(dir), `${MANAGER}/my_${SLICE}/x.scope`),
      scope: emptyScope,
      slice: SLICE,
    });
    expect(said).toHaveLength(1);
  });

  test("a process that is gone between the list and the read is ignored", async () => {
    const dir = tempDir("escape");
    const said: string[] = [];
    // Its stat is gone: no member. Its cgroup file is gone: not judged.
    const noStat: ProcFacts = {
      ...fakeProc(memberOf(dir), groupOf(dir), OUTSIDE),
      readStat: () => null,
    };
    const noCgroup = fakeProc(memberOf(dir), groupOf(dir), null);
    for (const proc of [noStat, noCgroup]) {
      await spawnAndWait(lasting(dir, 0.2), new EventEmitter(), (line) => said.push(line), {
        escapeCheckMs: 20,
        platform: "linux",
        proc,
        scope: emptyScope,
        slice: SLICE,
      });
    }
    expect(said).toEqual([]);
  });

  test("a cgroup that cannot be read as v2 is not judged", () => {
    const proc: ProcFacts = {
      pids: () => [5],
      readCgroup: () => "12:cpu:/a\n1:name=systemd:/b\n",
      readStat: () => "5 (sleep) S 1 9 9 0 -1",
    };
    expect(escapedMembers(9, SLICE, proc)).toEqual([]);
  });

  test("the unit is the last scope or service of the path, and the name is the command's", () => {
    const proc: ProcFacts = {
      pids: () => [5, 6, 7],
      readCgroup: (pid) =>
        ({
          5: `0::${MANAGER}/app.slice/app-x.service/run-r1.scope\n`,
          6: `0::${MANAGER}/app.slice/app-x.service/helper\n`,
          7: "0::/init.scope\n",
        })[pid] ?? null,
      readStat: (pid) => `${pid} (name ${pid}) S 1 9 9 0 -1`,
    };
    expect(escapedMembers(9, SLICE, proc)).toEqual([
      { name: "name 5", pid: 5, unit: "run-r1.scope" },
      { name: "name 6", pid: 6, unit: "app-x.service" },
      { name: "name 7", pid: 7, unit: "init.scope" },
    ]);
  });

  test("never looked at off Linux, with no scope, or once the job is over", async () => {
    const asked = async (options: {
      scope: ScopeHandle | null;
      platform?: NodeJS.Platform;
    }): Promise<number> => {
      const dir = tempDir("escape");
      const proc = fakeProc(memberOf(dir), groupOf(dir), OUTSIDE);
      await spawnAndWait(lasting(dir, 0.3), new EventEmitter(), undefined, {
        escapeCheckMs: 20,
        platform: "linux",
        proc,
        slice: SLICE,
        ...options,
      });
      return proc.reads.pids;
    };
    expect(await asked({ platform: "darwin", scope: emptyScope })).toBe(0);
    expect(await asked({ scope: null })).toBe(0);
    expect(await asked({ platform: "linux", scope: emptyScope })).toBeGreaterThan(0);
    // The timer ends with the job: no look after it, whatever the grace.
    const dir = tempDir("escape");
    const proc = fakeProc(memberOf(dir), groupOf(dir), `${MANAGER}/${SLICE}/x.scope`);
    await spawnAndWait(lasting(dir, 0.2), new EventEmitter(), undefined, {
      escapeCheckMs: 20,
      platform: "linux",
      proc,
      scope: emptyScope,
      slice: SLICE,
    });
    const after = proc.reads.pids;
    await Bun.sleep(100);
    expect(proc.reads.pids).toBe(after);
  });

  // The scope's kill does nothing here: only the signal to the group can end the worker, which
  // is what the leftover stop (`sendAll`) sends, so a member in a scope of its own is reached.
  test.skipIf(NO_SIGNALS)(
    "the leftover stop signals the group, so a member outside the slice ends with the job",
    async () => {
      const dir = tempDir("escape");
      const worker = () => Number(readFileSync(join(dir, "worker"), "utf8"));
      const kills: NodeJS.Signals[] = [];
      const scope: ScopeHandle = {
        isEmpty: () => existsSync(join(dir, "worker")) && !isRunning(worker()),
        kill: (signal) => kills.push(signal),
      };
      const said: string[] = [];
      const proc = fakeProc(
        () => (existsSync(join(dir, "worker")) ? worker() : null),
        groupOf(dir),
        OUTSIDE,
      );
      const end = await spawnAndWait(
        [
          "sh",
          "-c",
          `echo $$ > "${join(dir, "group")}"; sleep 30 & echo $! > "${join(dir, "worker")}"; sleep 0.3`,
        ],
        new EventEmitter(),
        (line) => said.push(line),
        {
          escapeCheckMs: 20,
          killWaitMs: 2_000,
          leftoverGraceMs: 100,
          platform: "linux",
          proc,
          scope,
          slice: SLICE,
        },
      );
      expect(end).toEqual({ code: 0, leftovers: true, sentOn: false, signal: null });
      expect(isRunning(worker())).toBe(false);
      expect(kills).toEqual(["SIGTERM"]);
      expect(said).toEqual([
        lineFor(worker(), "run-r42.scope"),
        "the job left processes running: stopping them, so its memory is free",
      ]);
    },
  );
});

/** Polls `check` until it holds or `ms` pass. */
async function until(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await Bun.sleep(20);
  }
  return check();
}

/** Waits for a pid file a child writes, and returns the pid. */
async function waitForPid(file: string): Promise<number> {
  for (let i = 0; i < 200; i++) {
    if (existsSync(file)) {
      const text = readFileSync(file, "utf8").trim();
      if (text !== "") return Number(text);
    }
    await Bun.sleep(10);
  }
  throw new Error(`no pid in ${file}`);
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Windows: no signals and no process groups to signal, so a stop ends the job's tree with
 * `taskkill` (`windows.ts`). The job shares the console of `job run`, so it is never detached.
 */
describe("spawnAndWait on Windows", () => {
  /** A fake Windows whose `taskkill` ends the job's one process. */
  function windows() {
    const killed: number[] = [];
    const facts: WindowsFacts = {
      powershell: () => null,
      taskkill: (pid) => {
        killed.push(pid);
        process.kill(pid, "SIGKILL");
        return 0;
      },
    };
    return { killed, facts };
  }

  test("SIGINT, SIGTERM and SIGHUP all end the job's tree, and job run ends with it", async () => {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      const dir = tempDir("windows-job");
      const pidFile = join(dir, "pid");
      const signals = new EventEmitter();
      const { killed, facts } = windows();
      const running = spawnAndWait(
        [process.execPath, "-e", `${WRITE_PID}; await Bun.sleep(30_000);`, pidFile],
        signals,
        () => undefined,
        { platform: "win32", windows: facts, leftoverGraceMs: 100, killWaitMs: 2_000 },
      );
      const pid = await waitForPid(pidFile);
      signals.emit(signal);
      // The code is what the runtime reports for a forced end: a SIGKILL death (128 + 9) where
      // there are signals, exit 1 on Windows. The sender is not named either way: what ended the
      // tree is `taskkill`, not the signal that arrived (`endJobTree` in windows.ts).
      const forced =
        process.platform === "win32"
          ? { code: 1, signal: null }
          : { code: 137, signal: "SIGKILL" as const };
      expect(await running).toEqual({ ...forced, leftovers: false, sentOn: false });
      expect(killed).toEqual([pid]);
    }
  });

  test("the job is started hidden, and never detached", async () => {
    const spawned = spyOn(childProcess, "spawn");
    try {
      const end = await spawnAndWait(
        [process.execPath, "-e", "0"],
        new EventEmitter(),
        () => undefined,
        { platform: "win32", windows: windows().facts, leftoverGraceMs: 100 },
      );
      expect(end.code).toBe(0);
      expect(spawned.mock.calls.map((call) => call[2])).toEqual([
        { detached: false, stdio: "inherit", windowsHide: true },
      ]);
    } finally {
      spawned.mockRestore();
    }
  });

  // A job with no console makes Windows open a window for every console program it starts.
  test.skipIf(process.platform !== "win32")("the job shares this process's console", async () => {
    const { symbols } = dlopen("kernel32.dll", { GetConsoleCP: { args: [], returns: "u32" } });
    const file = join(tempDir("windows-job"), "console");
    const script = `const { symbols } = require("bun:ffi").dlopen("kernel32.dll", { GetConsoleCP: { args: [], returns: "u32" } }); require("node:fs").writeFileSync(process.argv[1], String(symbols.GetConsoleCP()));`;
    const end = await spawnAndWait([process.execPath, "-e", script, file], new EventEmitter());
    expect(end.code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(String(symbols.GetConsoleCP()));
    expect(symbols.GetConsoleCP()).toBeGreaterThan(0);
  });

  test("the job is empty once its first process is gone, even with a worker left behind", async () => {
    const dir = tempDir("windows-job");
    const pidFile = join(dir, "worker");
    const said: string[] = [];
    const { killed, facts } = windows();
    // The first process ends at once; its worker would run on for 30 s. On Windows
    // `job run` watches the job's first process: the worker is not seen (docs/windows-jobs.md).
    // The worker is detached, or Bun's own Windows job object would end it with its parent.
    const worker = `const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", "await Bun.sleep(30_000)"], { detached: true, stdio: "ignore", windowsHide: true });
child.unref();
require("node:fs").writeFileSync(process.argv[1], String(child.pid));`;
    const end = await spawnAndWait(
      [process.execPath, "-e", worker, pidFile],
      new EventEmitter(),
      (line) => said.push(line),
      { platform: "win32", windows: facts, leftoverGraceMs: 100, killWaitMs: 2_000 },
    );
    const left = Number(readFileSync(pidFile, "utf8"));
    try {
      expect(end).toEqual({ code: 0, leftovers: false, sentOn: false, signal: null });
      expect(said).toEqual([]);
      expect(killed).toEqual([]);
      expect(isRunning(left)).toBe(true);
    } finally {
      process.kill(left, "SIGKILL");
    }
  });
});

function procTree(parents: Record<number, number>): StatReader {
  return (pid) => {
    const parent = parents[pid];
    return parent === undefined ? null : `${pid} (command) S ${parent} 1 1 0 -1`;
  };
}
