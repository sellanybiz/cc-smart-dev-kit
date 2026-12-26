/**
 * Waits in a test for what another process or a timer does: polls `check` until it holds, and
 * throws when `timeoutMs` pass first, so a wait that fails can never go unseen.
 */
export async function until(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() >= end) throw new Error(`still not true after ${timeoutMs} ms: ${check}`);
    await Bun.sleep(20);
  }
}
