/**
 * The herdr-resume hook: what it reports to Herdr's core, when, and what it keeps. Every machine
 * fact is a fake (the terminal device, the write to it), and the session record, the resume
 * record and the env file are real files in temp folders: no test touches a terminal.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import {
  BACKGROUND_NOTE,
  encodeChildLaunch,
  type HerdrChildLaunch,
  KIT_HERDR_CHILD,
  osc7577Report,
  RESUME_NOTE,
  RESUME_PROMPT_ENV,
  RESUME_TURN_ENV,
  type ResumeRecord,
  readResumeRecord,
  resumeArgv,
  resumeLockFolder,
  resumeRecordPath,
} from "../herdr/resume";
import { bunConfigArg, pluginFolderBeside } from "../setup/bun-config";
import { currentHolder, withLock } from "../setup/lock";
import { hookEnv, makeRepo, writeClaudeFile } from "../testing/hooks";
import { subprocessGuard } from "../testing/port-guard";
import { writeResumeRecord } from "../testing/resume-record";
import { tempDir } from "../testing/temp";
import { PROCESS_TEST_TIMEOUT_MS } from "../testing/timeouts";
import { GUARD_BUDGET_ENV } from "./budget";
import {
  ENV_FILE_LINES,
  herdrResumeTimeoutMs,
  machineFacts,
  type PsRunner,
  type ResumeFacts,
  type TerminalProbe,
  terminalDevice,
  terminalProbe,
  withoutResumeVariables,
  writeToTerminal,
} from "./herdr-resume";
import { handleHook } from "./run";
import { herdrResumeSpec } from "./specs/herdr-resume";

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const TOKEN = "dummy-token-replace-me";
const ADDRESS = "t-7";
const SOCKET = "/run/hc/core.sock";
const SESSION = "11111111-2222-3333-4444-555555555555";
const DEVICE = "/dev/pts/9";

/** The report the hook should send for `argv`, built from the contract's own function. */
function report(argv: string[], cwd: string, sessionPid = process.pid, atMs = NOW): string {
  const frame = osc7577Report({
    pid: sessionPid,
    time: Math.floor(atMs / 1000),
    argv,
    cwd,
    token: TOKEN,
  });
  if (frame === null) throw new Error("the test's own report is refused");
  return frame;
}

const RESUME_ARGV = [
  "env",
  `${RESUME_TURN_ENV}=1`,
  `${RESUME_PROMPT_ENV}=${RESUME_NOTE}`,
  "claude",
  "--resume",
  SESSION,
];
const BACKGROUND_ARGV = ["env", "claude", "--resume", SESSION, BACKGROUND_NOTE];

const task = (over: Record<string, unknown> = {}) => ({
  id: "bash-1",
  type: "shell",
  status: "running",
  description: "sleep 600",
  command: "sleep 600",
  ...over,
});

interface World {
  env: Record<string, string>;
  /** The folder the session works in, a git repo. */
  repo: string;
  /** What the fake terminal was sent, in order, with the resume record as it stood at each send. */
  sent: { device: string; bytes: string; agentsRecorded: string[] | null }[];
  facts: ResumeFacts;
  /** The clock the hook reads inside the record's lock. */
  clock: { now: number };
  /** How many of the next sends fail, as a terminal that takes no bytes does. */
  failures: { left: number };
  stateDir: string;
  /** Claude Code rewriting its session record (a new session id after /clear). */
  writeSession: (extra: Record<string, unknown>) => void;
  /** Runs the hook on `input` (the session's id and folder filled in). */
  run: (event: string, input?: Record<string, unknown>) => ReturnType<typeof handleHook>;
  /** The resume record of the terminal. */
  record: () => ReturnType<typeof readResumeRecord>;
}

interface WorldOptions {
  /** Env variables to set, and (undefined) to remove. */
  env?: Record<string, string | undefined>;
  /** The session record Claude Code wrote; null: none. Default: interactive, in `repo`. */
  session?: Record<string, unknown> | null;
  terminal?: string | null;
  platform?: NodeJS.Platform;
}

function world(options: WorldOptions = {}): World {
  const repo = makeRepo();
  const env: Record<string, string> = {
    ...hookEnv(),
    OSC7577_TOKEN: TOKEN,
    HC_TERMINAL_ID: ADDRESS,
    HC_TERMINAL_SOCKET: SOCKET,
    CLAUDE_PID: String(process.pid),
  };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const paths = cliPaths(env);
  const writeSession = (extra: Record<string, unknown>) => {
    mkdirSync(join(paths.claudeConfigDir, "sessions"), { recursive: true });
    writeFileSync(
      join(paths.claudeConfigDir, "sessions", `${process.pid}.json`),
      JSON.stringify({
        pid: process.pid,
        sessionId: SESSION,
        cwd: repo,
        kind: "interactive",
        ...extra,
      }),
    );
  };
  if (options.session !== null) writeSession(options.session ?? {});
  const sent: World["sent"] = [];
  const record = () => readResumeRecord(paths.stateDir, SOCKET, ADDRESS);
  const clock = { now: NOW };
  const failures = { left: 0 };
  const facts: ResumeFacts = {
    platform: options.platform ?? "linux",
    terminalOf: () => (options.terminal === undefined ? DEVICE : options.terminal),
    send: (device, bytes) => {
      if (failures.left > 0) {
        failures.left -= 1;
        throw new Error("EAGAIN: the terminal is full");
      }
      sent.push({ device, bytes, agentsRecorded: record()?.agents ?? null });
    },
    now: () => clock.now,
  };
  const spec = herdrResumeSpec(facts);
  return {
    env,
    repo,
    sent,
    facts,
    clock,
    failures,
    stateDir: paths.stateDir,
    writeSession,
    record,
    run: (event, input = {}) =>
      handleHook(
        spec,
        JSON.stringify({
          hook_event_name: event,
          session_id: SESSION,
          cwd: repo,
          ...input,
        }),
        env,
        NOW,
      ),
  };
}

// Hooks run as real processes, which are slow to start on Windows.
setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

/** A control character a folder name can hold: Windows refuses C0 there, not DEL. */
const CONTROL = process.platform === "win32" ? "\u007f" : "\u0001";

describe("when it stays silent: nothing is sent and nothing is kept", () => {
  test.each([
    ["no token", { env: { OSC7577_TOKEN: undefined } }],
    [
      "an empty token (what the env file leaves a command Claude runs)",
      { env: { OSC7577_TOKEN: "" } },
    ],
    ["no terminal id", { env: { HC_TERMINAL_ID: undefined } }],
    ["a session nobody watches (claude -p)", { env: { CLAUDE_CODE_SESSION_ATTENDED: "0" } }],
    ["a session record that is not interactive", { session: { kind: "sdk-cli" } }],
    ["a session record with no kind", { session: { kind: undefined } }],
    ["a process with no terminal", { terminal: null }],
  ] satisfies [string, WorldOptions][])("%s", async (_name, options) => {
    const w = world(options);
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({});
    expect(w.sent).toEqual([]);
    expect(w.record()).toBeNull();
  });
});

describe("a process with no terminal", () => {
  test("is asked for its terminal once, and an event that would change the record then keeps nothing", async () => {
    const w = world({ terminal: null });
    const asked = { count: 0 };
    const terminalOf = w.facts.terminalOf;
    w.facts.terminalOf = (pid) => {
      asked.count += 1;
      return terminalOf(pid);
    };
    expect(await w.run("Stop", { permission_mode: "auto" })).toEqual({});
    expect(w.sent).toEqual([]);
    expect(w.record()).toBeNull();
    expect(asked.count).toBe(1);
  });
});

describe("SessionStart", () => {
  test("keeps the record, then sends one report: resume with the turn note, in the session's folder", async () => {
    const w = world();
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({});
    expect(w.sent).toEqual([
      { device: DEVICE, bytes: report(RESUME_ARGV, w.repo), agentsRecorded: [] },
    ]);
    expect(w.record()).toEqual({
      sessionId: SESSION,
      cwd: w.repo,
      at: NOW,
      pid: process.pid,
      socket: SOCKET,
      address: ADDRESS,
      name: null,
      labels: {},
      child: null,
      agents: [],
      tasks: 0,
      mode: null,
      model: null,
      finished: false,
      reported: "plain",
    });
  });

  test("a session with no record of Claude's own yet is one line, so a live proof can see it", async () => {
    const w = world({ session: null });
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({
      exitCode: 0,
      stderr: `cc-smart-dev-kit herdr-resume: Claude Code has no session record for process ${String(process.pid)} yet, so nothing is reported`,
    });
    expect(w.sent).toEqual([]);
    expect(w.record()).toBeNull();
  });

  test("outside git, and with a broken project file, it still reports", async () => {
    const outside = world();
    const folder = tempDir("outside-git");
    expect(await outside.run("SessionStart", { cwd: folder, source: "startup" })).toEqual({});
    // The session's own record names the folder it works in, so that is the one reported.
    expect(outside.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, outside.repo)]);

    const broken = world();
    writeClaudeFile(broken.repo, "cc-smart-dev-kit.json", { worktree: {} });
    expect(await broken.run("SessionStart", { source: "startup" })).toEqual({});
    expect(broken.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, broken.repo)]);
  });

  test("/clear reports the new session id, and empties the agents of the old one", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    const cleared = "99999999-8888-7777-6666-555555555555";
    w.writeSession({ sessionId: cleared });
    expect(await w.run("SessionStart", { source: "clear", session_id: cleared })).toEqual({});
    expect(w.sent.at(-1)?.bytes).toBe(report([...RESUME_ARGV.slice(0, -1), cleared], w.repo));
    expect(w.record()).toMatchObject({ sessionId: cleared, agents: [] });
  });

  test("a start after a restart empties the agents the record held", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.record()?.agents).toEqual(["a1"]);
    await w.run("SessionStart", { source: "resume" });
    expect(w.record()?.agents).toEqual([]);
    expect(w.sent.map((one) => one.bytes)).toEqual([
      report(RESUME_ARGV, w.repo),
      report(BACKGROUND_ARGV, w.repo),
      report(RESUME_ARGV, w.repo),
    ]);
  });

  test("a compaction keeps the running agents and reports the background command again", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(await w.run("SessionStart", { source: "compact" })).toEqual({});
    expect(w.record()?.agents).toEqual(["a1"]);
    expect(w.sent.map((one) => one.bytes)).toEqual([
      report(RESUME_ARGV, w.repo),
      report(BACKGROUND_ARGV, w.repo),
      report(BACKGROUND_ARGV, w.repo),
    ]);
    // The agent that outlived the compaction still ends the background command when it stops.
    await w.run("SubagentStop", { agent_id: "a1" });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()?.agents).toEqual([]);
  });

  test("a compaction of a session the record does not hold keeps no agents", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    const other = "99999999-8888-7777-6666-555555555555";
    w.writeSession({ sessionId: other });
    await w.run("SessionStart", { source: "compact", session_id: other });
    expect(w.record()).toMatchObject({ sessionId: other, agents: [] });
  });

  test("the session's own folder wins over the hook's cwd, which follows a cd; a record of another session does not", async () => {
    const own = world();
    await own.run("SessionStart", { cwd: join(own.repo, "src") });
    expect(own.record()?.cwd).toBe(own.repo);

    const other = world({ session: { sessionId: "another-session" } });
    const inner = join(other.repo, "src");
    mkdirSync(inner);
    await other.run("SessionStart", { cwd: inner });
    expect(other.record()?.cwd).toBe(inner);
  });

  describe("the name and labels a record already holds", () => {
    const named = (w: World, over: { sessionId: string; pid: number }) =>
      writeResumeRecord(w.stateDir, {
        ...over,
        cwd: w.repo,
        at: 1,
        socket: SOCKET,
        address: ADDRESS,
        name: "plan-hook",
        labels: { "kit.lead": "lead-1" },
        child: null,
        agents: [],
        tasks: 0,
        mode: null,
        model: null,
        finished: true,
        reported: null,
      });

    test("stay for the same conversation, after a restart (a new process)", async () => {
      const w = world();
      await named(w, { sessionId: SESSION, pid: 1 });
      await w.run("SessionStart", { source: "resume" });
      expect(w.record()).toMatchObject({
        sessionId: SESSION,
        name: "plan-hook",
        labels: { "kit.lead": "lead-1" },
      });
    });

    test("stay for a new session of the same Claude process (a /clear)", async () => {
      const w = world();
      await named(w, { sessionId: "older", pid: process.pid });
      await w.run("SessionStart", { source: "clear" });
      expect(w.record()).toMatchObject({ name: "plan-hook", labels: { "kit.lead": "lead-1" } });
    });

    test("go with a record of another conversation and another process: the address is a new terminal's", async () => {
      const w = world();
      await named(w, { sessionId: "older", pid: 1 });
      await w.run("SessionStart", { source: "startup" });
      expect(w.record()).toMatchObject({ sessionId: SESSION, name: null, labels: {} });
    });
  });
});

describe("a kit child", () => {
  /** The facts of a child whose worktree exists: a folder that is gone is never reported. */
  function launchFacts(): HerdrChildLaunch & { worktree: string } {
    return {
      v: 1,
      addDir: "/work/lead",
      model: "opus",
      effort: "high",
      worktree: tempDir("herdr-worktree"),
    };
  }

  test("reports the kit form, in its worktree, with its read rule, and records the launch facts", async () => {
    const launch = launchFacts();
    const w = world({ env: { [KIT_HERDR_CHILD]: encodeChildLaunch(launch) } });
    await w.run("SessionStart", { source: "startup" });
    const argv = [
      "env",
      `${KIT_HERDR_CHILD}=${encodeChildLaunch(launch)}`,
      `${RESUME_TURN_ENV}=1`,
      `${RESUME_PROMPT_ENV}=${RESUME_NOTE}`,
      "claude",
      "--resume",
      SESSION,
      "--settings",
      '{"permissions":{"allow":["Read(//work/lead/**)"]}}',
      "--model",
      "opus",
      "--effort",
      "high",
    ];
    expect(w.sent.map((one) => one.bytes)).toEqual([report(argv, launch.worktree)]);
    expect(w.record()).toMatchObject({ cwd: launch.worktree, child: launch });
  });

  test("its first record carries the plan and lead labels of its launch facts, with no herdr list in between", async () => {
    const labels = { "kit.lead": "core/t1", "kit.plan": "alpha", "kit.repo": "/work/app" };
    const w = world({
      env: { [KIT_HERDR_CHILD]: encodeChildLaunch({ ...launchFacts(), labels }) },
    });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.labels).toEqual(labels);
  });

  test("its first record carries the terminal's name from its launch facts, with no herdr list in between", async () => {
    const w = world({
      env: { [KIT_HERDR_CHILD]: encodeChildLaunch({ ...launchFacts(), name: "kit-alpha" }) },
    });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.name).toBe("kit-alpha");
  });

  test("what herdr filled in since wins over the launch facts, on a later event of the same terminal", async () => {
    const labels = { "kit.lead": "core/t1", "kit.plan": "alpha" };
    const w = world({
      env: {
        [KIT_HERDR_CHILD]: encodeChildLaunch({ ...launchFacts(), name: "kit-from-facts", labels }),
      },
    });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.name).toBe("kit-from-facts");
    const first = w.record();
    if (first === null) throw new Error("the hook made no record");
    await writeResumeRecord(w.stateDir, {
      ...first,
      name: "kit-alpha",
      labels: { ...labels, "herdr.space": "sp1" },
    });
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.record()).toMatchObject({
      name: "kit-alpha",
      labels: { ...labels, "herdr.space": "sp1" },
      agents: ["a1"],
    });
  });

  test("a child with no worktree in its facts reports the session's folder", async () => {
    const { worktree: _worktree, ...bare } = launchFacts();
    const w = world({ env: { [KIT_HERDR_CHILD]: encodeChildLaunch(bare) } });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()).toMatchObject({ cwd: w.repo, child: bare });
  });

  test.each([
    ["not JSON", "not json"],
    ["empty, as the env file leaves it for a command Claude runs", ""],
  ])("a value that is %s is no child", async (_name, value) => {
    const w = world({ env: { [KIT_HERDR_CHILD]: value } });
    await w.run("SessionStart", { source: "startup" });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
    expect(w.record()?.child).toBeNull();
  });
});

describe("background agents", () => {
  test("the report changes only when the first agent starts and the last one ends", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    expect(w.sent).toHaveLength(1);

    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]).toEqual({
      device: DEVICE,
      bytes: report(BACKGROUND_ARGV, w.repo),
      agentsRecorded: ["a1"],
    });

    // A second agent: the record learns it, hc is told nothing.
    await w.run("SubagentStart", { agent_id: "a2" });
    expect(w.sent).toHaveLength(2);
    expect(w.record()?.agents).toEqual(["a1", "a2"]);

    await w.run("SubagentStop", { agent_id: "a1" });
    expect(w.sent).toHaveLength(2);
    expect(w.record()?.agents).toEqual(["a2"]);

    await w.run("SubagentStop", { agent_id: "a2" });
    expect(w.sent).toHaveLength(3);
    expect(w.sent[2]?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()?.agents).toEqual([]);
  });

  test("a start twice, and a stop of an agent it never saw, change nothing and send nothing", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    const kept = w.record();
    await w.run("SubagentStart", { agent_id: "a1" });
    await w.run("SubagentStop", { agent_id: "never-seen" });
    expect(w.sent).toHaveLength(2);
    expect(w.record()).toEqual(kept);
  });

  test("an agent that starts in a session the hook never saw start reports at once", async () => {
    const w = world();
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(BACKGROUND_ARGV, w.repo)]);
  });

  test("an event with no agent id changes nothing", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStop");
    expect(w.sent).toHaveLength(1);
  });

  test("a subagent event of another session changes nothing: only a session start changes the session", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    const kept = w.record();
    // A background agent that outlived a /clear stops, carrying the id of the session before it.
    const before = "00000000-1111-2222-3333-444444444444";
    await w.run("SubagentStart", { agent_id: "a1", session_id: before });
    await w.run("SubagentStop", { agent_id: "a1", session_id: before });
    expect(w.sent).toHaveLength(1);
    expect(w.record()).toEqual(kept);
  });
});

describe("background tasks other than subagents (Stop and SubagentStop carry them)", () => {
  test("a Stop that lists a running shell makes the session work: the background command goes out", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    expect(await w.run("Stop", { background_tasks: [task()] })).toEqual({});
    expect(w.sent.at(-1)?.bytes).toBe(report(BACKGROUND_ARGV, w.repo));
    expect(w.record()).toMatchObject({ agents: [], tasks: 1, reported: "background" });
  });

  test("the turn the shell's end starts has a Stop with an empty list: the plain command goes back", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { background_tasks: [task()] });
    await w.run("Stop", { background_tasks: [] });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()).toMatchObject({ tasks: 0, reported: "plain" });
  });

  test("any type of task counts when it runs, and one that is not running does not", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", {
      background_tasks: [
        task({ id: "w1", type: "workflow" }),
        task({ id: "t1", type: "teammate" }),
        task({ id: "s1", status: "completed" }),
        task({ id: "s2", status: "failed" }),
      ],
    });
    expect(w.record()?.tasks).toBe(2);
    await w.run("Stop", { background_tasks: [task({ status: "completed" })] });
    expect(w.record()?.tasks).toBe(0);
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
  });

  test("an entry that is not an object is no task, and a list that is not one changes nothing", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { background_tasks: [task(), "shell", null, 3] });
    expect(w.record()?.tasks).toBe(1);
    await w.run("Stop", { background_tasks: "none" });
    await w.run("Stop");
    expect(w.record()?.tasks).toBe(1);
  });

  test("the same running list at every turn's Stop reports once", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { background_tasks: [task()] });
    await w.run("Stop", { background_tasks: [task()] });
    await w.run("Stop", { background_tasks: [task(), task({ id: "bash-2" })] });
    expect(w.sent).toHaveLength(2);
    expect(w.record()?.tasks).toBe(2);
  });

  test("a Stop that changes nothing reads the record and ends: no lock, no write, no report, no terminal lookup", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { background_tasks: [task()] });
    const kept = w.record();
    w.clock.now += 5_000;
    const terminalOf = w.facts.terminalOf;
    const asked = { count: 0 };
    w.facts.terminalOf = (pid) => {
      asked.count += 1;
      return terminalOf(pid);
    };
    // Another run holds the record's lock: a Stop that needed it would wait and then fail.
    const stopped = await withLock(resumeLockFolder(w.stateDir, SOCKET, ADDRESS), () =>
      w.run("Stop", { background_tasks: [task()] }),
    );
    expect(stopped).toEqual({});
    expect(w.record()).toEqual(kept);
    expect(w.sent).toHaveLength(2);
    expect(asked.count).toBe(0);
  });

  test("a SubagentStop lists the stopping agent itself: it is not a task that keeps the session working", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    await w.run("SubagentStop", {
      agent_id: "a1",
      background_tasks: [task({ id: "a1", type: "subagent" })],
    });
    expect(w.record()).toMatchObject({ agents: [], tasks: 0, reported: "plain" });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
  });

  test("a SubagentStop that lists the session's shell keeps it working after the last agent ends", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    await w.run("SubagentStop", {
      agent_id: "a1",
      background_tasks: [task({ id: "a1", type: "subagent" }), task()],
    });
    expect(w.record()).toMatchObject({ agents: [], tasks: 1, reported: "background" });
    expect(w.sent).toHaveLength(2);
  });

  test("the working flip needs the agents and the tasks both gone", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { background_tasks: [task()] });
    await w.run("SubagentStart", { agent_id: "a1" });
    await w.run("SubagentStop", { agent_id: "a1", background_tasks: [task()] });
    expect(w.sent).toHaveLength(2);
    await w.run("Stop", { background_tasks: [] });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
  });

  test.each(["startup", "resume", "clear"])(
    "a %s starts with no task running: they died with the process",
    async (source) => {
      const w = world();
      await w.run("SessionStart", { source: "startup" });
      await w.run("Stop", { background_tasks: [task()] });
      await w.run("SessionStart", { source });
      expect(w.record()).toMatchObject({ tasks: 0, reported: "plain" });
      expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    },
  );

  test("a compaction keeps the tasks, as it keeps the agents", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { background_tasks: [task()] });
    await w.run("SessionStart", { source: "compact" });
    expect(w.record()).toMatchObject({ tasks: 1, reported: "background" });
    expect(w.sent.at(-1)?.bytes).toBe(report(BACKGROUND_ARGV, w.repo));
  });

  test("a Stop of another session changes nothing", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { session_id: "another", background_tasks: [task()] });
    expect(w.record()?.tasks).toBe(0);
    expect(w.sent).toHaveLength(1);
  });
});

describe("the permission mode", () => {
  /** The plain resume command with `--permission-mode <mode>` at its end. */
  const withMode = (mode: string) => [...RESUME_ARGV, "--permission-mode", mode];

  test("a session start names none, so the first report has no flag and the record no mode (the first prompt gives it)", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
    expect(w.record()?.mode).toBeNull();
  });

  test("a Stop that names the mode records it and reports the command with it", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    expect(await w.run("Stop", { permission_mode: "auto" })).toEqual({});
    expect(w.sent.at(-1)?.bytes).toBe(report(withMode("auto"), w.repo));
    expect(w.record()).toMatchObject({ mode: "auto", reported: "plain:auto" });
  });

  test("the same mode at the next Stop sends and writes nothing; a changed mode reports again", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "auto" });
    const kept = w.record();
    w.clock.now += 5_000;
    await w.run("Stop", { permission_mode: "auto" });
    expect(w.record()).toEqual(kept);
    expect(w.sent).toHaveLength(2);
    await w.run("Stop", { permission_mode: "plan" });
    expect(w.sent.at(-1)?.bytes).toBe(report(withMode("plan"), w.repo, process.pid, w.clock.now));
    expect(w.record()).toMatchObject({ mode: "plan", reported: "plain:plan" });
  });

  test("Manual, which a hook names `default`, is given back as `manual`: a looser defaultMode never takes over", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "default" });
    expect(w.sent.at(-1)?.bytes).toBe(report(withMode("manual"), w.repo));
    expect(w.record()).toMatchObject({ mode: "default", reported: "plain:manual" });
    await w.run("Stop", { permission_mode: "default" });
    expect(w.sent).toHaveLength(2);
  });

  test("a mode that is not given back changes the command only when it takes a flag away", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "auto" });
    expect(w.sent).toHaveLength(2);
    // bypassPermissions is never given back: hc is told the command without the flag.
    await w.run("Stop", { permission_mode: "bypassPermissions" });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()).toMatchObject({ mode: "bypassPermissions", reported: "plain" });
    // From one such mode to another, hc already holds the right command.
    await w.run("Stop", { permission_mode: "somethingNew" });
    expect(w.sent).toHaveLength(3);
    expect(w.record()).toMatchObject({ mode: "somethingNew", reported: "plain" });
  });

  test("a mode and the background work are one command: either changing reports again", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "dontAsk" });
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.sent.at(-1)?.bytes).toBe(
      report(
        ["env", "claude", "--resume", SESSION, "--permission-mode", "dontAsk", BACKGROUND_NOTE],
        w.repo,
      ),
    );
    expect(w.record()?.reported).toBe("background:dontAsk");
  });

  test("a restart of the same conversation keeps the mode, though a start names none", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "auto" });
    await w.run("SessionStart", { source: "resume" });
    expect(w.sent.at(-1)?.bytes).toBe(report(withMode("auto"), w.repo));
    expect(w.record()?.mode).toBe("auto");
  });

  test("a /clear keeps it too: the new session id is the same terminal", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "acceptEdits" });
    const cleared = "99999999-8888-7777-6666-555555555555";
    w.writeSession({ sessionId: cleared });
    await w.run("SessionStart", { source: "clear", session_id: cleared });
    expect(w.sent.at(-1)?.bytes).toBe(
      report(
        [
          "env",
          "CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1",
          `CLAUDE_CODE_RESUME_PROMPT=${RESUME_NOTE}`,
          "claude",
          "--resume",
          cleared,
          "--permission-mode",
          "acceptEdits",
        ],
        w.repo,
      ),
    );
    expect(w.record()?.mode).toBe("acceptEdits");
  });

  test("a record of another conversation and another process is not this session's: its mode goes", async () => {
    const w = world();
    await writeResumeRecord(w.stateDir, {
      sessionId: "older",
      cwd: w.repo,
      at: 1,
      pid: 1,
      socket: SOCKET,
      address: ADDRESS,
      name: null,
      labels: {},
      child: null,
      agents: [],
      tasks: 0,
      mode: "auto",
      model: null,
      finished: true,
      reported: null,
    });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.mode).toBeNull();
    expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
  });

  test("a subagent's own mode is not the session's", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "auto" });
    await w.run("SubagentStart", { agent_id: "a1", permission_mode: "bypassPermissions" });
    await w.run("SubagentStop", { agent_id: "a1", permission_mode: "bypassPermissions" });
    expect(w.record()?.mode).toBe("auto");
  });

  test("nor is the mode of any event that names an agent: a teammate's or subagent's prompt or stop", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("Stop", { permission_mode: "auto" });
    await w.run("UserPromptSubmit", { agent_id: "a1", permission_mode: "plan" });
    await w.run("Stop", { agent_id: "a1", permission_mode: "plan" });
    expect(w.record()?.mode).toBe("auto");
    expect(w.sent).toHaveLength(2);
  });

  describe("UserPromptSubmit: the first turn already has its mode", () => {
    test("a prompt records the mode and reports it before the turn runs, as quiet as a Stop", async () => {
      const w = world();
      await w.run("SessionStart", { source: "startup" });
      expect(await w.run("UserPromptSubmit", { permission_mode: "auto", prompt: "go" })).toEqual(
        {},
      );
      expect(w.sent.at(-1)?.bytes).toBe(report(withMode("auto"), w.repo));
      expect(w.record()).toMatchObject({ mode: "auto", reported: "plain:auto" });
    });

    test("a prompt that changes nothing reads the record and ends: no lock, no write, no report, no terminal lookup", async () => {
      const w = world();
      await w.run("SessionStart", { source: "startup" });
      await w.run("UserPromptSubmit", { permission_mode: "auto" });
      const kept = w.record();
      w.clock.now += 5_000;
      const terminalOf = w.facts.terminalOf;
      const asked = { count: 0 };
      w.facts.terminalOf = (pid) => {
        asked.count += 1;
        return terminalOf(pid);
      };
      const prompted = await withLock(resumeLockFolder(w.stateDir, SOCKET, ADDRESS), () =>
        w.run("UserPromptSubmit", { permission_mode: "auto" }),
      );
      expect(prompted).toEqual({});
      expect(w.record()).toEqual(kept);
      expect(w.sent).toHaveLength(2);
      expect(asked.count).toBe(0);
    });

    test("a prompt leaves the work as it was: a turn starting is not background work, and it ends none", async () => {
      const w = world();
      await w.run("SessionStart", { source: "startup" });
      await w.run("SubagentStart", { agent_id: "a1" });
      await w.run("Stop", { background_tasks: [task()] });
      await w.run("UserPromptSubmit", { permission_mode: "auto", background_tasks: [] });
      expect(w.record()).toMatchObject({ agents: ["a1"], tasks: 1, reported: "background:auto" });
      const plain = world();
      await plain.run("SessionStart", { source: "startup" });
      await plain.run("UserPromptSubmit", { permission_mode: "plan" });
      expect(plain.record()).toMatchObject({ agents: [], tasks: 0, reported: "plain:plan" });
    });

    test("a prompt of a session this terminal does not hold changes nothing", async () => {
      const w = world();
      await w.run("SessionStart", { source: "startup" });
      await w.run("UserPromptSubmit", { session_id: "another", permission_mode: "plan" });
      expect(w.record()?.mode).toBeNull();
      expect(w.sent).toHaveLength(1);
    });
  });

  describe("a kit child", () => {
    const launch = (mode: string): HerdrChildLaunch & { worktree: string } => ({
      v: 1,
      addDir: "/work/lead",
      model: "opus",
      effort: "high",
      mode,
      worktree: tempDir("herdr-worktree"),
    });
    const argvOf = (child: HerdrChildLaunch, ...tail: string[]) => [
      "env",
      `${KIT_HERDR_CHILD}=${encodeChildLaunch(child)}`,
      `${RESUME_TURN_ENV}=1`,
      `${RESUME_PROMPT_ENV}=${RESUME_NOTE}`,
      "claude",
      "--resume",
      SESSION,
      "--settings",
      '{"permissions":{"allow":["Read(//work/lead/**)"]}}',
      "--model",
      "opus",
      "--effort",
      "high",
      ...tail,
    ];

    test("starts from the mode it was launched with, until a hook sees a live one", async () => {
      const child = launch("auto");
      const w = world({ env: { [KIT_HERDR_CHILD]: encodeChildLaunch(child) } });
      await w.run("SessionStart", { source: "startup" });
      expect(w.sent.map((one) => one.bytes)).toEqual([
        report(argvOf(child, "--permission-mode", "auto"), child.worktree),
      ]);
      expect(w.record()?.mode).toBe("auto");
      // The person moved it to Manual: that is now the mode, and the flag says so.
      await w.run("Stop", { permission_mode: "default" });
      expect(w.sent.at(-1)?.bytes).toBe(
        report(argvOf(child, "--permission-mode", "manual"), child.worktree),
      );
      // A restart does not bring the launch mode back over the live one.
      await w.run("SessionStart", { source: "resume" });
      expect(w.sent.at(-1)?.bytes).toBe(
        report(argvOf(child, "--permission-mode", "manual"), child.worktree),
      );
      expect(w.record()?.mode).toBe("default");
    });
  });
});

describe("the model of a lead cut in its first turn", () => {
  const HAIKU = "claude-haiku-5-5";
  /** The plain resume command with `--model <id>`, before the mode flag when there is one. */
  const withModel = (...tail: string[]) => [...RESUME_ARGV, "--model", HAIKU, ...tail];
  const started = async (model = HAIKU) => {
    const w = world();
    await w.run("SessionStart", { source: "startup", model });
    return w;
  };

  test("a start records the model it reports, and the command carries it until a turn finishes", async () => {
    const w = await started();
    expect(w.sent.map((one) => one.bytes)).toEqual([report(withModel(), w.repo)]);
    expect(w.record()).toMatchObject({ model: HAIKU, finished: false, reported: "plain+model" });
  });

  test("the mode from the first prompt joins it: the model first, then the mode", async () => {
    const w = await started();
    await w.run("UserPromptSubmit", { permission_mode: "auto" });
    expect(w.sent.at(-1)?.bytes).toBe(report(withModel("--permission-mode", "auto"), w.repo));
    expect(w.record()).toMatchObject({ finished: false, reported: "plain:auto+model" });
  });

  test("the first Stop finishes the turn: the command goes back without the model, which Claude Code restores", async () => {
    const w = await started();
    await w.run("UserPromptSubmit", { permission_mode: "auto" });
    expect(await w.run("Stop", { permission_mode: "auto", effort: { level: "high" } })).toEqual({});
    expect(w.sent.at(-1)?.bytes).toBe(
      report([...RESUME_ARGV, "--permission-mode", "auto"], w.repo),
    );
    expect(w.record()).toMatchObject({ model: HAIKU, finished: true, reported: "plain:auto" });
  });

  test("later Stops change nothing: no lock, no write, no report, no terminal lookup", async () => {
    const w = await started();
    await w.run("Stop", { permission_mode: "auto" });
    const kept = w.record();
    w.clock.now += 5_000;
    const terminalOf = w.facts.terminalOf;
    const asked = { count: 0 };
    w.facts.terminalOf = (pid) => {
      asked.count += 1;
      return terminalOf(pid);
    };
    const stopped = await withLock(resumeLockFolder(w.stateDir, SOCKET, ADDRESS), () =>
      w.run("Stop", { permission_mode: "auto" }),
    );
    expect(stopped).toEqual({});
    expect(w.record()).toEqual(kept);
    expect(w.sent).toHaveLength(2);
    expect(asked.count).toBe(0);
  });

  test("a Stop that carries an agent id is not the session's own turn", async () => {
    const w = await started();
    await w.run("Stop", { agent_id: "a1" });
    expect(w.record()).toMatchObject({ finished: false, reported: "plain+model" });
    expect(w.sent).toHaveLength(1);
  });

  test("a start that reports no model, or one that is not a plain token, passes none", async () => {
    const tooLong = `a${"b".repeat(128)}`;
    for (const model of [
      undefined,
      "",
      "opus; rm -rf x",
      "a b",
      "$(whoami)",
      "x'y",
      "a\nb",
      "-p",
      "--",
      "--dangerously-skip-permissions",
      tooLong,
    ]) {
      const w = world();
      await w.run("SessionStart", { source: "startup", ...(model === undefined ? {} : { model }) });
      expect(w.record()).toMatchObject({ model: null, reported: "plain" });
      expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
    }
  });

  test("an id with a dot, an underscore, a dash or a bracket is a token", async () => {
    for (const model of ["opus", "claude-opus-5.1_x", "claude-sonnet-5[1m]"]) {
      const w = await started(model);
      expect(w.record()?.model).toBe(model);
    }
  });

  test("a restart keeps the model and the flag while no turn finished, and leaves the flag out after one", async () => {
    const w = await started();
    await w.run("SessionStart", { source: "resume", model: "claude-opus-5-5" });
    expect(w.sent.at(-1)?.bytes).toBe(report(withModel(), w.repo));
    expect(w.record()).toMatchObject({ model: HAIKU, finished: false });
    await w.run("Stop");
    await w.run("SessionStart", { source: "resume", model: "claude-opus-5-5" });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()).toMatchObject({ model: HAIKU, finished: true });
  });

  test("a resume of a conversation the record does not hold counts as finished: its model is not passed", async () => {
    const w = world();
    await w.run("SessionStart", { source: "resume", model: HAIKU });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
    expect(w.record()).toMatchObject({ model: HAIKU, finished: true, reported: "plain" });
  });

  test("a /clear takes the model it reports and never the record's: with none, the command names none", async () => {
    const w = await started();
    await w.run("Stop");
    const cleared = "99999999-8888-7777-6666-555555555555";
    w.writeSession({ sessionId: cleared });
    await w.run("SessionStart", { source: "clear", session_id: cleared });
    expect(w.sent.at(-1)?.bytes).toBe(report([...RESUME_ARGV.slice(0, -1), cleared], w.repo));
    expect(w.record()).toMatchObject({
      sessionId: cleared,
      model: null,
      finished: false,
      reported: "plain",
    });
  });

  test("a /clear that does report a model passes it until a turn has finished", async () => {
    const w = await started();
    const cleared = "99999999-8888-7777-6666-555555555555";
    w.writeSession({ sessionId: cleared });
    await w.run("SessionStart", { source: "clear", session_id: cleared, model: "claude-opus-5-5" });
    expect(w.sent.at(-1)?.bytes).toBe(
      report([...RESUME_ARGV.slice(0, -1), cleared, "--model", "claude-opus-5-5"], w.repo),
    );
    expect(w.record()).toMatchObject({ model: "claude-opus-5-5", finished: false });
  });

  describe("a /model in the first turn", () => {
    const COMMAND = "<command-name>/model</command-name>\n<command-args>sonnet</command-args>";
    const transcript = (w: World, lines: Array<Record<string, unknown>>): string => {
      const path = join(w.repo, "transcript.jsonl");
      writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      return path;
    };
    const switched = [
      { type: "user", message: { content: "go" } },
      { type: "user", message: { content: COMMAND } },
    ];

    test("drops the model at the next prompt: the command names none and is reported again", async () => {
      const w = await started();
      await w.run("UserPromptSubmit", {
        permission_mode: "auto",
        transcript_path: transcript(w, switched),
      });
      expect(w.sent.at(-1)?.bytes).toBe(
        report([...RESUME_ARGV, "--permission-mode", "auto"], w.repo),
      );
      expect(w.record()).toMatchObject({ model: null, finished: false, reported: "plain:auto" });
      await w.run("Stop", { permission_mode: "auto" });
      expect(w.record()).toMatchObject({ model: null, finished: true });
    });

    test("is found when it came before the first prompt of the session", async () => {
      const w = await started();
      await w.run("UserPromptSubmit", { transcript_path: transcript(w, switched) });
      expect(w.record()).toMatchObject({ model: null, reported: "plain" });
      expect(w.sent).toHaveLength(2);
    });

    test("the command's words in an assistant's text, no transcript or an unreadable one keep the model", async () => {
      const w = await started();
      const quoted = transcript(w, [
        { type: "assistant", message: { content: [{ type: "text", text: COMMAND }] } },
      ]);
      for (const path of [quoted, join(w.repo, "none.jsonl"), w.repo]) {
        await w.run("UserPromptSubmit", { transcript_path: path });
        expect(w.record()).toMatchObject({ model: HAIKU, reported: "plain+model" });
      }
      await w.run("UserPromptSubmit", {});
      expect(w.record()?.model).toBe(HAIKU);
      expect(w.sent).toHaveLength(1);
    });

    test("is looked for only while the turn is unfinished and a model is held", async () => {
      const finished = await started();
      await finished.run("Stop");
      const path = transcript(finished, switched);
      await finished.run("UserPromptSubmit", { transcript_path: path });
      expect(finished.record()).toMatchObject({ model: HAIKU, finished: true });

      const none = world();
      await none.run("SessionStart", { source: "startup" });
      await none.run("UserPromptSubmit", { transcript_path: transcript(none, switched) });
      expect(none.sent).toHaveLength(1);

      const teammate = await started();
      await teammate.run("UserPromptSubmit", {
        agent_id: "a1",
        transcript_path: transcript(teammate, switched),
      });
      expect(teammate.record()?.model).toBe(HAIKU);
    });
  });

  test("a compaction keeps both the model and whether a turn finished", async () => {
    const unfinished = await started();
    await unfinished.run("SessionStart", { source: "compact", model: "claude-opus-5-5" });
    expect(unfinished.record()).toMatchObject({ model: HAIKU, finished: false });
    const finished = await started();
    await finished.run("Stop");
    await finished.run("SessionStart", { source: "compact", model: "claude-opus-5-5" });
    expect(finished.record()).toMatchObject({ model: HAIKU, finished: true });
  });

  test("another process's start in the terminal takes its own model", async () => {
    const w = world();
    await writeResumeRecord(w.stateDir, {
      sessionId: "older",
      cwd: w.repo,
      at: 1,
      pid: 1,
      socket: SOCKET,
      address: ADDRESS,
      name: null,
      labels: {},
      child: null,
      agents: [],
      tasks: 0,
      mode: null,
      model: "claude-opus-5-5",
      finished: false,
      reported: null,
    });
    await w.run("SessionStart", { source: "startup", model: HAIKU });
    expect(w.record()).toMatchObject({ model: HAIKU, finished: false });
  });

  test("a failed report heals: the Stop that finishes the turn sends again", async () => {
    const w = await started();
    w.failures.left = 1;
    const failed = await w.run("Stop");
    expect(failed.stderr).toContain("the resume report cannot be sent");
    expect(w.record()).toMatchObject({ finished: true, reported: null });
    await w.run("Stop");
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()?.reported).toBe("plain");
  });

  test("background work and the model are one command", async () => {
    const w = await started();
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.sent.at(-1)?.bytes).toBe(
      report(["env", "claude", "--resume", SESSION, "--model", HAIKU, BACKGROUND_NOTE], w.repo),
    );
    expect(w.record()?.reported).toBe("background+model");
  });

  test("a kit child keeps its own facts' model: the start's model adds no second flag", async () => {
    const child: HerdrChildLaunch & { worktree: string } = {
      v: 1,
      addDir: "/work/lead",
      model: "opus",
      effort: "high",
      worktree: tempDir("herdr-worktree"),
    };
    const w = world({ env: { [KIT_HERDR_CHILD]: encodeChildLaunch(child) } });
    await w.run("SessionStart", { source: "startup", model: HAIKU });
    const argv = [
      "env",
      `${KIT_HERDR_CHILD}=${encodeChildLaunch(child)}`,
      `${RESUME_TURN_ENV}=1`,
      `${RESUME_PROMPT_ENV}=${RESUME_NOTE}`,
      "claude",
      "--resume",
      SESSION,
      "--settings",
      '{"permissions":{"allow":["Read(//work/lead/**)"]}}',
      "--model",
      "opus",
      "--effort",
      "high",
    ];
    expect(w.sent.map((one) => one.bytes)).toEqual([report(argv, child.worktree)]);
    expect(w.record()).toMatchObject({ model: HAIKU, finished: false, reported: "plain" });
    await w.run("Stop");
    expect(w.sent).toHaveLength(1);
    expect(w.record()).toMatchObject({ finished: true, reported: "plain" });
  });
});

describe("a turn cut off goes on once (Windows, where the sign-in task starts the core)", () => {
  /** The command of a session that comes back and waits: no `--settings`, so no continue variables. */
  const IDLE = ["claude", "--resume", SESSION];
  async function started() {
    const w = world({ platform: "win32" });
    await w.run("SessionStart", { source: "startup" });
    return { w, startup: w.sent[0]?.bytes };
  }
  const restart = (w: World) => w.run("SessionStart", { source: "resume" });

  test("after two resumes with no Stop between them the command carries no continue variables", async () => {
    const { w, startup } = await started();
    await w.run("UserPromptSubmit");
    await restart(w);
    expect(w.sent.at(-1)?.bytes).toBe(report(IDLE, w.repo));
    await restart(w);
    expect(w.sent.at(-1)?.bytes).toBe(report(IDLE, w.repo));
    expect(w.record()).toMatchObject({ continued: true, reported: "idle" });
    // A turn that finishes is the session's own again: the command goes back to the normal one.
    await w.run("Stop");
    expect(w.sent.at(-1)?.bytes).toBe(startup);
    expect(w.record()?.continued).toBeUndefined();
  });

  test("background work that was running at a restart sends no background note a second time", async () => {
    const { w } = await started();
    await w.run("SubagentStart", { agent_id: "a1" });
    await restart(w);
    expect(w.sent.at(-1)?.bytes).toBe(report(IDLE, w.repo));
  });

  test("a compaction in the middle of the turn keeps it running", async () => {
    const { w } = await started();
    await w.run("UserPromptSubmit");
    await w.run("SessionStart", { source: "compact" });
    await restart(w);
    expect(w.sent.at(-1)?.bytes).toBe(report(IDLE, w.repo));
  });

  test("a session that was idle keeps the turn note: nothing was continued", async () => {
    const { w, startup } = await started();
    await w.run("UserPromptSubmit");
    await w.run("Stop");
    await restart(w);
    expect(w.sent.at(-1)?.bytes).toBe(startup);
  });

  test("a teammate's Stop does not clear the mark", async () => {
    const { w } = await started();
    await w.run("UserPromptSubmit");
    await restart(w);
    await w.run("Stop", { agent_id: "a1" });
    expect(w.record()?.continued).toBe(true);
  });

  test("a new prompt ends the mark, so that turn is continued once itself; the kit's notes keep it", async () => {
    const { w, startup } = await started();
    await w.run("UserPromptSubmit");
    await restart(w);
    // The turn Claude Code continues by itself, and prompts that name no new turn of the session.
    for (const input of [
      { prompt: RESUME_NOTE },
      { prompt: `Resumed. ${BACKGROUND_NOTE}` },
      { prompt: "" },
      {},
      { prompt: "look at the log", agent_id: "a1" },
      { prompt: "<task-notification>\nthe build ended" },
    ]) {
      await w.run("UserPromptSubmit", input);
      expect(w.record()?.continued).toBe(true);
    }
    await w.run("UserPromptSubmit", { prompt: "now write the docs" });
    expect(w.record()?.continued).toBeUndefined();
    expect(w.sent.at(-1)?.bytes).toBe(startup);
  });

  test("Linux keeps the command it always had, and records no turn", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("UserPromptSubmit");
    await restart(w);
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()).not.toHaveProperty("turn");
    expect(w.record()).not.toHaveProperty("continued");
  });
});

describe("a report that did not reach hc", () => {
  test("is sent again at the next event, while the agents still run", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    w.failures.left = 1;
    const failed = await w.run("SubagentStart", { agent_id: "a1" });
    expect(failed.stderr).toContain("the resume report cannot be sent (EAGAIN");
    expect(w.record()).toMatchObject({ agents: ["a1"], reported: null });
    expect(w.sent).toHaveLength(1);

    // The second agent changes nothing hc was told before: the record says it was told nothing new.
    expect(await w.run("SubagentStart", { agent_id: "a2" })).toEqual({});
    expect(w.sent.at(-1)?.bytes).toBe(report(BACKGROUND_ARGV, w.repo));
    expect(w.record()).toMatchObject({ agents: ["a1", "a2"], reported: "background" });
  });

  test("a stop that follows a failed report of the plain command sends it again", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    await w.run("SubagentStart", { agent_id: "a1" });
    w.failures.left = 1;
    await w.run("SubagentStop", { agent_id: "a1" });
    expect(w.record()).toMatchObject({ agents: [], reported: null });
    // hc still holds the background command: the next event of any kind puts it right.
    await w.run("SubagentStop", { agent_id: "a1" });
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()?.reported).toBe("plain");
  });

  test("a report hc would refuse leaves reported empty, so a later event tries again", async () => {
    // hc refuses a value with a control character; a folder can be named with one.
    const w = world();
    const odd = join(w.repo, `odd${CONTROL}folder`);
    mkdirSync(odd);
    w.writeSession({ cwd: odd });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.reported).toBeNull();
    expect(w.sent).toEqual([]);
    w.writeSession({ cwd: w.repo });
    await w.run("SubagentStart", { agent_id: "a1" });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(BACKGROUND_ARGV, w.repo)]);
  });

  test("a second write that fails after the report went out says so, and the next event sends again", async () => {
    const w = world();
    const file = resumeRecordPath(w.stateDir, SOCKET, ADDRESS) ?? "";
    const send = w.facts.send;
    w.facts.send = (device, bytes) => {
      send(device, bytes);
      // The report is out; a folder now stands where the record's file goes.
      rmSync(file);
      mkdirSync(join(file, "in-the-way"), { recursive: true });
    };
    const result = await w.run("SessionStart", { source: "startup" });
    expect(w.sent).toHaveLength(1);
    expect(result.stderr).toStartWith(
      "cc-smart-dev-kit herdr-resume: the report went out, but the record could not note it (",
    );
    expect(result.stderr).toEndWith("): the next event sends it again");
    expect(result.stderr).not.toContain("no report is sent");
  });
});

describe("a start whose hook was cut off (a crowded start after a restart)", () => {
  /** The record the process before the restart left: hc was told the plain command then. */
  const old = (w: World, over: Partial<ResumeRecord> = {}) =>
    writeResumeRecord(w.stateDir, {
      sessionId: SESSION,
      pid: process.pid + 1,
      cwd: w.repo,
      at: 1,
      socket: SOCKET,
      address: ADDRESS,
      name: "plan-hook",
      labels: { "kit.lead": "lead-1" },
      child: null,
      agents: [],
      tasks: 0,
      mode: null,
      model: null,
      finished: true,
      reported: "plain",
      ...over,
    });

  test.each([
    ["UserPromptSubmit", {}],
    ["Stop", {}],
    ["CwdChanged", {}],
  ])(
    "%s, the first event after it, sends the report that start owed, once",
    async (event, input) => {
      const w = world();
      await old(w);
      expect(await w.run(event, input)).toEqual({});
      expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
      expect(w.record()).toMatchObject({
        pid: process.pid,
        name: "plan-hook",
        labels: { "kit.lead": "lead-1" },
        reported: "plain",
      });
      await w.run("Stop");
      expect(w.sent).toHaveLength(1);
    },
  );

  test.each([
    ["UserPromptSubmit", {}],
    ["SessionStart", { source: "compact" }],
  ])("%s: the agents and tasks of the process that ended are gone", async (event, input) => {
    const w = world();
    await old(w, { agents: ["a1"], tasks: 2, reported: "background" });
    await w.run(event, input);
    expect(w.record()).toMatchObject({ agents: [], tasks: 0, reported: "plain" });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(RESUME_ARGV, w.repo)]);
  });

  test("a subagent that starts first is kept, and the old process's agents are not", async () => {
    const w = world();
    await old(w, { agents: ["a1"] });
    await w.run("SubagentStart", { agent_id: "b1" });
    expect(w.record()).toMatchObject({ agents: ["b1"], pid: process.pid });
    expect(w.sent.map((one) => one.bytes)).toEqual([report(BACKGROUND_ARGV, w.repo)]);
  });

  test("on Windows a turn the restart cut is marked continued, as the start would have", async () => {
    const w = world({ platform: "win32" });
    await old(w, { turn: true });
    await w.run("CwdChanged");
    expect(w.record()).toMatchObject({ continued: true, reported: "idle" });
    expect(w.record()?.turn).toBeUndefined();
    expect(w.sent.map((one) => one.bytes)).toEqual([
      report(["claude", "--resume", SESSION], w.repo),
    ]);
  });

  test("a report that cannot go out then is still owed at the next event", async () => {
    const w = world();
    await old(w);
    w.failures.left = 1;
    await w.run("UserPromptSubmit");
    expect(w.record()).toMatchObject({ pid: process.pid, reported: null });
    await w.run("Stop");
    expect(w.sent).toHaveLength(1);
    expect(w.record()?.reported).toBe("plain");
  });
});

describe("a session record that cannot be read", () => {
  test("is one line, and the session's plain record still goes", async () => {
    const w = world();
    const sessions = join(cliPaths(w.env).claudeConfigDir, "sessions");
    writeFileSync(join(sessions, `${process.pid}.json`), "{ half");
    mkdirSync(join(w.stateDir, "open-sessions"), { recursive: true });
    const plain = join(w.stateDir, "open-sessions", `${SESSION}.json`);
    writeFileSync(plain, "{}");
    expect(await w.run("SessionStart", { source: "resume" })).toEqual({
      exitCode: 0,
      stderr: `cc-smart-dev-kit herdr-resume: nothing is reported to Herdr (the record of running session ${process.pid} in ${sessions} cannot be read, so it is unknown where it works)`,
    });
    expect(w.sent).toEqual([]);
    expect(existsSync(plain)).toBe(false);
  });
});

describe("a start in a crowd", () => {
  test("Herdr is told before the hook waits for the plain sessions' shared lock", async () => {
    // A budget of 1 ms leaves no time to wait for the lock.
    const w = world({ env: { [GUARD_BUDGET_ENV]: "1" } });
    // This session has a plain record, which a start inside Herdr takes away under that lock.
    mkdirSync(join(w.stateDir, "open-sessions"), { recursive: true });
    writeFileSync(join(w.stateDir, "open-sessions", `${SESSION}.json`), "{}");
    mkdirSync(join(w.stateDir, "open-sessions.lock"), { recursive: true });
    const me = currentHolder();
    const lock = join(w.stateDir, "open-sessions.lock", "lock");
    writeFileSync(lock, JSON.stringify({ ...me, time: Date.now(), token: "someone-else" }));
    const seen: boolean[] = [];
    const send = w.facts.send;
    // The lock is let go at the send: a hook that waited for it first would have given up by then.
    w.facts.send = (device, bytes) => {
      seen.push(existsSync(lock));
      rmSync(lock);
      send(device, bytes);
    };
    expect(await w.run("SessionStart", { source: "resume" })).toEqual({});
    expect(seen).toEqual([true]);
    expect(w.sent).toHaveLength(1);
  });
});

describe("the report's time", () => {
  test("is read inside the lock, after the wait for it, so hc never gets a stale one", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    let waiting: ReturnType<typeof w.run> | undefined;
    await withLock(resumeLockFolder(w.stateDir, SOCKET, ADDRESS), async () => {
      // The frame's own clock is the real one here: the hook's wait for the lock is cut to what
      // is left of its 5 s, counted from it.
      waiting = handleHook(
        herdrResumeSpec(w.facts),
        JSON.stringify({
          hook_event_name: "SubagentStart",
          session_id: SESSION,
          cwd: w.repo,
          agent_id: "a1",
        }),
        w.env,
        Date.now(),
      );
      // The hook queues behind this hold (it looks at the lock a few milliseconds in); the clock
      // moves on while it waits, and is read again only when it is let in.
      await Bun.sleep(300);
      w.clock.now = NOW + 90_000;
    });
    await waiting;
    expect(w.sent.at(-1)?.bytes).toBe(report(BACKGROUND_ARGV, w.repo, process.pid, NOW + 90_000));
  });
});

describe("a change of folder (CwdChanged)", () => {
  test("a lead that left a worktree it reported is reported again from the folder it works in", async () => {
    const w = world();
    const worktree = join(w.repo, ".claude", "worktrees", "w1");
    mkdirSync(worktree, { recursive: true });
    w.writeSession({ cwd: worktree });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()?.cwd).toBe(worktree);

    w.writeSession({ cwd: w.repo });
    expect(await w.run("CwdChanged", { cwd: w.repo, old_cwd: worktree, new_cwd: w.repo })).toEqual(
      {},
    );
    expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, w.repo));
    expect(w.record()?.cwd).toBe(w.repo);
    expect(w.sent).toHaveLength(2);
  });

  test("a cd inside the session's folder sends nothing: the session's own folder has not changed", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    const inner = join(w.repo, "src");
    await w.run("CwdChanged", { cwd: inner, old_cwd: w.repo, new_cwd: inner });
    expect(w.sent).toHaveLength(1);
    expect(w.record()?.cwd).toBe(w.repo);
  });

  describe("a folder that is gone is never reported", () => {
    /** A lead that reported from a worktree, which was then removed with Claude's record still naming it. */
    async function leftBehind() {
      const w = world();
      const worktree = join(w.repo, ".claude", "worktrees", "w1");
      mkdirSync(worktree, { recursive: true });
      w.writeSession({ cwd: worktree });
      await w.run("SessionStart", { source: "startup" });
      rmSync(worktree, { recursive: true });
      return { w, worktree };
    }

    test("the folder the event names is reported in its place", async () => {
      const { w } = await leftBehind();
      await w.run("SubagentStart", { agent_id: "a1" });
      expect(w.sent.at(-1)?.bytes).toBe(report(BACKGROUND_ARGV, w.repo));
      expect(w.record()?.cwd).toBe(w.repo);
    });

    test("and so is the folder a CwdChanged moved to", async () => {
      const { w, worktree } = await leftBehind();
      const inner = join(w.repo, "src");
      mkdirSync(inner);
      await w.run("CwdChanged", { cwd: worktree, old_cwd: worktree, new_cwd: inner });
      expect(w.sent.at(-1)?.bytes).toBe(report(RESUME_ARGV, inner));
      expect(w.record()?.cwd).toBe(inner);
    });

    test("with none that exists nothing is sent, the record stays, and one line says so", async () => {
      const { w, worktree } = await leftBehind();
      const kept = w.record();
      const gone = join(w.repo, "gone");
      const result = await w.run("CwdChanged", { cwd: gone, new_cwd: gone });
      expect(w.sent).toHaveLength(1);
      expect(w.record()).toEqual(kept);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe(
        `cc-smart-dev-kit herdr-resume: no folder to report exists (${worktree}): nothing is reported`,
      );
    });

    test("a session start with none that exists still records the session, and reports nothing", async () => {
      const gone = join(tempDir("gone-folder"), "removed");
      const w = world({ session: { cwd: gone } });
      const result = await w.run("SessionStart", { cwd: gone, source: "startup" });
      expect(w.sent).toEqual([]);
      expect(result.stderr).toBe(
        `cc-smart-dev-kit herdr-resume: no folder to report exists (${gone}): nothing is reported`,
      );
      expect(w.record()).toMatchObject({
        sessionId: SESSION,
        cwd: gone,
        agents: [],
        reported: null,
      });
    });

    test("a subagent that starts then is still kept in the record, so the next report names it", async () => {
      const { w, worktree } = await leftBehind();
      const gone = join(w.repo, "gone");
      const result = await w.run("SubagentStart", { agent_id: "a1", cwd: gone });
      expect(w.sent).toHaveLength(1);
      expect(result.stderr).toBe(
        `cc-smart-dev-kit herdr-resume: no folder to report exists (${worktree}): nothing is reported`,
      );
      // The agent list moved, and the report hc holds stays what it was told.
      expect(w.record()).toMatchObject({ agents: ["a1"], cwd: worktree, reported: "plain" });
      // A folder that exists again: the report goes out with both agents counted, not the plain one.
      await w.run("SubagentStart", { agent_id: "a2" });
      expect(w.sent.at(-1)?.bytes).toBe(report(BACKGROUND_ARGV, w.repo));
      await w.run("SubagentStop", { agent_id: "a2" });
      expect(w.sent).toHaveLength(2);
      expect(w.record()).toMatchObject({ agents: ["a1"], reported: "background" });
    });
  });

  test("an event of another session is left alone", async () => {
    const w = world();
    await w.run("SessionStart", { source: "startup" });
    w.writeSession({ cwd: join(w.repo, "other") });
    await w.run("CwdChanged", { session_id: "another-session", cwd: w.repo });
    expect(w.sent).toHaveLength(1);
  });

  test("it never writes the env file: only a start does", async () => {
    const file = join(tempDir("env-file"), "claude-env.sh");
    const w = world({ env: { CLAUDE_ENV_FILE: file } });
    await w.run("CwdChanged", { cwd: w.repo });
    expect(existsSync(file)).toBe(false);
  });
});

describe("what goes wrong", () => {
  const LINE = "cc-smart-dev-kit herdr-resume: ";

  test("a record that cannot be written sends no report", async () => {
    const w = world();
    // The folder the record goes in is a file: the write fails.
    mkdirSync(w.stateDir, { recursive: true });
    writeFileSync(join(w.stateDir, "herdr"), "in the way");
    const result = await w.run("SessionStart", { source: "startup" });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBeUndefined();
    expect(result.stderr).toStartWith(`${LINE}the resume record cannot be written (`);
    expect(result.stderr).toEndWith("): no report is sent");
    expect(w.sent).toEqual([]);
  });

  test("a report hc would refuse leaves the record and says so", async () => {
    // A folder named with a control character: hc refuses the report.
    const w = world();
    const odd = join(w.repo, `odd${CONTROL}folder`);
    mkdirSync(odd);
    w.writeSession({ cwd: odd });
    const result = await w.run("SessionStart", { source: "startup" });
    expect(result).toEqual({
      exitCode: 0,
      stderr: `${LINE}hc would refuse the resume report, so none is sent`,
    });
    expect(w.sent).toEqual([]);
    expect(w.record()?.cwd).toBe(odd);
  });

  test("a terminal that takes no bytes is one stderr line, and the record stays", async () => {
    const w = world();
    const failing: ResumeFacts = {
      ...w.facts,
      send: () => {
        throw new Error("the terminal is gone");
      },
    };
    const result = await handleHook(
      herdrResumeSpec(failing),
      JSON.stringify({ hook_event_name: "SessionStart", session_id: SESSION, cwd: w.repo }),
      w.env,
      NOW,
    );
    expect(result).toEqual({
      exitCode: 0,
      stderr: `${LINE}the resume report cannot be sent (the terminal is gone)`,
    });
    expect(w.record()).toMatchObject({ sessionId: SESSION, reported: null });
  });

  test("a token with no core socket is said, and nothing is sent", async () => {
    const w = world({ env: { HC_TERMINAL_SOCKET: undefined } });
    const result = await w.run("SessionStart", { source: "startup" });
    expect(result.stderr).toStartWith(`${LINE}Herdr gave this terminal a token but no core socket`);
    expect(w.sent).toEqual([]);
  });

  test("an address on another core (it holds a slash) keeps no record and sends no report", async () => {
    const w = world({ env: { HC_TERMINAL_ID: "core/7" } });
    const result = await w.run("SessionStart", { source: "startup" });
    expect(result.stderr).toContain("the resume record cannot be written");
    expect(w.sent).toEqual([]);
  });
});

describe("CLAUDE_ENV_FILE", () => {
  function envFile(text?: string): string {
    const file = join(tempDir("env-file"), "claude-env.sh");
    if (text !== undefined) writeFileSync(file, text);
    return file;
  }

  test("a start adds the lines that empty the token for Claude's tools, once", async () => {
    const file = envFile("export FOO=1\n");
    const w = world({ env: { CLAUDE_ENV_FILE: file } });
    await w.run("SessionStart", { source: "startup" });
    await w.run("SessionStart", { source: "clear" });
    expect(readFileSync(file, "utf8")).toBe(`export FOO=1\n${ENV_FILE_LINES}`);
  });

  test("every line is a plain assignment, the only kind that keeps the file's variables for the PowerShell tool", () => {
    // Claude Code's rule (the hooks page, "Persisted variables in PowerShell commands"): a blank
    // line, a comment, or `export NAME=value` with a value of single-quoted text.
    expect(ENV_FILE_LINES).toBe(
      [
        "export OSC7577_TOKEN=''",
        "export CLAUDE_CODE_RESUME_INTERRUPTED_TURN='0'",
        "export CLAUDE_CODE_RESUME_PROMPT=''",
        "export KIT_HERDR_CHILD=''",
        "",
      ].join("\n"),
    );
    for (const line of ENV_FILE_LINES.trimEnd().split("\n"))
      expect(line).toMatch(/^export [A-Z0-9_]+='[^'$`"\\]*'$/);
  });

  test("a file that does not exist is made, and one with no final newline gets one first", async () => {
    const missing = envFile();
    await world({ env: { CLAUDE_ENV_FILE: missing } }).run("SessionStart");
    expect(readFileSync(missing, "utf8")).toBe(ENV_FILE_LINES);

    const open = envFile("export FOO=1");
    await world({ env: { CLAUDE_ENV_FILE: open } }).run("SessionStart");
    expect(readFileSync(open, "utf8")).toBe(`export FOO=1\n${ENV_FILE_LINES}`);
  });

  test("only a start writes it, and a terminal with no token has nothing to hide", async () => {
    const file = envFile();
    const agents = world({ env: { CLAUDE_ENV_FILE: file } });
    await agents.run("SubagentStart", { agent_id: "a1" });
    expect(existsSync(file)).toBe(false);

    await world({ env: { CLAUDE_ENV_FILE: file, OSC7577_TOKEN: undefined } }).run("SessionStart");
    expect(existsSync(file)).toBe(false);
  });

  test("a file that cannot be written is one line, and the report still goes", async () => {
    // The env file's path is a folder: reading it fails with EISDIR.
    const w = world({ env: { CLAUDE_ENV_FILE: tempDir("env-folder") } });
    const result = await w.run("SessionStart", { source: "startup" });
    expect(result.stderr).toStartWith(
      "cc-smart-dev-kit herdr-resume: the token cannot be kept from Claude's tools (",
    );
    expect(w.sent).toHaveLength(1);
  });
});

describe("a project that lists the hook in ownHooks", () => {
  test("is left alone: nothing is sent, nothing kept", async () => {
    const w = world();
    writeClaudeFile(w.repo, "cc-smart-dev-kit.json", { ownHooks: ["herdr-resume"] });
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({});
    expect(w.sent).toEqual([]);
    expect(w.record()).toBeNull();
  });
});

describe("terminalDevice", () => {
  const probe = (links: Record<string, string>, ps?: string): TerminalProbe => ({
    readLink: (path) => links[path] ?? null,
    psTty: () => ps ?? null,
  });

  test.each([
    ["a pty slave", "/dev/pts/3", "/dev/pts/3"],
    ["a virtual console", "/dev/tty2", "/dev/tty2"],
    ["a serial line", "/dev/ttyS0", "/dev/ttyS0"],
    ["a pipe (claude -p run by a script)", "pipe:[1234]", null],
    ["a file", "/tmp/input.txt", null],
    ["/dev/null", "/dev/null", null],
  ])("Linux, stdin is %s", (_name, link, expected) => {
    expect(terminalDevice(42, "linux", probe({ "/proc/42/fd/0": link }))).toBe(expected);
  });

  test("Linux: a process that is gone has none, and ps is never asked", () => {
    expect(terminalDevice(42, "linux", probe({}, "ttys003"))).toBeNull();
  });

  test.each([
    ["a terminal", "ttys003\n", "/dev/ttys003"],
    ["no terminal", "??\n", null],
    ["an empty answer", "\n", null],
    ["a name that is no tty", "pts/3\n", null],
  ])("macOS, ps says %s", (_name, answer, expected) => {
    expect(terminalDevice(42, "darwin", probe({ "/proc/42/fd/0": "/dev/pts/3" }, answer))).toBe(
      expected,
    );
  });

  test("macOS: ps that cannot run has none", () => {
    expect(terminalDevice(42, "darwin", probe({}))).toBeNull();
  });
});

describe("writeToTerminal", () => {
  test("writes all the bytes in one open and one write", () => {
    // A regular file stands in for the device: the call needs nothing a terminal alone has.
    const file = join(tempDir("device"), "pty");
    writeFileSync(file, "");
    writeToTerminal(file, "\x1b]7577;x\x1b\\");
    expect(readFileSync(file, "utf8")).toBe("\x1b]7577;x\x1b\\");
  });

  test("a device that cannot be opened throws", () => {
    expect(() => writeToTerminal(join(tempDir("device"), "missing"), "x")).toThrow();
  });
});

describe("the ps probe's environment (macOS)", () => {
  const SECRETS = {
    OSC7577_TOKEN: TOKEN,
    [RESUME_TURN_ENV]: "1",
    [RESUME_PROMPT_ENV]: "go on",
    [KIT_HERDR_CHILD]: "{}",
  };

  test("the environment of a program the hook starts has no token and no resume variable, and nothing else is dropped", () => {
    expect(withoutResumeVariables({ PATH: "/usr/bin", HOME: "/home/user", ...SECRETS })).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/user",
    });
  });

  test("ps is run with that environment, and its answer read as before", () => {
    const given: NodeJS.ProcessEnv[] = [];
    const runPs: PsRunner = (_command, _args, options) => {
      given.push(options.env);
      return { status: 0, stdout: "ttys003\n" };
    };
    const probe = terminalProbe(runPs, { PATH: "/usr/bin", ...SECRETS });
    expect(terminalDevice(42, "darwin", probe)).toBe("/dev/ttys003");
    expect(given).toEqual([{ PATH: "/usr/bin" }]);
  });

  test("a ps that fails has no terminal", () => {
    const probe = terminalProbe(() => ({ status: 1, stdout: "" }), {});
    expect(terminalDevice(42, "darwin", probe)).toBeNull();
  });
});

describe("the record's lock", () => {
  const LINE = "cc-smart-dev-kit herdr-resume: ";

  function hold(w: World, holder: { pid: number; startTime: string | null }): void {
    const folder = resumeLockFolder(w.stateDir, SOCKET, ADDRESS);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "lock"),
      JSON.stringify({ ...currentHolder(), ...holder, time: Date.now(), token: "someone-else" }),
    );
  }

  test("a record that another run holds sends no report and changes nothing, in one line", async () => {
    // A budget of 1 ms leaves no time to wait: the hook gives up at once, as it does at the end of its 5 s.
    const w = world({ env: { [GUARD_BUDGET_ENV]: "1" } });
    await w.run("SessionStart", { source: "startup" });
    const kept = w.record();
    // This very process, alive, holds it: nothing frees it before the hook's wait is over.
    const me = currentHolder();
    hold(w, { pid: me.pid, startTime: me.startTime });
    expect(await w.run("SubagentStart", { agent_id: "a1" })).toEqual({
      exitCode: 0,
      stderr: `${LINE}the resume record is held by another run for too long: no report is sent`,
    });
    expect(w.sent).toHaveLength(1);
    expect(w.record()).toEqual(kept);
  });

  test("a lock whose holder is gone is taken over, and the hook goes on", async () => {
    const w = world();
    const gone = Bun.spawnSync([process.execPath, "--version"]).pid;
    hold(w, { pid: gone, startTime: null });
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({});
    expect(w.sent).toHaveLength(1);
    expect(w.record()?.sessionId).toBe(SESSION);
  });
});

describe("hooks that run at the same time", () => {
  /** What one hook run does in its own process: the real code, the real lock, a file for a terminal. */
  const DRIVER = `
import { appendFileSync } from "node:fs";
import { cliPaths } from ${JSON.stringify(join(import.meta.dir, "..", "cli", "paths"))};
import { resumeReport } from ${JSON.stringify(join(import.meta.dir, "herdr-resume"))};

const [event, agent] = process.argv.slice(2);
const env = process.env;
const device = env.TEST_DEVICE ?? "";
const result = await resumeReport(
  { hook_event_name: event, session_id: env.TEST_SESSION, cwd: env.TEST_CWD, source: "startup", agent_id: agent },
  event,
  { env, paths: cliPaths(env), nowMs: Date.now() },
  { platform: "linux", terminalOf: () => device, send: (_device, bytes) => appendFileSync(device, bytes), now: Date.now },
);
console.log(JSON.stringify(result));
`;

  /** The argv of every report in the terminal's log, in the order they were written. */
  function reportedArgvs(log: string): string[][] {
    const frames = readFileSync(log, "utf8")
      .split("\x1b\\")
      .filter((one) => one !== "");
    return frames.map((frame) => {
      const argv = /:argv=([^:]+)/.exec(frame)?.[1] ?? "";
      return argv.split(",").map((one) => Buffer.from(one, "base64").toString("utf8"));
    });
  }

  test("none of a lead's builders is lost, and the last report is the one for the last record", async () => {
    const w = world();
    const driver = join(tempDir("hook-driver"), "driver.ts");
    writeFileSync(driver, DRIVER);
    const device = join(tempDir("hook-terminal"), "pty");
    writeFileSync(device, "");
    const guard = subprocessGuard();
    // Similar to `runBundle` in src/testing/hooks.ts, which waits for each hook in turn
    // (code-structure § 5): these must overlap, so all are started and then all are waited for.
    const runTogether = async (runs: [event: string, agent?: string][]): Promise<void> => {
      const started = runs.map(([event, agent]) =>
        Bun.spawn(
          [
            process.execPath,
            "--no-env-file",
            bunConfigArg(pluginFolderBeside(import.meta.dir)),
            ...guard.args,
            driver,
            event,
            ...(agent === undefined ? [] : [agent]),
          ],
          {
            env: {
              ...w.env,
              ...guard.env,
              TEST_DEVICE: device,
              TEST_SESSION: SESSION,
              TEST_CWD: w.repo,
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      );
      for (const one of started) {
        const [out, err] = await Promise.all([
          new Response(one.stdout).text(),
          new Response(one.stderr).text(),
          one.exited,
        ]);
        expect({ code: one.exitCode, out, err }).toEqual({ code: 0, out: "{}\n", err: "" });
      }
    };

    const builders = ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"];
    await runTogether([["SessionStart"]]);
    await runTogether(builders.map((id) => ["SubagentStart", id]));
    expect(w.record()?.agents.slice().sort()).toEqual(builders);

    // Seven end together: one is still running, so hc is told nothing new.
    await runTogether(builders.slice(1).map((id) => ["SubagentStop", id]));
    expect(w.record()?.agents).toEqual(["b1"]);
    expect(reportedArgvs(device)).toEqual([RESUME_ARGV, BACKGROUND_ARGV]);

    await runTogether([["SubagentStop", "b1"]]);
    expect(w.record()?.agents).toEqual([]);
    expect(reportedArgvs(device)).toEqual([RESUME_ARGV, BACKGROUND_ARGV, RESUME_ARGV]);
  });
});

describe("the hook's time", () => {
  test("hooks.json gives the hook the seconds its budget counts on, and a session start more", () => {
    const hooks = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "plugin", "hooks", "hooks.json"), "utf8"),
    ) as { hooks: Record<string, { hooks: { command: string; timeout?: number }[] }[]> };
    const timeouts = Object.entries(hooks.hooks).flatMap(([event, entries]) =>
      entries
        .flatMap((entry) => entry.hooks)
        .filter((hook) => hook.command.includes("herdr-resume.js"))
        .map((hook): [string, number] => [event, (hook.timeout ?? 0) * 1000]),
    );
    expect(timeouts.map(([event]) => event).sort()).toEqual([...herdrResumeSpec().events].sort());
    for (const [event, ms] of timeouts) {
      expect([event, ms]).toEqual([event, event === "SessionStart" ? 30_000 : 5_000]);
      expect(herdrResumeTimeoutMs(event)).toBe(ms);
    }
  });
});

describe("on Windows", () => {
  test("a session start reports claude itself, with the resume variables in its settings", async () => {
    const w = world({ platform: "win32" });
    expect(await w.run("SessionStart", { source: "startup" })).toEqual({});
    const argv = resumeArgv("win32", SESSION, null, {
      background: false,
      mode: null,
      model: null,
    });
    expect(argv[0]).toBe("claude");
    expect(w.sent.map((one) => one.bytes)).toEqual([report(argv, w.repo)]);
  });

  test("a console that does not take the report is a failed send, sent again at the next event", async () => {
    const w = world({ platform: "win32" });
    w.failures.left = 1;
    expect(await w.run("SessionStart", { source: "startup" })).toMatchObject({
      exitCode: 0,
      stderr: expect.stringContaining("the resume report cannot be sent"),
    });
    expect(w.record()?.reported).toBeNull();
    expect(await w.run("UserPromptSubmit")).toEqual({});
    expect(w.sent).toHaveLength(1);
  });

  test("the machine writes to the console of Claude's process, and a false answer is a failure", () => {
    const written: [number, string][] = [];
    let answer = true;
    const facts = machineFacts("win32", (pid, text) => {
      written.push([pid, text]);
      return answer;
    });
    expect(facts.terminalOf(4242)).toBe("4242");
    facts.send("4242", "frame");
    expect(written).toEqual([[4242, "frame"]]);
    answer = false;
    expect(() => facts.send("4242", "frame")).toThrow("the session's console did not take it");
  });

  test("Linux and macOS write to the terminal device, never to a console", () => {
    const never = () => {
      throw new Error("no console write off Windows");
    };
    const file = join(tempDir("device"), "pty");
    writeFileSync(file, "");
    machineFacts("linux", never).send(file, "frame");
    expect(readFileSync(file, "utf8")).toBe("frame");
  });
});
