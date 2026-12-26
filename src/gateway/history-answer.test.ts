import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { createHistoryWriter, type HistoryRow } from "./history";
import { lastAnswer, lastAnswers } from "./history-read";

const NOW = Date.now();
function file(): string {
  return join(tempDir("answer-history"), "history.db");
}
function row(overrides: Partial<HistoryRow> = {}): HistoryRow {
  return {
    at: NOW,
    breaker: null,
    cost: null,
    model: "claude-sonnet-5-5",
    ms: 1,
    nextTarget: null,
    profile: null,
    session: "session-1",
    slot: "cc-smart-dev-kit-worker",
    status: 200,
    target: "claude-sonnet-5-5",
    tokens: null,
    ...overrides,
  };
}
function seed(rows: HistoryRow[]) {
  const path = file();
  const writer = createHistoryWriter({
    file: path,
    flushAfterMs: 60_000,
    log: () => {},
    retentionDays: () => 90,
  });
  for (const entry of rows) writer.record(entry);
  writer.flush();
  writer.close();
  return path;
}
describe("the status row's last answer", () => {
  it("separates main, agent, profile and model, normalizes [1m], and skips failures", () => {
    const path = seed([
      row({ target: "omniroute:gpt-6.1-sol" }),
      row({ agent: "agent-1", target: "omniroute:agent" }),
      row({ profile: "other", target: "omniroute:profile" }),
      row({ model: "claude-haiku-5-5", target: "omniroute:side" }),
      row({ status: 502, target: "omniroute:failed" }),
      row({ outcome: "refused" }),
      row({ outcome: "stream_error" }),
      row({ target: "anthropic (server tool web_search)" }),
      row({ target: "router (server tool web_search; anthropic 529)" }),
    ]);
    expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5[1m]")).toEqual({
      at: NOW,
      model: "claude-sonnet-5-5",
      slot: "cc-smart-dev-kit-worker",
      target: "omniroute:gpt-6.1-sol",
    });
    expect(lastAnswer(path, "session-1", "agent-1", null)?.target).toBe("omniroute:agent");
    expect(lastAnswer(path, "session-1", null, "other", "claude-sonnet-5-5")?.target).toBe(
      "omniroute:profile",
    );
    expect(lastAnswer(path, "session-1", null, null, "claude-opus-5-5")).toBeNull();
    expect(lastAnswer(path, "session-1", "not-yet", null)).toBeNull();
  });
  it("plain Anthropic ends the walk for main and agent after a backend answer", () => {
    const path = seed([
      row({ target: "omniroute:glm" }),
      row({ agent: "a-1", target: "omniroute:glm" }),
      row({ target: "anthropic" }),
      row({ agent: "a-1", target: "anthropic" }),
    ]);
    expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5")?.target).toBe(
      "anthropic",
    );
    expect(lastAnswer(path, "session-1", "a-1", null, "claude-sonnet-5-5")?.target).toBe(
      "anthropic",
    );
  });
  it("skips 10k newest server-tool rows above an older match", () => {
    const path = seed([
      row({ target: "omniroute:glm" }),
      ...Array.from({ length: 10_000 }, (_, i) =>
        row({
          target:
            i % 2 === 0
              ? "anthropic (server tool web_search)"
              : "router (server tool web_search; anthropic 529)",
        }),
      ),
    ]);
    const start = performance.now();
    expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5")?.target).toBe(
      "omniroute:glm",
    );
    console.log(`10k skipped server-tool rows: ${(performance.now() - start).toFixed(3)} ms`);
  });
  it("returns null for missing files and files without agent, and reads files without outcome", () => {
    expect(lastAnswer(file(), "s", null, null, "m")).toBeNull();
    const path = seed([row()]);
    const old = new Database(path);
    old.run("ALTER TABLE requests DROP COLUMN outcome");
    expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5")?.target).toBe(
      "claude-sonnet-5-5",
    );
    old.run("ALTER TABLE requests DROP COLUMN agent");
    expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5")).toBeNull();
    old.close();
  });
  it("adds columns to schema 2 without a version bump and keeps old named inserts working", () => {
    const path = seed([row()]);
    const old = new Database(path);
    old.run("ALTER TABLE requests DROP COLUMN outcome");
    old.run("ALTER TABLE requests DROP COLUMN agent");
    old.close(true);
    const writer = createHistoryWriter({
      file: path,
      flushAfterMs: 60_000,
      log: () => {},
      retentionDays: () => 90,
    });
    writer.record(row({ agent: "agent-new", outcome: "refused" }));
    writer.close();
    const db = new Database(path);
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 });
    db.run(
      "INSERT INTO requests (at, session, model, target, status, ms) VALUES (1, 'old-session', 'm', 'm', 200, 1)",
    );
    expect(
      db.query("SELECT agent, outcome FROM requests WHERE session = 'old-session'").get(),
    ).toEqual({ agent: null, outcome: null });
    expect(db.query("SELECT agent, outcome FROM requests WHERE agent = 'agent-new'").get()).toEqual(
      { agent: "agent-new", outcome: "refused" },
    );
    db.close(true);
  });
  it("does not wait on an exclusive lock", () => {
    const path = file();
    const locked = new Database(path);
    locked.run("CREATE TABLE requests (session TEXT, agent TEXT, outcome TEXT)");
    locked.run("BEGIN EXCLUSIVE");
    try {
      const start = performance.now();
      expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5")).toBeNull();
      // Windows: SQLite sleeps on a timer of about 15 ms and retries the lock several times
      // each time, so the reader's 10 ms busy timeout alone takes some 200 ms there. A wait
      // on the writer's own 5 s timeout still fails.
      const limit = process.platform === "win32" ? 1000 : 200;
      expect(performance.now() - start).toBeLessThan(limit);
    } finally {
      locked.run("ROLLBACK");
      locked.close();
    }
  });
  it("shares one connection and statement for ten agent lookups over 10k rows", () => {
    const requests = Array.from({ length: 10 }, (_, i) => ({
      agent: `agent-${i}`,
      model: "claude-sonnet-5-5",
    }));
    const path = seed(Array.from({ length: 10_000 }, (_, i) => row({ agent: `agent-${i % 10}` })));
    const start = performance.now();
    const answers = lastAnswers(path, "session-1", null, requests);
    expect([...answers.keys()]).toEqual([
      "agent-0",
      "agent-1",
      "agent-2",
      "agent-3",
      "agent-4",
      "agent-5",
      "agent-6",
      "agent-7",
      "agent-8",
      "agent-9",
    ]);
    console.log(`lastAnswers ten agents / 10k rows: ${(performance.now() - start).toFixed(3)} ms`);
    expect(answers.get("agent-9")?.target).toBe("claude-sonnet-5-5");
  });
  it("reads 10k session rows with one indexed answer query per tick", () => {
    const path = seed(
      Array.from({ length: 10_000 }, (_, i) => row({ agent: i === 0 ? null : "agent-1" })),
    );
    const start = performance.now();
    expect(lastAnswer(path, "session-1", null, null, "claude-sonnet-5-5")?.target).toBe(
      "claude-sonnet-5-5",
    );
    const ms = performance.now() - start;
    console.log(`lastAnswer 10k rows: ${ms.toFixed(3)} ms`);
    expect(ms).toBeLessThan(200);
  });
});
