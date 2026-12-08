/**
 * The herdr-resume hook: what it reports to Herdr's core, when, and what it keeps. Every machine
 * fact is a fake (the terminal device, the write to it), and the session record, the resume
 * record and the env file are real files in temp folders: no test touches a terminal.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  readResumeRecord,
  writeResumeRecord,
} from "../herdr/resume";
import { hookEnv, makeRepo, writeClaudeFile } from "../testing/hooks";
import { tempDir } from "../testing/temp";
import {
  ENV_FILE_LINE,
  type ResumeFacts,
  type TerminalProbe,
  terminalDevice,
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
function report(argv: string[], cwd: string, sessionPid = process.pid): string {
  const frame = osc7577Report({
    pid: sessionPid,
    time: Math.floor(NOW / 1000),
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

interface World {
  env: Record<string, string>;
  /** The folder the session works in, a git repo. */
  repo: string;
  /** What the fake terminal was sent, in order, with the resume record as it stood at each send. */
  sent: { device: string; bytes: string; agentsRecorded: string[] | null }[];
  facts: ResumeFacts;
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
  const facts: ResumeFacts = {
    platform: options.platform ?? "linux",
    terminalOf: () => (options.terminal === undefined ? DEVICE : options.terminal),
    send: (device, bytes) => sent.push({ device, bytes, agentsRecorded: record()?.agents ?? null }),
  };
  const spec = herdrResumeSpec(facts);
  return {
    env,
    repo,
    sent,
    facts,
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

describe("when it stays silent: nothing is sent and nothing is kept", () => {
  test.each([
    ["no token", { env: { OSC7577_TOKEN: undefined } }],
    ["no terminal id", { env: { HC_TERMINAL_ID: undefined } }],
    ["a session nobody watches (claude -p)", { env: { CLAUDE_CODE_SESSION_ATTENDED: "0" } }],
    ["Windows", { platform: "win32" as const }],
    ["no session record", { session: null }],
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
    });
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

  test("the session's own folder wins over the hook's cwd, which follows a cd; a record of another session does not", async () => {
    const own = world();
    await own.run("SessionStart", { cwd: join(own.repo, "src") });
    expect(own.record()?.cwd).toBe(own.repo);

    const other = world({ session: { sessionId: "another-session" } });
    const inner = join(other.repo, "src");
    await other.run("SessionStart", { cwd: inner });
    expect(other.record()?.cwd).toBe(inner);
  });

  test("the name and labels a record already holds stay", async () => {
    const w = world();
    await writeResumeRecord(w.stateDir, {
      sessionId: "older",
      cwd: w.repo,
      at: 1,
      pid: 1,
      socket: SOCKET,
      address: ADDRESS,
      name: "plan-hook",
      labels: { "kit.lead": "lead-1" },
      child: null,
      agents: [],
    });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()).toMatchObject({
      sessionId: SESSION,
      name: "plan-hook",
      labels: { "kit.lead": "lead-1" },
    });
  });
});

describe("a kit child", () => {
  const launch: HerdrChildLaunch = {
    v: 1,
    addDir: "/work/lead",
    model: "opus",
    effort: "high",
    worktree: "/work/app-wt-hook",
  };

  test("reports the kit form, in its worktree, and records the launch facts", async () => {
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
      "--add-dir",
      "/work/lead",
      "--model",
      "opus",
      "--effort",
      "high",
    ];
    expect(w.sent.map((one) => one.bytes)).toEqual([report(argv, "/work/app-wt-hook")]);
    expect(w.record()).toMatchObject({ cwd: "/work/app-wt-hook", child: launch });
  });

  test("a child with no worktree in its facts reports the session's folder", async () => {
    const { worktree: _worktree, ...bare } = launch;
    const w = world({ env: { [KIT_HERDR_CHILD]: encodeChildLaunch(bare) } });
    await w.run("SessionStart", { source: "startup" });
    expect(w.record()).toMatchObject({ cwd: w.repo, child: bare });
  });

  test("a value that is not the launch facts is no child", async () => {
    const w = world({ env: { [KIT_HERDR_CHILD]: "not json" } });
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
    // A folder that is not absolute: hc refuses the report.
    const w = world({ session: { cwd: "not/absolute" } });
    const result = await w.run("SessionStart", { source: "startup" });
    expect(result).toEqual({
      exitCode: 0,
      stderr: `${LINE}hc would refuse the resume report, so none is sent`,
    });
    expect(w.sent).toEqual([]);
    expect(w.record()?.cwd).toBe("not/absolute");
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
    expect(w.record()?.sessionId).toBe(SESSION);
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

  test("a start adds the line that takes the token from Claude's tools, once", async () => {
    const file = envFile("export FOO=1\n");
    const w = world({ env: { CLAUDE_ENV_FILE: file } });
    await w.run("SessionStart", { source: "startup" });
    await w.run("SessionStart", { source: "clear" });
    expect(readFileSync(file, "utf8")).toBe(`export FOO=1\n${ENV_FILE_LINE}\n`);
    expect(ENV_FILE_LINE).toBe(
      "unset OSC7577_TOKEN CLAUDE_CODE_RESUME_INTERRUPTED_TURN CLAUDE_CODE_RESUME_PROMPT KIT_HERDR_CHILD",
    );
  });

  test("a file that does not exist is made, and one with no final newline gets one first", async () => {
    const missing = envFile();
    await world({ env: { CLAUDE_ENV_FILE: missing } }).run("SessionStart");
    expect(readFileSync(missing, "utf8")).toBe(`${ENV_FILE_LINE}\n`);

    const open = envFile("export FOO=1");
    await world({ env: { CLAUDE_ENV_FILE: open } }).run("SessionStart");
    expect(readFileSync(open, "utf8")).toBe(`export FOO=1\n${ENV_FILE_LINE}\n`);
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
