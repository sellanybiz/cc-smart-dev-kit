/**
 * SessionStart, UserPromptSubmit, SubagentStart, SubagentStop, Stop, CwdChanged: tells Herdr's
 * core how to resume this Claude session, and keeps the kit's resume record
 * (`src/herdr/resume.ts` is the contract; the design is `docs/design/herdr.md` § Coming back
 * after a restart).
 *
 * Herdr's core (hc) gives each terminal an `OSC7577_TOKEN`. A program that writes an OSC 7577
 * report to its terminal tells hc the command that brings it back, and hc runs that
 * command after a restart or a power cut. This hook is that program's voice: it reports
 * `claude --resume <session id>` (`resumeArgv`), at every session start (so `/clear` and a
 * resumed start report the new id), when the session's background work starts or ends (the
 * command differs while it runs: its agents, and the background tasks a Stop or SubagentStop
 * lists), when the session's permission mode changes (the command passes the mode back: a session
 * start names none, so the first prompt is where a new session's mode first shows, before its
 * first turn can be cut), when a lead's first turn finishes (a resume restores the model only
 * after a finished turn, so until then the lead's command names the one its session started
 * with; a `/model` in that turn drops it, which the first prompt finds in the transcript) and when
 * its folder changes (hc opens a shell when the reported folder
 * is gone, so a folder that is gone is never reported: the event's own folder stands in, and with
 * none that exists nothing is sent). Only a session start may change which session the record holds: a subagent or a folder
 * change of another session than Claude's own record names is not this terminal's business (a
 * background agent that outlives a `/clear` must not undo it). A prompt and a Stop come every
 * turn: with nothing changed they read the record and end, with no terminal lookup, lock, write or
 * report. A prompt starts a turn, which is not background work: it leaves the agents and tasks as
 * they were. It adds no context to the prompt and never blocks it.
 *
 * **It acts only for its own Claude.** The token, the terminal id and the core's socket must be
 * set and a person must see the session. The owner is `CLAUDE_PID`: it reports only when that
 * process has an interactive session record and a terminal, so a nested `claude -p` or a hook of
 * another program in the same terminal never reports for it. Anything else is silence.
 *
 * **Order.** The record first, then the report in one write to Claude's own terminal: on Linux and
 * macOS one non-blocking `write()` to its terminal device (a hook cannot open `/dev/tty`:
 * herdr-core issue #510), on Windows, which has no such device, one write to the console of
 * Claude's process (`writeToConsoleOf`). A record that cannot be
 * written sends no report: a report with no record would leave `herdr` unable to find the session
 * when hc no longer lists the terminal. Both happen under the record's lock
 * (`updateResumeRecord`): Claude Code runs the hooks of one event in parallel, and a lead starts
 * its builders together, so without it a start would overwrite another's agent id and the last
 * report would not match the last record. A lock that cannot be had in time is one stderr line and
 * no report, never a wrong one. The record also says what hc was last told (`reported`): a report
 * that fails to go out leaves it empty, so the next event sends again, and the report's time is
 * taken inside the lock, just before the write, so a long wait never makes hc drop it as stale.
 *
 * **The token stays out of the environment of Claude's tools.** On SessionStart the hook appends
 * lines to `CLAUDE_ENV_FILE` that empty the token (and the variables a resume carries) for each
 * Bash and PowerShell command, so a command Claude runs does not inherit it: a nested `claude`
 * or an injected script finds none in its environment, and `ps` run by the hook gets none either.
 * That is all it keeps: Claude's own process still holds the token, so a program of the same user
 * that reads its environment (`/proc/<claude pid>/environ` on Linux) can report for the terminal.
 *
 * Never stdout. A failure is one stderr line, exit 0: a bug never stops a person's work.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  readlinkSync,
  writeSync,
} from "node:fs";
import { messageOf } from "../error-message";
import {
  type HerdrChildLaunch,
  KIT_HERDR_CHILD,
  modelToken,
  osc7577Report,
  parseChildLaunch,
  RESUME_PROMPT_ENV,
  RESUME_TURN_ENV,
  type RecordChange,
  RecordNoteError,
  type ResumeCommand,
  type ResumeRecord,
  readResumeRecord,
  reportedCommand,
  resumeArgv,
  resumeCommandOf,
  updateResumeRecord,
} from "../herdr/resume";
import { writeToConsoleOf } from "../machine/windows-process";
import { LockBusyError } from "../setup/lock";
import { shellQuote } from "../shell/quote";
import { isAttended } from "./attended";
import { startBudget } from "./budget";
import { type HookInput, type HookResult, SILENT, stringField } from "./io";
import type { HookEnvContext } from "./run";
import { sessionPid } from "./session-pid";
import { type SessionRecord, sessionRecordOf } from "./sessions";
import { modelCommandGiven } from "./transcript";

/**
 * The seconds `plugin/hooks/hooks.json` gives this hook, in milliseconds (a test holds the two
 * together): the lock's wait is cut to what is left of it.
 */
export const HERDR_RESUME_HOOK_TIMEOUT_MS = 5_000;
/** The longest the hook waits for another run's hold on the record, which lasts milliseconds. */
const LOCK_WAIT_MS = 2_000;

/**
 * What a command Claude runs gets instead of the report's token and a resume's own variables.
 * Each value turns the variable off for its reader: the hook ends on an empty token, a kit
 * child's facts that are not JSON are none (`parseChildLaunch`), Claude Code uses its default
 * prompt for an empty one, and `0` is its documented off for resuming an interrupted turn.
 */
const NEUTRAL_VALUES: Readonly<Record<string, string>> = {
  OSC7577_TOKEN: "",
  [RESUME_TURN_ENV]: "0",
  [RESUME_PROMPT_ENV]: "",
  [KIT_HERDR_CHILD]: "",
};

/**
 * The lines the hook adds to `CLAUDE_ENV_FILE`. Plain `export NAME='value'` lines only: Claude
 * Code hands the file's variables to the PowerShell tool only when every line in it is a plain
 * assignment (the hooks page, "Persisted variables in PowerShell commands"), so a line such as
 * `unset` would leave that tool with none of the file's variables.
 */
export const ENV_FILE_LINES = Object.entries(NEUTRAL_VALUES)
  .map(([name, value]) => `export ${name}=${shellQuote(value)}\n`)
  .join("");

/** What the hook asks of the machine, so a test hands in fakes and never touches a terminal. */
export interface ResumeFacts {
  platform: NodeJS.Platform;
  /**
   * Where a process's terminal is written to: its device (`/dev/pts/3`), or on Windows its pid,
   * which names its console. Null when it has none.
   */
  terminalOf: (pid: number) => string | null;
  /** The bytes to that terminal, in one write. Throws when they cannot all be written. */
  send: (terminal: string, bytes: string) => void;
  /** The time now in milliseconds: read inside the record's lock, for the record and the report. */
  now: () => number;
}

/** The two ways to find a process's terminal: `/proc` on Linux, `ps` on macOS. */
export interface TerminalProbe {
  /** What a symbolic link points to, or null when it cannot be read. */
  readLink: (path: string) => string | null;
  /** `ps -o tty= -p <pid>`'s answer, or null when it cannot be read. */
  psTty: (pid: number) => string | null;
}

/** Claude's terminal on Linux: its stdin is the pty slave Herdr gave it. */
const LINUX_TERMINAL = /^\/dev\/(?:pts\/|tty)/;
/** macOS names a terminal `ttys003`; `ps` prints `??` for a process with none. */
const MACOS_TERMINAL = /^tty[a-z0-9]+$/;

/** The terminal device of `pid`, or null when it has none (a pipe, a file, `claude -p`). */
export function terminalDevice(
  pid: number,
  platform: NodeJS.Platform,
  probe: TerminalProbe,
): string | null {
  if (platform === "linux") {
    const link = probe.readLink(`/proc/${String(pid)}/fd/0`);
    return link !== null && LINUX_TERMINAL.test(link) ? link : null;
  }
  const name = probe.psTty(pid)?.trim() ?? "";
  return MACOS_TERMINAL.test(name) ? `/dev/${name}` : null;
}

/** The part of `spawnSync` that the `ps` probe uses, so a test sees what the child is given. */
export type PsRunner = (
  command: string,
  args: string[],
  options: { encoding: "utf8"; timeout: number; env: NodeJS.ProcessEnv },
) => { status: number | null; stdout: string };

/**
 * The environment of a program the hook starts: `env` without the token and the resume variables
 * (`NEUTRAL_VALUES`), which no child of the hook has any use for.
 */
export function withoutResumeVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = { ...env };
  for (const name of Object.keys(NEUTRAL_VALUES)) delete kept[name];
  return kept;
}

/** This machine's two probes: `readlink` on `/proc`, and `ps` run through `runPs` without the token. */
export function terminalProbe(runPs: PsRunner, env: NodeJS.ProcessEnv): TerminalProbe {
  return {
    readLink: (path) => {
      try {
        return readlinkSync(path);
      } catch {
        return null; // the process is gone, or its descriptors are not ours to read
      }
    },
    psTty: (pid) => {
      const run = runPs("ps", ["-o", "tty=", "-p", String(pid)], {
        encoding: "utf8",
        timeout: 2000,
        env: withoutResumeVariables(env),
      });
      return run.status === 0 ? run.stdout : null;
    },
  };
}

const PROBE = terminalProbe(spawnSync, process.env);

/** Opens the device without waiting and without making it this process's terminal, writes once. */
export function writeToTerminal(device: string, bytes: string): void {
  const fd = openSync(device, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOCTTY);
  try {
    const frame = Buffer.from(bytes);
    const written = writeSync(fd, frame);
    if (written !== frame.length) {
      throw new Error(`the terminal took ${String(written)} of ${String(frame.length)} bytes`);
    }
  } finally {
    closeSync(fd);
  }
}

/** This machine's facts; a test names the platform and the console write. */
export function machineFacts(
  platform: NodeJS.Platform,
  toConsole: (pid: number, text: string) => boolean = writeToConsoleOf,
): ResumeFacts {
  const windows = platform === "win32";
  return {
    platform,
    terminalOf: (pid) => (windows ? String(pid) : terminalDevice(pid, platform, PROBE)),
    send: windows
      ? (pid, bytes) => {
          if (!toConsole(Number(pid), bytes))
            throw new Error("the session's console did not take it");
        }
      : writeToTerminal,
    now: Date.now,
  };
}

const MACHINE = machineFacts(process.platform);

/** Adds `ENV_FILE_LINES` to the file Claude Code applies before each Bash command, once. */
function hideFromTools(envFile: string): void {
  let text = "";
  try {
    text = readFileSync(envFile, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (text.endsWith(ENV_FILE_LINES)) return;
  appendFileSync(envFile, `${text === "" || text.endsWith("\n") ? "" : "\n"}${ENV_FILE_LINES}`);
}

/**
 * The ids of the running subagents after this event, from the record's list. A session start of
 * a new process (startup, resume, a clear's new session) finds none of the old ones running; a
 * compaction is the same process and session, and its background agents keep running.
 */
function agentsAfter(event: string, before: readonly string[], input: HookInput): string[] {
  if (event === "SessionStart") return stringField(input.source) === "compact" ? [...before] : [];
  const agent = stringField(input.agent_id);
  if (agent === null) return [...before];
  const others = before.filter((one) => one !== agent);
  return event === "SubagentStart" ? [...others, agent] : others;
}

/**
 * How many background tasks run after this event. A Stop and a SubagentStop list the session's
 * background work (`background_tasks`): every task whose status is `running` counts, whatever its
 * type (a shell, a workflow, a teammate, a subagent). A stopping background subagent lists itself
 * while it ends, so its own entry is not counted. Any other event leaves the count as it was,
 * and a session start of a new process finds no task running: they died with it (a compaction
 * keeps the process).
 */
function tasksAfter(event: string, before: number, input: HookInput): number {
  if (event === "SessionStart") return stringField(input.source) === "compact" ? before : 0;
  if ((event !== "Stop" && event !== "SubagentStop") || !Array.isArray(input.background_tasks))
    return before;
  const stopping = stringField(input.agent_id);
  let running = 0;
  for (const task of input.background_tasks) {
    if (typeof task !== "object" || task === null || Array.isArray(task)) continue;
    const { status, id } = task as Record<string, unknown>;
    if (status === "running" && (stopping === null || id !== stopping)) running += 1;
  }
  return running;
}

/**
 * The permission mode the hook sees now: the input's own, from the session's own events (a prompt
 * or a Stop). Any event that names an agent is left out, a subagent's start or stop or a
 * teammate's own prompt: it may run in another mode than the session. A session start names none
 * (proved live on 2.1.340), and then the record's value stands.
 */
function liveMode(event: string, input: HookInput): string | null {
  const ofAnAgent =
    event === "SubagentStart" || event === "SubagentStop" || stringField(input.agent_id) !== null;
  return ofAnAgent ? null : stringField(input.permission_mode);
}

/**
 * The model id the record holds after this event. Only a session start reports one (`model`, a
 * plain token: `modelToken`), and a `clear` reports none (proved live on 2.1.340). A compaction
 * and a resume of the session the record holds keep what the record has; a resume of another
 * conversation takes what it reports. A clear takes what it reports and never the record's
 * model: after a `/model` Claude Code saves the choice as the default for new sessions, so a
 * resume without `--model` comes back right, and with no `/model` its own default is the model
 * the session would have had anyway.
 */
function modelAfter(
  event: string,
  input: HookInput,
  kept: string | null,
  sameSession: boolean,
): string | null {
  if (event !== "SessionStart") return kept;
  const reported = modelToken(stringField(input.model));
  switch (stringField(input.source)) {
    case "compact":
      return kept ?? reported;
    case "resume":
      return sameSession ? (kept ?? reported) : reported;
    default:
      return reported;
  }
}

/**
 * Whether the person ran `/model` in a lead's first turn: the turn has not finished and the
 * record holds a model, at a prompt of the session itself. A `/model` is no hook event and no
 * input names the new model, so the session's transcript is the only place it shows
 * (`modelCommandGiven`). Every other event answers false without a read.
 */
function modelSwitchedInFirstTurn(event: string, input: HookInput, before: ResumeRecord): boolean {
  if (event !== "UserPromptSubmit" || stringField(input.agent_id) !== null) return false;
  if (before.finished || before.model === null) return false;
  const transcript = stringField(input.transcript_path);
  return transcript !== null && modelCommandGiven(transcript);
}

/**
 * Whether the session has finished a turn after this event: the first Stop of the session itself
 * (not a teammate's) sets it. A start of a new conversation has finished none (`startup`, and a
 * `clear`'s new session); a resumed or compacted conversation has, and the record's own value
 * stands for the session it holds. Claude Code restores a resumed session's model only after a
 * finished turn, so this decides whether a lead's command still carries it.
 */
function finishedAfter(event: string, input: HookInput, before: boolean | null): boolean {
  if (event === "Stop" && stringField(input.agent_id) === null) return true;
  if (event !== "SessionStart") return before ?? false;
  const source = stringField(input.source);
  if (source === "resume" || source === "compact") return before ?? true;
  return false;
}

/** What one terminal's record and report are made of. */
interface Terminal {
  token: string;
  address: string;
  socket: string;
  pid: number;
  /** Claude's own session record: the session it holds and the folder it works in. */
  session: SessionRecord;
}

/**
 * The report hc is sent for a record, its time read now: null when it went out, else what went
 * wrong. Called inside the record's lock, so the time is the send's own, never one from before a
 * wait for the lock (hc drops a report more than 60 s off its clock).
 */
function sendReport(
  terminal: Terminal,
  device: string,
  facts: ResumeFacts,
  report: { sessionId: string; cwd: string; child: HerdrChildLaunch | null },
  command: ResumeCommand,
): string | null {
  const frame = osc7577Report({
    pid: terminal.pid,
    time: Math.floor(facts.now() / 1000),
    argv: resumeArgv(facts.platform, report.sessionId, report.child, command),
    cwd: report.cwd,
    token: terminal.token,
  });
  if (frame === null) return "hc would refuse the resume report, so none is sent";
  try {
    facts.send(device, frame);
  } catch (error) {
    return `the resume report cannot be sent (${messageOf(error)})`;
  }
  return null;
}

function noFolderToReport(named: string): string {
  return `no folder to report exists (${named}): nothing is reported`;
}

/**
 * Makes the record, then the report, under the record's lock. Returns what went wrong, or null:
 * a report that hc would refuse (`osc7577Report`) still leaves the record, which `herdr resume`
 * reads. The record is written first with `reported` empty, and filled in once the report has
 * gone out: an event that finds it empty, or different from the command it wants, sends again.
 */
async function recordAndReport(
  input: HookInput,
  event: string,
  context: HookEnvContext,
  terminal: Terminal,
  facts: ResumeFacts,
): Promise<string | null> {
  // Set before the lock is taken; only a report that goes out reads it.
  let device = "";
  const { env, paths, nowMs } = context;
  const { session } = terminal;
  const sessionId = stringField(input.session_id);
  // Only a session start may change the session this terminal holds.
  if (event !== "SessionStart" && sessionId !== session.sessionId) return null;
  const child = parseChildLaunch(env[KIT_HERDR_CHILD]);
  if (sessionId === null) return "the hook input names no session";
  // hc opens a shell when the reported folder is gone, so one that no longer exists is never
  // reported: the next folder the event or Claude's own record names stands in. With none that
  // exists nothing is reported, but the record still follows the session and its agents.
  const named = [
    child?.worktree,
    session.sessionId === sessionId ? session.cwd : null,
    stringField(input.new_cwd),
    stringField(input.cwd),
  ].filter((folder): folder is string => !!folder);
  const [first] = named;
  if (first === undefined) return noFolderToReport("none named");
  const cwd = named.find((folder) => existsSync(folder));

  const decide = (before: ResumeRecord | null): RecordChange<string | null> => {
    const sameSession = before?.sessionId === sessionId;
    // A new session at this address is the same terminal only when it is the same conversation
    // or the same Claude process (a /clear): an address can come back after a core's state is
    // wiped, and then the old name, labels and mode belong to another child.
    const sameTerminal = sameSession || before?.pid === terminal.pid;
    const known = sameSession ? before.agents : [];
    const agents = agentsAfter(event, known, input);
    const tasks = tasksAfter(event, sameSession ? before.tasks : 0, input);
    // The mode a hook saw live, else the one the record holds (it carries across a /clear),
    // else the one a kit child was launched with.
    const mode =
      liveMode(event, input) ?? (sameTerminal ? before?.mode : null) ?? child?.mode ?? null;
    // A /model in the first turn makes the start's model stale: the command names none then.
    const model =
      sameSession && modelSwitchedInFirstTurn(event, input, before)
        ? null
        : modelAfter(event, input, sameTerminal ? (before?.model ?? null) : null, sameSession);
    const finished = finishedAfter(event, input, sameSession ? before.finished : null);
    const command = resumeCommandOf({ agents, tasks, mode, model, finished, child });
    const wanted = reportedCommand(command);
    // The report goes out when hc may hold something else: a session start, a new session, a
    // command that differs from what hc was last told (the work's flip, a change of mode, or a
    // send that failed), or a folder that changed.
    const report =
      cwd !== undefined &&
      (event === "SessionStart" ||
        !sameSession ||
        before.reported !== wanted ||
        before.cwd !== cwd);
    // The record changes with the report, and with what a report needs no folder for: a session
    // start, a new session, the work, the mode, the model, a turn finished.
    if (
      !report &&
      event !== "SessionStart" &&
      sameSession &&
      agents.length === known.length &&
      tasks === before.tasks &&
      mode === before.mode &&
      model === before.model &&
      finished === before.finished
    )
      return { record: null };
    const record: ResumeRecord = {
      sessionId,
      cwd: cwd ?? (sameSession ? before.cwd : first),
      at: facts.now(),
      pid: terminal.pid,
      socket: terminal.socket,
      address: terminal.address,
      // What the child was launched with, then whatever `herdr` filled in since.
      name: (sameTerminal ? before?.name : null) ?? child?.name ?? null,
      labels: { ...child?.labels, ...(sameTerminal ? before?.labels : {}) },
      child,
      agents,
      tasks,
      mode,
      model,
      finished,
      reported: report || !sameSession ? null : before.reported,
    };
    if (!report || cwd === undefined) return { record };
    return {
      record,
      afterWrite: () => {
        const problem = sendReport(terminal, device, facts, { sessionId, cwd, child }, command);
        return {
          answer: problem,
          ...(problem === null ? { update: { ...record, reported: wanted } } : {}),
        };
      },
    };
  };

  // A prompt and a Stop come every turn, and most change nothing: they read the record and stop,
  // and only a change takes the lock (and then decides again from what it finds under it). The
  // terminal is looked up only once something may change (macOS runs `ps` for it), and a process
  // with none writes nothing.
  const noFolder = cwd === undefined ? noFolderToReport(first) : null;
  const unchanged =
    event !== "SessionStart" &&
    decide(readResumeRecord(paths.stateDir, terminal.socket, terminal.address)).record === null;
  if (unchanged && noFolder === null) return null;
  const found = facts.terminalOf(terminal.pid);
  if (found === null) return null;
  device = found;
  if (unchanged) return noFolder;
  const budget = startBudget(env, Date.now, HERDR_RESUME_HOOK_TIMEOUT_MS, nowMs);
  try {
    const answer = await updateResumeRecord(
      paths.stateDir,
      terminal.socket,
      terminal.address,
      decide,
      {
        waitMs: Math.max(0, budget.timeFor(LOCK_WAIT_MS)),
      },
    );
    return answer ?? noFolder;
  } catch (error) {
    if (error instanceof LockBusyError)
      return "the resume record is held by another run for too long: no report is sent";
    if (error instanceof RecordNoteError)
      return `the report went out, but the record could not note it (${error.message}): the next event sends it again`;
    return `the resume record cannot be written (${messageOf(error)}): no report is sent`;
  }
}

/**
 * The hook's whole work, with or without a project (`specs/herdr-resume.ts` gives it to `run`,
 * `outsideGit` and `onConfigProblem` alike). `facts` is the machine; a test hands in its own.
 */
export async function resumeReport(
  input: HookInput,
  event: string,
  context: HookEnvContext,
  facts: ResumeFacts = MACHINE,
): Promise<HookResult> {
  const { env, paths } = context;
  const token = env.OSC7577_TOKEN;
  const address = env.HC_TERMINAL_ID;
  if (!token || !address || !isAttended(env)) return SILENT;

  const problems: string[] = [];
  if (event === "SessionStart" && env.CLAUDE_ENV_FILE) {
    try {
      hideFromTools(env.CLAUDE_ENV_FILE);
    } catch (error) {
      problems.push(`the token cannot be kept from Claude's tools (${messageOf(error)})`);
    }
  }

  const socket = env.HC_TERMINAL_SOCKET;
  if (!socket) {
    problems.push("Herdr gave this terminal a token but no core socket (HC_TERMINAL_SOCKET)");
  } else {
    const pid = sessionPid(env, process.ppid);
    const session = pid === null ? null : sessionRecordOf(paths.claudeConfigDir, pid);
    if (pid !== null && session === null) {
      problems.push(
        `Claude Code has no session record for process ${String(pid)} yet, so nothing is reported`,
      );
    }
    if (pid !== null && session?.kind === "interactive") {
      const problem = await recordAndReport(
        input,
        event,
        context,
        { token, address, socket, pid, session },
        facts,
      );
      if (problem !== null) problems.push(problem);
    }
  }
  return problems.length === 0
    ? SILENT
    : { exitCode: 0, stderr: `cc-smart-dev-kit herdr-resume: ${problems.join("; ")}` };
}
