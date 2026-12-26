import { describe, expect, test } from "bun:test";
import { mkdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, tempDir } from "../testing/temp";
import {
  agentFinished,
  callerParentOf,
  lockerIs,
  lockWrittenAt,
  ownsClaudeLock,
  parseClaudeLock,
} from "./agent-lock";

test("both Claude lock forms allow a missing start", () => {
  expect(parseClaudeLock("claude agent agent-x (pid 42 start 123)")).toEqual({
    kind: "agent",
    name: "agent-x",
    pid: 42,
    start: "123",
  });
  expect(parseClaudeLock("claude session my session (pid 42)")).toEqual({
    kind: "session",
    name: "my session",
    pid: 42,
    start: null,
  });
  expect(parseClaudeLock("claude agent x (pid 0)")).toBeNull();
  expect(parseClaudeLock("other lock")).toBeNull();
});

test("ownership requires an ancestor and the measured numeric start", () => {
  const lock = parseClaudeLock("claude session lead (pid 42 start 123)");
  if (lock === null) throw new Error("missing fixture");
  const parentOf = (pid: number): number | null => (pid === 9 ? 42 : null);
  const owns = (one: typeof lock, start: string, parent = parentOf) =>
    ownsClaudeLock(
      one,
      9,
      parent,
      () => start,
      () => null,
      "linux",
    );
  expect(owns(lock, "proc:123")).toBe(true);
  expect(owns(lock, "proc:124")).toBe(false);
  expect(owns({ ...lock, start: null }, "proc:123")).toBe(false);
  expect(owns(lock, "proc:123", () => 9)).toBe(false);
});

// The lock file written at 2026-01-01T00:00:00Z, and process starts around it as FILETIMEs.
const WRITTEN = 1_767_225_600_000;
const AT_WRITE = "win:134116992000000000";
const A_MINUTE_BEFORE = "win:134116991400000000";
const A_MINUTE_AFTER = "win:134116992600000000";

describe("a Windows lock records no start: the time its file was written stands in", () => {
  const lock = parseClaudeLock("claude session lead (pid 42)");
  if (lock === null) throw new Error("missing fixture");
  const is = (start: string | null, written: number | null = WRITTEN) =>
    lockerIs(
      lock,
      () => start,
      () => written,
      "win32",
    );

  test("a process that started before the lock was written is its owner", () => {
    expect(is(A_MINUTE_BEFORE)).toBe(true);
    // The two clocks are read at slightly different grain.
    expect(is(AT_WRITE)).toBe(true);
  });

  test("a process that started after it only took the pid", () => {
    expect(is(A_MINUTE_AFTER)).toBe(false);
  });

  test("an unreadable start or lock file proves nothing", () => {
    expect(is(null)).toBeNull();
    expect(is("proc:123")).toBeNull();
    expect(is(A_MINUTE_AFTER, null)).toBeNull();
  });

  test("a lock that does record a start is compared with it", () => {
    const started = { ...lock, start: "134116991400000000" };
    const of = (actual: string) =>
      lockerIs(
        started,
        () => actual,
        () => null,
        "win32",
      );
    expect(of(A_MINUTE_BEFORE)).toBe(true);
    expect(of(A_MINUTE_AFTER)).toBe(false);
  });

  test("outside Windows a lock without a start still proves nothing", () => {
    expect(
      lockerIs(
        lock,
        () => A_MINUTE_BEFORE,
        () => WRITTEN,
        "linux",
      ),
    ).toBeNull();
  });

  test("the session owns it when the locker is in its chain and started before the lock", () => {
    const owns = (start: string | null, parent: number) =>
      ownsClaudeLock(
        lock,
        9,
        (pid) => (pid === 9 ? parent : null),
        () => start,
        () => WRITTEN,
        "win32",
      );
    expect(owns(A_MINUTE_BEFORE, 42)).toBe(true);
    expect(owns(A_MINUTE_BEFORE, 43)).toBe(false);
    expect(owns(A_MINUTE_AFTER, 42)).toBe(false);
    expect(owns(null, 42)).toBe(false);
  });
});

test("the lock file's time is the worktree's own, and null without one", () => {
  const root = tempDir("lock-time");
  const main = join(root, "app");
  mkdirSync(main);
  git(main, "init", "--initial-branch=main");
  writeFileSync(join(main, "file.txt"), "x\n");
  git(main, "add", ".");
  git(main, "commit", "-m", "first");
  const worktree = join(root, "app-wt");
  git(main, "worktree", "add", "-b", "other", worktree);
  expect(lockWrittenAt(worktree)).toBeNull();
  git(main, "worktree", "lock", "--reason", "claude session lead (pid 42)", worktree);
  const file = join(main, ".git", "worktrees", "app-wt", "locked");
  utimesSync(file, new Date(WRITTEN), new Date(WRITTEN));
  expect(lockWrittenAt(worktree)).toBe(statSync(file).mtimeMs);
  expect(lockWrittenAt(worktree)).toBe(WRITTEN);
  expect(lockWrittenAt(main)).toBeNull();
});

test("on Windows the caller's parents come from one look at its own chain", () => {
  let looks = 0;
  const parentOf = callerParentOf("config", "win32", (pid, _platform, _programs, windows) => {
    looks += 1;
    expect(pid).toBe(process.pid);
    expect(windows?.claudeConfigDir).toBe("config");
    return [70, 42];
  });
  expect(looks).toBe(0);
  expect(parentOf(process.pid)).toBe(70);
  expect(parentOf(70)).toBe(42);
  expect(parentOf(42)).toBeNull();
  expect(looks).toBe(1);
});

test("finished marker is cleared by revival and must name the same worktree", () => {
  const root = tempDir("agent-proof");
  const target = join(root, "worktree");
  mkdirSync(target);
  const config = join(root, "config");
  const subagents = join(config, "projects", "project", "session", "subagents");
  mkdirSync(subagents, { recursive: true });
  const meta = join(subagents, "agent-x.meta.json");
  const proof = () => agentFinished("x", target, config);
  expect(proof()).toBe(false);
  writeFileSync(meta, "broken json");
  expect(proof()).toBe(false);
  writeFileSync(meta, JSON.stringify({ worktreePath: target }));
  expect(proof()).toBe(false);
  writeFileSync(meta, JSON.stringify({ finished: false, worktreePath: target }));
  expect(proof()).toBe(false);
  writeFileSync(meta, JSON.stringify({ finished: true, worktreePath: join(root, "other") }));
  expect(proof()).toBe(false);
  writeFileSync(meta, JSON.stringify({ finished: true, worktreePath: target }));
  expect(proof()).toBe(true);
  writeFileSync(meta, JSON.stringify({ worktreePath: target, revivedAt: "2026-01-01" }));
  expect(proof()).toBe(false);
});
