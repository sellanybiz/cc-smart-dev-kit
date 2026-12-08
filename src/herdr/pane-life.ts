/**
 * The state of a child's pane, read from what hc says of its terminal: the one reader every herdr
 * verb, `doctor` and `sessions --open` share. It has its own small module so that the sessions
 * code, which the portal bundle carries, does not pull in the plan code.
 */
import { basename } from "node:path";
import { COMMAND } from "../build-info/names";
import type { Terminal } from "./hc";
import { CLAUDE_CODE_APP } from "./labels";

/** Whether hc shows a terminal running Claude Code: its app, or the program in the foreground. */
export function isLiveClaude(t: Terminal | null | undefined): t is Terminal {
  return t != null && runsClaude(t);
}
function runsClaude(t: Terminal): boolean {
  return (
    t.state === "live" &&
    (t.status?.app === CLAUDE_CODE_APP ||
      t.foreground?.name === "claude" ||
      basename(t.foreground?.argv?.[0] ?? "") === "claude")
  );
}

/**
 * Where a child's terminal stands, the one reader every verb shares: `claude` (live and running
 * Claude, or a launch on its way to it), `coming-back` (kept and live with no process: Herdr is
 * restarting it after a restart), `shell` (kept and live, but Claude is not what runs: Herdr
 * brought the pane back without it), `gone` (finished, or not listed).
 */
export type PaneLife = "claude" | "coming-back" | "shell" | "gone";
export function paneLife(terminal: Terminal | null | undefined): PaneLife {
  if (terminal == null || terminal.state !== "live") return "gone";
  if (runsClaude(terminal)) return "claude";
  // A live pane Herdr does not keep is a launch that has not reached Claude yet.
  if (terminal.keep !== true) return "claude";
  return terminal.pid == null ? "coming-back" : "shell";
}

/** The fix for a child Herdr is restarting: it never says `herdr stop`. */
export const WAIT_FOR_RETURN = `Herdr is bringing it back; wait, then look again: ${COMMAND} herdr list`;

/** What a terminal that is live but not running Claude says, with its fix; null for any other life. */
export function paneNotRunning(
  life: PaneLife,
  address: string,
): { why: string; fix: string } | null {
  if (life === "coming-back")
    return { why: `${address} is coming back after a restart.`, fix: WAIT_FOR_RETURN };
  if (life === "shell")
    return {
      why: `${address} is a shell: Claude is not running in it.`,
      fix: `bring its conversation back: ${COMMAND} herdr resume ${address}`,
    };
  return null;
}
