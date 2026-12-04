import { existsSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import { dirname } from "node:path";
import { isStrictlyInside } from "../path-compare";
import { removeAllOwnedEntries } from "./managed-entries";
import { readOwnedFolders, removeManagedFolder } from "./managed-folder";
import { removeAllManagedHooks } from "./managed-hook";
import {
  applyManagedJson,
  createdObjects,
  formatKeyPath,
  type KeyPath,
  ownedKeys,
  samePath,
} from "./managed-json";
import { removeManagedLines } from "./managed-line";
import { removeManagedMarkdown } from "./managed-markdown";
import {
  ABSENT_SUFFIX,
  type ChangedEntry,
  forgetChange,
  listBackups,
  readChanged,
  realTarget,
  removeManagedFile,
  writeManagedFile,
} from "./write";

export interface RestoreResult {
  file: string;
  /**
   * - `restored`: a file cc-smart-dev-kit owns whole is back as it was before cc-smart-dev-kit.
   * - `removed`: cc-smart-dev-kit had created the file; it is gone again.
   * - `cleaned`: cc-smart-dev-kit's keys or block are out; everything else stayed.
   * - `unchanged`: nothing of cc-smart-dev-kit was left in it.
   * - `no-backup`: the backup from before cc-smart-dev-kit is missing; the file was left alone.
   */
  action: "restored" | "removed" | "cleaned" | "unchanged" | "no-backup";
  /** What was taken out: key paths, or "the cc-smart-dev-kit block". */
  details: string[];
  /** The backup of the file's state just before this restore changed it. */
  savedAs?: string;
  /** Keys this restore **wrote again** instead of removing them (`RestoreOptions.writeInstead`). */
  written?: { path: string; value: unknown }[];
  /**
   * Keys that got the value they held before a take-over back (`applyManagedJson`'s `was`): the
   * person's own value, not one of ours, so the file keeps nothing of ours and is forgotten. Key
   * paths only — a value is never printed here, the caller knows which ones are secrets.
   */
  putBack?: string[];
}

export interface RestoreOptions {
  /** Files (real paths) left as they are and still tracked: the router's, in stage 1. */
  except?: string[];
  /** Restore just these files (real paths); the rest stays as it is and still tracked. */
  only?: string[];
  /** A key to write again, with this value, instead of removing it (stage 1, GP5). */
  writeInstead?: (file: string, path: KeyPath) => undefined | WrittenInstead;
}

/** `RestoreOptions.writeInstead`: the value a key must hold instead of being removed. */
export interface WrittenInstead {
  value: unknown;
}

/** A restored file's keys, split by what the managed write did to each one. */
function writeEach(
  file: string,
  keys: readonly KeyPath[],
  options: RestoreOptions,
): { remove: KeyPath[]; write: (readonly [KeyPath, unknown])[] } {
  const remove: KeyPath[] = [];
  const write: (readonly [KeyPath, unknown])[] = [];
  for (const key of keys) {
    const instead = options.writeInstead?.(file, key);
    if (instead === undefined) remove.push(key);
    else write.push([key, instead.value]);
  }
  return { remove, write };
}

/** The baseline is an `.absent` marker: the file did not exist before cc-smart-dev-kit. */
export function createdByUs(entry: ChangedEntry): boolean {
  return entry.baseline?.endsWith(ABSENT_SUFFIX) ?? false;
}

function restoreWholeFile(file: string, entry: ChangedEntry, stateDir: string): RestoreResult {
  const baseline = listBackups(stateDir, file).find((backup) => backup.path === entry.baseline);
  if (!baseline) return { file, action: "no-backup", details: [] };
  if (baseline.absent) {
    if (!existsSync(file)) return { file, action: "unchanged", details: [] };
    return { file, action: "removed", details: [], savedAs: removeManagedFile(stateDir, file) };
  }
  const result = writeManagedFile(file, readFileSync(baseline.path, "utf8"), {
    stateDir,
    kind: "whole-file",
    mode: baseline.mode,
  });
  if (result.outcome === "unchanged") return { file, action: "unchanged", details: [] };
  return {
    file,
    action: "restored",
    details: [],
    ...(result.backup && { savedAs: result.backup }),
  };
}

/** True when nothing but an empty object or empty text is left. */
export function isEmptyFile(file: string): boolean {
  if (!existsSync(file)) return false;
  const text = readFileSync(file, "utf8").trim();
  return text === "" || text === "{}";
}

function restorePartly(
  file: string,
  entry: ChangedEntry,
  stateDir: string,
  options: RestoreOptions,
): RestoreResult {
  const details: string[] = [];
  const written: { path: string; value: unknown }[] = [];
  const putBack: string[] = [];
  let savedAs: string | null = null;

  if (entry.kinds.includes("json-keys")) {
    const keys = ownedKeys(stateDir, file);
    if (keys.length > 0) {
      // `createdObject`: an object cc-smart-dev-kit created and this removal emptied (the `env`
      // its own keys made, say) goes with its last key; one the person had stays.
      const { remove, write } = writeEach(file, keys, options);
      const result = applyManagedJson({
        file,
        stateDir,
        ...(write.length > 0 && { set: write }),
        remove,
        createdObject: createdObjects(stateDir, file),
      });
      // A key set again is not "taken out": it is named on its own (`written`). Only a key of the
      // `writeInstead` list is one — a change with a value that is not on it is the person's
      // own taken-over value coming back (`putBack`), which leaves nothing of ours in the file.
      for (const change of result.changes) {
        const path = formatKeyPath(change.path);
        if (change.after === undefined) details.push(path);
        else if (write.some(([key]) => samePath(key, change.path)))
          written.push({ path, value: change.after });
        else putBack.push(path);
      }
      savedAs ??= result.backup;
    }
  }
  if (entry.kinds.includes("json-entries")) {
    const result = removeAllOwnedEntries(stateDir, file);
    details.push(...result.removed.map((removed) => `the entry ${JSON.stringify(removed)}`));
    savedAs ??= result.backup;
  }
  if (entry.kinds.includes("markdown-block")) {
    const result = removeManagedMarkdown({ file, stateDir });
    if (result.outcome !== "unchanged") details.push("the cc-smart-dev-kit block");
    savedAs ??= result.backup;
  }
  if (entry.kinds.includes("file-line")) {
    // Only the exact lines cc-smart-dev-kit added: a line the person changed or removed since
    // stays, and a file whose lines are all gone reports nothing.
    const result = removeManagedLines({ file, lines: entry.lines ?? [], stateDir });
    for (const line of result.removed) details.push(`the line ${JSON.stringify(line)}`);
    savedAs ??= result.backup;
  }

  // cc-smart-dev-kit created the file, and only an empty shell of ours is left: remove it.
  if (createdByUs(entry) && isEmptyFile(file)) {
    const backup = removeManagedFile(stateDir, file);
    return { file, action: "removed", details, savedAs: savedAs ?? backup };
  }
  if (details.length === 0 && written.length === 0 && putBack.length === 0) {
    return { file, action: "unchanged", details };
  }
  return {
    file,
    action: "cleaned",
    details,
    ...(written.length > 0 && { written }),
    ...(putBack.length > 0 && { putBack }),
    ...(savedAs && { savedAs }),
  };
}

/**
 * Removes everything cc-smart-dev-kit added, and keeps everything else:
 * - JSON files: the keys cc-smart-dev-kit owns are removed while they still hold the value
 *   cc-smart-dev-kit wrote (they did not exist before, or held a program's own default, because
 *   cc-smart-dev-kit never overwrites a key someone chose). A key the person changed since stays,
 *   and so do keys others added. The list entries cc-smart-dev-kit owns are taken out; other
 *   entries stay.
 * - Markdown files: the cc-smart-dev-kit block is removed; the text around it stays.
 * - Files cc-smart-dev-kit owns whole (the launcher): back to the state before cc-smart-dev-kit's first
 *   change, or removed when cc-smart-dev-kit created them.
 * - Folders cc-smart-dev-kit owns whole (the portal's export): removed. They are build output,
 *   so there is no backup; the next start writes them again.
 * Each change makes a backup first. Afterwards the file is no longer tracked, so a second
 * restore changes nothing.
 *
 * `except`: files (their real paths, as `changed.json` records them) left as they are and
 * still tracked, for a later restore. `restore` uses it for the router's copy and unit
 * while running sessions still use the router.
 *
 * `only`: restore just these files (real paths); every other file stays as it is and
 * still tracked. `setup --no-instructions` uses it for the instructions and their block.
 *
 * `writeInstead`: a key that must be **written again**, with this value, instead of being
 * removed — for a program that reads the file while it runs: a **changed** value reaches it
 * whatever the files below it in the chain hold, while a removed key reaches it only when a file
 * below still sets the key, and otherwise never (`docs/claude-code-contract.md` § The gateway,
 * P7). `restore`'s stage 1 uses it for the gateway's address, so running sessions stop using
 * the router before the router is stopped (GP5), whichever file the key would fall to. The keys
 * it writes are reported in `RestoreResult.written`.
 *
 * A removed file leaves no empty folder behind inside the state folder (the instructions'
 * folders); a folder outside it is never touched.
 */
export function restore(stateDir: string, options: RestoreOptions = {}): RestoreResult[] {
  const except = new Set(options.except ?? []);
  const only = options.only === undefined ? null : new Set(options.only);
  // The managed hook entries have their own record (`owned-hooks.json`), never a
  // changed.json kind, so an older running cc-smart-dev-kit never meets a kind it refuses
  // (`managed-hook.ts`). Their details join the same file's line as the keys below.
  const hooks = new Map(
    removeAllManagedHooks(stateDir, { except, only }).map((result) => [result.file, result]),
  );
  const entries = Object.entries(readChanged(stateDir)).filter(
    ([file]) => !except.has(file) && (only === null || only.has(file)),
  );
  const results = entries.map(([file, entry]) => {
    const result = entry.kinds.includes("whole-file")
      ? restoreWholeFile(file, entry, stateDir)
      : restorePartly(file, entry, stateDir, options);
    const hook = hooks.get(file);
    if (hook !== undefined) {
      hooks.delete(file);
      for (const where of hook.removed) result.details.push(`the hook entry in ${where}`);
      if (hook.backup !== null) result.savedAs ??= hook.backup;
      if (result.action === "unchanged" && hook.removed.length > 0) result.action = "cleaned";
    }
    // A file whose key was **written again** (`writeInstead`) still holds one of ours: it stays
    // tracked, so the run that takes that key back finds it (a restore's stage 2). Every other
    // file is forgotten here, so a second restore changes nothing in it.
    const holdsWritten = (result.written ?? []).length > 0;
    if (result.action !== "no-backup" && !holdsWritten) forgetChange(stateDir, file);
    if (result.action === "removed") removeEmptyFolders(file, stateDir);
    return result;
  });
  // A folder cc-smart-dev-kit owns whole (the portal's export): removed, never backed up —
  // it is build output, and the next start writes it again (`managed-folder.ts`).
  for (const folder of readOwnedFolders(stateDir)) {
    if (except.has(folder) || (only !== null && !only.has(folder))) continue;
    if (removeManagedFolder(folder, stateDir))
      results.push({ file: folder, action: "removed", details: [] });
  }
  // A file whose only managed change was the hook entry: its own line.
  for (const [file, hook] of hooks) {
    results.push({
      file,
      action: hook.removed.length > 0 ? "cleaned" : "unchanged",
      details: hook.removed.map((where) => `the hook entry in ${where}`),
      ...(hook.backup !== null && { savedAs: hook.backup }),
    });
  }
  return results;
}

/**
 * Removes the folders above `file` that are empty now, up to (not including) the state
 * folder. A folder outside the state folder, or one with anything in it, stays.
 */
function removeEmptyFolders(file: string, stateDir: string): void {
  const root = realTarget(stateDir);
  let dir = dirname(file);
  // `isStrictlyInside`, not a `${root}/` prefix: on Windows the paths have `\` (ST-6).
  while (isStrictlyInside(dir, root) && existsSync(dir) && readdirSync(dir).length === 0) {
    rmdirSync(dir);
    dir = dirname(dir);
  }
}
