/**
 * `owned.json` records written by hand. A take-over is a record shape the reader still knows
 * (`taken`, `was`, `wasSha256`) and no writer makes any more, so a test that needs one writes it
 * here, in the shape an older setup left.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashOf, type OwnedRecord } from "../setup/managed-json";

/**
 * Writes `owned.json`, replacing it: each file's records, as an older setup left them. An
 * entry of the oldest form is only a path, so an entry is not always an `OwnedRecord`.
 */
export function writeOwnedRecords(stateDir: string, owned: Record<string, unknown[]>): void {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "owned.json"), `${JSON.stringify(owned, null, 2)}\n`);
}

/**
 * A key the person set by hand (`own`), which a take-over recorded as setup's. `kit` is the value
 * setup wrote over it since; by default the key still holds `own`.
 */
export function takenOverRecord(path: string[], own: unknown, kit: unknown = own): OwnedRecord {
  return { path, taken: true, value: kit, was: own };
}

/**
 * The same for a secret: its value is never kept, so only the hashes are, of the person's key
 * (`own`) and of the key setup wrote since (`kit`, by default the person's own).
 */
export function takenSecretRecord(path: string[], own: string, kit: string = own): OwnedRecord {
  return { path, sha256: hashOf(kit), taken: true, wasSha256: hashOf(own) };
}
