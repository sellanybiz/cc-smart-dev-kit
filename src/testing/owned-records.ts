/**
 * `owned.json` records written by hand. A take-over is a record shape the reader still knows
 * (`taken`, `was`, `wasSha256`) and no writer makes any more, so a test that needs one writes it
 * here, in the shape an older setup left.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashOf, type OwnedRecord } from "../setup/managed-json";

/** Writes `owned.json`, replacing it: each file's records, as an older setup left them. */
export function writeOwnedRecords(stateDir: string, owned: Record<string, OwnedRecord[]>): void {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "owned.json"), `${JSON.stringify(owned, null, 2)}\n`);
}

/** A key the person set by hand, which a take-over recorded as setup's, holding `own` still. */
export function takenOverRecord(path: string[], own: unknown): OwnedRecord {
  return { path, taken: true, value: own, was: own };
}

/** The same for a secret: its value is never kept, so only the hash of the person's key is. */
export function takenSecretRecord(path: string[], own: string): OwnedRecord {
  return { path, sha256: hashOf(own), taken: true, wasSha256: hashOf(own) };
}
