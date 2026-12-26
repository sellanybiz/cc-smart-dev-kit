/**
 * `sessions --open` with open-session records: which sessions it brings back, with what command,
 * and which it names and leaves. The records and session files are real files in temp folders;
 * the processes are fakes and nothing is opened.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { tempDir } from "../testing/temp";
import { markOpened, openElsewhere, runSessions, type SessionsDeps } from "./command";
import { type OpenRecord, openRecordPath, withOpenRecords, writeOpenRecord } from "./open-records";
import {
  projectFolderName,
  type SavedSession,
  withoutSessionVariables,
  xfceTerminalCommand,
} from "./saved-sessions";

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0);
const HOUR = 3_600_000;
/** The machine started an hour ago. */
const STARTED = NOW - HOUR;
const ID = "aaaaaaaa-1111-2222-3333-444444444444";
const OTHER = "bbbbbbbb-1111-2222-3333-444444444444";
const ROUTER = "http://127.0.0.1:20100";
const PID = 4242;

function world() {
  const home = tempDir("open-sessions");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const project = tempDir("open-project");
  /**
   * The saved conversation of one session, last written at `writtenAt`. `closed` ends it as
   * Claude Code ends a file it closes; `into` is the project folder's path it is saved for.
   */
  const saved = (id: string, writtenAt: number, { closed = false, into = project } = {}) => {
    const dir = join(paths.projectsDir, projectFolderName(into));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}.jsonl`);
    const entries = [
      { type: "agent-name", agentName: "Fix the login bug" },
      ...(closed ? [{ type: "cost-state" }] : []),
    ];
    writeFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    utimesSync(file, new Date(writtenAt), new Date(writtenAt));
  };
  const record = (over: Partial<OpenRecord> = {}) =>
    withOpenRecords(paths.stateDir, () =>
      writeOpenRecord(paths.stateDir, {
        sessionId: ID,
        pid: PID,
        procStart: "134000000000000000",
        at: STARTED - HOUR,
        cwd: project,
        mainCheckout: project,
        name: "kit work",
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
      }),
    );
  const run = async (open: boolean, over: Partial<SessionsDeps> = {}) => {
    const opened: string[][] = [];
    const environments: Record<string, string | undefined>[] = [];
    const out: string[] = [];
    const deps: SessionsDeps = {
      command: "cc-smart-dev-kit",
      env: {},
      now: NOW,
      platform: "win32",
      processes: { running: () => false, startTicks: () => null },
      sleep: () => Promise.resolve(),
      spawnDetached: (argv, env) => {
        opened.push(argv);
        environments.push(env);
        return { exited: Promise.resolve(0) };
      },
      uptimeSeconds: HOUR / 1000,
      which: (name) => (name === "wt.exe" || name === "xfce4-terminal" ? name : null),
      ...over,
    };
    const print = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      out.push(args.join(" "));
    });
    try {
      const code = await runSessions(paths, { dryRun: false, open }, deps, project);
      return { code, opened, environments, text: out.join("\n") };
    } finally {
      print.mockRestore();
    }
  };
  const settings = (url: string) => {
    mkdirSync(paths.claudeConfigDir, { recursive: true });
    writeFileSync(paths.settingsFile, JSON.stringify({ env: { ANTHROPIC_BASE_URL: url } }));
  };
  return { paths, project, saved, record, run, settings };
}

/** The window `--open` asks Windows Terminal for, running `command` in `project`. */
function window(project: string, command: string): string[] {
  return ["wt.exe", "-d", project, "cmd", "/k", command];
}

describe("sessions --open with open-session records", () => {
  test("a session with no end comes back however long ago it was used, with its mode", async () => {
    const w = world();
    w.saved(ID, NOW - 72 * HOUR);
    await w.record({ mode: "auto" });
    const { code, opened, text } = await w.run(true);
    expect(code).toBe(0);
    expect(text).toContain("and older ones left open");
    expect(text).toContain("STOPPED while open — not resumed yet");
    expect(opened).toEqual([window(w.project, `claude --resume ${ID} --permission-mode auto`)]);
  });

  test("an end by a shutdown brings it back", async () => {
    const w = world();
    w.saved(ID, STARTED - 30 * HOUR);
    await w.record({ end: { at: STARTED - 30 * HOUR, reason: "other", shutdown: true } });
    const { opened, text } = await w.run(true);
    expect(text).toContain("CLOSED by the shutdown — not resumed yet");
    expect(opened).toEqual([window(w.project, `claude --resume ${ID}`)]);
  });

  test("any other end leaves it closed, where the file alone would look killed", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record({ end: { at: STARTED - 1000, reason: "other", shutdown: false } });
    const { opened, text } = await w.run(true);
    expect(text).toContain("· closed");
    expect(text).toContain("Nothing to bring back");
    expect(opened).toEqual([]);
  });

  test("off Windows an end with no shutdown answer keeps the guess from the files", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    w.saved(OTHER, STARTED - 30 * HOUR);
    const end = { at: STARTED - 1000, reason: "other", shutdown: null };
    await w.record({ end });
    await w.record({ sessionId: OTHER, end });
    const { opened } = await w.run(true, { platform: "linux" });
    // The guess takes the one killed within 12 hours of the start, and not the older one.
    expect(opened).toHaveLength(1);
    expect(opened[0]?.at(-1)).toBe(`claude --resume ${ID}; exec bash -l`);
  });

  test("a session whose recorded process still runs is open now, never opened again", async () => {
    const w = world();
    w.saved(ID, NOW - 72 * HOUR);
    await w.record();
    const { opened, text } = await w.run(true, {
      processes: { running: () => true, startTicks: () => "134000000000000000" },
    });
    expect(text).toContain("open now");
    expect(opened).toEqual([]);
  });

  test("a session cut before its first turn finished names its model", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record({ finished: false, turn: true, model: "claude-opus-5" });
    const { opened } = await w.run(true);
    expect(opened).toEqual([window(w.project, `claude --resume ${ID} --model claude-opus-5`)]);
  });

  test.each([
    [
      "a session on the gateway, where a plain claude is not",
      ROUTER,
      null,
      "cc-smart-dev-kit launch --gateway -- ",
    ],
    [
      "a session on a profile",
      `${ROUTER}/p/cheap`,
      null,
      "cc-smart-dev-kit launch --profile cheap -- ",
    ],
    [
      "a plain session, where a plain claude now takes the gateway",
      null,
      ROUTER,
      "cc-smart-dev-kit launch --no-gateway -- ",
    ],
    ["a session on the path a plain claude takes", ROUTER, ROUTER, "claude "],
  ])("%s", async (_name, had, settings, start) => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    if (settings !== null) w.settings(settings);
    await w.record({ baseUrl: had });
    const { opened } = await w.run(true);
    expect(opened).toEqual([window(w.project, `${start}--resume ${ID}`)]);
  });

  test("opened from inside a session, the window inherits nothing of that session", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record();
    const { opened, environments } = await w.run(true, {
      env: {
        ANTHROPIC_BASE_URL: ROUTER,
        CLAUDECODE: "1",
        CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "0",
        CLAUDE_CODE_RESUME_PROMPT: "",
        CLAUDE_CODE_USE_BEDROCK: "1",
        CLAUDE_PID: "77",
      },
    });
    expect(environments).toEqual([{ CLAUDE_CODE_USE_BEDROCK: "1" }]);
    expect(opened).toEqual([window(w.project, `claude --resume ${ID}`)]);
  });

  test("a session on an address nothing can set again is named, not opened", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record({ baseUrl: "https://proxy.example.com" });
    const { opened, text } = await w.run(true);
    expect(text).toContain("--open leaves it alone: it ran on another base URL");
    expect(text).not.toContain("Nothing to bring back");
    expect(opened).toEqual([]);
  });

  test("a damaged record is named and skipped, and the others open", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record();
    const damaged = openRecordPath(w.paths.stateDir, OTHER) ?? "";
    writeFileSync(damaged, "{");
    const { opened, text } = await w.run(true);
    expect(text).toContain(`Skipped a damaged open-session record: ${damaged}`);
    expect(opened).toHaveLength(1);
  });

  test("another project's record and an expired one are not listed", async () => {
    const w = world();
    w.saved(ID, NOW - 400 * HOUR);
    w.saved(OTHER, NOW - 72 * HOUR);
    await w.record({ at: NOW - 15 * 24 * HOUR });
    await w.record({ sessionId: OTHER, mainCheckout: "/home/user/other-app" });
    const { opened, text } = await w.run(true);
    expect(text).toContain("No Claude session of this project");
    expect(opened).toEqual([]);
  });

  test("an open session that was used and has no conversation here is named", async () => {
    const w = world();
    // Its first turn ran into an error or was stopped with Esc: no Stop, and no turn after a resume.
    await w.record({ finished: false, turn: false });
    // One never prompted has nothing to bring back, and is not named.
    await w.record({ sessionId: OTHER, name: "empty", finished: false, used: false });
    const { opened, text } = await w.run(true);
    expect(text).toContain(
      `Not opened: kit work (${w.project}): no conversation of it is saved for ${w.project}.`,
    );
    expect(text).not.toContain("empty");
    expect(opened).toEqual([]);
  });

  test("a session started in a subfolder opens there, over that folder's route", async () => {
    const w = world();
    const sub = join(w.project, "packages");
    mkdirSync(join(sub, ".claude"), { recursive: true });
    writeFileSync(
      join(sub, ".claude", "settings.local.json"),
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: ROUTER } }),
    );
    w.saved(ID, STARTED - 1000, { into: sub });
    await w.record({ cwd: sub });
    const { opened, text } = await w.run(true);
    expect(text).not.toContain("Not opened");
    expect(opened).toEqual([window(sub, `cc-smart-dev-kit launch --no-gateway -- --resume ${ID}`)]);
  });

  test("two windows closed together with the X since the start come back, one alone does not", async () => {
    const w = world();
    const end = { at: NOW - 600_000, reason: "other", shutdown: false };
    w.saved(ID, NOW - 600_000, { closed: true });
    await w.record({ at: NOW - 600_000, end });
    const alone = await w.run(true);
    expect(alone.opened).toEqual([]);
    w.saved(OTHER, NOW - 600_000, { closed: true });
    await w.record({ sessionId: OTHER, at: NOW - 600_000, end });
    const both = await w.run(true);
    expect(both.text).toContain("CLOSED with its window — not resumed yet");
    expect(both.opened).toHaveLength(2);
  });

  test("a process seen gone while the PC stayed on stays closed, however many went", async () => {
    const w = world();
    for (const sessionId of [ID, OTHER]) {
      w.saved(sessionId, NOW - 600_000, { closed: true });
      await w.record({ sessionId, end: { at: NOW - 600_000, reason: "gone", shutdown: false } });
    }
    const { opened } = await w.run(true);
    expect(opened).toEqual([]);
  });

  test("a session another command opened while this one worked is left alone", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    w.saved(OTHER, STARTED - 2000);
    await w.record();
    await w.record({ sessionId: OTHER });
    const opened: string[][] = [];
    const { text } = await w.run(true, {
      spawnDetached: (argv) => {
        opened.push(argv);
        // The sign-in run opens the other one meanwhile.
        markOpened(w.paths.stateDir, OTHER, NOW + 500);
        return { exited: Promise.resolve(0) };
      },
    });
    expect(opened).toHaveLength(1);
    expect(text).toContain("Left alone: Fix the login bug: it was opened a moment ago.");
  });

  // Windows may give no start time: the hook then writes null, and a running pid alone says open.
  test("on Windows a running process with no recorded start is listed as open now", async () => {
    const w = world();
    w.saved(ID, NOW - 72 * HOUR);
    await w.record({ procStart: null });
    const { opened, text } = await w.run(true, {
      // On since 1970: the record is not from before the machine started.
      processes: { running: () => true, startTicks: () => null, uptimeSeconds: Date.now() / 1000 },
    });
    expect(text).toContain("· open now");
    expect(text).not.toContain("Left alone");
    expect(opened).toEqual([]);
  });

  test("a session is marked as opened before its window, so another command leaves it", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record();
    const seen: (string | null)[] = [];
    await w.run(true, {
      spawnDetached: () => {
        seen.push(openElsewhere(w.paths, ID, { platform: "win32" }, NOW, null));
        return { exited: Promise.resolve(0) };
      },
    });
    expect(seen).toEqual(["it was opened a moment ago"]);
  });

  test("a window that did not open leaves no mark", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record();
    const { code } = await w.run(true, {
      spawnDetached: () => ({ exited: Promise.resolve(1) }),
    });
    expect(code).toBe(1);
    expect(openElsewhere(w.paths, ID, { platform: "win32" }, NOW, null)).toBeNull();
  });

  test.each([
    ["from before the machine started", {}, 60],
    ["older than the record's last word", { at: NOW - 30_000 }, HOUR / 1000],
  ])("a marker %s does not hold a session back", async (_name, over, uptimeSeconds) => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    await w.record(over);
    markOpened(w.paths.stateDir, ID, NOW - 120_000);
    const { opened } = await w.run(true, { uptimeSeconds });
    expect(opened).toHaveLength(1);
  });

  /** Claude Code's record of another running session, half written. */
  function halfWritten(w: ReturnType<typeof world>): string {
    const dir = join(w.paths.claudeConfigDir, "sessions");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "777.json");
    writeFileSync(file, "");
    return file;
  }
  /** Only pid 777 runs, the one with the half-written record. */
  const other = { running: (pid: number) => pid === 777, startTicks: () => null };

  test("a running session's record that reads a moment later stops nothing", async () => {
    const w = world();
    w.saved(ID, STARTED - 1000);
    w.saved(OTHER, STARTED - 2000);
    await w.record();
    await w.record({ sessionId: OTHER });
    let file = "";
    let opens = 0;
    const { code } = await w.run(true, {
      processes: other,
      // The first window leaves the record half written; it is whole after one pause.
      spawnDetached: () => {
        opens += 1;
        if (opens === 1) file = halfWritten(w);
        return { exited: Promise.resolve(0) };
      },
      // The pause before a second read; the other wait is the window's handover.
      sleep: async (ms) => {
        if (ms === 500) {
          writeFileSync(file, JSON.stringify({ pid: 777, sessionId: "x", cwd: w.project }));
        }
      },
    });
    expect(opens).toBe(2);
    expect(code).toBe(0);
  });

  test("a record that stays unreadable names every session left closed", async () => {
    const w = world();
    const third = "cccccccc-1111-2222-3333-444444444444";
    for (const [index, sessionId] of [ID, OTHER, third].entries()) {
      w.saved(sessionId, STARTED - 1000 - index);
      await w.record({ sessionId });
    }
    let opens = 0;
    const { code, text } = await w.run(true, {
      processes: other,
      spawnDetached: () => {
        opens += 1;
        halfWritten(w);
        return { exited: Promise.resolve(0) };
      },
    });
    expect(opens).toBe(1);
    expect(code).toBe(1);
    expect(
      text.match(/^Not opened: Fix the login bug: the record of running session 777 /gm),
    ).toHaveLength(2);
  });

  test("a window keeps the person's own variables and drops a session's and a terminal's", () => {
    const own = {
      ANTHROPIC_BASE_URL: ROUTER,
      CLAUDE_CODE_GIT_BASH_PATH: "C:/Git/bin/bash.exe",
      CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "8",
      CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1",
      CLAUDE_CODE_USE_VERTEX: "1",
      CLAUDE_CONFIG_DIR: "/home/user/.claude-work",
      PATH: "/usr/bin",
    };
    const session = {
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_SESSION_ID: ID,
      CLAUDE_EFFORT: "high",
      CLAUDE_ENV_FILE: "/tmp/env",
      HC_SCOPE: "a",
      HC_TERMINAL_ID: "t-1",
      HC_TERMINAL_NEW: "x",
      HC_TERMINAL_SOCKET: "/run/hc/core.sock",
      KIT_HERDR_CHILD: "{}",
      OSC7577_TOKEN: "dummy-token-replace-me",
    };
    // With no CLAUDECODE the base URL and the resume setting are the person's own.
    expect(withoutSessionVariables({ ...own, ...session })).toEqual(own);
  });

  test("XFCE quotes a word the shell would read", () => {
    const session: SavedSession = {
      branch: null,
      endedCleanly: false,
      folder: null,
      id: ID,
      lastWrite: NOW,
      model: null,
      name: "kit work",
    };
    const words = ["claude", "--resume", ID, "--model", "claude-opus-5[1m]"];
    expect(xfceTerminalCommand(session, "/home/user/my-app", words)?.at(-1)).toBe(
      `claude --resume ${ID} --model 'claude-opus-5[1m]'; exec bash -l`,
    );
  });
});
