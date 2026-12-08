/**
 * The herdr command and Herdr's restart recovery: `--keep` on a start, the pane states in the
 * verbs, `herdr resume`, and `herdr stop`'s record. hc is a fake; nothing real runs.
 */
import { expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION } from "../build-info";
import { COMMAND } from "../build-info/names";
import { cliPaths } from "../cli/paths";
import { createOut } from "../cli/ui/out";
import { tempDir } from "../testing/temp";
import { type HerdrContext, LOGIN_SHELL_SCRIPT, runHerdr } from "./command";
import type { HcRunner } from "./hc";
import {
  encodeChildLaunch,
  KIT_HERDR_CHILD,
  type ResumeRecord,
  readResumeRecord,
  resumeArgv,
  resumeRecordPath,
  writeResumeRecord,
} from "./resume";

const SOCKET = "/run/hc/core.sock";
const CLAUDE = { app: "claude-code", state: "idle" };
const LAUNCH = {
  v: 1 as const,
  addDir: "/state/briefs/kit-one",
  model: "sonnet",
  effort: "high",
};

type Row = Record<string, unknown>;

function world(version = "0.1.23") {
  const dir = tempDir();
  const lines: string[] = [];
  const calls: string[][] = [];
  const rows: Record<string, Row> = {
    t1: { address: "t1", name: "lead", state: "live", labels: {}, status: CLAUDE },
  };
  let hcVersion = version;
  let remote: (args: string[]) => unknown = () => undefined;
  const runner: HcRunner = (args) => {
    calls.push(args);
    const ok = (data: unknown) => ({ exitCode: 0, stdout: JSON.stringify(data), stderr: "" });
    if (args[0] === "--version") return { exitCode: 0, stdout: `hc ${hcVersion}`, stderr: "" };
    if (args[0] === "server")
      return ok({ core: { id: "core", name: "local" }, version: hcVersion });
    if (args[0] === "ls") {
      const wanted = args.filter((_, i) => args[i - 1] === "--label").map((l) => l.split("="));
      return ok({
        terminals: Object.values(rows)
          .filter((t) =>
            wanted.every(([k, v]) => (t.labels as Record<string, string>)[k ?? ""] === v),
          )
          .map((t) => ({ address: t.address, state: t.state })),
      });
    }
    if (args[0] === "get") {
      const row = rows[args.at(-1) ?? ""];
      return row
        ? ok(row)
        : {
            exitCode: 3,
            stdout: "",
            stderr: JSON.stringify({ error: { kind: "not_found", message: "gone" } }),
          };
    }
    if (args[0] === "kill" || args[0] === "rm") {
      const address = args.at(-1) ?? "";
      if (args[0] === "rm") delete rows[address];
      else if (rows[address]) rows[address] = { ...rows[address], state: "finished" };
      return ok({});
    }
    if (args[0] === "run") {
      const labels = Object.fromEntries(
        args.flatMap((a, i) => (args[i - 1] === "--label" ? [a.split(/=(.*)/s).slice(0, 2)] : [])),
      );
      const row = {
        address: "t9",
        name: args[args.indexOf("--name") + 1],
        state: "live",
        labels,
        status: CLAUDE,
        first_message: "sent",
      };
      rows.t9 = row;
      return ok(row);
    }
    if (args[0] === "read") return ok({ text: "screen", complete: true, how: "screen" });
    if (args[0] === "exec") {
      const answer =
        remote(args) ??
        (args.includes("rev-parse")
          ? {
              code: 128,
              stdout: "",
              stderr: Buffer.from("fatal: not a git repository").toString("base64"),
            }
          : { code: 0, stdout: "", stderr: "" });
      return ok(answer);
    }
    if (args[0] === "file") return ok({ path: "/remote/brief.md", bytes: 1 });
    return ok({});
  };
  const paths = cliPaths({ HOME: dir, CLAUDE_CONFIG_DIR: dir });
  let time = 0;
  const ctx: HerdrContext = {
    paths,
    cwd: dir,
    env: { HOME: dir, HC_TERMINAL_SOCKET: SOCKET },
    nowMs: 1_000,
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    runner,
    identity: () => ({ core: "core", address: "t1", leadId: "core/t1" }),
    out: createOut(
      { rich: false, color: false, unicode: true, width: Infinity },
      { line: (s) => lines.push(s), raw: (s) => lines.push(s) },
    ),
  };
  return {
    ctx,
    rows,
    calls,
    lines,
    text: () => lines.join("\n"),
    ran: (verb: string) => calls.filter((c) => c[0] === verb),
    setVersion: (v: string) => {
      hcVersion = v;
    },
    setRemote: (answer: typeof remote) => {
      remote = answer;
    },
  };
}

type World = ReturnType<typeof world>;

const START = [
  "start",
  "--name",
  "one",
  "--model",
  "sonnet",
  "--effort",
  "high",
  "--mode",
  "manual",
];

function launched(w: World): string[] {
  return w.ran("run")[0] ?? [];
}

/** A child hc listed as running Claude, with a resume record the hook wrote (no name or labels). */
function recordOf(w: World, over: Partial<ResumeRecord> = {}): ResumeRecord {
  return {
    sessionId: "11111111-2222-3333-4444-555555555555",
    cwd: w.ctx.cwd,
    at: 500,
    pid: 4242,
    socket: SOCKET,
    address: "t2",
    name: null,
    labels: {},
    child: LAUNCH,
    agents: [],
    ...over,
  };
}

const OWNED = { "kit.lead": "core/t1", "kit.repo": "/repo" };

function child(address: string, over: Row = {}): Row {
  return { address, name: "kit-one", state: "live", labels: OWNED, ...over };
}

// ---- start: --keep and the env launch ----

test("a start on hc 0.1.23 keeps the child and launches it through env with its launch facts", async () => {
  const w = world();
  expect(await runHerdr([...START, "--", "work"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args).toContain("--keep");
  expect(args).toContain("--outlive-parent");
  const at = args.indexOf("kit");
  expect(args.slice(at - 3, at + 3)).toEqual([
    "sh",
    "-c",
    LOGIN_SHELL_SCRIPT,
    "kit",
    "env",
    expect.stringMatching(/^KIT_HERDR_CHILD=/),
  ]);
  expect(args[at + 3]).toBe("claude");
  const facts = JSON.parse((args[at + 2] ?? "").slice(`${KIT_HERDR_CHILD}=`.length));
  expect(facts).toMatchObject({ v: 1, model: "sonnet", effort: "high" });
  expect(args[at + 2]).toBe(`${KIT_HERDR_CHILD}=${encodeChildLaunch(facts)}`);
  // Outside a git project the worktree is not known, so it is left out.
  expect(facts.worktree).toBeUndefined();
  expect(args[args.indexOf("--add-dir") + 1]).toBe(facts.addDir);
});

test("hc 0.1.22 still runs every verb and starts a child without --keep and without env", async () => {
  const w = world("0.1.22");
  w.rows.t2 = child("t2", { name: "kit-other", status: CLAUDE });
  expect(await runHerdr(["list"], w.ctx)).toBe(0);
  expect(await runHerdr(["send", "t2", "hello"], w.ctx)).toBe(0);
  expect(await runHerdr([...START, "--", "work"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args).not.toContain("--keep");
  expect(args.slice(args.indexOf("kit") + 1, args.indexOf("kit") + 2)).toEqual(["claude"]);
  expect(args.join(" ")).not.toContain(KIT_HERDR_CHILD);
});

test("an hc below the minimum still refuses every verb", async () => {
  const w = world("0.1.19");
  expect(await runHerdr(["list"], w.ctx)).toBe(1);
  expect(w.text()).toContain("0.1.19 is too old");
});

test("Windows starts a child with no --keep and no env, whatever hc says", async () => {
  const w = world();
  w.ctx.platform = "win32";
  expect(await runHerdr([...START, "--", "work"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args).not.toContain("--keep");
  expect(args.join(" ")).not.toContain(KIT_HERDR_CHILD);
});

test("an independent session is kept as before, with or without resume", async () => {
  const w = world("0.1.22");
  expect(await runHerdr([...START, "--independent", "--", "work"], w.ctx)).toBe(0);
  expect(launched(w)).toContain("--keep");
});

test("a remote child is kept only when the remote hc is new enough, read in the same checks", async () => {
  for (const [version, kept] of [
    ["0.1.23", true],
    ["0.1.22", false],
  ] as const) {
    const w = world();
    w.setRemote((args) =>
      args.includes("hc") && args.includes("--version")
        ? { code: 0, stdout: Buffer.from(`hc ${version}`).toString("base64"), stderr: "" }
        : args.includes("--version")
          ? { code: 0, stdout: Buffer.from(`${COMMAND} ${VERSION}`).toString("base64"), stderr: "" }
          : undefined,
    );
    const code = await runHerdr(
      [...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"],
      w.ctx,
    );
    expect(code).toBe(0);
    const args = launched(w);
    expect(args.includes("--keep")).toBe(kept);
    expect(args.join(" ").includes(KIT_HERDR_CHILD)).toBe(kept);
  }
  // A remote with no hc answer is no refusal: the child just gets no --keep.
  const w = world();
  w.setRemote((args) =>
    args.includes("hc")
      ? { code: 127, stdout: "", stderr: "" }
      : args.includes("--version")
        ? { code: 0, stdout: Buffer.from(`${COMMAND} ${VERSION}`).toString("base64"), stderr: "" }
        : undefined,
  );
  expect(
    await runHerdr([...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"], w.ctx),
  ).toBe(0);
  expect(launched(w)).not.toContain("--keep");
});

// ---- the pane states in list, send, wait, the follow-up gate ----

test("herdr list shows each child's pane state and fills its record with name and labels", async () => {
  const w = world();
  w.rows.t2 = child("t2", { keep: true, pid: 9, status: CLAUDE });
  w.rows.t3 = child("t3", { name: "kit-two", keep: true });
  w.rows.t4 = child("t4", { name: "kit-three", keep: true, pid: 7 });
  await writeResumeRecord(w.ctx.paths.stateDir, recordOf(w, { address: "t3" }));
  expect(await runHerdr(["list"], w.ctx)).toBe(0);
  const text = w.text();
  expect(text).toContain("live kit sessions: 1 (0 blocked); 1 coming back, 1 without Claude");
  expect(text).toMatch(/t2 \| kit-one \|.*\| idle \|/);
  expect(text).toMatch(/t3 \| kit-two \|.*\| coming back \|/);
  expect(text).toMatch(/t4 \| kit-three \|.*\| shell \|/);
  const record = readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t3");
  expect(record).toMatchObject({ name: "kit-two", labels: OWNED });
});

test("herdr list keeps only the labels the kit reads in a record, and does not rewrite it when only hc's own change", async () => {
  const w = world();
  const kept = { ...OWNED, "herdr.space": "sp1", "herdr.tab": "tb1" };
  w.rows.t3 = child("t3", {
    name: "kit-two",
    keep: true,
    labels: { ...kept, "herdr.seen": "1", where: "tab 2" },
  });
  await writeResumeRecord(w.ctx.paths.stateDir, recordOf(w, { address: "t3" }));
  expect(await runHerdr(["list"], w.ctx)).toBe(0);
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t3")?.labels).toEqual(kept);

  const file = resumeRecordPath(w.ctx.paths.stateDir, SOCKET, "t3") ?? "";
  const written = statSync(file).mtimeMs;
  w.rows.t3 = child("t3", {
    name: "kit-two",
    keep: true,
    labels: { ...kept, "herdr.seen": "2", where: "tab 3" },
  });
  expect(await runHerdr(["list"], w.ctx)).toBe(0);
  expect(statSync(file).mtimeMs).toBe(written);
});

test("herdr list drops an old record of a terminal hc no longer lists, and keeps a recent one", async () => {
  const w = world();
  const day = 24 * 60 * 60 * 1000;
  w.ctx.nowMs = 30 * day;
  await writeResumeRecord(w.ctx.paths.stateDir, recordOf(w, { address: "t5", at: 1 }));
  await writeResumeRecord(w.ctx.paths.stateDir, recordOf(w, { address: "t6", at: 29 * day }));
  expect(await runHerdr(["list"], w.ctx)).toBe(0);
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t5")).toBeNull();
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t6")).not.toBeNull();
});

test("send to a child that is coming back or in a shell is refused, with a fix that never says stop", async () => {
  const w = world();
  w.rows.t2 = child("t2", { keep: true });
  w.rows.t3 = child("t3", { keep: true, pid: 7, status: { state: "idle" } });
  expect(await runHerdr(["send", "t2", "hi"], w.ctx)).toBe(1);
  expect(w.text()).toContain("t2 is coming back after a restart.");
  expect(w.text()).toContain("Herdr is bringing it back; wait");
  w.lines.length = 0;
  expect(await runHerdr(["send", "t3", "hi"], w.ctx)).toBe(1);
  expect(w.text()).toContain(`${COMMAND} herdr resume t3`);
  expect(w.text()).not.toContain("herdr stop");
  expect(w.ran("send")).toHaveLength(0);
});

test("wait reports a child that came back without Claude as news, at once", async () => {
  const w = world();
  w.rows.t3 = child("t3", { keep: true, pid: 7 });
  w.ctx.events = () => Promise.reject(new Error("no stream is opened"));
  expect(await runHerdr(["wait"], w.ctx)).toBe(0);
  expect(w.text()).toContain(`t3: came back without Claude: ${COMMAND} herdr resume t3`);
});

test("a follow-up child that is coming back or in a shell blocks a new one with its own fix", async () => {
  for (const [row, fix] of [
    [{ keep: true }, "Herdr is bringing it back; wait"],
    [{ keep: true, pid: 7 }, `${COMMAND} herdr resume t2`],
  ] as const) {
    const w = world();
    w.rows.t2 = child("t2", {
      labels: { ...OWNED, "kit.followup": "1", "kit.repo": w.ctx.cwd },
      ...row,
    });
    const { git } = await import("../testing/temp");
    git(w.ctx.cwd, "init", "-q", "-b", "main");
    git(w.ctx.cwd, "commit", "-q", "--allow-empty", "-m", "initial");
    const origin = join(tempDir(), "origin.git");
    git(w.ctx.cwd, "init", "-q", "--bare", "-b", "main", origin);
    git(w.ctx.cwd, "remote", "add", "origin", origin);
    git(w.ctx.cwd, "push", "-q", "origin", "main");
    git(w.ctx.cwd, "remote", "set-head", "origin", "main");
    expect(await runHerdr([...START, "--followup", "--", "fix"], w.ctx)).toBe(1);
    expect(w.text()).toContain("This lead already has a follow-up child");
    expect(w.text()).toContain(fix);
    expect(w.text()).not.toContain("herdr stop");
  }
});

// ---- herdr resume ----

function sessionRunning(w: World, sessionId: string): void {
  const folder = join(w.ctx.paths.claudeConfigDir, "sessions");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, sessionId, cwd: w.ctx.cwd, name: "x" }),
  );
}

async function gone(
  w: World,
  record: ResumeRecord = recordOf(w, { name: "kit-one", labels: OWNED }),
) {
  await writeResumeRecord(w.ctx.paths.stateDir, record);
  return record;
}

test("resume refuses a child that runs, and one that is coming back, before touching anything", async () => {
  const w = world();
  await gone(w);
  w.rows.t2 = child("t2", { status: CLAUDE, pid: 9 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("t2 is running: there is nothing to resume.");
  w.lines.length = 0;
  w.rows.t2 = child("t2", { keep: true });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("t2 is coming back after a restart.");
  expect(w.text()).toContain("Herdr is bringing it back; wait");
  for (const verb of ["run", "kill", "rm"]) expect(w.ran(verb)).toHaveLength(0);
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).not.toBeNull();
});

test("resume of a shell kills and removes it, then runs the recorded conversation in its folder", async () => {
  const w = world();
  const record = await gone(w, recordOf(w, { agents: ["a1"] }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(
    w.calls.filter((c) => ["kill", "rm", "run"].includes(c[0] ?? "")).map((c) => c[0]),
  ).toEqual(["kill", "rm", "run"]);
  const args = launched(w);
  expect(args.slice(0, 2)).toEqual(["run", "--json"]);
  for (const flag of ["--bg", "--keep", "--outlive-parent", "--no-notify"])
    expect(args).toContain(flag);
  expect(args[args.indexOf("--name") + 1]).toBe("kit-one");
  expect(args[args.indexOf("--cwd") + 1]).toBe(record.cwd);
  expect(args).toContain("kit.lead=core/t1");
  const [program, ...rest] = resumeArgv(record.sessionId, record.child, true);
  expect(args.slice(args.indexOf("kit") + 1)).toEqual([program ?? "", ...rest]);
  // Its record was the old terminal's: the new one starts without one, and the hook writes it.
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toBeNull();
  expect(w.text()).toContain("resumed t2 as t9");
});

test("resume of a finished child removes it and runs, without a kill", async () => {
  const w = world();
  await gone(w);
  w.rows.t2 = child("t2", { state: "finished" });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(w.ran("kill")).toHaveLength(0);
  expect(w.ran("rm")).toHaveLength(1);
  expect(w.ran("run")).toHaveLength(1);
});

test("resume of a child hc no longer lists reads whose it is from its record, and rebinds the task", async () => {
  const w = world();
  await gone(w, recordOf(w, { name: "kit-one", labels: { ...OWNED, "kit.task": "#7" } }));
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(w.ran("kill")).toHaveLength(0);
  expect(w.ran("rm")).toHaveLength(0);
  expect(launched(w)).toContain("kit.task=#7");
  expect(w.text()).toContain("resumed t2 as t9");
  // The task store does not exist here: the rebind says so, and the child still runs.
  expect(w.text()).toContain("its task binding failed");
});

test("resume refuses a record of another lead's child, or one that cannot say whose it was", async () => {
  const w = world();
  await gone(w, recordOf(w, { name: "kit-one", labels: { "kit.lead": "core/t7" } }));
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("This terminal is not your linked child.");
  w.lines.length = 0;
  await gone(w, recordOf(w));
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("its record does not say whose child it was");
  expect(w.ran("run")).toHaveLength(0);
});

test("resume with no record says the child started before this version, and how to start again", async () => {
  const w = world();
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("has no resume record: it started before");
  expect(w.text()).toContain(`${COMMAND} herdr start`);
  w.lines.length = 0;
  w.rows.t2 = child("t2", { keep: true, pid: 7, labels: { ...OWNED, "kit.plan": "alpha" } });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain(`${COMMAND} herdr start --plan alpha`);
  for (const verb of ["kill", "rm", "run"]) expect(w.ran(verb)).toHaveLength(0);
});

test("resume of an unlisted terminal with no record is refused", async () => {
  const w = world();
  expect(await runHerdr(["resume", "t8"], w.ctx)).toBe(1);
  expect(w.text()).toContain("no longer lists t8, and no resume record exists for it");
});

test("resume names a gone folder, and a conversation that already runs in another terminal", async () => {
  const w = world();
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  const record = await gone(
    w,
    recordOf(w, { name: "kit-one", labels: OWNED, cwd: join(w.ctx.cwd, "removed") }),
  );
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain(`Its folder ${record.cwd} is gone`);
  w.lines.length = 0;
  await gone(w);
  sessionRunning(w, record.sessionId);
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("already runs in another terminal");
  for (const verb of ["kill", "rm", "run"]) expect(w.ran(verb)).toHaveLength(0);
});

test("resume of a remote terminal is refused and names hc attach", async () => {
  const w = world();
  expect(await runHerdr(["resume", "remote/t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("hc attach remote/t2");
  expect(w.calls.some((c) => c[0] === "get")).toBe(false);
});

test("a resume whose launch fails keeps the record and says a retry works without the old terminal", async () => {
  const w = world();
  const record = await gone(w);
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  const base = w.ctx.runner as HcRunner;
  w.ctx.runner = (args, opts) => {
    const answer = base(args, opts);
    if (args[0] === "run") w.rows.t9 = { address: "t9", state: "finished", labels: {} };
    return answer;
  };
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("exited during launch");
  expect(w.text()).toContain("the retry works without the old terminal");
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toMatchObject({
    sessionId: record.sessionId,
    name: "kit-one",
  });
  // The old terminal is gone now, and the retry still has what it needs.
  w.ctx.runner = base;
  w.lines.length = 0;
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
});

// ---- stop ----

test("stop is final: it removes the terminal's resume record too", async () => {
  const w = world();
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  await gone(w);
  expect(await runHerdr(["stop", "t2"], w.ctx)).toBe(0);
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toBeNull();
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
});
