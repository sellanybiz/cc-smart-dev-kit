/** What Windows Terminal does when it starts: whether it reopens its last tabs by itself. */
import { join } from "node:path";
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
