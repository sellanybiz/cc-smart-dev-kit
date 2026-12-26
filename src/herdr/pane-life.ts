/**
 * The state of a child's pane, read from what hc says of its terminal: the one reader every herdr
 * verb, `doctor` and `sessions --open` share. It has its own small module so that the sessions
 * code, which the portal bundle carries, does not pull in the plan code.
 */
import { win32 } from "node:path";
import { COMMAND } from "../build-info/names";
import { runsCommandString } from "../shell/command";
import { programName } from "../shell/program-name";
import type { Terminal } from "./hc";
import { CLAUDE_CODE_APP } from "./labels";

/** Whether hc shows a terminal running Claude Code: its app, or the program in the foreground. */
export function isLiveClaude(t: Terminal | null | undefined): boolean {
  return t != null && runsClaude(t);
}
function runsClaude(t: Terminal): boolean {
  return (
    t.state === "live" &&
    ((t.status?.app === CLAUDE_CODE_APP && !atPowerShellPrompt(t)) ||
      isClaudeProgram(t.foreground?.name) ||
      isClaudeProgram(t.foreground?.argv?.[0]))
  );
}

/** Whether `program` is Windows PowerShell or PowerShell 7, by any path, with or without `.exe`. */
export function isPowerShell(program: string): boolean {
  return ["powershell", "pwsh"].includes(programName(program));
}

/**
 * Whether PowerShell itself is in front, the terminal's own process: it waits at its prompt. hc
 * does not clear Claude's status there when Claude is killed (its manual: PowerShell does not
 * clear on shell return yet), so that status is not proof. Text sent to the terminal would run as
 * PowerShell commands.
 */
function atPowerShellPrompt(t: Terminal): boolean {
  const front = t.foreground;
  return (
    front?.pid != null && front.pid === t.pid && isPowerShell(front.argv?.[0] ?? front.name ?? "")
  );
}

/** `claude`, or `claude.exe` as hc names it on Windows, with or without its folder. */
function isClaudeProgram(program: string | null | undefined): boolean {
  return programName(program ?? "") === "claude";
}

/**
 * Where a child's terminal stands, the one reader every verb shares: `claude` (live and running
 * Claude, or a launch on its way to it), `coming-back` (kept and live with no process, or with one
 * whose foreground hc has not read yet: Herdr is restarting it after a restart), `shell` (kept
 * and live, but Claude is not what runs: Herdr brought the pane back without it), `gone`
 * (finished, or not listed).
 */
export type PaneLife = "claude" | "coming-back" | "shell" | "gone";

/**
 * Whether this is hc's recovery line on Windows: `powershell.exe [-NoExit] -Command "<prompt hook>;
 * & '<hc.exe>' __resume '<file>' …"` (herdr-core 0.1.23, `platform/windows_resume.rs`). PowerShell
 * is in front until its child has started.
 */
function isPowerShellResume(argv: readonly string[] | undefined): boolean {
  return isPowerShell(argv?.[0] ?? "") && argv?.some((one) => one.includes(" __resume ")) === true;
}

/**
 * Whether this command line is a step of a launch on its way to Claude, not a shell at a prompt:
 * a shell given a command string (the login-shell launch of a start, and of `herdr resume`; hc's
 * own recovery, `<shell> -lic '… __resume …'`, and its PowerShell line without `-NoExit`, a shell
 * that ends with its program), the `env` that execs Claude, hc's resume helper, or `claude`
 * itself, which a Windows start runs as the terminal's program. A shell left behind runs with only
 * login and interactive flags (`zsh -l`, `zsh -li`).
 */
function launchStep(argv: readonly string[] | undefined): boolean {
  if (isClaudeProgram(argv?.[0])) return true;
  if (isPowerShellResume(argv)) return argv?.includes("-NoExit") !== true;
  const program = win32.basename(argv?.[0] ?? "");
  if (program === "env" || argv?.includes("__resume")) return true;
  return runsCommandString(program, argv?.slice(1) ?? []);
}

export function paneLife(terminal: Terminal | null | undefined): PaneLife {
  if (terminal == null || terminal.state !== "live") return "gone";
  if (runsClaude(terminal)) return "claude";
  // A live pane Herdr does not keep is a launch that has not reached Claude yet.
  if (terminal.keep !== true) return "claude";
  if (terminal.pid == null) return "coming-back";
  // A kept pane with a process: the launch's own shell still on its way to Claude, or a shell
  // Herdr left behind. The foreground command line tells them apart. Until hc has read it (it
  // clears it at a loss and reads it again twice a second), only the terminal's own command is
  // left, and after a recovery that is Herdr's plain shell whatever it runs: so a launch step
  // there is a launch, and anything else is a recovery whose foreground is not read yet.
  if (terminal.foreground == null) return launchStep(terminal.argv) ? "claude" : "coming-back";
  return launchStep(terminal.foreground.argv ?? terminal.argv) ? "claude" : "shell";
}

/**
 * Whether Herdr left a kept pane at a shell prompt: `paneLife` says `shell` and the shell is the
 * root process in front (the foreground is the terminal's own process: hc's own at-prompt test).
 * `paneLife` calls any foreground that is not a launch step a shell, so a program that a login
 * shell's rc file runs while Herdr recovers a child (a banner, a key agent) reads as one there.
 * That is a word to print for the other verbs, but `herdr wait` acts on it (the child is news and
 * leaves what it waits for), so it asks for the shell itself.
 */
export function leftShell(terminal: Terminal | null | undefined): boolean {
  return paneLife(terminal) === "shell" && terminal?.foreground?.pid === terminal?.pid;
}

/** How long a caller waits before it looks again at a pane that `maybeRecovering`. */
export const RECOVERY_LOOK_MS = 5_000;

/**
 * Whether a pane that reads `shell` may still be on its way to Claude: hc's PowerShell recovery
 * line with `-NoExit` looks the same before Claude starts and after Claude ends. A caller that
 * acts on the shell looks again after `RECOVERY_LOOK_MS`.
 */
export function maybeRecovering(terminal: Terminal | null | undefined): boolean {
  return (
    paneLife(terminal) === "shell" &&
    isPowerShellResume(terminal?.foreground?.argv ?? terminal?.argv)
  );
}

/** Whether a pane life holds a session: Claude runs in it (or a launch is on its way), or Herdr is bringing it back. */
export function holdsSession(life: PaneLife): boolean {
  return life === "claude" || life === "coming-back";
}

/**
 * Whether a terminal holds a session that is really Claude's: Claude runs in it, or Herdr is
 * bringing it back (a kept pane with no process yet, or still in its launch step, such as hc's
 * own `<shell> -lic '… __resume …'`). Unlike `paneLife`'s "claude", a pane Herdr does not keep
 * that runs another program (a lead's shell) is not read as a launch on its way: only a kept
 * pane's launch is known to end in Claude.
 */
export function holdsClaudeSession(terminal: Terminal | null | undefined): boolean {
  if (isLiveClaude(terminal)) return true;
  return terminal?.keep === true && holdsSession(paneLife(terminal));
}

/** The terminals in each pane life. */
export function paneLives(rows: readonly Terminal[]): Record<PaneLife, Terminal[]> {
  const found: Record<PaneLife, Terminal[]> = {
    claude: [],
    "coming-back": [],
    shell: [],
    gone: [],
  };
  for (const t of rows) found[paneLife(t)].push(t);
  return found;
}

/** The words of each life that is live but not running Claude: one set, whoever prints them. */
const NOT_RUNNING = {
  "coming-back": {
    is: "is coming back after a restart",
    state: "coming back",
    counted: "coming back",
  },
  shell: {
    is: "is a shell: Claude is not running in it",
    state: "shell",
    counted: "without Claude",
  },
} as const;

/** The predicate that follows a terminal's name (`is a shell: …`), or null for a life that runs or is gone. */
export function paneIs(life: string): string | null {
  return life === "coming-back" || life === "shell" ? NOT_RUNNING[life].is : null;
}

/** The state column of `herdr list` for a life that is not running Claude, or null. */
export function paneStateWord(life: PaneLife): string | null {
  return life === "coming-back" || life === "shell" ? NOT_RUNNING[life].state : null;
}

/** `["1 coming back", "2 without Claude"]`: the lives that are not running Claude, counted, empty ones left out. */
export function notRunningCounts(found: Record<PaneLife, readonly unknown[]>): string[] {
  return (["coming-back", "shell"] as const).flatMap((life) =>
    found[life].length ? [`${found[life].length} ${NOT_RUNNING[life].counted}`] : [],
  );
}

/** The fix for a child Herdr is restarting: it never says `herdr stop`. */
export const WAIT_FOR_RETURN = `Herdr is bringing it back; wait, then look again: ${COMMAND} herdr list`;

/** `herdr resume` works on this machine's core only: a terminal of another core is Herdr's own there. */
export function resumeFix(address: string): string {
  return address.includes("/")
    ? `Herdr on that machine brings its own terminals back; look at it with: hc attach ${address}`
    : `bring its conversation back: ${COMMAND} herdr resume ${address}`;
}

/** What a terminal that is live but not running Claude says, with its fix; null for any other life. */
export function paneNotRunning(
  life: PaneLife,
  address: string,
): { why: string; fix: string } | null {
  const is = paneIs(life);
  if (is === null) return null;
  return {
    why: `${address} ${is}.`,
    fix: life === "coming-back" ? WAIT_FOR_RETURN : resumeFix(address),
  };
}
