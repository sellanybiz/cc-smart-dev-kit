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
import { TEST_HOST_VAR } from "../machine/host";
import { withLock } from "../setup/lock";
import { ruleFolder } from "../testing/read-rule";
import { writeResumeRecord } from "../testing/resume-record";
import { tempDir } from "../testing/temp";
import { type HerdrContext, runHerdr } from "./command";
import type { HcRunner } from "./hc";
import { LOGIN_SHELL_SCRIPT } from "./launch-argv";
import { RECOVERY_LOOK_MS } from "./pane-life";
import {
  BACKGROUND_NOTE,
  encodeChildLaunch,
  KIT_HERDR_CHILD,
  RESUME_PROMPT_ENV,
  RESUME_TURN_ENV,
  type ResumeRecord,
  readResumeRecord,
  resumeArgv,
  resumeLockFolder,
  resumeRecordPath,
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
const SHELL_READ = { argv: ["/usr/bin/zsh", "-l"] };

function world(version = "0.1.23") {
  const dir = tempDir();
  const lines: string[] = [];
  const calls: string[][] = [];
  const rows: Record<string, Row> = {
    t1: { address: "t1", name: "lead", state: "live", labels: {}, status: CLAUDE },
  };
  let hcVersion = version;
  let coreVersion = version;
  let remote: (args: string[]) => unknown = () => undefined;
  const runner: HcRunner = (args) => {
    calls.push(args);
    const ok = (data: unknown) => ({ exitCode: 0, stdout: JSON.stringify(data), stderr: "" });
    if (args[0] === "--version") return { exitCode: 0, stdout: `hc ${hcVersion}`, stderr: "" };
    if (args[0] === "server")
      return ok({ core: { id: "core", name: "local" }, version: coreVersion });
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
      const target = args.at(-1) ?? "";
      const row = rows[target] ?? Object.values(rows).find((one) => one.name === target);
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
    // The whole-command tests are of the Linux form, whatever machine runs them.
    env: {
      HOME: dir,
      HC_TERMINAL_SOCKET: SOCKET,
      [TEST_HOST_VAR]: JSON.stringify({ platform: "linux" }),
    },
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
    setCoreVersion: (v: string) => {
      coreVersion = v;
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
    tasks: 0,
    mode: null,
    model: null,
    finished: true,
    reported: null,
    ...over,
  };
}

const OWNED = { "kit.lead": "core/t1", "kit.repo": "/repo" };

function child(address: string, over: Row = {}): Row {
  // A kept terminal with a process has had its foreground read by hc: its own plain shell unless the row says otherwise.
  const read = typeof over.pid === "number" ? { foreground: { ...SHELL_READ, pid: over.pid } } : {};
  return { address, name: "kit-one", state: "live", labels: OWNED, ...read, ...over };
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
  expect(facts).toMatchObject({ v: 1, model: "sonnet", effort: "high", mode: "manual" });
  expect(args[at + 2]).toBe(`${KIT_HERDR_CHILD}=${encodeChildLaunch(facts)}`);
  // The kit labels the child is launched with ride in its facts, so the hook's first record has them.
  expect(facts.labels).toEqual({ "kit.lead": "core/t1", "kit.repo": w.ctx.cwd });
  // So does the terminal's name: a child hc stops listing is still found by it.
  expect(facts.name).toBe("kit-one");
  // Outside a git project the worktree is not known, so it is left out.
  expect(facts.worktree).toBeUndefined();
  expect(args[args.indexOf("--settings") + 1]).toContain(
    `Read(/${ruleFolder(String(facts.addDir))}/**)`,
  );
  // An added folder makes Claude Code ask the person to trust it, and the child would wait there.
  expect(args).not.toContain("--add-dir");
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

const WINDOWS = JSON.stringify({ platform: "win32" });

test("Windows starts claude itself, kept, with its launch facts and read rule in one settings value", async () => {
  const w = world();
  w.ctx.env[TEST_HOST_VAR] = WINDOWS;
  expect(await runHerdr([...START, "--", "work"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args).toContain("--keep");
  const command = args.slice(args.indexOf("--") + 1);
  expect(command.slice(0, 2)).toEqual(["claude", "--settings"]);
  const settings = JSON.parse(command[2] ?? "");
  const facts = JSON.parse(settings.env[KIT_HERDR_CHILD]);
  expect(facts).toMatchObject({ v: 1, model: "sonnet", effort: "high", mode: "manual" });
  expect(Object.keys(settings.env)).toEqual([KIT_HERDR_CHILD]);
  expect(settings.permissions.allow).toHaveLength(1);
  expect(command.slice(3, 11)).toEqual([
    "--model",
    "sonnet",
    "--effort",
    "high",
    "--permission-mode",
    "manual",
    "-n",
    "one",
  ]);
  expect(args.join(" ")).not.toContain(LOGIN_SHELL_SCRIPT);
});

test("Windows with a core before the resume version starts claude with no variables and no --keep", async () => {
  const w = world("0.1.22");
  w.ctx.env[TEST_HOST_VAR] = WINDOWS;
  expect(await runHerdr([...START, "--", "work"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args).not.toContain("--keep");
  expect(args[args.indexOf("--") + 1]).toBe("claude");
  expect(args.join(" ")).not.toContain(KIT_HERDR_CHILD);
});

test("Windows resume relaunches claude itself with the settings form", async () => {
  const w = world();
  w.ctx.env[TEST_HOST_VAR] = WINDOWS;
  const record = await gone(w, recordOf(w));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const args = launched(w);
  const facts = { ...LAUNCH, name: "kit-one", labels: OWNED };
  expect(args.slice(args.indexOf("--") + 1)).toEqual(
    resumeArgv("win32", record.sessionId, facts, { background: false, mode: null, model: null }),
  );
});

test("the core's own version decides whether a child is kept, not the hc command line's", async () => {
  // An hc 0.1.23 command line asking a core that is still 0.1.22 (a core started before an update).
  const old = world("0.1.23");
  old.setCoreVersion("0.1.22");
  expect(await runHerdr([...START, "--", "work"], old.ctx)).toBe(0);
  expect(launched(old)).not.toContain("--keep");
  expect(launched(old).join(" ")).not.toContain(KIT_HERDR_CHILD);
  // And the other way: a new core under an older command line is kept.
  const fresh = world("0.1.22");
  fresh.setCoreVersion("0.1.23");
  expect(await runHerdr([...START, "--", "work"], fresh.ctx)).toBe(0);
  expect(launched(fresh)).toContain("--keep");
});

test("an independent session is kept as before, with or without resume", async () => {
  const w = world("0.1.22");
  expect(await runHerdr([...START, "--independent", "--", "work"], w.ctx)).toBe(0);
  expect(launched(w)).toContain("--keep");
});

/** What a remote machine answers: its core's version and its platform, and the kit's own version check. */
function remoteFacts(coreVersion: string | null, uname = "Linux", banner = "", trailer = "") {
  const answer = (stdout: string, code = 0) => ({
    code,
    stdout: Buffer.from(stdout).toString("base64"),
    stderr: "",
  });
  return (args: string[]) => {
    if (args.includes("server"))
      return coreVersion === null
        ? answer("", 127)
        : answer(
            `${banner}${JSON.stringify({ core: { id: "far", name: "far" }, version: coreVersion })}\n`,
          );
    if (args.includes("uname")) return answer(`${banner}${uname}\n${trailer}`);
    if (args.includes("--version")) return answer(`${COMMAND} ${VERSION}`);
    return undefined;
  };
}

test("a remote child is kept only when the remote machine's own core resumes, read in the same checks", async () => {
  for (const [version, uname, kept] of [
    ["0.1.23", "Linux", true],
    ["0.1.23", "Darwin", true],
    ["0.1.22", "Linux", false],
    // The remote's platform counts, not this machine's.
    ["0.1.23", "MINGW64_NT", false],
  ] as const) {
    const w = world();
    w.setRemote(remoteFacts(version, uname));
    const code = await runHerdr(
      [...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"],
      w.ctx,
    );
    expect(code).toBe(0);
    const args = launched(w);
    expect(args.includes("--keep")).toBe(kept);
    expect(args.join(" ").includes(KIT_HERDR_CHILD)).toBe(kept);
  }
  // The remote's core version counts, not the local command line's or core's.
  const w = world("0.1.23");
  w.setRemote(remoteFacts("0.1.22"));
  expect(
    await runHerdr([...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"], w.ctx),
  ).toBe(0);
  expect(launched(w)).not.toContain("--keep");
  // A remote with no hc answer is no refusal: the child just gets no --keep.
  const silent = world();
  silent.setRemote(remoteFacts(null));
  expect(
    await runHerdr(
      [...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"],
      silent.ctx,
    ),
  ).toBe(0);
  expect(launched(silent)).not.toContain("--keep");
  // ...and it says so.
  expect(silent.text()).toContain("The Herdr core of remote could not be read");
  expect(silent.text()).toContain("started without --keep");
});

test("a remote login shell that prints before its command does not cost the child its --keep", async () => {
  const w = world();
  w.setRemote(remoteFacts("0.1.23", "Linux", "Welcome to the box\nlast login: today\n"));
  expect(
    await runHerdr([...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"], w.ctx),
  ).toBe(0);
  expect(launched(w)).toContain("--keep");
  expect(w.text()).not.toContain("could not be read");
});

test("a remote whose platform is read but is not one a core resumes on gets no --keep, and the start names that system", async () => {
  const w = world();
  w.setRemote(remoteFacts("0.1.23", "FreeBSD"));
  expect(
    await runHerdr([...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"], w.ctx),
  ).toBe(0);
  expect(launched(w)).not.toContain("--keep");
  expect(w.text()).toContain("remote runs FreeBSD, where Herdr does not bring a child back");
  expect(w.text()).toContain("started without --keep");
  expect(w.text()).not.toContain("could not be read");
});

test("a remote whose platform answer is only noise could not be read, and the start says so", async () => {
  const w = world();
  w.setRemote(remoteFacts("0.1.23", "Connection to the box closed"));
  expect(
    await runHerdr([...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"], w.ctx),
  ).toBe(0);
  expect(launched(w)).not.toContain("--keep");
  expect(w.text()).toContain("The platform of remote could not be read");
});

test("a remote login shell that prints after the platform's answer still reads it", async () => {
  const w = world();
  w.setRemote(remoteFacts("0.1.23", "Linux", "", "Connection to the box closed.\n"));
  expect(
    await runHerdr([...START, "--on", "remote", "--asked", "--cwd", "/repo", "--", "work"], w.ctx),
  ).toBe(0);
  expect(launched(w)).toContain("--keep");
  expect(w.text()).not.toContain("could not be read");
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

test("wait reports a child that came back without Claude, and returns at once when nothing else can settle", async () => {
  const w = world();
  w.rows.t3 = child("t3", { keep: true, pid: 7 });
  w.ctx.events = () => Promise.reject(new Error("no stream is opened"));
  expect(await runHerdr(["wait"], w.ctx)).toBe(0);
  expect(w.text()).toContain(
    `t3: came back without Claude; bring its conversation back: ${COMMAND} herdr resume t3`,
  );
  expect(w.text()).toContain("Nothing left to wait for");
});

test("wait does not call a kept child a shell while a program its login rc file runs is in front", async () => {
  const w = world();
  w.rows.t3 = child("t3", { keep: true, pid: 7, foreground: { argv: ["fastfetch"], pid: 12 } });
  let waited: { skip?: ReadonlySet<string> } | undefined;
  w.ctx.events = (_labels, _timeout, options) => {
    waited = options;
    return Promise.resolve("timeout");
  };
  expect(await runHerdr(["wait"], w.ctx)).toBe(0);
  expect(w.text()).not.toContain("came back without Claude");
  // The event stream was opened, and nothing is left out of it: it is waited for.
  expect(waited).toBeDefined();
  expect(waited?.skip).toBeUndefined();
});

test("wait reports each shell child, then keeps waiting on the children that can settle", async () => {
  for (const mode of ["--any", "--all"]) {
    const w = world();
    w.rows.t3 = child("t3", { keep: true, pid: 7 });
    w.rows.t4 = child("t4", { name: "kit-two", status: { app: "claude-code", state: "working" } });
    // A remote shell child: `herdr resume` refuses its address, so the fix is Herdr's own there.
    w.rows["far/t5"] = child("far/t5", { name: "kit-far", keep: true, pid: 8 });
    let waited: { skip?: ReadonlySet<string> } | undefined;
    w.ctx.events = (_labels, _timeout, options) => {
      waited = options;
      return Promise.resolve("timeout");
    };
    expect(await runHerdr(["wait", mode], w.ctx)).toBe(0);
    expect(w.text()).toContain(`t3: came back without Claude; bring its conversation back`);
    expect(w.text()).toContain(
      "far/t5: came back without Claude; Herdr on that machine brings its own terminals back; look at it with: hc attach far/t5",
    );
    expect(w.text()).not.toContain("herdr resume far/t5");
    // The wait on t4 went ahead, with the shells left out of what it waits for.
    expect(waited?.skip?.has("t3")).toBe(true);
    expect(waited?.skip?.has("far/t5")).toBe(true);
    expect(waited?.skip?.has("t4")).toBe(false);
  }
});

test("a child that turns into a shell during the wait is reported in the shell words, with no cursor entry", async () => {
  const w = world();
  w.rows.t3 = child("t3", { status: { app: "claude-code", state: "working" } });
  w.ctx.events = () =>
    Promise.resolve({
      addresses: ["t3"],
      news: [{ terminal: "t3", state: "shell", status_ms: null, turn: null }],
      pending: [],
      timeout: false,
    });
  expect(await runHerdr(["wait"], w.ctx)).toBe(0);
  expect(w.text()).toContain(
    `t3: came back without Claude; bring its conversation back: ${COMMAND} herdr resume t3`,
  );
  expect(w.text()).not.toContain("status_ms");
  expect(w.text()).not.toContain("--seen");
});

test("a wait that times out names a child coming back, or a shell, in the pane state's own words", async () => {
  const w = world();
  w.rows.t3 = child("t3", { keep: true });
  w.rows.t4 = child("t4", { name: "kit-two", status: CLAUDE, keep: true });
  w.ctx.events = () =>
    Promise.resolve({ addresses: ["t3", "t4"], news: [], pending: ["t3", "t4"], timeout: true });
  expect(await runHerdr(["wait"], w.ctx)).toBe(0);
  expect(w.text()).toContain(
    "Not settled yet; t3 is coming back after a restart; Herdr is bringing it back",
  );
  expect(w.text()).not.toContain("waiting for the person");
  w.lines.length = 0;
  w.rows.t4 = child("t4", { name: "kit-two", keep: true, pid: 7, argv: ["zsh", "-l"] });
  w.ctx.events = () =>
    Promise.resolve({ addresses: ["t3", "t4"], news: [], pending: ["t4"], timeout: true });
  expect(await runHerdr(["wait", "--all"], w.ctx)).toBe(0);
  expect(w.text()).toContain(
    `Not settled yet; t4 is a shell: Claude is not running in it; bring its conversation back: ${COMMAND} herdr resume t4`,
  );
  expect(w.text()).not.toContain("waiting for the person");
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
  // The facts it is relaunched with name the new terminal and the labels it has now.
  const facts = { ...LAUNCH, name: "kit-one", labels: OWNED };
  const command = resumeArgv("linux", record.sessionId, facts, {
    background: true,
    mode: null,
    model: null,
  });
  expect(args.slice(args.indexOf("kit") + 1)).toEqual(command);
  // Never an added folder: Claude Code would stop at its trust prompt.
  expect(args).not.toContain("--add-dir");
  // Its record was the old terminal's: the new one starts without one, and the hook writes it.
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toBeNull();
  expect(w.text()).toContain("resumed t2 as t9");
});

test("resume gives the child back the permission mode its record last saw, and the facts it relaunches with carry it", async () => {
  const w = world();
  const record = await gone(w, recordOf(w, { mode: "auto" }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args[args.indexOf("--permission-mode") + 1]).toBe("auto");
  const word = args.find((one) => one.startsWith(`${KIT_HERDR_CHILD}=`)) ?? "";
  expect(JSON.parse(word.slice(KIT_HERDR_CHILD.length + 1))).toMatchObject({ mode: "auto" });
  expect(args).not.toContain("--add-dir");
  expect(record.sessionId).toBe(args[args.indexOf("--resume") + 1] ?? "");
});

test("resume starts from the mode the child was launched with when no hook saw a live one", async () => {
  const w = world();
  await gone(w, recordOf(w, { child: { ...LAUNCH, mode: "plan" } }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(launched(w)[launched(w).indexOf("--permission-mode") + 1]).toBe("plan");
});

test("resume never gives bypassPermissions back: the command passes no mode", async () => {
  const w = world();
  await gone(w, recordOf(w, { mode: "bypassPermissions", child: { ...LAUNCH, mode: "auto" } }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(launched(w)).not.toContain("--permission-mode");
});

test("resume gives Manual back, which a hook records as `default`, so a looser defaultMode never takes over", async () => {
  const w = world();
  await gone(w, recordOf(w, { mode: "default", child: { ...LAUNCH, mode: "auto" } }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
});

test("resume of a lead cut before its first turn finished names its model, which Claude Code does not restore yet", async () => {
  const w = world();
  await gone(
    w,
    recordOf(w, {
      name: "kit-one",
      labels: OWNED,
      child: null,
      model: "claude-haiku-5-5",
      finished: false,
      mode: "auto",
    }),
  );
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args[args.indexOf("--model") + 1]).toBe("claude-haiku-5-5");
  expect(args[args.indexOf("--permission-mode") + 1]).toBe("auto");
});

test("resume of a lead that finished a turn leaves the model to Claude Code", async () => {
  const w = world();
  await gone(
    w,
    recordOf(w, {
      name: "kit-one",
      labels: OWNED,
      child: null,
      model: "claude-haiku-5-5",
      finished: true,
    }),
  );
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(launched(w)).not.toContain("--model");
});

test("resume of a child whose turn did not finish still passes only the model of its facts", async () => {
  const w = world();
  await gone(w, recordOf(w, { model: "claude-haiku-5-5", finished: false }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const args = launched(w);
  expect(args.filter((one) => one === "--model")).toHaveLength(1);
  expect(args).not.toContain("claude-haiku-5-5");
});

test("resume of a child whose only background work was a shell takes the note's turn", async () => {
  const w = world();
  await gone(w, recordOf(w, { tasks: 1 }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(launched(w)).toContain(BACKGROUND_NOTE);
});

test("resume continues a child marked as continued once: a lead asked for it, so it does not wait", async () => {
  const w = world();
  w.ctx.env[TEST_HOST_VAR] = JSON.stringify({ platform: "win32" });
  await gone(w, recordOf(w, { turn: true, continued: true }));
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const words = launched(w).join(" ");
  expect(words).toContain(RESUME_TURN_ENV);
  expect(words).toContain(RESUME_PROMPT_ENV);
});

/** A Windows pane on the line hc brings it back with: PowerShell in front, Claude not yet there. */
function recovering(): Row {
  const argv = [
    "powershell.exe",
    "-NoExit",
    "-Command",
    "function global:prompt { }; & 'C:\\hc.exe' __resume 'C:\\state\\resume-2.json'",
  ];
  return child("t2", { keep: true, pid: 7, argv, foreground: { pid: 7, argv } });
}

test("resume looks again at a pane on Herdr's recovery line, and leaves it once Claude has started", async () => {
  const w = world();
  await gone(w);
  w.rows.t2 = recovering();
  w.ctx.sleep = async () => {
    w.rows.t2 = child("t2", { status: CLAUDE, pid: 7 });
  };
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("t2 is running: there is nothing to resume.");
  for (const verb of ["run", "kill", "rm"]) expect(w.ran(verb)).toHaveLength(0);
});

test("resume starts from the record when the pane ends before the second look", async () => {
  const w = world();
  await gone(w);
  w.rows.t2 = recovering();
  w.ctx.sleep = async () => {
    delete w.rows.t2;
  };
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(w.ran("run")).toHaveLength(1);
});

test("resume clears a pane that is still on the recovery line after the second look", async () => {
  const w = world();
  await gone(w);
  w.rows.t2 = recovering();
  const waited: number[] = [];
  w.ctx.sleep = async (ms) => {
    waited.push(ms);
  };
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(waited).toContain(RECOVERY_LOOK_MS);
  expect(w.ran("kill")).toHaveLength(1);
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

test("resume by a terminal's name finds the record kept under its address", async () => {
  const w = world();
  const record = await gone(w);
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "kit-one"], w.ctx)).toBe(0);
  expect(w.text()).not.toContain("no resume record");
  // The shell at t2 was cleared by its address, and its record moved on with the resume.
  expect(w.ran("kill")[0]?.at(-1)).toBe("t2");
  expect(launched(w)).toContain(record.sessionId);
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toBeNull();
  expect(w.text()).toContain("resumed t2 as t9");
});

test("resume by name of a terminal hc no longer lists finds its record among this core's", async () => {
  const w = world();
  const record = await gone(w);
  await gone(w, recordOf(w, { address: "t5", name: "kit-two", labels: OWNED, at: 400 }));
  // Another core's record of the same name is not this core's.
  await writeResumeRecord(
    w.ctx.paths.stateDir,
    recordOf(w, { socket: "/run/hc/other.sock", name: "kit-one", labels: OWNED, at: 900 }),
  );
  expect(await runHerdr(["resume", "kit-one"], w.ctx)).toBe(0);
  expect(w.text()).not.toContain("no longer lists");
  expect(launched(w)).toContain(record.sessionId);
  expect(w.text()).toContain("resumed t2 as t9");
});

test("resume starts the new terminal with the labels a record keeps, not every hc label", async () => {
  const w = world();
  await gone(w);
  w.rows.t2 = child("t2", {
    keep: true,
    pid: 7,
    labels: { ...OWNED, "herdr.seen": "4", where: "tab 2", "herdr.space": "sp1" },
  });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  const labels = launched(w).filter((_, i) => launched(w)[i - 1] === "--label");
  expect(labels.sort()).toEqual(["herdr.space=sp1", "kit.lead=core/t1", "kit.repo=/repo"]);
});

/** The launch facts a relaunch handed its child, read back from the `hc run` call. */
function launchFactsOf(w: World): unknown {
  const word = launched(w).find((one) => one.startsWith(`${KIT_HERDR_CHILD}=`)) ?? "";
  return JSON.parse(word.slice(KIT_HERDR_CHILD.length + 1));
}

test("resume relaunches with the kit labels the child has now, not the lead it was first launched under", async () => {
  const w = world();
  await gone(
    w,
    recordOf(w, {
      name: "kit-one",
      labels: OWNED,
      child: {
        ...LAUNCH,
        name: "kit-old",
        labels: { "kit.lead": "core/old", "kit.repo": "/repo" },
      },
    }),
  );
  w.rows.t2 = child("t2", { keep: true, pid: 7, labels: { ...OWNED, "herdr.seen": "4" } });
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(launchFactsOf(w)).toMatchObject({ name: "kit-one", labels: OWNED });
});

test("adopt moves the child's resume record to its new lead, so its resume is not refused", async () => {
  const w = world();
  const old = { "kit.lead": "core/old", "kit.repo": w.ctx.cwd };
  w.rows.t2 = child("t2", { labels: old, status: CLAUDE, pid: 9 });
  await gone(w, recordOf(w, { name: "kit-one", labels: old }));
  expect(await runHerdr(["adopt"], w.ctx)).toBe(0);
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toMatchObject({
    name: "kit-one",
    labels: { "kit.lead": "core/t1", "kit.repo": w.ctx.cwd },
  });
  // hc stops listing it: the resume finds its lead in the record.
  delete w.rows.t2;
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(w.text()).not.toContain("not your linked child");
});

test("a record another run keeps locked stays, with a warning, and neither a relaunch nor a stop loses the rest of its work", async () => {
  const w = world();
  await gone(w);
  w.rows.t3 = child("t3", { name: "kit-two", keep: true, pid: 7 });
  await gone(w, recordOf(w, { address: "t3", name: "kit-two", labels: OWNED }));
  const lock = (address: string) => resumeLockFolder(w.ctx.paths.stateDir, SOCKET, address);
  await withLock(lock("t2"), () =>
    withLock(lock("t3"), async () => {
      const [resumed, stopped] = await Promise.all([
        runHerdr(["resume", "t2"], w.ctx),
        runHerdr(["stop", "t3"], w.ctx),
      ]);
      expect([resumed, stopped]).toEqual([0, 0]);
    }),
  );
  expect(w.text()).toContain("resumed t2 as t9");
  expect(w.text()).toContain("Stopped t3");
  expect(w.text()).toContain("The resume record of t2 could not be removed");
  expect(w.text()).toContain("The resume record of t3 could not be removed");
  // The records stay: the warnings say what that means.
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).not.toBeNull();
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t3")).not.toBeNull();
}, 20_000);

test("resume of an unlisted terminal whose record has no name is refused with a fresh start, as a plain child", async () => {
  const w = world();
  await gone(w, recordOf(w, { name: null, labels: OWNED }));
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(1);
  expect(w.text()).toContain("does not say what its terminal was called");
  expect(w.ran("run")).toHaveLength(0);
});

test("a resumed child that has not reported yet leaves the old record, so a failure keeps the conversation", async () => {
  const w = world();
  const record = await gone(w);
  w.rows.t2 = child("t2", { keep: true, pid: 7 });
  const base = w.ctx.runner as HcRunner;
  w.ctx.runner = (args, opts) => {
    const answer = base(args, opts);
    if (args[0] === "run") w.rows.t9 = { address: "t9", state: "live", labels: {}, status: null };
    return answer;
  };
  expect(await runHerdr(["resume", "t2"], w.ctx)).toBe(0);
  expect(w.text()).toContain("has not reported yet");
  expect(readResumeRecord(w.ctx.paths.stateDir, SOCKET, "t2")).toMatchObject({
    sessionId: record.sessionId,
  });
  // A child that reports takes the old record with it.
  const reported = world();
  await gone(reported);
  reported.rows.t2 = child("t2", { keep: true, pid: 7 });
  expect(await runHerdr(["resume", "t2"], reported.ctx)).toBe(0);
  expect(readResumeRecord(reported.ctx.paths.stateDir, SOCKET, "t2")).toBeNull();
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
