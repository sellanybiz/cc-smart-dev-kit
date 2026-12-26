/**
 * The windows the sign-in run opens: what Windows Terminal does when it starts, and how a program
 * gets a console window of its own.
 */
import { join } from "node:path";
import { windowsStart } from "../hooks/detached";
import { withoutBom } from "../setup/user-json";
import { readCurrent } from "../setup/write";

/** Where Windows Terminal keeps its settings, under `%LOCALAPPDATA%`: the Store's two, then not. */
const TERMINAL_SETTINGS = [
  ["Packages", "Microsoft.WindowsTerminal_8wekyb3d8bbwe", "LocalState"],
  ["Packages", "Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe", "LocalState"],
  ["Microsoft", "Windows Terminal"],
];

/**
 * Whether Windows Terminal brings its last tabs back when it starts. A tab that ran
 * `claude --resume` then runs it again, so a tab for that session would be a second copy. Every
 * value of `firstWindowPreference` that restores starts with `persisted`.
 */
export function restoresTabs(env: Record<string, string | undefined>): boolean {
  const local = env.LOCALAPPDATA;
  if (!local) return false;
  return TERMINAL_SETTINGS.some((folder) => {
    try {
      const text = readCurrent(join(local, ...folder, "settings.json"));
      if (text === null) return false;
      // The file may hold comments.
      const settings = Bun.JSONC.parse(withoutBom(text)) as { firstWindowPreference?: unknown };
      const first = settings?.firstWindowPreference;
      return typeof first === "string" && first.startsWith("persisted");
    } catch {
      return false; // Windows Terminal cannot read it either, and starts with its defaults
    }
  });
}

/**
 * Starts `argv` in a console window of its own; why it could not, or null. `windowsStart`'s line
 * without `/b`: with it, and no console to share, the program died as it started.
 */
export function startInOwnWindow(
  argv: string[],
  options: { cwd: string; env: Record<string, string> },
  spawn: typeof Bun.spawnSync = Bun.spawnSync,
): string | null {
  const start = windowsStart(argv);
  if (!start.ok) return `cmd.exe cannot carry "${start.argument}": ${start.reason}`;
  const line = start.argv.map((one) => one.replace('start "" /b ', 'start "" '));
  try {
    const { exitCode } = spawn(line, {
      ...options,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      // No window for this `cmd`; `start` gives the program its own.
      windowsHide: true,
      // The line is quoted for cmd.exe already.
      windowsVerbatimArguments: true,
    });
    return exitCode === 0 ? null : `cmd /c start failed (exit ${String(exitCode)})`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
