/**
 * The Windows side of the queue (`windows.ts`): a process's start time from kernel32, with
 * PowerShell when that gives none (`win:<ticks>`), the fail-safe that keeps a holder nobody
 * can judge, the platform-aware reader the lease store uses, and ending a job's process tree
 * with `taskkill`; and a job known to run inside another. No test starts PowerShell or
 * `taskkill`: their facts are fakes, and the real children are `sleep`s, and on Windows Git
 * Bash and a `bun` for the parent chain.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { refusedProgram, startTicks } from "../machine/windows-process";
import { holderIsGone, processStartTime, WINDOWS_START_PREFIX } from "../setup/lock";
import { tempDir } from "../testing/temp";
import {
  endJobTree,
  gitBash,
  isInsideWindowsJob,
  leaseHolder,
  processIsGone,
  realWindowsFacts,
  startTimeReader,
  type WindowsFacts,
  windowsStartTicks,
  windowsStartTime,
} from "./windows";

/** The one PowerShell call a Windows start time is: written here by hand, as the contract. */
const START_TIME_SCRIPT = (pid: number) =>
  `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`;

/** A fake Windows: what PowerShell answers, and `taskkill`'s exit code. */
function facts(answers: Record<number, string> | string | null, taskkillCode = 0) {
  const asked: string[] = [];
  const killed: number[] = [];
  const windows: WindowsFacts = {
    powershell: (script) => {
      asked.push(script);
      if (typeof answers !== "object" || answers === null) return answers;
      return answers[pidIn(script)] ?? null;
    },
    taskkill: (pid) => {
      killed.push(pid);
      return taskkillCode;
    },
  };
  return { windows, asked, killed };
}

/** The pid a start-time script asks about. */
function pidIn(script: string): number {
  const match = /-Id (\d+)/.exec(script);
  if (match?.[1] === undefined) throw new Error(`no pid in ${script}`);
  return Number(match[1]);
}

/** A live child of this test process. */
function liveChild() {
  const child = Bun.spawn(["sleep", "30"]);
  return { pid: child.pid, stop: () => child.kill("SIGKILL"), ended: child.exited };
}

/** A child that has already ended: its pid means nothing any more. */
async function deadPid(): Promise<number> {
  const child = Bun.spawn(["true"]);
  await child.exited;
  return child.pid;
}

/** Waits until `pid` is gone, or gives up: a killed process ends in its own time. */
async function waitForGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 200; i++) {
    if (processIsGone(pid)) return true;
    await Bun.sleep(10);
  }
  return false;
}

describe("a process's start time on Windows", () => {
  test("asks PowerShell once, and marks the answer as Windows'", () => {
    const { windows, asked } = facts({ 4242: "133700000000000000\n" });
    expect(windowsStartTime(4242, undefined, windows)).toBe(
      `${WINDOWS_START_PREFIX}133700000000000000`,
    );
    expect(asked).toEqual([START_TIME_SCRIPT(4242)]);
  });

  test("the same process reads the same; another process on that pid, another value", () => {
    const recorded = windowsStartTime(42, undefined, facts({ 42: "1000" }).windows);
    expect(recorded).toBe(`${WINDOWS_START_PREFIX}1000`);
    expect(windowsStartTime(42, recorded ?? undefined, facts({ 42: "1000" }).windows)).toBe(
      recorded,
    );
    // The pid was reused: the process that holds it now started at another time.
    expect(windowsStartTime(42, recorded ?? undefined, facts({ 42: "2000" }).windows)).toBe(
      `${WINDOWS_START_PREFIX}2000`,
    );
  });

  test("an answer that is not a number is no answer", () => {
    for (const answer of ["", "  \n", "Access is denied.", "-5", "12 34"]) {
      expect(windowsStartTicks(4242, facts(answer).windows)).toBeNull();
    }
  });

  // The fail-safe: a holder nobody can judge stays. A job waits; it never runs on top of
  // memory someone may still hold.
  test("PowerShell that cannot answer keeps the holder: the recorded value comes back", () => {
    for (const answers of [
      null,
      "",
      "Get-Process : Cannot find a process with the identifier 4242.",
    ]) {
      const { windows } = facts(answers);
      expect(windowsStartTime(4242, `${WINDOWS_START_PREFIX}1000`, windows)).toBe(
        `${WINDOWS_START_PREFIX}1000`,
      );
    }
    // Nothing recorded: nothing to hand back, and the touch window judges it (store.ts).
    expect(windowsStartTime(4242, undefined, facts(null).windows)).toBeNull();
  });

  test("a value another system wrote cannot be compared here: it counts as alive", () => {
    const { windows, asked } = facts({ 4242: "1000" });
    for (const like of ["proc:12345", "ps:Mon Oct 12 09:05:00 2026"]) {
      expect(windowsStartTime(4242, like, windows)).toBe(like);
    }
    expect(asked).toEqual([]); // and no PowerShell call is wasted on it
  });
});

describe("kernel32 answers first", () => {
  test("its number is the lease's value, and PowerShell is not asked", () => {
    const { windows, asked } = facts({ 4242: "1000" });
    const native = { ...windows, startTicks: () => "134426892523052508" };
    expect(windowsStartTime(4242, undefined, native)).toBe(
      `${WINDOWS_START_PREFIX}134426892523052508`,
    );
    expect(asked).toEqual([]);
  });

  test("no answer from it asks PowerShell, as before", () => {
    const { windows, asked } = facts({ 4242: "1000" });
    const native = { ...windows, startTicks: () => null };
    expect(windowsStartTime(4242, undefined, native)).toBe(`${WINDOWS_START_PREFIX}1000`);
    expect(asked).toEqual([START_TIME_SCRIPT(4242)]);
  });

  test("the real facts hold the kernel32 reader", () => {
    expect(realWindowsFacts.startTicks).toBe(startTicks);
  });
});

describe("a pid Windows will not open", () => {
  const recorded = `${WINDOWS_START_PREFIX}1000`;
  /** PowerShell gives no answer for a process that does not open either. */
  const refusing = (program: string) => {
    const { windows, asked } = facts(null);
    return { windows: { ...windows, refusedProgram: () => program }, asked };
  };

  test("another program took it: no start, and PowerShell is not asked", () => {
    for (const program of ["System", "svchost.exe", "node.exe"]) {
      const { windows, asked } = refusing(program);
      expect(windowsStartTime(4, recorded, windows)).toBeNull();
      expect(asked).toEqual([]);
    }
  });

  test("a bun may be the job runner: the holder stays", () => {
    for (const program of ["bun.exe", "Bun.EXE"]) {
      expect(windowsStartTime(4, recorded, refusing(program).windows)).toBe(recorded);
    }
  });

  test("its lease is dead only once the heartbeat stopped", () => {
    const reader = startTimeReader("win32", refusing("System").windows);
    const holder = { pid: process.pid, host: hostname(), startTime: recorded, pidns: null };
    expect(holderIsGone(holder, Date.now(), 30_000, reader)).toBe(false);
    expect(holderIsGone(holder, Date.now() - 31_000, 30_000, reader)).toBe(true);
  });

  test("the real facts ask the kernel32 snapshot", () => {
    expect(realWindowsFacts.refusedProgram).toBe(refusedProgram);
  });
});

describe("the reader the lease store uses", () => {
  test("Linux and macOS keep /proc and ps", () => {
    for (const platform of ["linux", "darwin"] as const) {
      expect(startTimeReader(platform)(process.pid)).toBe(processStartTime(process.pid));
    }
    if (process.platform === "linux") {
      expect(startTimeReader("linux")(process.pid)).toStartWith("proc:");
    }
  });

  test("Windows reads PowerShell", () => {
    const { windows, asked } = facts({ 4242: "1000" });
    expect(startTimeReader("win32", windows)(4242)).toBe(`${WINDOWS_START_PREFIX}1000`);
    expect(asked).toEqual([START_TIME_SCRIPT(4242)]);
  });
});

describe("what a lease records as its holder", () => {
  test("Windows records the start time it read", () => {
    const { windows, asked } = facts({ [process.pid]: "1000" });
    const holder = leaseHolder("win32", windows);
    expect(holder.pid).toBe(process.pid);
    expect(holder.host).toBe(hostname());
    expect(holder.startTime).toBe(`${WINDOWS_START_PREFIX}1000`);
    expect(asked).toEqual([START_TIME_SCRIPT(process.pid)]);
  });

  test("Linux and macOS keep the plugin's own holder", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const { windows, asked } = facts({});
      const holder = leaseHolder(platform, windows);
      expect(holder.pid).toBe(process.pid);
      expect(holder.startTime).toBe(processStartTime(process.pid));
      expect(asked).toEqual([]); // no PowerShell call off Windows
    }
  });
});

describe("ending a job's process tree", () => {
  test("taskkill does it: the job's pid, and Node's fallback is not used", () => {
    const child = liveChild();
    try {
      const { windows, killed } = facts(null, 0);
      endJobTree(child.pid, windows);
      expect(killed).toEqual([child.pid]);
      expect(processIsGone(child.pid)).toBe(false); // the fake killed nothing
    } finally {
      child.stop();
    }
  });

  test("128 (the process was already gone) is an answer too: no fallback", () => {
    const child = liveChild();
    try {
      const { windows, killed } = facts(null, 128);
      endJobTree(child.pid, windows);
      expect(killed).toEqual([child.pid]);
      expect(processIsGone(child.pid)).toBe(false);
    } finally {
      child.stop();
    }
  });

  test("no taskkill at all: Node's own way ends the first process", async () => {
    const child = liveChild();
    const { windows, killed } = facts(null, -1);
    endJobTree(child.pid, windows);
    expect(killed).toEqual([child.pid]);
    await child.ended;
    expect(await waitForGone(child.pid)).toBe(true);
  });

  test("a pid that is already gone is not an error", async () => {
    const { windows } = facts(null, -1);
    const gone = await deadPid();
    expect(() => endJobTree(gone, windows)).not.toThrow();
  });
});

describe("whether a process is gone", () => {
  test("only ESRCH proves absence; permission and unknown errors keep the process", () => {
    const kill = spyOn(process, "kill");
    try {
      for (const code of ["EPERM", "EACCES", "EINVAL"]) {
        kill.mockImplementation(() => {
          throw Object.assign(new Error("unreadable"), { code });
        });
        expect(processIsGone(42)).toBe(false);
      }
      kill.mockImplementation(() => {
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      });
      expect(processIsGone(42)).toBe(true);
    } finally {
      kill.mockRestore();
    }
  });
  test("a live process is there; the same pid after it ended is gone", async () => {
    const child = liveChild();
    expect(processIsGone(child.pid)).toBe(false);
    child.stop();
    await child.ended;
    expect(await waitForGone(child.pid)).toBe(true);
  });

  test("this process is there", () => {
    expect(processIsGone(process.pid)).toBe(false);
  });
});

describe("a job inside a job on Windows", () => {
  /** The rows of Git Bash's `ps -a`: its pid, its parent's, and the Windows pid. */
  const ps = (...rows: [pid: number, ppid: number, win: number][]) =>
    [
      "      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND",
      ...rows.map(
        ([pid, ppid, win]) => `S   ${pid}  ${ppid}  ${pid}  ${win}  ?  197608 18:00:00 /usr/bin/x`,
      ),
    ].join("\n");

  /** Is pid 100 inside a job of `holders`, with these Windows parents and this `ps`? */
  function inside(
    parents: Record<number, number>,
    holders: number[],
    listing: string | null = null,
    started: Record<number, string> = {},
  ) {
    let asked = 0;
    const answer = isInsideWindowsJob({
      pid: 100,
      holderPids: () => Promise.resolve(new Set(holders)),
      parents: () => (pid) => parents[pid] ?? null,
      msysList: () => {
        asked += 1;
        return listing;
      },
      startTicks: (pid) => started[pid] ?? null,
    });
    return answer.then((nested) => ({ nested, asked }));
  }

  test("a parent in the Windows chain that holds a slot: nested, and Git Bash is not asked", async () => {
    expect(await inside({ 100: 90, 90: 80 }, [80])).toEqual({ nested: true, asked: 0 });
  });

  test("the chain Windows lost at a forked shell is found through Git Bash", async () => {
    // 100's Windows parent 90 has ended. Git Bash knows 100 (its 5) was started by its 4, which
    // is Windows pid 70, a child of the job 60.
    const listing = ps([4, 1, 70], [5, 4, 100]);
    expect(await inside({ 100: 90, 70: 60 }, [60], listing)).toEqual({ nested: true, asked: 1 });
  });

  test("a holder that is no ancestor: not nested, whatever Git Bash lists", async () => {
    const listing = ps([4, 1, 70], [5, 4, 100], [9, 1, 500]);
    expect(await inside({ 100: 90, 70: 60 }, [500], listing)).toEqual({ nested: false, asked: 1 });
  });

  test("nothing held: not nested, and nothing is read", async () => {
    expect(await inside({ 100: 90 }, [], ps([4, 1, 70]))).toEqual({ nested: false, asked: 0 });
  });

  test("a parent that cannot be told ends the chain", async () => {
    expect((await inside({}, [80], ps())).nested).toBe(false);
  });

  test("a loop in either list ends the chain", async () => {
    expect((await inside({ 100: 90, 90: 100 }, [80], ps())).nested).toBe(false);
    const listing = ps([4, 5, 70], [5, 4, 100]);
    expect((await inside({}, [80], listing)).nested).toBe(false);
  });

  test("a Git Bash parent that started after its child is another process with that number", async () => {
    const listing = ps([4, 1, 70], [5, 4, 100]);
    const later = { 70: "200", 100: "100" };
    expect((await inside({ 100: 90, 70: 60 }, [60], listing, later)).nested).toBe(false);
    const earlier = { 70: "100", 100: "200" };
    expect((await inside({ 100: 90, 70: 60 }, [60], listing, earlier)).nested).toBe(true);
  });

  test("with no Git Bash to ask: not nested", async () => {
    expect((await inside({ 100: 90 }, [60], null)).nested).toBe(false);
  });

  test("a look that failed, of Git Bash or of Windows, is unknown, never a no", async () => {
    expect((await inside({ 100: 90 }, [60], "unknown")).nested).toBe("unknown");
    expect(
      await isInsideWindowsJob({
        pid: 100,
        holderPids: () => Promise.resolve(new Set([90])),
        parents: () => null,
        msysList: () => ps(),
      }),
    ).toBe("unknown");
  });
});

/** A path as Git Bash's `sh` reads it: with `/`. */
const forward = (path: string) => path.replaceAll("\\", "/");

describe.skipIf(process.platform !== "win32")("a job inside a job, on this Windows machine", () => {
  /** Runs `argv` with no window of its own and answers what it printed. */
  async function printed(argv: string[]): Promise<string> {
    const child = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", windowsHide: true });
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return `${out.trim()}${err.trim()}`;
  }

  /**
   * A Git Bash line whose shell forks and starts the kit's kind of `sh` launcher, which asks
   * whether it runs inside the job `holder`, with and without Git Bash's process list.
   */
  function askThroughGitBash(holder: number): Promise<string> {
    const folder = forward(tempDir("jobs-nested"));
    const leaf = `${folder}/leaf.ts`;
    writeFileSync(
      leaf,
      `import { isInsideWindowsJob } from "${forward(join(import.meta.dir, "windows.ts"))}";
const ask = (more: object) =>
  isInsideWindowsJob({ pid: process.pid, holderPids: async () => new Set([${holder}]), ...more });
console.log(\`\${await ask({})} \${await ask({ msysList: () => null })}\`);
`,
    );
    const launcher = `${folder}/launcher`;
    writeFileSync(launcher, `#!/bin/sh\nexec '${forward(process.execPath)}' '${leaf}'\n`);
    return printed([gitBash() ?? "bash", "-c", `'${launcher}'; true`]);
  }

  test("a job inside this one is found through a forked shell, which Windows alone loses", async () => {
    expect(await askThroughGitBash(process.pid)).toBe("true false");
  }, 60_000);

  test("another process's job does not make this one nested", async () => {
    const other = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30000)"], {
      windowsHide: true,
    });
    try {
      expect(await askThroughGitBash(other.pid)).toBe("false false");
    } finally {
      other.kill();
    }
  }, 60_000);
});
