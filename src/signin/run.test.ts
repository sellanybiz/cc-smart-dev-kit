/**
 * `signin run`: which sessions it opens and how, what it leaves and why, and that it starts
 * nothing twice. The records, conversation files and settings are real files in temp folders;
 * the clock, hc, the router, the processes and the program starter are fakes.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { emptyConfig, saveConfig } from "../gateway/config";
import { RECOVERY_LOOK_MS } from "../herdr/pane-life";
import { BACKGROUND_NOTE, RESUME_NOTE, type ResumeRecord } from "../herdr/resume";
import { windowsStart } from "../hooks/detached";
import { markOpened, openedRecently } from "../sessions/command";
import {
  type OpenRecord,
  openRecordPath,
  readOpenRecord,
  removeOpenRecord,
  withOpenRecords,
  writeOpenRecord,
} from "../sessions/open-records";
import { projectFolderName } from "../sessions/saved-sessions";
import { withLock } from "../setup/lock";
import { writeResumeRecord } from "../testing/resume-record";
import { tempDir } from "../testing/temp";
import { type RunDeps, signinEnv, signinRun, tabArgv } from "./run";
import { askToSkip, type RunLine, readLastRun, signinFiles, skipAsked, writeAnswer } from "./state";

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0);
const HOUR = 3_600_000;
const ID = "aaaaaaaa-1111-2222-3333-444444444444";
const OTHER = "bbbbbbbb-1111-2222-3333-444444444444";
const THIRD = "cccccccc-1111-2222-3333-444444444444";
const PID = 4242;
const SOCKET = "\\\\.\\pipe\\herdr-core-test";
const CLAUDE = "C:\\Users\\user\\.local\\bin\\claude.exe";
const WT = "C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe";

type Terminal = Record<string, unknown>;

function terminal(address: string, kind: "claude" | "coming-back" | "shell"): Terminal {
  const shell = ["powershell.exe"];
  const front =
    kind === "claude"
      ? { pid: 500, name: "claude.exe", argv: ["claude.exe"] }
      : { pid: 100, name: "powershell.exe", argv: shell };
  return {
    address,
    name: "helper",
    state: "live",
    keep: true,
    pid: kind === "coming-back" ? null : 100,
    argv: shell,
    foreground: kind === "coming-back" ? null : front,
  };
}

function world() {
  const home = tempDir("signin-run");
  const paths = cliPaths({ CLAUDE_CONFIG_DIR: join(home, ".claude"), HOME: home });
  const project = tempDir("signin-project");
  const conversation = (id: string, folder = project, lines: unknown[] = []) => {
    const dir = join(paths.projectsDir, projectFolderName(folder));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}.jsonl`);
    writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    return file;
  };
  const open = async (over: Partial<OpenRecord> = {}, saved = true) => {
    const record: OpenRecord = {
      sessionId: ID,
      pid: PID,
      procStart: "134000000000000000",
      at: NOW - HOUR,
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
    };
    await withOpenRecords(paths.stateDir, () => writeOpenRecord(paths.stateDir, record));
    if (saved) conversation(record.sessionId, record.cwd);
  };
  const resume = (over: Partial<ResumeRecord> = {}) =>
    writeResumeRecord(paths.stateDir, {
      sessionId: OTHER,
      cwd: project,
      at: NOW - HOUR,
      pid: 500,
      socket: SOCKET,
      address: "t5",
      name: "helper",
      labels: {},
      child: null,
      agents: [],
      tasks: 0,
      mode: null,
      model: null,
      finished: true,
      reported: null,
      ...over,
    });

  const core = {
    installed: true,
    up: false,
    /** Whether `hc server start` brings it up. */
    starts: true,
    terminals: new Map<string, Terminal[]>(),
  };
  const hcCalls: string[] = [];
  const hcEnvs: Record<string, string | undefined>[] = [];
  const hc: RunDeps["hc"] = (env) => (args) => {
    hcCalls.push(args.join(" "));
    hcEnvs.push(env);
    const ok = (body: unknown) => ({
      exitCode: 0,
      stdout: typeof body === "string" ? body : JSON.stringify(body),
      stderr: "",
    });
    const fail = (kind: string) => ({
      exitCode: 1,
      stdout: "",
      stderr: JSON.stringify({ error: { kind, message: kind } }),
    });
    if (args[0] === "--version") return ok("hc 0.1.23\n");
    if (args[0] === "server" && args[1] === "start") {
      if (core.starts) core.up = true;
      return core.starts ? ok("") : fail("unreachable");
    }
    if (!core.up) return fail("unreachable");
    if (args[0] === "server") return ok({ core: { id: "c1", name: "test" }, version: "0.1.23" });
    if (args[0] === "ls") return ok({ terminals: [] });
    // `get`: each look at a terminal takes its next state; the last one stays.
    const states = core.terminals.get(args.at(-1) ?? "");
    const state = states && states.length > 1 ? states.shift() : states?.[0];
    return state === undefined ? fail("not_found") : ok(state);
  };

  let clock = NOW;
  const sleeps: number[] = [];
  const started: (Parameters<RunDeps["start"]>[1] & { argv: string[] })[] = [];
  const alive = new Set<number>();
  const router = { up: true, asked: 0 };
  const programs: Record<string, string | null> = { "wt.exe": WT, claude: CLAUDE };
  const deps: RunDeps = {
    env: { SystemRoot: "C:\\Windows", PATH: "x" },
    platform: "win32",
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    which: (name) =>
      name === "hc" ? (core.installed ? "hc.exe" : null) : (programs[name] ?? null),
    start: (argv, options) => {
      started.push({ argv, ...options });
      return null;
    },
    hc,
    fetch: async () => {
      router.asked += 1;
      if (!router.up) throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
      return Response.json({ ok: true });
    },
    processes: { running: (pid) => alive.has(pid), startTicks: () => "134000000000000000" },
    signedInFor: () => 24 * HOUR,
  };
  const lines: RunLine[] = [];
  const run = async (dryRun = false) => {
    lines.length = 0;
    const ok = await signinRun(paths, deps, { dryRun, say: (line) => lines.push(line) });
    return { ok, text: lines.map((line) => line.text).join("\n") };
  };
  /** The settings file one tab was started with, read back. */
  const settingsOf = (argv: string[]) => {
    const at = argv.indexOf("--settings");
    return at === -1 ? null : JSON.parse(readFileSync(argv[at + 1] ?? "", "utf8"));
  };
  /** The `continued` mark of one session's record. */
  const marked = (id = ID) => readOpenRecord(paths.stateDir, id)?.continued === true;
  /** Whether a tab was started with the variables that continue a cut-off turn. */
  const continued = (argv: string[] = []) =>
    settingsOf(argv)?.env.CLAUDE_CODE_RESUME_INTERRUPTED_TURN === "1";
  return {
    alive,
    continued,
    marked,
    conversation,
    core,
    deps,
    hcCalls,
    hcEnvs,
    home,
    open,
    paths,
    programs,
    project,
    resume,
    router,
    run,
    settingsOf,
    sleeps,
    started,
  };
}

/** How Windows Terminal reads its argv: a `;` with no `\` before it ends a command. */
function windowsTerminalReads(args: readonly string[]): string[][] {
  const commands: string[][] = [[]];
  for (const arg of args) {
    const parts = arg.split(/(?<=^|[^\\]);/);
    parts.forEach((part, index) => {
      if (index > 0) commands.push([]);
      commands.at(-1)?.push(part.replaceAll("\\;", ";"));
    });
  }
  return commands;
}

describe("the sessions signin opens", () => {
  test("opens each open session of every project in one Windows Terminal window", async () => {
    const w = world();
    const second = tempDir("signin-second");
    await w.open({ turn: true });
    await w.open({
      sessionId: OTHER,
      cwd: second,
      mainCheckout: null,
      name: "notes",
      at: NOW - 2 * HOUR,
      mode: "plan",
    });
    const { ok, text } = await w.run();
    expect(ok).toBe(true);
    expect(w.started.map((one) => one.cwd)).toEqual([w.project, second]);
    const [first, other] = w.started;
    const file = join(signinFiles(w.paths.stateDir).settings, `${ID}.json`);
    expect(first?.argv).toEqual([
      WT,
      "-w",
      "cc-smart-dev-kit",
      "new-tab",
      "-d",
      w.project,
      CLAUDE,
      "--resume",
      ID,
      "--settings",
      file,
    ]);
    expect(other?.argv.slice(-2)).toEqual(["--permission-mode", "plan"]);
    expect(w.settingsOf(first?.argv ?? [])).toEqual({
      env: {
        CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1",
        CLAUDE_CODE_RESUME_PROMPT: RESUME_NOTE,
      },
    });
    expect(text).toContain(`Opened kit work (${w.project}).`);
    expect(openedRecently(w.paths.stateDir, ID, NOW + 2_000)).toBe(true);
  });

  test("an idle session gets no resume variables", async () => {
    const w = world();
    await w.open({ finished: true, turn: false });
    await w.run();
    expect(w.started[0]?.argv).not.toContain("--settings");
  });

  test("drops the settings file of a session that has no record any more", async () => {
    const w = world();
    const { settings } = signinFiles(w.paths.stateDir);
    mkdirSync(settings, { recursive: true });
    writeFileSync(join(settings, `${ID}.json`), "{}");
    writeFileSync(join(settings, `${OTHER}.json`), "{}");
    await w.open({ pid: 999 });
    w.alive.add(999);
    await w.run(true);
    expect(readdirSync(settings)).toHaveLength(2);
    await w.run();
    expect(readdirSync(settings)).toEqual([`${ID}.json`]);
  });

  test("a session with background work takes one turn on the note, its semicolon escaped", async () => {
    const w = world();
    await w.open({ agents: ["a1"] });
    await w.run();
    const argv = w.started[0]?.argv ?? [];
    expect(argv.at(-1)).toBe(BACKGROUND_NOTE.replaceAll(";", "\\;"));
    expect(windowsTerminalReads(argv.slice(1))).toEqual([[...argv.slice(1, -1), BACKGROUND_NOTE]]);
    expect(w.settingsOf(argv)).toBeNull();
  });

  test("leaves closed, running, old, never-used and damaged records, and says which", async () => {
    const w = world();
    await w.open({ end: { at: NOW - HOUR, reason: "prompt_input_exit", shutdown: false } });
    await w.open({ sessionId: OTHER, pid: 999 });
    w.alive.add(999);
    await w.open({ sessionId: THIRD, finished: false, turn: false, used: false });
    await w.open({ sessionId: "dddddddd-1111-2222-3333-444444444444", at: NOW - 30 * 24 * HOUR });
    const damaged = openRecordPath(w.paths.stateDir, "eeeeeeee-1111-2222-3333-444444444444") ?? "";
    writeFileSync(damaged, "not json");
    const { text } = await w.run();
    expect(w.started).toEqual([]);
    expect(text).toContain(`Skipped a damaged open-session record: ${damaged}`);
    expect(text).toContain("No plain Claude session to bring back.");
    // The one left only because a process has its pid is named; a closed one is not.
    expect(text.match(/Not opened: /g)).toHaveLength(1);
    expect(text).toContain("a process has its recorded pid 999, or that cannot be checked.");
  });

  test("names a gone folder and a conversation that is not saved, and opens no tab", async () => {
    const w = world();
    const gone = join(w.home, "gone");
    await w.open({ cwd: gone, mainCheckout: null });
    await w.open({ sessionId: OTHER }, false);
    const { text } = await w.run();
    expect(w.started).toEqual([]);
    expect(text).toContain(`Not opened: kit work (${gone}): its folder ${gone} is gone.`);
    expect(text).toContain(`no conversation of it is saved for ${w.project}`);
    expect(readLastRun(w.paths.stateDir)).toMatchObject({ at: NOW });
  });

  test("resumes in the main checkout when the conversation is saved there", async () => {
    const w = world();
    const sub = join(w.project, "sub");
    mkdirSync(sub);
    await w.open({ cwd: sub }, false);
    w.conversation(ID, w.project);
    await w.run();
    expect(w.started[0]?.cwd).toBe(w.project);
  });

  test("never opens a session a process holds, or one opened a moment ago", async () => {
    const w = world();
    await w.open();
    mkdirSync(join(w.paths.claudeConfigDir, "sessions"), { recursive: true });
    writeFileSync(
      join(w.paths.claudeConfigDir, "sessions", "777.json"),
      JSON.stringify({ pid: 777, sessionId: ID, cwd: w.project }),
    );
    w.alive.add(777);
    expect((await w.run()).text).toContain("it is open now");
    w.alive.delete(777);
    markOpened(w.paths.stateDir, ID, NOW - 60_000);
    expect((await w.run()).text).toContain("it was opened a moment ago");
    expect(w.started).toEqual([]);
    // Opened, and then it said something: the session did start, so it died and comes back.
    await w.open({ at: NOW - 30_000 });
    await w.run();
    expect(w.started).toHaveLength(1);
  });

  test("a marker from before this sign-in does not hold a session back", async () => {
    const w = world();
    await w.open();
    markOpened(w.paths.stateDir, ID, NOW - 60_000);
    w.deps.signedInFor = () => 30_000;
    await w.run();
    expect(w.started).toHaveLength(1);
  });

  test("a session closed or left while the run worked gets no tab", async () => {
    const w = world();
    await w.open();
    await w.open({ sessionId: OTHER, at: NOW - 2 * HOUR });
    await w.open({ sessionId: THIRD, at: NOW - 3 * HOUR });
    w.core.installed = false;
    w.deps.sleep = async () => {
      // `/exit` takes OTHER's record away, and the X closes THIRD's.
      removeOpenRecord(w.paths.stateDir, OTHER);
      await w.open({
        sessionId: THIRD,
        end: { at: NOW, reason: "other", shutdown: false },
      });
    };
    const { text } = await w.run();
    expect(w.started).toHaveLength(1);
    expect(text.match(/it was closed while this run worked/g)).toHaveLength(2);
  });

  test("a folder with a % stays off Windows Terminal's line, in a window of its own", async () => {
    const w = world();
    const odd = join(w.project, "100% done");
    mkdirSync(odd);
    await w.open({ cwd: odd });
    await w.run();
    expect(w.started[0]?.argv).toEqual([
      "C:\\Windows\\System32\\conhost.exe",
      CLAUDE,
      "--resume",
      ID,
    ]);
    expect(w.started[0]).toMatchObject({ cwd: odd, ownWindow: true });
    expect(windowsStart(w.started[0]?.argv ?? []).ok).toBe(true);
  });

  test("Windows Terminal that reopens its tabs is not used, and one line says why", async () => {
    const w = world();
    const local = tempDir("signin-local");
    mkdirSync(join(local, "Microsoft", "Windows Terminal"), { recursive: true });
    writeFileSync(
      join(local, "Microsoft", "Windows Terminal", "settings.json"),
      '{ "firstWindowPreference": "persistedWindowLayout" }',
    );
    w.deps.env = { ...w.deps.env, LOCALAPPDATA: local };
    await w.open();
    await w.open({ sessionId: OTHER });
    const { text } = await w.run();
    expect(w.started.map((one) => one.argv[0]?.endsWith("conhost.exe"))).toEqual([true, true]);
    expect(text.match(/Windows Terminal reopens its last tabs/g)).toHaveLength(1);
  });

  test("a claude.cmd cmd would split is named, not started", async () => {
    const w = world();
    w.programs.claude = "C:\\Users\\R&D\\npm\\claude.cmd";
    await w.open();
    const { text } = await w.run();
    expect(w.started).toEqual([]);
    expect(text).toContain('cmd.exe cannot carry "C:\\Users\\R&D\\npm\\claude.cmd"');
  });

  test("opens a few at a time", async () => {
    const w = world();
    const ids = ["1", "2", "3", "4", "5"].map((n) => `${n.repeat(8)}-1111-2222-3333-444444444444`);
    for (const sessionId of ids) await w.open({ sessionId });
    w.core.installed = false;
    await w.run();
    expect(w.started).toHaveLength(5);
    expect(w.sleeps).toEqual([1_000, 1_000, 1_000, 10_000]);
  });

  test("with no Windows Terminal each session gets a console window", async () => {
    const w = world();
    w.programs["wt.exe"] = null;
    await w.open({ mode: "auto" });
    const { text } = await w.run();
    expect(text).toContain("Windows Terminal is not installed");
    expect(w.started[0]?.argv).toEqual([
      "C:\\Windows\\System32\\conhost.exe",
      CLAUDE,
      "--resume",
      ID,
      "--permission-mode",
      "auto",
    ]);
    expect(w.started[0]?.ownWindow).toBe(true);
    expect(w.started[0]?.cwd).toBe(w.project);
  });

  test("with no claude it opens nothing and says so once", async () => {
    const w = world();
    w.programs.claude = null;
    await w.open();
    await w.open({ sessionId: OTHER });
    const { ok, text } = await w.run();
    expect(ok).toBe(false);
    expect(w.started).toEqual([]);
    expect(text.match(/claude was not found/g)).toHaveLength(1);
  });

  test("a program that does not start is said, and the session is not marked opened", async () => {
    const w = world();
    w.deps.start = () => "no such program";
    await w.open({ turn: true });
    const { ok, text } = await w.run();
    expect(ok).toBe(false);
    expect(text).toContain(`Could not open kit work (${w.project}): no such program`);
    expect(openedRecently(w.paths.stateDir, ID, NOW)).toBe(false);
    expect(w.marked()).toBe(false);
  });

  test("a cut-off turn continued once and never finished comes back idle", async () => {
    const w = world();
    await w.open({ turn: true, agents: ["a1"] });
    await w.run();
    expect(w.started[0]?.argv.at(-1)).toBe(BACKGROUND_NOTE.replaceAll(";", "\\;"));
    expect(w.marked()).toBe(true);
    // The PC went down again before the turn ended: the hook's resumed start kept the mark.
    await w.open({ turn: true, agents: ["a1"], at: NOW + HOUR, continued: true });
    w.deps.now = () => NOW + 2 * HOUR;
    const second = await w.run();
    expect(w.started[1]?.argv).not.toContain("--settings");
    expect(w.started[1]?.argv.at(-1)).toBe(ID);
    expect(second.text).toContain("its turn was continued at the last sign-in and never finished");
    expect(w.marked()).toBe(true);
  });

  // The hook clears the mark at the turn's Stop and at the person's next prompt.
  test("a later cut-off turn, with the mark cleared, is continued again", async () => {
    const w = world();
    await w.open({ turn: true });
    await w.run();
    await w.open({ turn: true, at: NOW + HOUR });
    w.deps.now = () => NOW + 2 * HOUR;
    await w.run();
    expect(w.continued(w.started[1]?.argv)).toBe(true);
  });

  test("marks the session before its window: continued, and opened a moment ago", async () => {
    const w = world();
    await w.open({ turn: true });
    const seen: boolean[] = [];
    w.deps.start = () => {
      seen.push(w.marked(), openedRecently(w.paths.stateDir, ID, NOW));
      return null;
    };
    await w.run();
    expect(seen).toEqual([true, true]);
  });

  test("is marked as opened while it still waits for the records' lock", async () => {
    const w = world();
    await w.open({ turn: true });
    let release = () => {};
    const held = withOpenRecords(
      w.paths.stateDir,
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const running = w.run();
    const until = Date.now() + 2_000;
    while (!openedRecently(w.paths.stateDir, ID, NOW) && Date.now() < until) await Bun.sleep(20);
    const seen = [openedRecently(w.paths.stateDir, ID, NOW), w.marked(), w.started.length];
    release();
    await Promise.all([held, running]);
    expect(seen).toEqual([true, false, 0]);
    expect(w.started).toHaveLength(1);
  });

  test("an error on one session is said, takes its marks back, and stops none of the others", async () => {
    const w = world();
    await w.open({ turn: true, at: NOW - HOUR });
    await w.open({ sessionId: OTHER, name: "second", at: NOW - 2 * HOUR });
    await w.open({ sessionId: THIRD, name: "third", at: NOW - 3 * HOUR });
    const start = w.deps.start;
    w.deps.start = (argv, options) => {
      if (argv.includes(ID)) throw new Error("the disk is full");
      return start(argv, options);
    };
    const { ok, text } = await w.run();
    expect(ok).toBe(false);
    expect(text).toContain(`Could not open kit work (${w.project}): the disk is full`);
    expect(w.marked()).toBe(false);
    expect(openedRecently(w.paths.stateDir, ID, NOW)).toBe(false);
    expect(w.started).toHaveLength(2);
  });

  const reply = (stop: string, ...content: object[]) => ({
    type: "assistant",
    message: { stop_reason: stop, content },
  });
  const call = reply("tool_use", { type: "tool_use", id: "t1", name: "Bash", input: {} });
  const answer = reply("end_turn", { type: "text", text: "Done." });
  const result = {
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
  };
  const feedback = {
    type: "user",
    isMeta: true,
    message: { content: "Stop hook feedback:\nThe check did not run." },
  };
  const escaped = {
    type: "user",
    message: { content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] },
  };
  const skill = {
    type: "user",
    isMeta: true,
    message: { content: [{ type: "text", text: "Base directory for this skill: x" }] },
  };
  const prompt = { type: "user", message: { content: "go on" } };

  test.each([
    ["a Stop hook's feedback after the answer", [answer, feedback], false, true],
    ["a tool call after a Stop hook's feedback", [answer, feedback, call], false, true],
    ["a tool result", [call, result], false, true],
    ["the text before a tool call", [reply("tool_use", { type: "text", text: "x" })], false, true],
    ["a skill's text after a tool result", [call, result, skill], false, true],
    ["a line cut off after a tool call", [call, "half"], false, true],
    [
      "a subagent's tool call after the answer",
      [answer, { ...call, isSidechain: true }],
      false,
      false,
    ],
    ["a finished answer", [call, result, answer], false, false],
    ["a prompt, with no turn in the record", [prompt], false, false],
    ["a prompt, with a turn in the record", [prompt], true, true],
    ["a finished answer, with a turn in the record", [answer], true, true],
    ["no entry, with a turn in the record", [], true, true],
    ["Esc, with a turn in the record", [call, result, escaped], true, false],
    ["a new prompt after an Esc", [call, escaped, prompt], true, true],
  ])("the conversation ends in %s", async (_name, lines, turn, goesOn) => {
    const w = world();
    await w.open({ turn });
    w.conversation(ID, w.project, lines);
    await w.run();
    expect(w.started).toHaveLength(1);
    expect(w.continued(w.started[0]?.argv)).toBe(goesOn);
    expect(w.marked()).toBe(goesOn);
  });

  test("Esc does not stop the turn that runs for background work", async () => {
    const w = world();
    await w.open({ turn: true, agents: ["a1"] });
    w.conversation(ID, w.project, [call, escaped]);
    await w.run();
    expect(w.started[0]?.argv.at(-1)).toBe(BACKGROUND_NOTE.replaceAll(";", "\\;"));
  });

  /** Claude Code's record of another running session, half written. */
  function halfWritten(w: ReturnType<typeof world>): string {
    const dir = join(w.paths.claudeConfigDir, "sessions");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "777.json");
    writeFileSync(file, "");
    w.alive.add(777);
    return file;
  }

  test("a running session's record that reads a moment later stops nothing", async () => {
    const w = world();
    await w.open();
    await w.open({ sessionId: OTHER });
    let file = "";
    w.deps.start = (argv, options) => {
      w.started.push({ argv, ...options });
      if (w.started.length === 1) file = halfWritten(w);
      return null;
    };
    const tick = w.deps.sleep;
    w.deps.sleep = async (ms) => {
      // The pause before a second read.
      if (ms === 500) {
        writeFileSync(file, JSON.stringify({ pid: 777, sessionId: "x", cwd: w.project }));
      }
      await tick(ms);
    };
    const { ok } = await w.run();
    expect(ok).toBe(true);
    expect(w.started).toHaveLength(2);
  });

  test("a record that stays unreadable names every session left closed", async () => {
    const w = world();
    await w.open();
    await w.open({ sessionId: OTHER });
    await w.open({ sessionId: THIRD });
    w.deps.start = (argv, options) => {
      w.started.push({ argv, ...options });
      halfWritten(w);
      return null;
    };
    const { ok, text } = await w.run();
    expect(ok).toBe(false);
    expect(w.started).toHaveLength(1);
    expect(text.match(/^Not opened: kit work .*the record of running session 777 /gm)).toHaveLength(
      2,
    );
  });

  test("gives a session its gateway route in the settings file, and waits for the router", async () => {
    const w = world();
    saveConfig(w.paths.gatewayConfigFile, { ...emptyConfig(), profiles: { cheap: {} } });
    await w.open({ baseUrl: "http://127.0.0.1:20100/p/cheap" });
    await w.open({ sessionId: OTHER, baseUrl: "https://elsewhere.example.com/v1" });
    await w.open({ sessionId: THIRD, baseUrl: "http://127.0.0.1:20100/p/removed" });
    const { text } = await w.run();
    expect(w.router.asked).toBeGreaterThan(0);
    expect(w.started).toHaveLength(1);
    expect(w.settingsOf(w.started[0]?.argv ?? [])?.env.ANTHROPIC_BASE_URL).toBe(
      "http://127.0.0.1:20100/p/cheap",
    );
    expect(text).toContain("it ran on another base URL, which cannot be set again here");
    expect(text).toContain('it ran on the gateway profile "removed", which is not there now');
  });

  test("a router that does not answer is waited for 60 seconds, then the sessions open", async () => {
    const w = world();
    mkdirSync(w.paths.claudeConfigDir, { recursive: true });
    writeFileSync(
      w.paths.settingsFile,
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:20100" } }),
    );
    w.router.up = false;
    await w.open({ baseUrl: "http://127.0.0.1:20100" });
    const { text } = await w.run();
    expect(text).toContain("The gateway's router did not answer in 60 seconds.");
    expect(w.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(60_000);
    expect(w.started).toHaveLength(1);
    // The settings give this route already.
    expect(w.started[0]?.argv).not.toContain("--settings");
  });

  test("a session that ran at Anthropic stays there when the settings now name the router", async () => {
    const w = world();
    mkdirSync(w.paths.claudeConfigDir, { recursive: true });
    writeFileSync(
      w.paths.settingsFile,
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:20100" } }),
    );
    await w.open();
    await w.run();
    expect(w.settingsOf(w.started[0]?.argv ?? [])).toEqual({
      env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com" },
    });
    expect(w.router.asked).toBe(0);
  });

  test("--dry-run says what it would open and writes and starts nothing", async () => {
    const w = world();
    await w.open({ turn: true });
    const { text } = await w.run(true);
    expect(text).toContain("Would start Herdr's core");
    expect(text).toContain(`Would open kit work (${w.project}).`);
    expect(w.started).toEqual([]);
    expect(w.hcCalls).not.toContain("server start");
    expect(existsSync(signinFiles(w.paths.stateDir).folder)).toBe(false);
    expect(w.marked()).toBe(false);
  });
});

describe("Herdr at signin", () => {
  test("starts the core with no session variables and waits for its terminals", async () => {
    const w = world();
    w.deps.env = { CLAUDECODE: "1", CLAUDE_PID: "1", OSC7577_TOKEN: "t", PATH: "x" };
    await w.resume();
    w.core.terminals.set("t5", [
      terminal("t5", "coming-back"),
      terminal("t5", "coming-back"),
      terminal("t5", "claude"),
    ]);
    const { text } = await w.run();
    expect(w.hcCalls).toContain("server start");
    expect(w.hcEnvs.every((env) => !env.CLAUDECODE && !env.CLAUDE_PID)).toBe(true);
    expect(text).toContain("Herdr's core is up and its terminals are back.");
    expect(w.sleeps).toContain(2_000);
  });

  test("a core that never answers is waited for 60 seconds, and its sessions are left", async () => {
    const w = world();
    w.core.starts = false;
    await w.resume({ sessionId: ID });
    await w.open();
    await w.open({ sessionId: THIRD });
    const { text } = await w.run();
    expect(text).toContain("Herdr's core did not answer in 60 seconds");
    expect(text).toContain(`Waits for Herdr's core: t5 (helper), session ${ID}.`);
    expect(text).toContain("Herdr did not answer, and it may bring the session back");
    expect(w.started.map((one) => one.argv.includes(THIRD))).toEqual([true]);
  });

  test("counts, and does not name, a waiting session with no word for over 7 days", async () => {
    const w = world();
    w.core.starts = false;
    await w.resume({ sessionId: ID });
    await w.resume({ sessionId: THIRD, address: "t6", at: NOW - 60 * 24 * HOUR });
    const { text } = await w.run();
    expect(text).toContain(`Waits for Herdr's core: t5 (helper), session ${ID}.`);
    expect(text).not.toContain("t6");
    expect(text).toContain("Not listed: 1 session(s) of that core with no word for over 7 days.");
  });

  test("a session Herdr brings back gets no tab", async () => {
    const w = world();
    await w.resume({ sessionId: ID });
    w.core.terminals.set("t5", [terminal("t5", "claude")]);
    await w.open();
    const { text } = await w.run();
    expect(text).toContain("Herdr brings it back.");
    expect(w.started).toEqual([]);
  });

  test("names a shell where a session ran, with how to bring it back, and types nothing", async () => {
    const w = world();
    await w.resume();
    await w.resume({
      sessionId: THIRD,
      address: "t6",
      labels: { "kit.lead": "c1:t1" },
    });
    w.core.terminals.set("t5", [terminal("t5", "shell")]);
    w.core.terminals.set("t6", [terminal("t6", "shell")]);
    const { text } = await w.run();
    expect(text).toContain(
      `t5 (helper): a Claude session ran here before and is not running now. To bring it back, run there: claude --resume ${OTHER}`,
    );
    expect(text).toContain("run in its lead's session: cc-smart-dev-kit herdr resume t6");
    expect(w.hcCalls.filter((call) => /^(send|run|kill|rm|keep)\b/.test(call))).toEqual([]);
  });

  test("a terminal on Herdr's recovery line is looked at again before it is named", async () => {
    const w = world();
    await w.resume();
    const argv = [
      "powershell.exe",
      "-NoExit",
      "-Command",
      "function global:prompt { }; & 'C:\\hc.exe' __resume 'C:\\state\\resume-5.json'",
    ];
    const front = { pid: 100, name: "powershell.exe", argv };
    w.core.terminals.set("t5", [{ ...terminal("t5", "shell"), foreground: front }]);
    // Claude starts while the run waits.
    const sleep = w.deps.sleep;
    w.deps.sleep = async (ms) => {
      await sleep(ms);
      w.core.terminals.set("t5", [terminal("t5", "claude")]);
    };
    const { text } = await w.run();
    expect(text).toContain("Herdr's core is up and its terminals are back.");
    expect(text).not.toContain("is not running now");
    expect(w.sleeps).toContain(RECOVERY_LOOK_MS);
  });

  test("with Herdr not installed, only the plain sessions come back", async () => {
    const w = world();
    w.core.installed = false;
    await w.resume({ sessionId: ID });
    await w.open();
    const { text } = await w.run();
    expect(text).toContain("Herdr is not installed: only plain sessions come back.");
    expect(w.hcCalls).toEqual([]);
    expect(w.started).toHaveLength(1);
  });
});

describe("the run itself", () => {
  test("signin skip passes over one run", async () => {
    const w = world();
    await w.open();
    askToSkip(w.paths.stateDir);
    expect((await w.run()).text).toContain("Passed over this run");
    expect(w.started).toEqual([]);
    expect(skipAsked(w.paths.stateDir)).toBe(false);
    await w.run();
    expect(w.started).toHaveLength(1);
  });

  test("switched off, it brings nothing back", async () => {
    const w = world();
    await w.open();
    writeAnswer(w.paths.stateDir, "no");
    const { ok, text } = await w.run();
    expect(ok).toBe(true);
    expect(text).toContain("Signin is off, so nothing is brought back.");
    expect(w.started).toEqual([]);
    expect(w.hcCalls).toEqual([]);
  });

  test("never runs twice at once", async () => {
    const w = world();
    await w.open();
    const { text } = await withLock(signinFiles(w.paths.stateDir).folder, () => w.run());
    expect(text).toBe("Another signin run is at work, so this one did nothing.");
    expect(w.started).toEqual([]);
    expect(readFileSync(signinFiles(w.paths.stateDir).log, "utf8")).toContain("Another signin run");
  });

  test("a run that stops on an error says so and keeps the line", async () => {
    const w = world();
    await w.open();
    w.deps.which = () => {
      throw new Error("boom");
    };
    const { ok, text } = await w.run();
    expect(ok).toBe(false);
    expect(text).toContain("The run stopped: boom");
    expect(readLastRun(w.paths.stateDir)).toMatchObject({
      lines: [{ mark: "warn", text: "The run stopped: boom" }],
    });
  });
});

describe("what signin starts programs with", () => {
  test("strips the session and the terminal it is typed in, and keeps the person's own", () => {
    const inside = signinEnv({
      CLAUDECODE: "1",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CONFIG_DIR: "C:\\c",
      HC_TERMINAL_ID: "t1",
      HC_TERMINAL_NEW: "x",
      HC_SCOPE: "s",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
      PATH: "p",
      EMPTY: undefined,
    });
    // What the person set stays, as for `sessions --open`.
    expect(inside).toEqual({
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CONFIG_DIR: "C:\\c",
      PATH: "p",
    });
  });

  // Windows reads names in any case; a copy of the environment does not.
  test("the system root keeps the one spelling the checks read", () => {
    expect(signinEnv({ SYSTEMROOT: "D:\\Windows" })).toEqual({ SystemRoot: "D:\\Windows" });
  });

  test("npm's claude.cmd runs through cmd, and every semicolon is escaped", () => {
    const tab = tabArgv("C:\\a;b\\claude.cmd", ["--resume", ID], "C:\\x;y", {
      wt: WT,
      systemRoot: "C:\\Windows",
    });
    expect(windowsTerminalReads("argv" in tab ? tab.argv.slice(1) : [])).toEqual([
      [
        "-w",
        "cc-smart-dev-kit",
        "new-tab",
        "-d",
        "C:\\x;y",
        "cmd.exe",
        "/d",
        "/c",
        "call",
        "C:\\a;b\\claude.cmd",
        "--resume",
        ID,
      ],
    ]);
  });

  test("a tab's line reaches cmd whole: every word quoted, none refused", async () => {
    const w = world();
    await w.open({ agents: ["a1"], mode: "plan" });
    await w.run();
    const start = windowsStart(w.started[0]?.argv ?? []);
    expect(start.ok).toBe(true);
  });
});
