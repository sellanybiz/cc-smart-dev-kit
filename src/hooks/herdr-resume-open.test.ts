/**
 * The herdr-resume hook for a session in a plain terminal: the open-session record it keeps and
 * how SessionEnd marks the end. The record and Claude's session record are real files in temp
 * folders; processes, the clock and Windows' shutdown answer are fakes.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { BACKGROUND_NOTE, RESUME_NOTE } from "../herdr/resume";
import {
  listOpenRecords,
  type OpenRecord,
  readOpenRecord,
  withOpenRecords,
  writeOpenRecord,
} from "../sessions/open-records";
import { hookEnv, makeRepo } from "../testing/hooks";
import type { ResumeFacts } from "./herdr-resume";
import { handleHook } from "./run";
import { herdrResumeSpec } from "./specs/herdr-resume";

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const SESSION = "11111111-2222-3333-4444-555555555555";
const NEXT = "66666666-7777-8888-9999-000000000000";
/** A pid no fake process has. */
const DEAD = 999_999;

/** A time in ms as the bare FILETIME text Windows gives: 100 ns steps since 1601. */
function filetime(ms: number): string {
  return String((BigInt(ms) + 11_644_473_600_000n) * 10_000n);
}

const OWN_START = filetime(NOW - 60_000);

interface WorldOptions {
  /** Env variables to set, and (undefined) to remove. */
  env?: Record<string, string | undefined>;
  /** Fields of Claude's session record to change. */
  session?: Record<string, unknown>;
  platform?: NodeJS.Platform;
}

function world(options: WorldOptions = {}) {
  const repo = makeRepo();
  const env: Record<string, string> = {
    ...hookEnv(),
    CLAUDE_CODE_ENTRYPOINT: "cli",
    CLAUDE_PID: String(process.pid),
  };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const paths = cliPaths(env);
  const writeSession = (extra: Record<string, unknown> = {}) => {
    mkdirSync(join(paths.claudeConfigDir, "sessions"), { recursive: true });
    writeFileSync(
      join(paths.claudeConfigDir, "sessions", `${process.pid}.json`),
      JSON.stringify({
        pid: process.pid,
        sessionId: SESSION,
        cwd: repo,
        name: "kit work",
        kind: "interactive",
        ...extra,
      }),
    );
  };
  writeSession(options.session);
  const clock = { now: NOW };
  const processes = new Map([[process.pid, OWN_START]]);
  const facts: ResumeFacts = {
    platform: options.platform ?? "win32",
    terminalOf: () => null,
    send: () => {},
    now: () => clock.now,
    shuttingDown: () => false,
    processes: {
      running: (pid) => processes.has(pid),
      startTicks: (pid) => processes.get(pid) ?? null,
      readStat: () => null,
      uptimeSeconds: 3600,
    },
  };
  const spec = herdrResumeSpec(facts);
  return {
    env,
    repo,
    paths,
    clock,
    facts,
    writeSession,
    run: (event: string, input: Record<string, unknown> = {}) =>
      handleHook(
        spec,
        JSON.stringify({ hook_event_name: event, session_id: SESSION, cwd: repo, ...input }),
        env,
        NOW,
      ),
    record: (sessionId = SESSION) => readOpenRecord(paths.stateDir, sessionId),
    all: () => listOpenRecords(paths.stateDir).records,
    put: (record: OpenRecord) =>
      withOpenRecords(paths.stateDir, () => writeOpenRecord(paths.stateDir, record)),
  };
}

/** A record another session's hook left, for the sweep and the end's guard. */
function otherRecord(over: Partial<OpenRecord> = {}): OpenRecord {
  return {
    sessionId: NEXT,
    pid: DEAD,
    procStart: filetime(NOW - 30_000),
    at: NOW - 10_000,
    cwd: "/home/user/my-app",
    mainCheckout: "/home/user/my-app",
    name: "other",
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

describe("the open-session record of a plain terminal", () => {
  test("a start writes it", async () => {
    const w = world();
    expect(await w.run("SessionStart", { source: "startup", model: "claude-opus-5" })).toEqual({});
    const record = w.record();
    expect(record).toMatchObject({
      sessionId: SESSION,
      pid: process.pid,
      procStart: OWN_START,
      at: NOW,
      cwd: w.repo,
      name: "kit work",
      mode: null,
      model: "claude-opus-5",
      finished: false,
      turn: false,
      used: false,
      agents: [],
      tasks: 0,
      baseUrl: null,
      end: null,
    });
    // `native`: Windows may give a temp folder by its short name (`RUNNER~1`).
    expect(realpathSync.native(record?.mainCheckout ?? "")).toBe(realpathSync.native(w.repo));
  });

  test("a prompt starts a turn and its Stop ends it, with the mode and the work", async () => {
    const w = world({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:20100" } });
    await w.run("SessionStart", { source: "startup" });
    await w.run("UserPromptSubmit", { permission_mode: "acceptEdits" });
    expect(w.record()).toMatchObject({
      turn: true,
      mode: "acceptEdits",
      baseUrl: "http://127.0.0.1:20100",
    });
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.record()).toMatchObject({ turn: true, agents: ["a1"] });
    await w.run("Stop", {
      permission_mode: "auto",
      background_tasks: [{ id: "b1", status: "running" }],
    });
    expect(w.record()).toMatchObject({ turn: false, finished: true, mode: "auto", tasks: 1 });
  });

  test("a session stays used after its first turn is cut off and it is resumed twice", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.used).toBe(false);
    await w.run("UserPromptSubmit");
    // Each start of a resumed session ends the turn that was cut, and no Stop ever came.
    await w.run("SessionStart", { source: "resume" });
    await w.run("SessionStart", { source: "resume" });
    expect(w.record()).toMatchObject({ used: true, turn: false, finished: false });
  });

  test("a resumed conversation is used, though no prompt came yet", async () => {
    const w = world();
    await w.run("SessionStart", { source: "resume" });
    expect(w.record()).toMatchObject({ used: true, turn: false });
  });

  test("a folder change moves it", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    const folder = join(w.repo, "sub");
    mkdirSync(folder);
    w.writeSession({ cwd: folder });
    await w.run("CwdChanged", { new_cwd: folder, cwd: folder });
    expect(w.record()?.cwd).toBe(folder);
  });

  test("a /clear's new session writes over it and keeps the mode", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "auto" });
    await w.run("SessionEnd", { reason: "clear" });
    expect(w.record()?.end).toBeNull();
    w.writeSession({ sessionId: NEXT });
    await w.run("SessionStart", { source: "clear", session_id: NEXT });
    expect(w.all().map((one) => one.sessionId)).toEqual([NEXT]);
    expect(w.record(NEXT)).toMatchObject({ mode: "auto", finished: false });
  });

  test("an event of another session than the process holds writes nothing", async () => {
    const w = world();
    await w.run("UserPromptSubmit", { session_id: NEXT });
    expect(w.all()).toEqual([]);
  });

  test("a start inside Herdr removes it, and writes none", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    w.env.HC_TERMINAL_ID = "t-7";
    expect(await w.run("SessionStart", { source: "resume" })).toEqual({});
    expect(w.all()).toEqual([]);
  });

  test("a start in another app removes it: the session is no terminal's to reopen", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    w.env.CLAUDE_CODE_ENTRYPOINT = "claude-vscode";
    await w.run("SessionStart", { source: "resume" });
    expect(w.all()).toEqual([]);
  });

  test.each([
    ["the VS Code panel", { env: { CLAUDE_CODE_ENTRYPOINT: "claude-vscode" } }],
    ["the desktop app", { env: { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" } }],
    ["no entry point", { env: { CLAUDE_CODE_ENTRYPOINT: undefined } }],
    ["a session nobody watches", { env: { CLAUDE_CODE_SESSION_ATTENDED: "0" } }],
    ["a background session", { session: { kind: "bg" } }],
  ] satisfies [string, WorldOptions][])("none is kept for %s", async (_name, options) => {
    const w = world(options);
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({});
    expect(w.all()).toEqual([]);
  });

  test("a process that died while the PC stayed on gets an end; one from before does not", async () => {
    const w = world();
    const early = "22222222-2222-3333-4444-555555555555";
    await w.put(otherRecord());
    await w.put(otherRecord({ sessionId: early, at: NOW - 120_000 }));
    await w.run("SessionStart", { source: "startup" });
    expect(w.record(NEXT)?.end).toEqual({ at: NOW, reason: "gone", shutdown: null });
    expect(w.record(early)?.end).toBeNull();
  });

  test("a record that cannot be written is one stderr line, exit 0", async () => {
    const w = world();
    mkdirSync(w.paths.stateDir, { recursive: true });
    writeFileSync(join(w.paths.stateDir, "open-sessions"), "not a folder");
    expect(await w.run("SessionStart", { source: "startup" })).toMatchObject({
      exitCode: 0,
      stderr: expect.stringContaining("the open-session record cannot be kept"),
    });
  });
});

describe("SessionEnd", () => {
  async function started(options: WorldOptions = {}) {
    const w = world(options);
    await w.run("SessionStart", { source: "startup" });
    return w;
  }

  test.each(["prompt_input_exit", "logout", "resume"])(
    "%s: the person ended it, so the record goes",
    async (reason) => {
      const w = await started();
      expect(await w.run("SessionEnd", { reason })).toEqual({});
      expect(w.all()).toEqual([]);
    },
  );

  test.each([
    [true, true],
    [false, false],
    [null, null],
  ])("any other end stays, with the shutdown answer %p", async (answer, shutdown) => {
    const w = await started();
    w.clock.now = NOW + 1000;
    w.facts.shuttingDown = () => answer;
    expect(await w.run("SessionEnd", { reason: "other" })).toEqual({});
    expect(w.record()?.end).toEqual({ at: NOW + 1000, reason: "other", shutdown });
  });

  test("the end is on disk before Windows is asked", async () => {
    const w = await started();
    const seen: unknown[] = [];
    w.facts.shuttingDown = () => {
      seen.push(w.record()?.end);
      return true;
    };
    await w.run("SessionEnd", { reason: "other" });
    expect(seen).toEqual([{ at: NOW, reason: "other", shutdown: null }]);
  });

  test("an end with no reason counts as other", async () => {
    const w = await started();
    await w.run("SessionEnd");
    expect(w.record()?.end?.reason).toBe("other");
  });

  test("a later event of the ending process keeps the end, and a new start opens it", async () => {
    const w = await started();
    await w.run("SessionEnd", { reason: "other" });
    await w.run("Stop");
    expect(w.record()?.end?.reason).toBe("other");
    await w.run("SessionStart", { source: "resume" });
    expect(w.record()?.end).toBeNull();
  });

  test("the same session held by another process that runs is left alone", async () => {
    const w = world();
    const held = otherRecord({ sessionId: SESSION, pid: 4321, procStart: OWN_START });
    await w.put(held);
    w.facts.processes = { running: () => true, startTicks: () => OWN_START };
    await w.run("SessionEnd", { reason: "prompt_input_exit" });
    expect(w.record()).toEqual(held);
  });

  test("the end is written before anything of the project: no git runs and no file is read", async () => {
    const w = await started();
    // A folder in the file's place: reading the project's file is a crash of the frame.
    mkdirSync(join(w.repo, ".claude", "cc-smart-dev-kit.json"), { recursive: true });
    const spawned = spyOn(Bun, "spawnSync");
    try {
      expect(await w.run("SessionEnd", { reason: "other" })).toEqual({});
      expect(spawned).not.toHaveBeenCalled();
    } finally {
      spawned.mockRestore();
    }
    expect(w.record()?.end).toEqual({ at: NOW, reason: "other", shutdown: false });
  });

  test("a session with no record ends in silence", async () => {
    const w = world();
    expect(await w.run("SessionEnd", { reason: "other" })).toEqual({});
    expect(w.all()).toEqual([]);
  });
});

describe("the mark of a turn the sign-in run continued (`OpenRecord.continued`)", () => {
  /** A session the sign-in run marked before it opened it again. */
  async function marked() {
    const w = world();
    await w.put(
      otherRecord({ sessionId: SESSION, pid: process.pid, procStart: OWN_START, continued: true }),
    );
    await w.run("SessionStart", { source: "resume" });
    return w;
  }

  test("is kept while that turn runs and ends with the session's own Stop", async () => {
    const w = await marked();
    for (const [event, input] of [
      ["SessionStart", { source: "compact" }],
      ["UserPromptSubmit", { prompt: RESUME_NOTE }],
      ["UserPromptSubmit", { prompt: BACKGROUND_NOTE }],
      ["SubagentStart", { agent_id: "a1" }],
      ["Stop", { agent_id: "a1" }],
    ] as const) {
      await w.run(event, input);
      expect(w.record()?.continued).toBe(true);
    }
    await w.run("Stop");
    expect(w.record()?.continued).toBeUndefined();
  });

  test("ends with a new prompt, and a /clear's new session has none", async () => {
    const w = await marked();
    expect(w.record()?.continued).toBe(true);
    await w.run("UserPromptSubmit", { prompt: "now write the docs" });
    expect(w.record()?.continued).toBeUndefined();

    const cleared = await marked();
    await cleared.run("SessionEnd", { reason: "clear" });
    cleared.writeSession({ sessionId: NEXT });
    await cleared.run("SessionStart", { source: "clear", session_id: NEXT });
    expect(cleared.record(NEXT)).not.toBeNull();
    expect(cleared.record(NEXT)?.continued).toBeUndefined();
  });
});
