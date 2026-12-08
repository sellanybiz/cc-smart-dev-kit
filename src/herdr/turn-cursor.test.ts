import { expect, test } from "bun:test";
import { encodeCursorAddress, WaitBarrier, waitFacts } from "./command";
import { parseHerdrArgs } from "./words";

test("F1 finished event is any news; F2 lost leaves all barrier", () => {
  const a = new WaitBarrier("any");
  a.consume({
    terminals: [{ address: "t1", state: "live", status: { state: "working" }, turn: 1 }],
  });
  expect(
    a.consume({ method: "event", params: { type: "finished", terminal: "t1", data: {} } }),
  ).toBe(true);
  expect(a.news).toEqual([{ terminal: "t1", state: "finished", turn: null, status_ms: null }]);
  const b = new WaitBarrier("all");
  b.consume({
    terminals: [{ address: "t1", state: "live", status: { state: "working" }, turn: 1 }],
  });
  expect(b.consume({ method: "event", params: { type: "lost", terminal: "t1", data: {} } })).toBe(
    true,
  );
  expect(b.pending()).toEqual([]);
});
test("same null turn and state is already seen", () => {
  expect(
    waitFacts(
      { terminals: [{ address: "t1", state: "live", status: { state: "done" } }] },
      { t1: { turn: null, state: "done" } },
    ),
  ).toEqual([]);
});
const child = (address: string, state: string, turn: number) => ({
  address,
  state: "live",
  status: { state },
  turn,
});
test("seen turns suppress old done news but allow new turns", () => {
  expect(
    waitFacts({ terminals: [child("t1", "done", 3)] }, { t1: { turn: 3, state: "done" } }),
  ).toEqual([]);
  expect(
    waitFacts({ terminals: [child("t1", "done", 4)] }, { t1: { turn: 3, state: "done" } }),
  ).toEqual([{ terminal: "t1", state: "done", status_ms: null, turn: 4 }]);
});
test("a blocked child is the person's, not news: snapshot, event and both barriers", () => {
  expect(waitFacts({ terminals: [child("t1", "blocked", 3)] })).toEqual([]);
  expect(
    waitFacts({
      method: "event",
      params: { terminal: "t1", type: "status", data: { state: "blocked", turn: 3 } },
    }),
  ).toEqual([]);
  const any = new WaitBarrier("any", {}, "core/lead");
  expect(any.consume({ terminals: [child("t1", "working", 2)] })).toBe(false);
  expect(
    any.consume({
      method: "event",
      params: { terminal: "t1", type: "status", data: { state: "blocked", turn: 3 } },
    }),
  ).toBe(false);
  expect(
    any.consume({
      method: "event",
      params: { terminal: "t1", type: "status", data: { state: "done", turn: 3 } },
    }),
  ).toBe(true);
  expect(any.news).toEqual([{ terminal: "t1", state: "done", status_ms: null, turn: 3 }]);
  const all = new WaitBarrier("all", {}, "core/lead");
  expect(all.consume({ terminals: [child("t1", "blocked", 3)] })).toBe(false);
  expect(all.pending()).toEqual(["t1"]);
});
test("all ignores settled seen child, and relabel away leaves barrier", () => {
  const b = new WaitBarrier("all", { b: { turn: 3, state: "done" } }, "core/lead");
  expect(b.consume({ terminals: [child("a", "working", 1), child("b", "done", 3)] })).toBe(false);
  expect(
    b.consume({
      method: "event",
      params: { terminal: "a", type: "status", data: { state: "done", turn: 2 } },
    }),
  ).toBe(true);
  const c = new WaitBarrier("all", {}, "core/lead");
  expect(c.consume({ terminals: [child("a", "working", 1)] })).toBe(false);
  expect(
    c.consume({
      method: "event",
      params: { terminal: "a", type: "labels", data: { "kit.lead": "core/other" } },
    }),
  ).toBe(true);
});
test("seen parser replaces since and validates addresses and turns", () => {
  expect(
    parseHerdrArgs(["wait", "--all", "--seen", "t1:3:error,remote%2Ft2:?:end", "--timeout", "9"]),
  ).toEqual({
    verb: "wait",
    mode: "all",
    seen: { t1: { turn: 3, state: "error" }, "remote/t2": { turn: null, state: "end" } },
    timeoutMs: 9000,
  });
  // A 4.10.0 cursor's blocked entry is accepted and ignored.
  expect(parseHerdrArgs(["wait", "--seen", "t1:3:blocked,t2:4:done"])).toEqual({
    verb: "wait",
    mode: "any",
    seen: { t2: { turn: 4, state: "done" } },
  });
  expect(parseHerdrArgs(["wait", "--seen", "t1:bad"])).toHaveProperty("error");
});

test("state changes and stale higher cursor produce news, other event types do not", () => {
  expect(
    waitFacts({ terminals: [child("t1", "done", 3)] }, { t1: { turn: 3, state: "error" } }),
  ).toHaveLength(1);
  expect(
    waitFacts({ terminals: [child("t1", "done", 2)] }, { t1: { turn: 9, state: "done" } }),
  ).toHaveLength(1);
  expect(
    waitFacts({
      method: "event",
      params: { terminal: "t1", type: "title", data: child("t1", "done", 3) },
    }),
  ).toEqual([]);
});

test("encoded addresses and missing turns round trip", () => {
  for (const address of ["CAPS.Box/t1", "[2001:db8::1]/t2", "box,west/t3", "box!'()*/t4"]) {
    const parsed = parseHerdrArgs(["wait", "--seen", `${encodeCursorAddress(address)}:?:done`]);
    expect(parsed).toEqual({
      verb: "wait",
      mode: "any",
      seen: { [address]: { turn: null, state: "done" } },
    });
  }
  expect(parseHerdrArgs(["wait", "--seen", "%ZZ:?:done"])).toHaveProperty("error");
});

/** hc's `lost` or `restarted` event, as `followEvents` hands it on: its data is the terminal read again. */
const recovery = (
  type: "lost" | "restarted",
  address: string,
  terminal: Record<string, unknown>,
) => ({
  method: "event",
  params: { type, terminal: address, data: { address, state: "live", labels: {}, ...terminal } },
});
const COMING_BACK = { keep: true };
const CLAUDE_AGAIN = { keep: true, pid: 7, status: { app: "claude-code", state: "working" } };
const SHELL_LEFT = { keep: true, pid: 7, foreground: { pid: 7, argv: ["zsh", "-l"] } };

test("a kept child's loss is not news: Herdr brings it back, and it stays in the barrier", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  expect(all.consume(recovery("lost", "t1", COMING_BACK))).toBe(false);
  expect(all.news).toEqual([]);
  expect(all.pending()).toEqual(["t1", "t2"]);
  // It comes back running Claude: still nothing to say, still waited for.
  expect(all.consume(recovery("restarted", "t1", CLAUDE_AGAIN))).toBe(false);
  expect(all.news).toEqual([]);
  expect(all.pending()).toEqual(["t1", "t2"]);
  const any = new WaitBarrier("any");
  any.consume({ terminals: [child("t1", "working", 1)] });
  expect(any.consume(recovery("lost", "t1", COMING_BACK))).toBe(false);
});

test("a kept child that comes back as a shell is news with the shell words, and leaves the barrier", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  expect(all.consume(recovery("lost", "t1", COMING_BACK))).toBe(false);
  expect(all.consume(recovery("restarted", "t1", SHELL_LEFT))).toBe(false);
  expect(all.news).toEqual([{ terminal: "t1", state: "shell", status_ms: null, turn: null }]);
  expect(all.pending()).toEqual(["t2"]);
  expect(
    all.consume({
      method: "event",
      params: { terminal: "t2", type: "status", data: { state: "done", turn: 2 } },
    }),
  ).toBe(true);
  const any = new WaitBarrier("any");
  any.consume({ terminals: [child("t1", "working", 1)] });
  expect(any.consume(recovery("restarted", "t1", SHELL_LEFT))).toBe(true);
});

test("a lost child that Herdr does not keep, or that is gone, is finished as before", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1)] });
  expect(all.consume(recovery("lost", "t1", { keep: false, pid: 7 }))).toBe(true);
  expect(all.news).toEqual([{ terminal: "t1", state: "finished", status_ms: null, turn: null }]);
  // A restart of a terminal that cannot be read says nothing.
  const restarted = new WaitBarrier("any");
  restarted.consume({ terminals: [child("t1", "working", 1)] });
  expect(
    restarted.consume({ method: "event", params: { type: "restarted", terminal: "t1", data: {} } }),
  ).toBe(false);
});

/** What hc has for a kept child at its `restarted` event: a process, its core's plain shell as the command, no foreground read yet, no status. */
const JUST_RESTARTED = {
  keep: true,
  pid: 7,
  argv: ["/usr/bin/zsh"],
  foreground: null,
  status: null,
};
const foreground = (address: string, terminal: Record<string, unknown>) => ({
  method: "event",
  params: {
    type: "foreground",
    terminal: address,
    data: { address, state: "live", labels: {}, ...terminal },
  },
});

test("a kept child at hc's restarted event, before its foreground is read, stays in the barrier; a plain shell read after it is news", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  expect(all.consume(recovery("lost", "t1", COMING_BACK))).toBe(false);
  expect(all.consume(recovery("restarted", "t1", JUST_RESTARTED))).toBe(false);
  expect(all.news).toEqual([]);
  expect(all.pending()).toEqual(["t1", "t2"]);
  // hc then reads the foreground: its own recovery step, still nothing to say.
  const step = {
    argv: ["/usr/bin/zsh", "-lic", 'exec "$1" __resume "$2"', "zsh", "/hc", "/r.json"],
  };
  expect(all.consume(foreground("t1", { ...JUST_RESTARTED, foreground: step }))).toBe(false);
  expect(all.news).toEqual([]);
  expect(all.recovers("t1")).toBe(true);
  // A plain shell where Claude was: news, and the child leaves the barrier.
  expect(
    all.consume(
      foreground("t1", {
        ...JUST_RESTARTED,
        foreground: { pid: 7, argv: ["/usr/bin/zsh", "-li"] },
      }),
    ),
  ).toBe(false);
  expect(all.news).toEqual([{ terminal: "t1", state: "shell", status_ms: null, turn: null }]);
  expect(all.pending()).toEqual(["t2"]);
  expect(all.recovers("t1")).toBe(false);
});

test("a recovery that reaches Claude stops being followed, and a foreground event of any other child is inert", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  all.consume(recovery("restarted", "t1", JUST_RESTARTED));
  expect(all.recovers("t1")).toBe(true);
  expect(all.recovers("t2")).toBe(false);
  expect(
    all.consume(
      foreground("t1", { ...CLAUDE_AGAIN, foreground: { name: "claude", argv: ["claude"] } }),
    ),
  ).toBe(false);
  expect(all.recovers("t1")).toBe(false);
  expect(all.pending()).toEqual(["t1", "t2"]);
  // hc's raw event for a child nobody re-read (its data is the foreground, not the terminal) says nothing.
  expect(
    all.consume({
      method: "event",
      params: { type: "foreground", terminal: "t2", data: { pid: 9, argv: ["zsh"] } },
    }),
  ).toBe(false);
  expect(all.news).toEqual([]);
});

/** What hc reads while a recovered child's login shell runs a program from its rc file: not the root process. */
const RC_JOB = { ...JUST_RESTARTED, foreground: { pid: 12, argv: ["fastfetch"] } };
const ROOT_SHELL = { ...JUST_RESTARTED, foreground: { pid: 7, argv: ["/usr/bin/zsh", "-li"] } };

test("a program the login shell's rc file runs in front keeps the child pending and followed; the root shell after it is news", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  all.consume(recovery("lost", "t1", COMING_BACK));
  all.consume(recovery("restarted", "t1", JUST_RESTARTED));
  expect(all.consume(foreground("t1", RC_JOB))).toBe(false);
  expect(all.news).toEqual([]);
  expect(all.pending()).toEqual(["t1", "t2"]);
  expect(all.recovers("t1")).toBe(true);
  // The rc file ends and hc's own shell is the process in front: now it is a shell Herdr left.
  expect(all.consume(foreground("t1", ROOT_SHELL))).toBe(false);
  expect(all.news).toEqual([{ terminal: "t1", state: "shell", status_ms: null, turn: null }]);
  expect(all.pending()).toEqual(["t2"]);
});

test("a missed snapshot that reads a child in its rc program keeps following it", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  all.consume(recovery("restarted", "t1", JUST_RESTARTED));
  all.consume(foreground("t1", RC_JOB));
  expect(all.recovers("t1")).toBe(true);
  all.consume({
    method: "missed",
    params: {
      terminals: [
        { address: "t1", state: "live", labels: {}, ...RC_JOB },
        child("t2", "working", 1),
      ],
    },
  });
  expect(all.recovers("t1")).toBe(true);
  expect(all.news).toEqual([]);
  expect(all.consume(foreground("t1", ROOT_SHELL))).toBe(false);
  expect(all.news).toEqual([{ terminal: "t1", state: "shell", status_ms: null, turn: null }]);
});

/** hc's `status` event for a kept child, read again by `followEvents`: its data is the terminal. */
const status = (address: string, terminal: Record<string, unknown>) => ({
  method: "event",
  params: {
    type: "status",
    terminal: address,
    data: { address, state: "live", labels: {}, ...terminal },
  },
});

test("a recovered child whose resumed Claude exits to hc's shell is news at its status event", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  all.consume(recovery("lost", "t1", COMING_BACK));
  all.consume(recovery("restarted", "t1", JUST_RESTARTED));
  // Claude runs again: the child leaves its recovery.
  all.consume(
    foreground("t1", {
      ...CLAUDE_AGAIN,
      foreground: { pid: 21, name: "claude", argv: ["claude"] },
    }),
  );
  expect(all.recovers("t1")).toBe(false);
  // Claude's status goes with it and hc's script execs the shell: the status event, read again.
  expect(all.consume(status("t1", { ...ROOT_SHELL, status: null }))).toBe(false);
  expect(all.news).toEqual([{ terminal: "t1", state: "shell", status_ms: null, turn: null }]);
  expect(all.pending()).toEqual(["t2"]);
});

test("a status event of a kept child that runs Claude, or has a program in front, is no shell news", () => {
  const all = new WaitBarrier("all");
  all.consume({ terminals: [child("t1", "working", 1), child("t2", "working", 1)] });
  all.consume(status("t1", { ...CLAUDE_AGAIN, foreground: { pid: 21, argv: ["claude"] } }));
  all.consume(status("t2", { ...RC_JOB, status: null }));
  expect(all.news).toEqual([]);
  expect(all.pending()).toEqual(["t1", "t2"]);
});

test("a kept child already coming back when the wait starts is followed from the first look", () => {
  const all = new WaitBarrier("all");
  all.consume({
    terminals: [
      { address: "t1", state: "live", labels: {}, ...JUST_RESTARTED },
      child("t2", "working", 1),
    ],
  });
  expect(all.recovers("t1")).toBe(true);
  expect(all.recovers("t2")).toBe(false);
});
