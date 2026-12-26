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
 *   - The file stops being tracked in `changed.json` once nothing of the kit's is left in it, and
 *     the choices file goes. A file the kit created, and that is empty then, is removed too
 *     (backup first), as `restore` removes it; one the person or claude-mem made stays.
 *   - Keys that are not `CLAUDE_MEM_…` stay, and so does everything else in the file; a file that
 *     still holds one stays tracked, so `restore` reaches it. A file that is gone loses its claims
 *     and is not made again. A file that cannot be read is left whole, with one `!` line, and
 *     `doctor` keeps its ✗ line. A file that fails to write is one `!` line too: the others and
 *     the choices file are still handled, and the result is `incomplete`.
 *   - claude-mem itself is never installed, changed or removed: it is the person's plugin.
 *
 * `restore` calls the same function before its own pass (`src/cli/restore.ts`). No lock of its
 * own: a second `withLock` on one state folder waits and gives up. Setup and restore hold their
 * lock when they write; setup's read-only pass calls it outside the lock, with `dryRun`, and
 * writes nothing.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { COMMAND, PLUGIN } from "../build-info";
import type { Check } from "../cli/check";
import { type CliPaths, tildify, tildifyFolder } from "../cli/paths";
import { messageOf } from "../error-message";
import { maskedLine } from "../gateway/plain-text";
import {
  applyManagedJson,
  createdObjects,
  deleteKey,
  formatKeyPath,
  getKey,
  hashOf,
  type JsonChange,
  type JsonObject,
  type KeyPath,
  type OwnedRecord,
  ownedFile,
  ownedFiles,
  ownedRecords,
  ownership,
  readJsonObject,
  samePath,
  setKey,
} from "../setup/managed-json";
import { createdByUs, isEmptyFile } from "../setup/restore";
import {
  backupDir,
  forgetChange,
  listBackups,
  readChanged,
  realTarget,
  removeManagedFile,
} from "../setup/write";

/** The release that dropped claude-mem: the one home of that number in what setup and doctor say. */
export const CLAUDE_MEM_RETIRED_IN = "7.0.0";

/** The start of every key name claude-mem keeps its settings under. */
const KEY_PREFIX = "CLAUDE_MEM_";

/** The portal card's own record of the person's choices, in the state folder. */
const CHOICES_FILE = "claude-mem-choices.json";

/** The keys that hold an API key, and the pool of OpenRouter keys: never printed. */
const API_KEY = "CLAUDE_MEM_OPENAI_COMPAT_API_KEY";
const OPENROUTER_API_KEY = "CLAUDE_MEM_OPENROUTER_API_KEY";
const OPENROUTER_API_KEY_POOL = "CLAUDE_MEM_OPENROUTER_API_KEYS";

/** The longest a failure's cause is shown: an error text from outside, cut to one line. */
const FAILURE_CHARS = 300;

/** The address each provider's key was written for. */
const BASE_URL = "CLAUDE_MEM_OPENAI_COMPAT_BASE_URL";
const OPENROUTER_BASE_URL = "CLAUDE_MEM_OPENROUTER_BASE_URL";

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
  return { files, choicesFile: choicesFileOf(paths) };
}

/** The choices file when it exists: it needs no `owned.json`, so an unreadable one hides nothing of it. */
function choicesFileOf(paths: Pick<CliPaths, "stateDir">): string | null {
  const choicesFile = join(paths.stateDir, CHOICES_FILE);
  return existsSync(choicesFile) ? choicesFile : null;
}

/**
 * The words of an error, safe to print: the path it names as `~`, anything like a key masked
 * (the reason of a parse error may quote a piece of the file), and cut to one line.
 */
function failureText(error: unknown, file: string, home: string): string {
  return maskedLine(messageOf(error).replaceAll(file, tildify(file, home)), [], FAILURE_CHARS);
}

/**
 * The file's object and text, or null when it cannot be read as a JSON object. The reason is
 * left out on purpose: a parse error may quote a piece of a key.
 */
function readSettingsFile(file: string): ReturnType<typeof readJsonObject> | null {
  try {
    return readJsonObject(file);
  } catch {
    return null;
  }
}

/** What to do about an `owned.json` that cannot be read: the one text of `doctor` and the take-back. */
function repairOwnedFile(paths: Pick<CliPaths, "stateDir" | "home">): string {
  return `repair ${tildify(ownedFile(paths.stateDir), paths.home)} by hand (it lists the keys ${PLUGIN} owns; ${COMMAND} restore needs it)`;
}

/** What setup does with the leftovers, in setup's own words. */
export interface ClaudeMemTakeBack {
  /** Setup's lines, each with its mark as `src/mcp/retired.ts` writes them (`-`, `~`, `!`). */
  changes: string[];
  /** Information lines: what stays, what a person who keeps claude-mem gets, the backup's path. */
  info: string[];
  /** A claude-mem file changed (a dry run: would). */
  changed: boolean;
  /** Something was left: a file or `owned.json` could not be read, or a write failed. Its `!` line is in `changes`. */
  incomplete: boolean;
}

/**
 * The one sentence setup and restore print when `incomplete` is true, after the `!` lines that
 * name what failed. It names no rerun step: each command says its own. A dry run takes nothing
 * back, so it says what a real run would not do.
 */
export function incompleteTakeBack(dryRun: boolean): string {
  return `what an older ${PLUGIN} left in claude-mem's settings ${dryRun ? "would not all be taken back" : "was not all taken back"}`;
}

/** What setup adds to its restart sentence when a claude-mem file changed. */
export const CLAUDE_MEM_RESTART_NOTE =
  "claude-mem's start hook reads its new settings then too, and its worker reads them when it starts.";

/** True for a claude-mem key whose value must never be printed. */
function isSecretPath(path: KeyPath): boolean {
  const key = path.at(-1);
  return key === API_KEY || key === OPENROUTER_API_KEY || key === OPENROUTER_API_KEY_POOL;
}

/** The address a provider's key belongs to: the compat five's and the OpenRouter three's. */
function pairedAddress(keyName: string): string {
  return keyName === OPENROUTER_API_KEY ? OPENROUTER_BASE_URL : BASE_URL;
}

/**
 * The newest backup of the file whose copy of `path` still holds the value the take-over
 * recorded: the copy made just before setup replaced the key. Null when no backup proves it (the
 * copy's value must hash to `wasSha256`, so it is exactly what the person had). The value comes
 * with the path because a give-back writes it; it is never printed.
 */
function backupHoldingTakenKey(
  stateDir: string,
  file: string,
  path: KeyPath,
  wasSha256: string,
): null | { backup: string; value: unknown } {
  const backups = listBackups(stateDir, file);
  // Newest first: the copy from just before the replacement is the last one that still holds it.
  for (let index = backups.length - 1; index >= 0; index -= 1) {
    const backup = backups[index];
    if (backup === undefined || backup.absent) continue;
    try {
      const { data } = readJsonObject(backup.path);
      const current = getKey(data, path);
      if (current.found && hashOf(current.value) === wasSha256) {
        return { backup: backup.path, value: current.value };
      }
    } catch {
      // A backup that cannot be read proves nothing: go on to the next one.
    }
  }
  return null;
}

/**
 * Does the key setup wrote still belong to the address this take-back leaves in the file? A key
 * was written for an address, and a take-back that sets the address back to the person's own, or
 * takes it away with setup's other keys, would pair the key with a host it was never made for.
 *
 * It answers from the records and the file only. Yes when setup never wrote the address, and when
 * the address already holds the value it will get back (setup never changed it). No when setup
 * changed it and this puts it back, and also when setup changed it and the person set it back to
 * the value they had by hand: the key was written for the address setup set, not for that one. An
 * address the person set to some third value is theirs, and the key beside it is left.
 */
function keyKeepsItsAddress(records: OwnedRecord[], data: JsonObject, keyPath: KeyPath): boolean {
  const addressPath = [...keyPath.slice(0, -1), pairedAddress(keyPath.at(-1) ?? "")];
  const held = records.find((record) => samePath(record.path, addressPath));
  if (held === undefined) return true;
  const current = getKey(data, addressPath);
  if (ownership(records, addressPath, current) === "ours") {
    return held.was !== undefined && Bun.deepEquals(current.value, held.was, true);
  }
  // Changed by the person since setup wrote it (an "ours" record holds what the file holds, so a
  // changed one is never the value setup left): back to what they had, it is not the address the
  // key was written for.
  return !(
    current.found &&
    held.was !== undefined &&
    Bun.deepEquals(current.value, held.was, true)
  );
}

/** What the take-back does with one taken-over secret, from what it holds now. */
type SecretPlan =
  /** Not in the file any more: the person's own removal; only the claim goes. */
  | { kind: "gone" }
  /** Still the key the person set: the claim goes, the key stays. */
  | { kind: "still-yours" }
  /** Another key than both the person's and setup's: theirs; only the claim goes. */
  | { kind: "changed" }
  /** Setup replaced it, for the address that stays: the key stays, and the line names the backup. */
  | { kind: "kit-kept"; backup: null | string }
  /** Setup replaced it for an address that goes back: the person's own key comes back. */
  | { kind: "give-back"; backup: string; value: unknown }
  /** Same, and no backup holds their key: setup's key goes, so no key is left at a wrong address. */
  | { kind: "withdraw" };

function planSecret(
  stateDir: string,
  file: string,
  records: OwnedRecord[],
  data: JsonObject,
  record: OwnedRecord,
  wasSha256: string,
): SecretPlan {
  const current = getKey(data, record.path);
  if (!current.found) return { kind: "gone" };
  const hash = hashOf(current.value);
  if (hash === wasSha256) return { kind: "still-yours" };
  if (record.sha256 === undefined || hash !== record.sha256) return { kind: "changed" };
  const earlier = backupHoldingTakenKey(stateDir, file, record.path, wasSha256);
  if (keyKeepsItsAddress(records, data, record.path)) {
    return { kind: "kit-kept", backup: earlier?.backup ?? null };
  }
  return earlier === null
    ? { kind: "withdraw" }
    : { kind: "give-back", backup: earlier.backup, value: earlier.value };
}

/** One record and what the take-back does with it. */
type Entry =
  /** A key setup wrote: it is removed. */
  | { kind: "own"; record: OwnedRecord }
  /** A plain value a take-over recorded: it comes back. */
  | { kind: "plain"; record: OwnedRecord; was: unknown }
  /** A taken-over secret, whose value was never kept: its plan decides. */
  | { kind: "secret"; record: OwnedRecord; plan: SecretPlan };

function entryOf(
  stateDir: string,
  file: string,
  records: OwnedRecord[],
  data: JsonObject,
  record: OwnedRecord,
): Entry {
  if (record.was !== undefined) return { kind: "plain", record, was: record.was };
  if (record.taken === true && record.wasSha256 !== undefined) {
    return {
      kind: "secret",
      plan: planSecret(stateDir, file, records, data, record, record.wasSha256),
      record,
    };
  }
  return { kind: "own", record };
}

/** What one record's key says, and where setup prints it: a change line, or an information line. */
interface Said {
  change?: string;
  info?: string;
}

/** What the take-back says about one key, from its plan and what the writer really did. Never a value. */
function say(
  entry: Entry,
  where: {
    /** Where the copy of the file with this key is, or, in a dry run, where a real run keeps it. */
    copy: string;
    home: string;
    key: string;
    now: { found: boolean; value: unknown };
    /** The writer's reason for leaving this key as it is, when it gave one. */
    skipped: string | undefined;
    short: string;
    written: boolean;
  },
): Said {
  const { copy, home, key, now, short, skipped, written } = where;
  if (entry.kind === "secret") {
    const { plan } = entry;
    // The writer starts again when another program wrote the file meanwhile, and a key that moved
    // then is the person's, left as it is: a put-back or a removal is said only when it happened.
    if ((plan.kind === "give-back" || plan.kind === "withdraw") && !written) {
      return {
        change: `~ ${short}: ${key}: changed while ${COMMAND} ran; left as it is, and yours.`,
      };
    }
    switch (plan.kind) {
      case "gone":
        return {
          change: `! ${short}: ${key}: not in the file any more; the take-over's claim on it is dropped.`,
        };
      case "still-yours":
        return { change: `~ ${short}: ${key}: yours again (still the key you set)` };
      case "changed":
        return { change: `~ ${short}: ${key}: changed since the take-over; yours again.` };
      case "kit-kept":
        return {
          change:
            plan.backup === null
              ? `! ${short}: ${key}: ${PLUGIN} replaced it after the take-over, so the key you set before is not in the file any more; earlier copies are in the backups folder.`
              : `! ${short}: ${key}: ${PLUGIN} replaced it after the take-over; the key you set before is in the backup at ${tildify(plan.backup, home)}.`,
        };
      case "give-back":
        return {
          change: `~ ${short}: ${key}: yours again (the key you set before, put back from the backup at ${tildify(plan.backup, home)})`,
        };
      case "withdraw":
        return {
          change: `! ${short}: ${key}: removed: ${PLUGIN} wrote it for another address than yours, and no backup is known to hold the key you set before (earlier copies, if any, are in the backups folder).`,
        };
    }
  }
  if (written) {
    if (entry.kind === "plain") {
      return { change: `~ ${short}: ${key}: put back as it was before ${PLUGIN} took it over` };
    }
    return {
      change: isSecretPath(entry.record.path)
        ? `- ${short}: ${key}: removed (a key ${PLUGIN} wrote; ${copy})`
        : `- ${short}: ${key}: removed (${PLUGIN} set it)`,
    };
  }
  // Not written: gone from the file, already what the person had, or theirs since.
  const mine = entry.kind === "plain" && Bun.deepEquals(now.value, entry.was, true);
  if (!now.found || mine || skipped === undefined) return {};
  return { info: `  ${short}: ${key}: ${skipped}` };
}

/** What a person who keeps claude-mem gets once its settings are back, and the way out. */
const KEEPER_NOTE =
  "  If you keep claude-mem, its to-do list and memory-use block come back at session start, and its summaries run on its own default, on your Claude login. " +
  'To avoid that, uninstall claude-mem, or set CLAUDE_MEM_WORK_STATE_ENABLED and CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED to "false" by hand in its settings.';

/** A take-back that did nothing, to add each file's to. */
const nothingTakenBack = (): ClaudeMemTakeBack => ({
  changes: [],
  info: [],
  changed: false,
  incomplete: false,
});

/**
 * Takes one file's leftovers back with one `applyManagedJson` call: one backup, one write. The
 * three lists never share a key (every pass reads one snapshot of the records): a plain take-over
 * is released with its value, a taken-over secret by its plan, a secret with no home withdrawn,
 * and every other record removed. Never throws: a failure is one `!` line and `incomplete`, and
 * what was already said about the file stays in the result.
 */
function takeBackFile(
  paths: Pick<CliPaths, "stateDir" | "home">,
  file: string,
  records: OwnedRecord[],
  options: { dryRun: boolean; onBeforeWrite?: () => void },
): ClaudeMemTakeBack {
  const out = nothingTakenBack();
  try {
    const leftEmpty = takeBackRecords(paths, file, records, options, out);
    if (!out.incomplete) settleFile(paths, file, leftEmpty, options.dryRun, out);
  } catch (error) {
    // A file that stopped reading as JSON meanwhile: its parse error may quote a piece of it.
    out.changes.push(
      readSettingsFile(file) === null
        ? unreadableLine(tildify(file, paths.home))
        : `! ${tildify(file, paths.home)}: could not be taken back (${failureText(error, file, paths.home)})`,
    );
    out.incomplete = true;
  }
  return out;
}

/** The `!` line for a claude-mem file that cannot be read; the reason is left out on purpose. */
function unreadableLine(short: string): string {
  return `! ${short}: cannot be read (it is not valid JSON, not an object, or not readable), so what an older ${PLUGIN} left in it stays. Repair or delete it.`;
}

/** What the file would hold after `changes`, as a plain object: does it hold no key at all? */
function emptiedBy(data: JsonObject, changes: readonly JsonChange[]): boolean {
  const after = structuredClone(data);
  for (const change of changes) {
    if (change.after === undefined) deleteKey(after, change.path);
    else setKey(after, change.path, change.after);
  }
  return Object.keys(after).length === 0;
}

/**
 * Takes one file's records back. Returns whether the file is an empty shell afterwards (a dry
 * run: would be), which `settleFile` needs; false for a file that is gone or cannot be read.
 */
function takeBackRecords(
  paths: Pick<CliPaths, "stateDir" | "home">,
  file: string,
  records: OwnedRecord[],
  options: { dryRun: boolean; onBeforeWrite?: () => void },
  out: ClaudeMemTakeBack,
): boolean {
  const short = tildify(file, paths.home);
  const read = readSettingsFile(file);
  if (read === null) {
    out.changes.push(unreadableLine(short));
    out.incomplete = true;
    return false;
  }
  const entries = records.map((record) =>
    entryOf(paths.stateDir, file, records, read.data, record),
  );
  const release: (readonly [KeyPath, unknown])[] = [];
  const withdraw: KeyPath[] = [];
  const remove: KeyPath[] = [];
  for (const entry of entries) {
    if (entry.kind === "plain") release.push([entry.record.path, entry.was]);
    else if (entry.kind === "own") remove.push(entry.record.path);
    else if (entry.plan.kind === "withdraw") withdraw.push(entry.record.path);
    else {
      release.push([
        entry.record.path,
        entry.plan.kind === "give-back" ? entry.plan.value : undefined,
      ]);
    }
  }
  const result = applyManagedJson({
    createdObject: createdObjects(paths.stateDir, file),
    dryRun: options.dryRun,
    file,
    release,
    remove,
    secret: isSecretPath,
    stateDir: paths.stateDir,
    withdraw,
    ...(options.onBeforeWrite && { onBeforeWrite: options.onBeforeWrite }),
  });
  if (read.text === null) {
    out.info.push(`  ${short}: is not there any more; ${PLUGIN}'s claims on its keys are dropped`);
    return false;
  }
  const backups = tildifyFolder(backupDir(paths.stateDir, file), paths.home);
  // A real run names the copy it made; a dry run makes none, and says where a real run keeps it.
  const copy = options.dryRun
    ? `a real run keeps a copy of the file with it in ${backups}`
    : result.backup === null
      ? `the file with it is backed up in ${backups}`
      : `the file with it is backed up at ${tildify(result.backup, paths.home)}`;
  for (const entry of entries) {
    const path = entry.record.path;
    const said = say(entry, {
      copy,
      home: paths.home,
      key: formatKeyPath(path),
      now: getKey(read.data, path),
      short,
      skipped: result.skipped.find((skip) => samePath(skip.path, path))?.reason,
      written: result.changes.some((change) => samePath(change.path, path)),
    });
    if (said.change !== undefined) out.changes.push(said.change);
    if (said.info !== undefined) out.info.push(said.info);
  }
  if (result.changes.length > 0) {
    out.changed = true;
    // A dry run makes no copy: it says where a real run keeps one.
    if (options.dryRun) {
      out.info.push(`  ${short}: a real run keeps a copy of the file as it is now in ${backups}`);
    } else if (result.backup !== null) {
      out.info.push(
        `  ${short}: a copy of the file as it was is in ${tildify(result.backup, paths.home)}`,
      );
    }
  }
  // A dry run wrote nothing, so with changes it simulates the write (which leaves `{}` for an
  // empty object); with none the file is as it is, and a real run asks the same of the file.
  return options.dryRun && result.changes.length > 0
    ? emptiedBy(read.data, result.changes)
    : isEmptyFile(file);
}

/**
 * After a complete take-back, when nothing of the kit's is left in `file` (no record in
 * `owned.json` but claude-mem's, no kind of change in `changed.json` but its keys): a file the
 * kit created, and that is an empty shell now, is removed as `restore` removes it (backup first);
 * a file that was the person's or claude-mem's stays, empty or not. Either way the file stops
 * being tracked: `restore` walks `changed.json` only, so a file that still holds a key or another
 * kind of change of the kit's has to stay there. A dry run says the same and changes nothing.
 */
function settleFile(
  paths: Pick<CliPaths, "stateDir" | "home">,
  file: string,
  leftEmpty: boolean,
  dryRun: boolean,
  out: ClaudeMemTakeBack,
): void {
  const target = realTarget(file);
  const entry = readChanged(paths.stateDir)[target];
  if (entry === undefined || entry.kinds.some((kind) => kind !== "json-keys")) return;
  if (!ownedRecords(paths.stateDir, file).every(isClaudeMemRecord)) return;
  if (createdByUs(entry) && leftEmpty) {
    if (!dryRun) removeManagedFile(paths.stateDir, file);
    out.changes.push(
      `- ${tildify(file, paths.home)}: removed (${PLUGIN} created it, and nothing is left in it)`,
    );
    out.changed = true;
  }
  if (!dryRun) forgetChange(paths.stateDir, target);
}

/**
 * Takes back what an older setup left in claude-mem's settings, and nothing else: for each file
 * `claudeMemLeftovers` names, its `CLAUDE_MEM_` records, in one write; then the file stops being
 * tracked in `changed.json` unless something of the kit's is left in it (so `restore` still reaches
 * that), and the choices file goes. A dry run reports all of it and changes nothing. Never
 * throws: a file that cannot be read stays whole, and a write that fails, an `owned.json` that
 * cannot be read and a choices file that cannot be removed are each one `!` line and `incomplete`;
 * the rest is still handled. Prints nothing and takes no lock (the caller's lock, when it writes).
 */
export function takeBackClaudeMem(
  paths: Pick<CliPaths, "stateDir" | "home">,
  options: { dryRun: boolean; onBeforeWrite?: () => void },
): ClaudeMemTakeBack {
  const total = nothingTakenBack();
  let left: ClaudeMemLeftovers;
  try {
    left = claudeMemLeftovers(paths);
  } catch (error) {
    const owned = ownedFile(paths.stateDir);
    total.changes.push(
      `! ${tildify(owned, paths.home)}: cannot be read (${failureText(error, owned, paths.home)}), so what an older ${PLUGIN} left in claude-mem's settings stays; ${repairOwnedFile(paths)}.`,
    );
    total.incomplete = true;
    left = { files: [], choicesFile: choicesFileOf(paths) };
  }
  for (const { file, records } of left.files) {
    const one = takeBackFile(paths, file, records, options);
    total.changes.push(...one.changes);
    total.info.push(...one.info);
    total.changed ||= one.changed;
    total.incomplete ||= one.incomplete;
  }
  if (left.choicesFile !== null) {
    const shown = tildify(left.choicesFile, paths.home);
    try {
      if (!options.dryRun) rmSync(left.choicesFile, { force: true });
      total.changes.push(
        `- ${shown}: removed (the choices made in claude-mem's card of the portal; ${PLUGIN} no longer has it)`,
      );
    } catch (error) {
      total.changes.push(
        `! ${shown}: could not be removed (${failureText(error, left.choicesFile, paths.home)})`,
      );
      total.incomplete = true;
    }
  }
  if (total.changed) total.info.push(KEEPER_NOTE);
  return total;
}

/**
 * `doctor`'s one line about claude-mem: a ✗ while anything an older setup left is still there (a
 * file's `CLAUDE_MEM_` keys, or the choices file), fixed by `setup`; null on a clean machine. An
 * `owned.json` that cannot be read hides what is left, so that is a ✗ too, with the repair of that
 * file as its fix (never its deletion: `restore` needs it). A claude-mem file that cannot be read
 * is named in the fix: `setup` leaves it whole, so only repairing or deleting it ends the line.
 *
 * Similar to `src/mcp/retired.ts:retiredChecks`; not shared yet: that one lists what is owed from
 * MCP registrations and Serena's files, this one from `owned.json` records, and this one's fix
 * depends on which file cannot be read (code-structure § 5).
 */
export function claudeMemLeftoverCheck(paths: Pick<CliPaths, "stateDir" | "home">): Check | null {
  let left: ClaudeMemLeftovers;
  try {
    left = claudeMemLeftovers(paths);
  } catch (error) {
    const owned = ownedFile(paths.stateDir);
    return {
      ok: false,
      text: `what an older ${PLUGIN} left in claude-mem's settings cannot be found: ${failureText(error, owned, paths.home)}`,
      fix: `${repairOwnedFile(paths)}, then run ${COMMAND} setup`,
    };
  }
  const owed = left.files.map(
    ({ file, records }) =>
      `${records.length === 1 ? "one key" : `${records.length} keys`} in ${tildify(file, paths.home)}`,
  );
  if (left.choicesFile !== null) {
    owed.push(`the choices file ${tildify(left.choicesFile, paths.home)}`);
  }
  if (owed.length === 0) return null;
  const unreadable = left.files
    .filter(({ file }) => readSettingsFile(file) === null)
    .map(({ file }) => tildify(file, paths.home));
  return {
    ok: false,
    text: `${PLUGIN} no longer manages claude-mem (${CLAUDE_MEM_RETIRED_IN}), and setup has not taken back ${owed.join(", ")} yet`,
    fix:
      unreadable.length === 0
        ? `${COMMAND} setup`
        : `repair or delete ${unreadable.join(", ")} (claude-mem's own settings, which setup cannot read), then run ${COMMAND} setup`,
  };
}
