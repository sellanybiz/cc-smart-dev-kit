import { type ResumeRecord, updateResumeRecord } from "../herdr/resume";

/**
 * Puts a resume record on disk as it is, through the record's own lock: how a test sets up a
 * terminal the hook has already reported for. Product code changes a record only through
 * `updateResumeRecord`, which decides from what it finds.
 */
export async function writeResumeRecord(stateDir: string, record: ResumeRecord): Promise<void> {
  await updateResumeRecord(stateDir, record.socket, record.address, () => ({ record }));
}
