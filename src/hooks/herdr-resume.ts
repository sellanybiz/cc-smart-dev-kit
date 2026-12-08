/**
 * SessionStart, SubagentStart, SubagentStop: tells Herdr's core how to resume this Claude
 * session, and keeps the kit's resume record (`src/herdr/resume.ts` is the contract; the design
 * is `docs/design/herdr.md` § Coming back after a restart).
 *
 * Herdr's core (hc) gives each terminal an `OSC7577_TOKEN`. A program that writes an OSC 7577
 * report to the terminal's pty tells hc the command that brings it back, and hc runs that
 * command after a restart or a power cut. This hook is that program's voice: it reports
 * `claude --resume <session id>` (`resumeArgv`), at every session start (so `/clear` and a
 * resumed start report the new id) and when the session's background agents start or end (the
 * command differs while they run).
 *
 * **It acts only for its own Claude.** The token, the terminal id and the core's socket must be
 * set, a person must see the session, and the platform must not be Windows (it has no pty for
 * the report). The owner is `CLAUDE_PID`: it reports only when that process has an interactive
 * session record and a terminal device, so a nested `claude -p` or a hook of another program in
 * the same terminal never reports for it. Anything else is silence.
 *
 * **Order.** The record first (`writeResumeRecord`), then the report in one non-blocking
 * `write()` to Claude's own terminal device (a hook cannot open `/dev/tty`: herdr-core issue
 * #510). A record that cannot be written sends no report: a report with no record would leave
 * `herdr` unable to find the session when hc no longer lists the terminal.
 *
 * **The token never reaches a tool.** On SessionStart the hook appends an `unset` of the token
 * (and of the variables a resume carries) to `CLAUDE_ENV_FILE`, which the Bash tool applies
 * before each command, so a command Claude runs — a nested `claude`, an injected script — cannot
 * report for this terminal.
 *
 * Never stdout. A failure is one stderr line, exit 0: a bug never stops a person's work.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  constants,
  openSync,
  readFileSync,
  readlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { messageOf } from "../error-message";
import {
  KIT_HERDR_CHILD,
  osc7577Report,
  parseChildLaunch,
  RESUME_PROMPT_ENV,
  RESUME_TURN_ENV,
  readResumeRecord,
  resumeArgv,
  writeResumeRecord,
} from "../herdr/resume";
import { isAttended } from "./attended";
import { type HookInput, type HookResult, SILENT, stringField } from "./io";
import type { HookEnvContext } from "./run";
import { type SessionRecord, sessionRecordOf } from "./sessions";

/** The variables a command Claude runs must not inherit: the report's token and a resume's own. */
export const ENV_FILE_LINE = `unset OSC7577_TOKEN ${RESUME_TURN_ENV} ${RESUME_PROMPT_ENV} ${KIT_HERDR_CHILD}`;

/** What the hook asks of the machine, so a test hands in fakes and never touches a terminal. */
export interface ResumeFacts {
  platform: NodeJS.Platform;
  /** The terminal device of a process (`/dev/pts/3`), or null when it has none. */
  terminalOf: (pid: number) => string | null;
  /** The bytes to a terminal device, in one write. Throws when they cannot all be written. */
  send: (device: string, bytes: string) => void;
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

const PROBE: TerminalProbe = {
  readLink: (path) => {
    try {
      return readlinkSync(path);
    } catch {
      return null; // the process is gone, or its descriptors are not ours to read
    }
  },
  psTty: (pid) => {
    const run = spawnSync("ps", ["-o", "tty=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 2000,
    });
    return run.status === 0 ? run.stdout : null;
  },
};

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

const MACHINE: ResumeFacts = {
  platform: process.platform,
  terminalOf: (pid) => terminalDevice(pid, process.platform, PROBE),
  send: writeToTerminal,
};

/** The Claude session's process: Claude Code sets `CLAUDE_PID` for its hooks; else the parent. */
// Similar to src/entries/update-check.ts:sessionPid; not shared yet: that one is a private
// function of an entry with a top-level await, which no module can import (code-structure § 5).
function sessionPid(env: HookEnvContext["env"]): number | null {
  const pid = Number(env.CLAUDE_PID ?? process.ppid);
  return Number.isInteger(pid) && pid > 1 ? pid : null;
}

/**
 * Whether Claude Code wrote this session's record as an interactive one. The record's reader
 * (`sessionRecordOf`) leaves `kind` out, and no other caller needs it, so it is read here.
 */
function isInteractive(claudeConfigDir: string, pid: number): boolean {
  try {
    const record: unknown = JSON.parse(
      readFileSync(join(claudeConfigDir, "sessions", `${String(pid)}.json`), "utf8"),
    );
    return (record as { kind?: unknown } | null)?.kind === "interactive";
  } catch {
    return false; // sessionRecordOf found the file moments ago: it went, or it is not JSON
  }
}

/** Adds `ENV_FILE_LINE` to the file Claude Code applies before each Bash command, once. */
function hideFromTools(envFile: string): void {
  let text = "";
  try {
    text = readFileSync(envFile, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (text.endsWith(`${ENV_FILE_LINE}\n`)) return;
  appendFileSync(envFile, `${text === "" || text.endsWith("\n") ? "" : "\n"}${ENV_FILE_LINE}\n`);
}

/** The ids of the running subagents after this event, from the record's list. */
function agentsAfter(event: string, before: readonly string[], input: HookInput): string[] {
  if (event === "SessionStart") return [];
  const agent = stringField(input.agent_id);
  if (agent === null) return [...before];
  const others = before.filter((one) => one !== agent);
  return event === "SubagentStart" ? [...others, agent] : others;
}

/** What one terminal's record and report are made of. */
interface Terminal {
  token: string;
  address: string;
  socket: string;
  pid: number;
  device: string;
  /** Claude's own session record: the session it holds and the folder it works in. */
  session: SessionRecord;
}

/**
 * Makes the record, then the report. Returns what went wrong, or null: a report that hc would
 * refuse (`osc7577Report`) still leaves the record, which `herdr resume` reads.
 */
async function recordAndReport(
  input: HookInput,
  event: string,
  context: HookEnvContext,
  terminal: Terminal,
  facts: ResumeFacts,
): Promise<string | null> {
  const { env, paths, nowMs } = context;
  const { session } = terminal;
  const sessionId = stringField(input.session_id);
  const child = parseChildLaunch(env[KIT_HERDR_CHILD]);
  const cwd =
    child?.worktree ?? (session.sessionId === sessionId ? session.cwd : stringField(input.cwd));
  if (sessionId === null || cwd === null) return "the hook input names no session or no folder";

  const before = readResumeRecord(paths.stateDir, terminal.socket, terminal.address);
  const sameSession = before?.sessionId === sessionId;
  const known = sameSession ? before.agents : [];
  const agents = agentsAfter(event, known, input);
  // The argv differs only while agents run, so a subagent that starts or stops with others
  // still running has nothing new for hc: the record may change, the report may not.
  const report = event === "SessionStart" || !sameSession || known.length > 0 !== agents.length > 0;
  if (!report && agents.length === known.length) return null;

  try {
    await writeResumeRecord(paths.stateDir, {
      sessionId,
      cwd,
      at: nowMs,
      pid: terminal.pid,
      socket: terminal.socket,
      address: terminal.address,
      name: before?.name ?? null,
      labels: before?.labels ?? {},
      child,
      agents,
    });
  } catch (error) {
    return `the resume record cannot be written (${messageOf(error)}): no report is sent`;
  }
  if (!report) return null;

  const frame = osc7577Report({
    pid: terminal.pid,
    time: Math.floor(nowMs / 1000),
    argv: resumeArgv(sessionId, child, agents.length > 0),
    cwd,
    token: terminal.token,
  });
  if (frame === null) return "hc would refuse the resume report, so none is sent";
  try {
    facts.send(terminal.device, frame);
  } catch (error) {
    return `the resume report cannot be sent (${messageOf(error)})`;
  }
  return null;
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
  if (!token || !address || !isAttended(env) || facts.platform === "win32") return SILENT;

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
    const pid = sessionPid(env);
    const session = pid === null ? null : sessionRecordOf(paths.claudeConfigDir, pid);
    const device =
      pid !== null && session !== null && isInteractive(paths.claudeConfigDir, pid)
        ? facts.terminalOf(pid)
        : null;
    if (pid !== null && session !== null && device !== null) {
      const problem = await recordAndReport(
        input,
        event,
        context,
        { token, address, socket, pid, device, session },
        facts,
      );
      if (problem !== null) problems.push(problem);
    }
  }
  return problems.length === 0
    ? SILENT
    : { exitCode: 0, stderr: `cc-smart-dev-kit herdr-resume: ${problems.join("; ")}` };
}
