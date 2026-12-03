/**
 * What an earlier version set up in claude-mem's settings and this one no longer does, and
 * taking it back on the next `cc-smart-dev-kit setup`. claude-mem stopped being a dependency in
 * 7.0.0 (`CLAUDE_MEM_RETIRED_IN`): it is the person's own plugin now, and nothing else in the
 * plugin knows its name. This module is the one place that does.
 *
 * WHAT AN OLDER SETUP LEFT ON A MACHINE
 *   - keys in claude-mem's settings file that setup wrote and owns (`owned.json`): the two
 *     start-block switches, and the five provider keys with their OpenRouter and fallback
 *     siblings (a route, a key and a fallback chosen from the portal). Every one is named
 *     `CLAUDE_MEM_…`. The file is whichever `owned.json` says: a moved data folder, or an old
 *     nested file whose keys sit under `env`, are covered by the same rule;
 *   - values the person had set by hand, which a "take-over" recorded as setup's (`was`, or only
 *     a hash for a key);
 *   - the choices file `<stateDir>/claude-mem-choices.json`, a copy of what the portal's card wrote.
 *
 * WHAT SETUP TAKES BACK, AND WHAT IT LEAVES
 *   - Each file: one `applyManagedJson` call, so one backup and one write, and a dry run shows
 *     what the real run does. A key setup wrote is removed. A value a take-over recorded comes
 *     back as the person had it. A taken-over key is never kept by value, so what it gets depends
 *     on what the file holds now (`SecretPlan`). A key the person changed since stays theirs; only
 *     the claim goes.
 *   - The file stops being tracked in `changed.json`, and the choices file goes.
 *   - Keys that are not `CLAUDE_MEM_…` stay, and so does everything else in the file. A file that
 *     is gone loses its claims and is not made again. A file that cannot be read is left whole,
 *     with one `!` line, and `doctor` keeps its ✗ line.
 *   - claude-mem itself is never installed, changed or removed: it is the person's plugin.
 *
 * `restore` calls the same function before its own pass (`src/cli/restore.ts`). No lock of its
 * own: every caller holds setup's, and a second `withLock` on one state folder waits and gives up.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CliPaths } from "../cli/paths";
import { ownedFiles, ownedRecords, type OwnedRecord } from "../setup/managed-json";

/** The release that dropped claude-mem: the one home of that number in what setup and doctor say. */
export const CLAUDE_MEM_RETIRED_IN = "7.0.0";

/** The start of every key name claude-mem keeps its settings under. */
const KEY_PREFIX = "CLAUDE_MEM_";

/** The portal card's own record of the person's choices, in the state folder. */
const CHOICES_FILE = "claude-mem-choices.json";

/** What an older setup left: per file (its real path) the records it owns there, and the choices file. */
export interface ClaudeMemLeftovers {
  files: { file: string; records: OwnedRecord[] }[];
  choicesFile: string | null;
}

const isClaudeMemRecord = (record: OwnedRecord): boolean =>
  record.path.at(-1)?.startsWith(KEY_PREFIX) ?? false;

/**
 * What an older setup left, read-only: every file `owned.json` holds a record for whose key name
 * starts with `CLAUDE_MEM_` (the last segment, so a nested `env` form counts), those records
 * only, and the choices file when it exists. No path comes from `cliPaths()`: a moved data
 * folder is covered because the record names the file.
 */
export function claudeMemLeftovers(paths: Pick<CliPaths, "stateDir">): ClaudeMemLeftovers {
  const files: ClaudeMemLeftovers["files"] = [];
  for (const file of ownedFiles(paths.stateDir)) {
    const records = ownedRecords(paths.stateDir, file).filter(isClaudeMemRecord);
    if (records.length > 0) files.push({ file, records });
  }
  const choicesFile = join(paths.stateDir, CHOICES_FILE);
  return { files, choicesFile: existsSync(choicesFile) ? choicesFile : null };
}
