import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMAND } from "../build-info/names";
import type { Check } from "../cli/check";
import { messageOf } from "../error-message";
import type { Env } from "../hooks/run";
import { sessionRecordOf } from "../hooks/sessions";
import { processAncestors } from "../jobs/ancestry";
import { hostPlatform } from "../machine/host";
import { startTicks } from "../machine/windows-process";
import { programName } from "../shell/program-name";
import {
  coreId,
  coreStatus,
  coreStopped,
  defaultHcRunner,
  type HcRunner,
  hcGet,
  hcList,
  hcNewEnough,
  hcVersion,
  MIN_HC_VERSION,
  RESUME_HC_VERSION,
  type Terminal,
} from "./hc";
import { KIT_INDEPENDENT, KIT_LEAD } from "./labels";
import { isPowerShell, notRunningCounts, paneLives } from "./pane-life";
import { readResumeRecord, resumeSupported } from "./resume";

/**
 * What proves that a Claude session reports for the terminal doctor runs in. hc has no fact for
 * it: the terminal's token is in no command Claude runs, and the resume hook writes the
 * terminal's record only when it has the token. So the record is the proof, when its Claude
 * process is one of doctor's ancestors.
 */
export interface ResumeProof {
  stateDir: string;
  /** Doctor's own ancestors, nearest first. */
  ancestors: readonly number[];
  /** Whether one of them is a Claude session. */
  underClaude: boolean;
}

/** `ResumeProof` for the process running doctor. */
export function resumeProofOf(
  paths: { stateDir: string; claudeConfigDir: string },
  pid: number = process.pid,
): ResumeProof {
  const ancestors = processAncestors(pid, process.platform, undefined, {
    claudeConfigDir: paths.claudeConfigDir,
  });
  return {
    stateDir: paths.stateDir,
    ancestors,
    underClaude: ancestors.some((ancestor) => runsSession(paths.claudeConfigDir, ancestor)),
  };
}
function runsSession(claudeConfigDir: string, pid: number): boolean {
  try {
    return sessionRecordOf(claudeConfigDir, pid) !== null;
  } catch {
    return true; // sessionRecordOf throws only for a running process whose session record exists
  }
}

/** What stops a resume on Windows that hc does not report: doctor asks the machine. */
export interface WindowsResumeFacts {
  /** Whether doctor, and so the core that holds its terminal, runs as administrator. */
  elevated: () => boolean;
  /** The program Herdr's config names as the `shell` of its terminals, or null when it names none. */
  configuredShell: () => string | null;
  /** Whether the kit can ask Windows when a process started (`bun:ffi`); left out, it can. */
  startTimes?: () => boolean;
}

/** The mandatory levels of an elevated process, as `whoami /groups` lists them: high and system. */
const ELEVATED_LEVELS = /S-1-16-(?:12288|16384)\b/;

/** `WindowsResumeFacts` of this machine. A file or a program that cannot be read blocks nothing. */
function windowsResumeFacts(env: Env): WindowsResumeFacts {
  return {
    elevated: () => {
      const root = env.SystemRoot;
      if (!root) return false;
      // By its full path: a Git Bash `PATH` finds another `whoami` first, which knows no groups.
      const run = Bun.spawnSync([join(root, "System32", "whoami.exe"), "/groups"], {
        stdout: "pipe",
        stderr: "ignore",
        timeout: 5000,
        windowsHide: true,
      });
      return ELEVATED_LEVELS.test(run.stdout.toString());
    },
    configuredShell: () => (env.APPDATA ? configuredShellOf(env.APPDATA) : null),
    startTimes: () => startTicks(process.pid) !== null,
  };
}

/** The first word of `shell = [...]` in `<appData>/herdr-core/config.toml`, or null. */
export function configuredShellOf(appData: string): string | null {
  let config: unknown;
  try {
    config = Bun.TOML.parse(readFileSync(join(appData, "herdr-core", "config.toml"), "utf8"));
  } catch {
    return null; // no file, or one hc cannot read either: that is hc's to report
  }
  const shell = (config as { shell?: unknown }).shell;
  return Array.isArray(shell) && typeof shell[0] === "string" ? shell[0] : null;
}

/** Why hc cannot bring a Claude session back on this Windows machine, with its fix; else null. */
function windowsBlocker(facts: WindowsResumeFacts): { why: string; fix: string } | null {
  if (facts.elevated())
    return {
      why: "Herdr's core runs as administrator",
      fix: "Close Herdr, then start it from a window that is not run as administrator.",
    };
  const shell = facts.configuredShell();
  if (shell !== null && !isPowerShell(shell))
    return {
      why: `Herdr's shell is ${programName(shell)}, and it resumes only in PowerShell`,
      fix: "Remove the shell line from %APPDATA%\\herdr-core\\config.toml, or set it to PowerShell.",
    };
  if (facts.startTimes?.() === false)
    return {
      why: "the kit cannot ask Windows about processes (bun:ffi cannot load), so it cannot send Herdr its resume report",
      fix: `After a restart, bring the session back by hand: ${COMMAND} herdr resume <terminal>.`,
    };
  return null;
}

/**
 * Whether this terminal, the one the session runs in, comes back after a restart: its core keeps
 * it (`hc keep`) and is new enough to resume a session, and, under Claude, a session of this
 * terminal reports (`ResumeProof`). A core that is down is not asked: `hc` would start it.
 * `read` says whether the core answered.
 */
function resumeCheck(
  r: HcRunner,
  env: Env,
  target: string,
  readProof: (() => ResumeProof) | undefined,
  windows: WindowsResumeFacts,
): { check: Check; read: boolean } {
  const socket = env.HC_TERMINAL_SOCKET;
  const platform = hostPlatform(env);
  if (socket && coreStopped(socket, platform, r))
    return {
      read: false,
      check: {
        ok: true,
        warn: true,
        text: `Herdr: the core of this terminal (${target}) is not running, so it was not checked.`,
        fix: "Start Herdr, then run doctor again.",
      },
    };
  let terminal: Terminal;
  let coreVersion: string;
  try {
    terminal = hcGet(r, target);
    coreVersion = coreStatus(r).version;
  } catch (error) {
    return {
      read: false,
      check: {
        ok: true,
        warn: true,
        text: `Herdr: this terminal (${target}) could not be read: ${messageOf(error)}`,
        fix: "Check that Herdr's core runs, then run doctor again.",
      },
    };
  }
  const warn = (text: string, fix: string): { check: Check; read: boolean } => ({
    read: true,
    check: { ok: true, warn: true, text, fix },
  });
  const blocker = platform === "win32" ? windowsBlocker(windows) : null;
  if (blocker !== null)
    return warn(
      `Herdr: ${blocker.why}, so a Claude session does not come back after a restart.`,
      blocker.fix,
    );
  const resumes = resumeSupported(coreVersion);
  if (terminal.keep !== true)
    return warn(
      `Herdr: this terminal (${terminal.address}) is not kept, so Herdr does not bring it back after a restart.`,
      resumes
        ? `hc keep ${terminal.address}`
        : `hc update (its core, hc ${coreVersion}, is older than ${RESUME_HC_VERSION}), then hc keep ${terminal.address}`,
    );
  if (!resumes)
    return warn(
      `Herdr: this terminal is kept, but its core (hc ${coreVersion}) is older than ${RESUME_HC_VERSION}, so it cannot bring a Claude session back.`,
      `Update hc to ${RESUME_HC_VERSION} or newer (hc update).`,
    );
  const proof = readProof?.();
  const record =
    socket && proof ? readResumeRecord(proof.stateDir, socket, terminal.address) : null;
  if (record !== null && proof?.ancestors.includes(record.pid)) {
    if (record.reported === null)
      return warn(
        "Herdr: this terminal is kept, and this Claude session wrote its record, but its report did not reach Herdr yet, so it may come back as a shell after a restart.",
        "the report is sent again at the next session event (a /clear, a compaction, a background agent starting or stopping), or when Claude restarts in this pane; the hook's error line is in Claude Code's debug log",
      );
    return {
      read: true,
      check: {
        ok: true,
        text: "Herdr: this terminal comes back after a restart: its Claude session reports to its core.",
      },
    };
  }
  if (proof?.underClaude)
    return warn(
      "Herdr: this terminal is kept, but this Claude session has not reported to Herdr yet, so it comes back as a shell after a restart.",
      "restart Claude in this pane (a session started before this version runs the old hooks); if it persists, open a new Herdr pane",
    );
  return {
    read: true,
    check: {
      ok: true,
      text: `Herdr: this terminal is kept, and its core (hc ${coreVersion}) can resume a Claude session.`,
    },
  };
}
export function herdrChecks(
  r: HcRunner = defaultHcRunner,
  env: Env = process.env,
  readProof?: () => ResumeProof,
  windows: WindowsResumeFacts = windowsResumeFacts(env),
): Check[] {
  let version: string;
  try {
    version = hcVersion(r);
  } catch {
    return [
      {
        ok: true,
        info: true,
        text: "Herdr: hc is not installed; session orchestration is optional.",
      },
    ];
  }
  if (!hcNewEnough(version))
    return [
      {
        ok: true,
        warn: true,
        text: `Herdr: hc ${version} is too old (needs ${MIN_HC_VERSION}).`,
        fix: "Update Herdr and hc.",
      },
    ];
  const result: Check[] = [{ ok: true, text: `Herdr: hc ${version} is new enough.` }];
  const own = env.HC_TERMINAL_ID
    ? resumeCheck(r, env, env.HC_TERMINAL_ID, readProof, windows)
    : null;
  if (own !== null) result.push(own.check);
  const platform = hostPlatform(env);
  // On Windows `hc server status` never starts a core, so it is asked first.
  if (platform === "win32" && coreStopped(env.HC_TERMINAL_SOCKET ?? "", platform, r)) {
    // Inside a terminal of that core its own check has said so.
    if (own === null)
      result.push({
        ok: true,
        info: true,
        text: "Herdr: the core is not running, so its kit children were not counted.",
      });
    return result;
  }
  // Owed live proof, Linux and macOS: with Herdr closed, verify whether hc server status starts a core.
  if (platform !== "win32" && r === defaultHcRunner) {
    result.push({
      ok: true,
      info: true,
      text: own?.read
        ? "Herdr: this terminal's core answered; its kit children were not counted (hc does not document a no-start status read)."
        : "Herdr: core not checked (hc does not document a no-start status read).",
    });
    return result;
  }
  try {
    // server.status is an identity read (no start parameter or lifecycle action in its schema).
    const core = coreId(r);
    result.push({ ok: true, text: `Herdr: core ${core} answers.` });
    const rows = hcList(r)
      .terminals.flatMap((t): Terminal[] => {
        try {
          return [hcGet(r, t.address)];
        } catch (error) {
          result.push({
            ok: true,
            warn: true,
            text: `Herdr: skipped ${t.address}: ${messageOf(error)}`,
            fix: `Read its pane: hc attach ${t.address}`,
          });
          return [];
        }
      })
      .filter((t) => t.state === "live" && (t.labels[KIT_LEAD] || t.labels[KIT_INDEPENDENT]));
    const found = paneLives(rows);
    const running = found.claude;
    const children = running.filter((t) => !t.labels[KIT_INDEPENDENT]),
      independent = running.filter((t) => t.labels[KIT_INDEPENDENT]);
    const notRunning = notRunningCounts(found);
    result.push({
      ok: true,
      info: true,
      text: `Herdr: ${children.length} live kit children, ${independent.length} independent sessions; ${running.filter((t) => t.status?.state === "blocked").length} blocked${notRunning.length ? `; ${notRunning.join(", ")}` : ""}${found.shell.length ? ` (${COMMAND} herdr resume <terminal>)` : ""}.`,
    });
    for (const t of independent.filter((t) => t.status?.state === "blocked"))
      result.push({
        ok: true,
        warn: true,
        text: `Herdr: independent session ${t.name ?? t.address} (${t.address}) is blocked; nobody may be watching.`,
        fix: `Open its pane: hc attach ${t.address}`,
      });
  } catch (error) {
    result.push({
      ok: true,
      warn: true,
      text: `Herdr: ${messageOf(error)}`,
      fix: "Start Herdr, then run doctor again.",
    });
  }
  return result;
}
