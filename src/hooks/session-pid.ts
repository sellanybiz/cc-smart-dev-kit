/**
 * The Claude session's process: Claude Code sets `CLAUDE_PID` for its hooks; else the hook's
 * parent (`ppid`). Null when that is no process a session can be (not an integer, or 1 or less).
 * The self-update hook and `herdr-resume` both ask it.
 */
export function sessionPid(env: Record<string, string | undefined>, ppid: number): number | null {
  const pid = Number(env.CLAUDE_PID ?? ppid);
  return Number.isInteger(pid) && pid > 1 ? pid : null;
}
