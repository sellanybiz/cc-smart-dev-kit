import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { reachableFiles } from "../build-info/import-walk";
import { LockBusyError, withLock } from "../setup/lock";
import { writeResumeRecord } from "../testing/resume-record";
import { tempDir } from "../testing/temp";
import { RESUME_HC_VERSION as HC_RESUME_VERSION, MIN_HC_VERSION } from "./hc";
import {
  BACKGROUND_NOTE,
  childClaudeFlags,
  childLaunchVars,
  coreKey,
  encodeChildLaunch,
  type HerdrChildLaunch,
  hcVersionAtLeast,
  KIT_HERDR_CHILD,
  listResumeRecords,
  modelToken,
  osc7577Report,
  parseChildLaunch,
  pruneResumeRecords,
  RECORD_LOCK_WAIT_MS,
  RESUME_HC_VERSION,
  RESUME_NOTE,
  RESUME_RECORD_MAX_AGE_MS,
  RecordNoteError,
  type ResumeRecord,
  readResumeRecord,
  recordWorking,
  removeResumeRecord,
  reportedCommand,
  restorableMode,
  resumeArgv,
  resumeCommandOf,
  resumeLockFolder,
  resumeRecordPath,
  resumeSupported,
  updateResumeRecord,
} from "./resume";

const TOKEN = "dummy-token-replace-me";
const SPEC_PATH = "/home/user/.local/state/nvim/sessions/8f2c1d.vim";
// The spec's own example (OSC 7577, "Valid reports"): the bytes a terminal must accept.
const SPEC_FRAME =
  "\x1b]7577;pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b\x1b\\";

const BASE = { pid: 4242, time: 1_795_543_200, token: TOKEN };

describe("osc7577Report", () => {
  test("gives the spec's example byte for byte", () => {
    expect(osc7577Report({ ...BASE, pid: 74877, argv: ["nvim", "-S", SPEC_PATH] })).toBe(
      SPEC_FRAME,
    );
  });

  test("adds the folder as one base64 field before the mac, which covers it", () => {
    const frame = osc7577Report({ ...BASE, argv: ["claude", "--resume", "id"], cwd: "/work/app" });
    const body = `pid=4242:time=1795543200:argv=${["claude", "--resume", "id"].map((v) => Buffer.from(v).toString("base64")).join(",")}:cwd=${Buffer.from("/work/app").toString("base64")}`;
    const mac = createHash("sha256").update(`${body}:${TOKEN}`).digest("hex");
    expect(frame).toBe(`\x1b]7577;${body}:mac=${mac}\x1b\\`);
  });

  test("encodes each element on its own, so a space or a non-ASCII letter survives", () => {
    const frame = osc7577Report({ ...BASE, argv: ["a b", "é"], cwd: "/tmp" });
    expect(frame).toContain(
      `argv=${Buffer.from("a b").toString("base64")},${Buffer.from("é").toString("base64")}:`,
    );
  });

  test("the mac changes with the token", () => {
    const a = osc7577Report({ ...BASE, argv: ["x"], cwd: "/a" });
    const b = osc7577Report({ ...BASE, token: "other", argv: ["x"], cwd: "/a" });
    expect(a).not.toBe(b);
  });

  test("refuses what hc would refuse", () => {
    const ok = { ...BASE, argv: ["claude"], cwd: "/a" };
    expect(osc7577Report(ok)).not.toBeNull();
    expect(osc7577Report({ ...ok, argv: [] })).toBeNull();
    expect(osc7577Report({ ...ok, argv: Array.from({ length: 65 }, () => "x") })).toBeNull();
    expect(osc7577Report({ ...ok, argv: Array.from({ length: 64 }, () => "x") })).not.toBeNull();
    expect(osc7577Report({ ...ok, cwd: "relative/dir" })).toBeNull();
    for (const bad of ["a\nb", "a\u0000b", "a\u001bb", "a\u007fb", "a\u0085b", "a\u009fb"]) {
      expect(osc7577Report({ ...ok, argv: ["claude", bad] })).toBeNull();
      expect(osc7577Report({ ...ok, cwd: `/${bad}` })).toBeNull();
    }
    expect(osc7577Report({ ...ok, argv: ["claude", "é "] })).not.toBeNull();
  });

  test("refuses a frame past 8192 bytes, and keeps one at the limit", () => {
    const frameOf = (size: number) =>
      osc7577Report({ ...BASE, argv: ["x".repeat(size)], cwd: "/a" });
    expect(frameOf(1000)).not.toBeNull();
    expect(frameOf(7000)).toBeNull();
    let fits = 1000;
    while (frameOf(fits + 1) !== null) fits += 1;
    expect(Buffer.byteLength(frameOf(fits) ?? "")).toBeLessThanOrEqual(8192);
    expect(frameOf(fits + 1)).toBeNull();
  });
});

const CHILD: HerdrChildLaunch = {
  v: 1,
  addDir: "/work/app",
  model: "sonnet",
  effort: "high",
  worktree: "/work/app/.claude/worktrees/t1",
};

describe("the child's launch facts", () => {
  test("round-trip through the variable's compact JSON", () => {
    expect(encodeChildLaunch(CHILD)).toBe(
      '{"v":1,"addDir":"/work/app","model":"sonnet","effort":"high","worktree":"/work/app/.claude/worktrees/t1"}',
    );
    expect(parseChildLaunch(encodeChildLaunch(CHILD))).toEqual(CHILD);
    const { worktree: _worktree, ...bare } = CHILD;
    expect(parseChildLaunch(encodeChildLaunch(bare))).toEqual(bare);
  });

  test("the variable that carries them is built in one place", () => {
    expect(childLaunchVars(CHILD)).toEqual({ [KIT_HERDR_CHILD]: encodeChildLaunch(CHILD) });
  });

  test("the terminal's name rides along, and a name that is not text is no child", () => {
    const named = { ...CHILD, name: "kit-one" };
    expect(parseChildLaunch(encodeChildLaunch(named))).toEqual(named);
    expect(parseChildLaunch('{"v":1,"addDir":"/a","model":"m","effort":"e","name":3}')).toBeNull();
    expect(parseChildLaunch('{"v":1,"addDir":"/a","model":"m","effort":"e","name":""}')).toBeNull();
  });

  test("the kit labels ride along as a map of text, and a map that is not one is no child", () => {
    const labeled = { ...CHILD, labels: { "kit.lead": "core/t1", "kit.plan": "alpha" } };
    expect(parseChildLaunch(encodeChildLaunch(labeled))).toEqual(labeled);
    expect(
      parseChildLaunch('{"v":1,"addDir":"/a","model":"m","effort":"e","labels":{"kit.plan":3}}'),
    ).toBeNull();
    expect(
      parseChildLaunch('{"v":1,"addDir":"/a","model":"m","effort":"e","labels":["kit.plan"]}'),
    ).toBeNull();
  });

  test("a report that carries a name and a full set of kit labels stays inside hc's limits", () => {
    const labels = {
      "kit.lead": "core-with-a-long-name/t123",
      "kit.repo": `/home/user/${"projects/".repeat(10)}app`,
      "kit.task": "#1234",
      "kit.plan": "a-plan-slug-of-a-fairly-long-length-for-a-test",
      "kit.base": "origin/some/long/branch-name",
    };
    for (const background of [true, false]) {
      const name = "kit-a-child-name-of-a-fairly-long-length-for-a-test";
      const argv = resumeArgv(
        "linux",
        "abc",
        { ...CHILD, name, labels },
        { background, mode: "auto", model: null },
      );
      expect(argv.length).toBeLessThanOrEqual(64);
      expect(osc7577Report({ ...BASE, argv, cwd: "/work/app" })).not.toBeNull();
    }
  });

  test("a missing or malformed value is no child", () => {
    for (const bad of [
      undefined,
      "",
      "not json",
      "null",
      "[]",
      '"x"',
      '{"v":2,"addDir":"/a","model":"m","effort":"e"}',
      '{"addDir":"/a","model":"m","effort":"e"}',
      '{"v":1,"model":"m","effort":"e"}',
      '{"v":1,"addDir":"/a","effort":"e"}',
      '{"v":1,"addDir":"/a","model":"m"}',
      '{"v":1,"addDir":"/a","model":"","effort":"e"}',
      '{"v":1,"addDir":"/a","model":"m","effort":"e","worktree":3}',
    ])
      expect(parseChildLaunch(bad)).toBeNull();
  });
});

describe("the child's launch mode", () => {
  test("rides along as text, and a mode that is not text is no child", () => {
    const moded = { ...CHILD, mode: "auto" };
    expect(parseChildLaunch(encodeChildLaunch(moded))).toEqual(moded);
    expect(parseChildLaunch('{"v":1,"addDir":"/a","model":"m","effort":"e","mode":3}')).toBeNull();
    expect(parseChildLaunch('{"v":1,"addDir":"/a","model":"m","effort":"e","mode":""}')).toBeNull();
  });
});

describe("restorableMode", () => {
  test("gives back the five modes a resume may pass, and nothing else", () => {
    for (const mode of ["acceptEdits", "auto", "manual", "dontAsk", "plan"])
      expect<string | null>(restorableMode(mode)).toBe(mode);
  });

  test("gives Manual back by its flag name when a hook names it `default`", () => {
    expect(restorableMode("default")).toBe("manual");
  });

  test("never gives back bypassPermissions or an unknown mode", () => {
    for (const mode of ["bypassPermissions", "somethingNew", "", null, undefined])
      expect(restorableMode(mode)).toBeNull();
  });
});

describe("childClaudeFlags", () => {
  test("what a kit child's claude is started with: its read folder, then its model and effort", () => {
    expect(childClaudeFlags(CHILD)).toEqual({
      readFolder: "/work/app",
      args: ["--model", "sonnet", "--effort", "high"],
    });
  });
});

describe("resumeArgv", () => {
  test("a lead that was idle: the resume variables, no prompt, no flags", () => {
    expect(
      resumeArgv("linux", "abc", null, { background: false, mode: null, model: null }),
    ).toEqual([
      "env",
      "CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1",
      `CLAUDE_CODE_RESUME_PROMPT=${RESUME_NOTE}`,
      "claude",
      "--resume",
      "abc",
    ]);
  });

  test("a lead with a model to pass: the flag comes after the session id, before the mode and the note", () => {
    const model = "claude-haiku-5-5";
    expect(resumeArgv("linux", "abc", null, { background: false, mode: "auto", model })).toEqual([
      "env",
      "CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1",
      `CLAUDE_CODE_RESUME_PROMPT=${RESUME_NOTE}`,
      "claude",
      "--resume",
      "abc",
      "--model",
      model,
      "--permission-mode",
      "auto",
    ]);
    expect(
      resumeArgv("linux", "abc", null, { background: true, mode: null, model }).slice(-4),
    ).toEqual(["abc", "--model", model, BACKGROUND_NOTE]);
  });

  test("a kit child gets its model from its facts only, never twice", () => {
    const argv = resumeArgv("linux", "abc", CHILD, {
      background: false,
      mode: null,
      model: "other",
    });
    expect(argv.filter((one) => one === "--model")).toEqual(["--model"]);
    expect(argv).not.toContain("other");
  });

  test("a kit child: its facts first, then what a resume does not restore: its read rule, model and effort", () => {
    expect(
      resumeArgv("linux", "abc", CHILD, { background: false, mode: null, model: null }),
    ).toEqual([
      "env",
      `${KIT_HERDR_CHILD}=${encodeChildLaunch(CHILD)}`,
      "CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1",
      `CLAUDE_CODE_RESUME_PROMPT=${RESUME_NOTE}`,
      "claude",
      "--resume",
      "abc",
      "--settings",
      '{"permissions":{"allow":["Read(//work/app/**)"]}}',
      "--model",
      "sonnet",
      "--effort",
      "high",
    ]);
  });

  test("with background agents: no resume variables, the note is the last element", () => {
    expect(resumeArgv("linux", "abc", null, { background: true, mode: null, model: null })).toEqual(
      ["env", "claude", "--resume", "abc", BACKGROUND_NOTE],
    );
    const child = resumeArgv("linux", "abc", CHILD, { background: true, mode: null, model: null });
    expect(child.at(-1)).toBe(BACKGROUND_NOTE);
    expect(child.slice(0, 2)).toEqual(["env", `${KIT_HERDR_CHILD}=${encodeChildLaunch(CHILD)}`]);
    expect(child.some((word) => word.startsWith("CLAUDE_CODE_RESUME"))).toBe(false);
    expect(child.slice(-5, -1)).toEqual(["--model", "sonnet", "--effort", "high"]);
  });

  test("the session's permission mode comes back, before the note", () => {
    expect(
      resumeArgv("linux", "abc", null, { background: false, mode: "auto", model: null }),
    ).toEqual([
      "env",
      "CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1",
      `CLAUDE_CODE_RESUME_PROMPT=${RESUME_NOTE}`,
      "claude",
      "--resume",
      "abc",
      "--permission-mode",
      "auto",
    ]);
    expect(
      resumeArgv("linux", "abc", CHILD, { background: true, mode: "plan", model: null }).slice(-7),
    ).toEqual([
      "--model",
      "sonnet",
      "--effort",
      "high",
      "--permission-mode",
      "plan",
      BACKGROUND_NOTE,
    ]);
  });

  test("a mode that is not given back leaves the flag out: bypassPermissions, an unknown one", () => {
    for (const mode of ["bypassPermissions", "somethingNew", null])
      expect(
        resumeArgv("linux", "abc", null, { background: false, mode, model: null }),
      ).not.toContain("--permission-mode");
  });

  test("Manual, which a hook names `default`, is given back as `manual`", () => {
    expect(
      resumeArgv("linux", "abc", null, { background: false, mode: "default", model: null }).slice(
        -2,
      ),
    ).toEqual(["--permission-mode", "manual"]);
  });

  test("a start that continues a plan's conversation: this call's facts and mode, its own prompt, no notes", () => {
    const restart = { permissionMode: "acceptEdits", prompt: "Read your brief at /b and do it." };
    const argv = resumeArgv(
      "linux",
      "abc",
      CHILD,
      { background: false, mode: "auto", model: null },
      restart,
    );
    expect(argv).toEqual([
      "env",
      `${KIT_HERDR_CHILD}=${encodeChildLaunch(CHILD)}`,
      "claude",
      "--resume",
      "abc",
      "--settings",
      '{"permissions":{"allow":["Read(//work/app/**)"]}}',
      "--model",
      "sonnet",
      "--effort",
      "high",
      "--permission-mode",
      "acceptEdits",
      "Read your brief at /b and do it.",
    ]);
    expect(argv.some((word) => word.startsWith("CLAUDE_CODE_RESUME"))).toBe(false);
    expect(argv).not.toContain(BACKGROUND_NOTE);
    expect(osc7577Report({ ...BASE, argv, cwd: "/work/app" })).not.toBeNull();
  });

  test("the notes are one line each, with no control character", () => {
    for (const note of [RESUME_NOTE, BACKGROUND_NOTE]) {
      expect(note).not.toMatch(/\p{Cc}/u);
      expect(note.trim()).toBe(note);
    }
  });

  test("an argv that hc would take", () => {
    for (const background of [false, true])
      expect(
        osc7577Report({
          ...BASE,
          argv: resumeArgv("linux", "abc", CHILD, { background, mode: "auto", model: null }),
          cwd: "/work/app",
        }),
      ).not.toBeNull();
  });
});

describe("resumeArgv on Windows", () => {
  const settingsOf = (argv: string[]) => JSON.parse(argv[argv.indexOf("--settings") + 1] ?? "");

  test("an idle lead: claude itself, the resume variables in the settings", () => {
    const argv = resumeArgv("win32", "abc", null, { background: false, mode: null, model: null });
    expect(argv.slice(0, 4)).toEqual(["claude", "--resume", "abc", "--settings"]);
    expect(argv).toHaveLength(5);
    expect(settingsOf(argv)).toEqual({
      env: { CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1", CLAUDE_CODE_RESUME_PROMPT: RESUME_NOTE },
    });
  });

  test("a kit child: one settings value with its facts, the notes and its read rule, then its flags", () => {
    const argv = resumeArgv("win32", "abc", CHILD, {
      background: false,
      mode: "auto",
      model: null,
    });
    expect(argv.filter((one) => one === "--settings")).toHaveLength(1);
    expect(settingsOf(argv)).toEqual({
      env: {
        [KIT_HERDR_CHILD]: encodeChildLaunch(CHILD),
        CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1",
        CLAUDE_CODE_RESUME_PROMPT: RESUME_NOTE,
      },
      permissions: { allow: ["Read(//work/app/**)"] },
    });
    expect(argv.slice(5)).toEqual([
      "--model",
      "sonnet",
      "--effort",
      "high",
      "--permission-mode",
      "auto",
    ]);
  });

  test("background work: no settings for a lead, and the note is the last element", () => {
    expect(
      resumeArgv("win32", "abc", null, { background: true, mode: null, model: "opus" }),
    ).toEqual(["claude", "--resume", "abc", "--model", "opus", BACKGROUND_NOTE]);
  });

  test("a report with a full child, a non-ASCII folder and the notes stays inside hc's limits", () => {
    const folder =
      "C:\\Users\\Jos\u00e9 & co\\.claude\\cc-smart-dev-kit\\herdr\\briefs\\core\\kit-a-name";
    const child = {
      ...CHILD,
      addDir: folder,
      worktree: folder,
      name: "kit-a-child-name-of-a-fairly-long-length-for-a-test",
      labels: { "kit.lead": "core/t123", "kit.repo": folder, "kit.plan": "a-fairly-long-slug" },
    };
    const argv = resumeArgv("win32", "abc", child, {
      background: false,
      mode: "auto",
      model: null,
    });
    expect(osc7577Report({ ...BASE, argv, cwd: "/work/app" })).not.toBeNull();
  });
});

describe("what a resume command is called, and when it works", () => {
  test("reportedCommand names the work and the mode the command passes", () => {
    expect(reportedCommand({ background: false, mode: null, model: null })).toBe("plain");
    expect(reportedCommand({ background: true, mode: null, model: null })).toBe("background");
    expect(reportedCommand({ background: false, mode: "auto", model: null })).toBe("plain:auto");
    expect(reportedCommand({ background: true, mode: "dontAsk", model: null })).toBe(
      "background:dontAsk",
    );
  });

  test("a mode a resume does not give back is the same command as none", () => {
    for (const mode of ["bypassPermissions", "somethingNew"])
      expect(reportedCommand({ background: false, mode, model: null })).toBe("plain");
  });

  test("Manual is the same command under both of its names", () => {
    expect(reportedCommand({ background: false, mode: "default", model: null })).toBe(
      "plain:manual",
    );
    expect(reportedCommand({ background: true, mode: "manual", model: null })).toBe(
      "background:manual",
    );
  });

  test("a command that passes the model says so after the mode", () => {
    const model = "claude-haiku-5-5";
    expect(reportedCommand({ background: false, mode: null, model })).toBe("plain+model");
    expect(reportedCommand({ background: true, mode: "auto", model })).toBe(
      "background:auto+model",
    );
  });

  test("a model id is a plain token of at most 128 characters that starts with a letter or digit", () => {
    for (const id of [
      "opus",
      "claude-haiku-5-5",
      "claude-opus-5.1_x",
      "claude-sonnet-5[1m]",
      "5",
      `a${"b".repeat(127)}`,
    ])
      expect(modelToken(id)).toBe(id);
    for (const id of [
      "",
      " opus",
      "a b",
      "opus;",
      "$(x)",
      "a'b",
      'a"b',
      "a`b",
      "a\nb",
      "a/b",
      "-p",
      "--",
      "--dangerously-skip-permissions",
      ".opus",
      "[1m]",
      `a${"b".repeat(128)}`,
    ])
      expect(modelToken(id)).toBeNull();
    expect(modelToken(null)).toBeNull();
    expect(modelToken(undefined)).toBeNull();
  });

  test("a lead's command carries the model until a turn has finished; a kit child's never does", () => {
    const state = {
      agents: [],
      tasks: 0,
      mode: "auto",
      model: "claude-haiku-5-5",
      finished: false,
      child: null,
    };
    expect(resumeCommandOf(state)).toEqual({
      background: false,
      mode: "auto",
      model: "claude-haiku-5-5",
    });
    expect(resumeCommandOf({ ...state, finished: true }).model).toBeNull();
    expect(resumeCommandOf({ ...state, model: null }).model).toBeNull();
    expect(resumeCommandOf({ ...state, child: CHILD }).model).toBeNull();
  });

  test("a child's command takes its launch mode when no live one was seen", () => {
    const state = { agents: [], tasks: 0, model: null, finished: true };
    expect(resumeCommandOf({ ...state, mode: null, child: { ...CHILD, mode: "plan" } }).mode).toBe(
      "plan",
    );
    expect(
      resumeCommandOf({ ...state, mode: "auto", child: { ...CHILD, mode: "plan" } }).mode,
    ).toBe("auto");
  });

  test("a session works while it has agents or background tasks", () => {
    expect(recordWorking({ agents: [], tasks: 0 })).toBe(false);
    expect(recordWorking({ agents: ["a1"], tasks: 0 })).toBe(true);
    expect(recordWorking({ agents: [], tasks: 1 })).toBe(true);
  });
});

describe("hcVersionAtLeast", () => {
  test("a plain x.y.z at or above the minimum, and nothing else", () => {
    expect(hcVersionAtLeast("0.1.23", "0.1.23")).toBe(true);
    expect(hcVersionAtLeast("0.2.0", "0.1.23")).toBe(true);
    expect(hcVersionAtLeast("0.1.22", "0.1.23")).toBe(false);
    for (const bad of ["", "unknown", "0.1.23-beta", "v0.1.23", "0.1"])
      expect(hcVersionAtLeast(bad, "0.1.20")).toBe(false);
  });
});

describe("resumeSupported", () => {
  test("needs a core at the resume version, on every platform", () => {
    expect(resumeSupported("0.1.23")).toBe(true);
    expect(resumeSupported("0.1.24")).toBe(true);
    expect(resumeSupported("0.2.0")).toBe(true);
    expect(resumeSupported("0.1.22")).toBe(false);
    expect(resumeSupported("0.1.9")).toBe(false);
    expect(resumeSupported("unknown")).toBe(false);
    expect(resumeSupported("")).toBe(false);
  });

  test("hc.ts names the same version, beside the verbs' minimum", () => {
    expect(RESUME_HC_VERSION).toBe("0.1.23");
    expect(HC_RESUME_VERSION).toBe(RESUME_HC_VERSION);
    expect(MIN_HC_VERSION).toBe("0.1.20");
  });
});

describe("the resume record", () => {
  const SOCKET = "/run/user/1000/hc/core-a.sock";
  const record = (over: Partial<ResumeRecord> = {}): ResumeRecord => ({
    sessionId: "sess-1",
    cwd: "/work/app",
    at: 1_000_000,
    pid: 4242,
    socket: SOCKET,
    address: "t7",
    name: "child-a",
    labels: { "kit.lead": "lead-1" },
    child: CHILD,
    agents: ["agent-1"],
    tasks: 0,
    mode: null,
    model: null,
    finished: true,
    reported: null,
    ...over,
  });

  test("lives at <state>/herdr/resume/<coreKey>-<address>.json; an address with a slash has none", () => {
    const state = tempDir();
    expect(coreKey(SOCKET)).toMatch(/^[0-9a-f]{16}$/);
    expect(coreKey(SOCKET)).toBe(createHash("sha256").update(SOCKET).digest("hex").slice(0, 16));
    expect(coreKey(SOCKET)).not.toBe(coreKey("/other.sock"));
    expect(resumeRecordPath(state, SOCKET, "t7")).toBe(
      join(state, "herdr", "resume", `${coreKey(SOCKET)}-t7.json`),
    );
    expect(resumeRecordPath(state, SOCKET, "core-b/t7")).toBeNull();
  });

  test("writes private, reads back whole, and a rewrite replaces it", async () => {
    const state = tempDir();
    await writeResumeRecord(state, record());
    const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(state, "herdr", "resume")).mode & 0o777).toBe(0o700);
    expect(readResumeRecord(state, SOCKET, "t7")).toEqual(record());
    await writeResumeRecord(state, record({ agents: [], child: null, name: null }));
    expect(readResumeRecord(state, SOCKET, "t7")).toEqual(
      record({ agents: [], child: null, name: null }),
    );
    expect(
      readdirSync(join(state, "herdr", "resume")).filter((n) => n.endsWith(".json")),
    ).toHaveLength(1);
  });

  test("a record for an address on another core is refused loudly", async () => {
    const state = tempDir();
    await expect(writeResumeRecord(state, record({ address: "core-b/t7" }))).rejects.toThrow(
      "another core",
    );
    expect(existsSync(join(state, "herdr", "resume"))).toBe(false);
  });

  test("a missing, foreign or malformed file reads as none", async () => {
    const state = tempDir();
    expect(readResumeRecord(state, SOCKET, "t7")).toBeNull();
    expect(readResumeRecord(state, SOCKET, "core-b/t7")).toBeNull();
    await writeResumeRecord(state, record());
    const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
    const valid = record();
    for (const text of [
      "",
      "not json",
      "null",
      "[]",
      JSON.stringify({ ...valid, sessionId: "" }),
      JSON.stringify({ ...valid, at: "now" }),
      JSON.stringify({ ...valid, name: 3 }),
      JSON.stringify({ ...valid, labels: { a: 1 } }),
      JSON.stringify({ ...valid, labels: ["a"] }),
      JSON.stringify({ ...valid, child: { v: 1 } }),
      JSON.stringify({ ...valid, agents: [1] }),
      JSON.stringify({ ...valid, agents: "a" }),
      JSON.stringify({ ...valid, agents: undefined }),
    ]) {
      writeFileSync(file, text);
      expect(readResumeRecord(state, SOCKET, "t7")).toBeNull();
    }
  });

  test("lists every record of every core, and skips a file that is no record", async () => {
    const state = tempDir();
    expect(listResumeRecords(state)).toEqual([]);
    await writeResumeRecord(state, record());
    await writeResumeRecord(state, record({ address: "t8", sessionId: "sess-2" }));
    await writeResumeRecord(
      state,
      record({ socket: "/other.sock", address: "t7", sessionId: "sess-3" }),
    );
    writeFileSync(join(state, "herdr", "resume", "stray.json"), "nope");
    writeFileSync(join(state, "herdr", "resume", "note.txt"), "nope");
    expect(
      listResumeRecords(state)
        .map((one) => one.sessionId)
        .sort(),
    ).toEqual(["sess-1", "sess-2", "sess-3"]);
  });

  describe("updateResumeRecord", () => {
    const lockFolderOf = (state: string): string => resumeLockFolder(state, SOCKET, "t7");

    test("hands the change the record as it is, writes what it returns, then runs afterWrite", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      const seen: (ResumeRecord | null)[] = [];
      const answer = await updateResumeRecord(state, SOCKET, "t7", (current) => {
        seen.push(current);
        return {
          record: { ...record(), agents: ["agent-1", "agent-2"] },
          // The write is on disk before anything that must follow it, such as the hook's report.
          afterWrite: () => ({ answer: readResumeRecord(state, SOCKET, "t7")?.agents.length }),
        };
      });
      expect(seen).toEqual([record()]);
      expect(answer).toBe(2);
    });

    test("a change that returns no record leaves the file as it is, and a missing record is handed as null", async () => {
      const state = tempDir();
      const seen: (ResumeRecord | null)[] = [];
      await updateResumeRecord(state, SOCKET, "t7", (current) => {
        seen.push(current);
        return { record: null };
      });
      expect(seen).toEqual([null]);
      expect(readResumeRecord(state, SOCKET, "t7")).toBeNull();

      await writeResumeRecord(state, record());
      await updateResumeRecord(state, SOCKET, "t7", () => ({ record: null }));
      expect(readResumeRecord(state, SOCKET, "t7")).toEqual(record());
    });

    test("an address on another core throws, and makes nothing", async () => {
      const state = tempDir();
      await expect(
        updateResumeRecord(state, SOCKET, "core-b/t7", () => ({ record: record() })),
      ).rejects.toThrow("is on another core");
      expect(existsSync(join(state, "herdr"))).toBe(false);
    });

    test("waits for a live holder only as long as asked, then throws and never calls the change", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      let called = false;
      await withLock(lockFolderOf(state), async () => {
        const started = Date.now();
        await expect(
          updateResumeRecord(
            state,
            SOCKET,
            "t7",
            () => {
              called = true;
              return { record: null };
            },
            { waitMs: 150 },
          ),
        ).rejects.toBeInstanceOf(LockBusyError);
        expect(Date.now() - started).toBeLessThan(RECORD_LOCK_WAIT_MS);
      });
      expect(called).toBe(false);
    });

    test("removing a record waits for the run that holds its lock, and keeps the lock's folder", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      let removed: Promise<void> = Promise.resolve();
      await withLock(lockFolderOf(state), async () => {
        removed = removeResumeRecord(state, SOCKET, "t7");
        // A remove that ignored the lock would have deleted the file by now.
        expect(readResumeRecord(state, SOCKET, "t7")).toEqual(record());
      });
      await removed;
      expect(readResumeRecord(state, SOCKET, "t7")).toBeNull();
      expect(existsSync(lockFolderOf(state))).toBe(true);
    });

    test("afterWrite's update is written once more under the same lock, and its answer is returned", async () => {
      const state = tempDir();
      const answer = await updateResumeRecord(state, SOCKET, "t7", () => ({
        record: record({ reported: null }),
        afterWrite: () => {
          expect(readResumeRecord(state, SOCKET, "t7")?.reported).toBeNull();
          expect(existsSync(join(lockFolderOf(state), "lock"))).toBe(true);
          return { answer: "sent", update: record({ reported: "background" }) };
        },
      }));
      expect(answer).toBe("sent");
      expect(readResumeRecord(state, SOCKET, "t7")?.reported).toBe("background");
    });

    test("a reported value this build does not know reads as nothing reported, and the rest of the record stays", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
      for (const unknown of ["loud", "plain:bypassPermissions", 3]) {
        writeFileSync(file, JSON.stringify({ ...record({ name: "kept" }), reported: unknown }));
        expect(readResumeRecord(state, SOCKET, "t7")).toEqual(
          record({ name: "kept", reported: null }),
        );
      }
    });

    test("keeps the permission mode, the task count and the reported command with its mode", async () => {
      const state = tempDir();
      const held = record({ mode: "bypassPermissions", tasks: 2, reported: "background:auto" });
      await writeResumeRecord(state, held);
      expect(readResumeRecord(state, SOCKET, "t7")).toEqual(held);
    });

    test("a record from before the mode and the tasks were kept has neither", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
      const { tasks: _tasks, mode: _mode, ...older } = record({ reported: "plain" });
      writeFileSync(file, JSON.stringify(older));
      expect(readResumeRecord(state, SOCKET, "t7")).toEqual(
        record({ tasks: 0, mode: null, reported: "plain" }),
      );
    });

    test("keeps the model and whether a turn finished", async () => {
      const state = tempDir();
      const held = record({ model: "claude-haiku-5-5", finished: false, reported: "plain+model" });
      await writeResumeRecord(state, held);
      expect(readResumeRecord(state, SOCKET, "t7")).toEqual(held);
    });

    test("a record from before the model was kept has none, and counts as finished", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
      const { model: _model, finished: _finished, ...older } = record({ reported: "plain" });
      writeFileSync(file, JSON.stringify(older));
      expect(readResumeRecord(state, SOCKET, "t7")).toEqual(
        record({ model: null, finished: true, reported: "plain" }),
      );
    });

    test("a model that is not a plain token reads as none: it never reaches an argv", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
      writeFileSync(
        file,
        JSON.stringify({ ...record(), model: "opus; rm -rf x", finished: false }),
      );
      expect(readResumeRecord(state, SOCKET, "t7")).toEqual(
        record({ model: null, finished: false }),
      );
    });

    test("a mode, a task count, a model or a finished flag of the wrong kind is no record", async () => {
      const state = tempDir();
      await writeResumeRecord(state, record());
      const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
      for (const bad of [{ mode: 3 }, { tasks: "1" }, { model: 3 }, { finished: "yes" }]) {
        writeFileSync(file, JSON.stringify({ ...record(), ...bad }));
        expect(readResumeRecord(state, SOCKET, "t7")).toBeNull();
      }
    });

    test("a lock folder is not a record, and the lock is free after the change", async () => {
      const state = tempDir();
      await updateResumeRecord(state, SOCKET, "t7", () => ({ record: record() }));
      expect(listResumeRecords(state)).toEqual([record()]);
      expect(existsSync(join(lockFolderOf(state), "lock"))).toBe(false);
    });
  });

  test("a second write that fails after afterWrite ran throws RecordNoteError, with the first write kept", async () => {
    const state = tempDir();
    const file = resumeRecordPath(state, SOCKET, "t7") ?? "";
    const attempt = updateResumeRecord(state, SOCKET, "t7", () => ({
      record: record({ reported: null }),
      afterWrite: () => {
        // A folder where the record's file goes: the next atomic write cannot replace it.
        rmSync(file);
        mkdirSync(join(file, "in-the-way"), { recursive: true });
        return { answer: "sent", update: record({ reported: "plain" }) };
      },
    }));
    await expect(attempt).rejects.toBeInstanceOf(RecordNoteError);
    // A change that fails by itself is no note's failure.
    const failed = updateResumeRecord(state, SOCKET, "t8", () => {
      throw new Error("the change itself failed");
    });
    await expect(failed).rejects.toThrow("the change itself failed");
    await failed.catch((error: unknown) => expect(error).not.toBeInstanceOf(RecordNoteError));
  });

  test("a lock folder is made per record, removing a record keeps it, and only a prune takes it with the record", async () => {
    const state = tempDir();
    const now = 100 * RESUME_RECORD_MAX_AGE_MS;
    const locks = () =>
      readdirSync(join(state, "herdr", "resume"))
        .filter((name) => name.endsWith(".lock"))
        .sort();
    const lockOf = (address: string) => `${coreKey(SOCKET)}-${address}.lock`;
    for (const address of ["t1", "t2", "t3"])
      await writeResumeRecord(state, record({ address, at: 1 }));
    expect(locks()).toEqual([lockOf("t1"), lockOf("t2"), lockOf("t3")]);
    // A stop's or a relaunch's removal leaves the folder: a dying Claude's hook may still queue for it.
    await removeResumeRecord(state, SOCKET, "t1");
    expect(locks()).toHaveLength(3);
    // A record whose lock folder was never made (written by hand) is pruned all the same.
    writeFileSync(
      resumeRecordPath(state, SOCKET, "t4") ?? "",
      JSON.stringify(record({ address: "t4", at: 1 })),
    );
    await pruneResumeRecords(state, SOCKET, new Set(["t3"]), now, RESUME_RECORD_MAX_AGE_MS);
    expect(listResumeRecords(state).map((one) => one.address)).toEqual(["t3"]);
    // t1's record went by a stop's removal and its folder stayed: the prune takes it too.
    expect(locks()).toEqual([lockOf("t3")]);
  });

  test("a prune takes the lock folder a stop left, and keeps those of a listed terminal, a kept record and another core", async () => {
    const state = tempDir();
    const now = 100 * RESUME_RECORD_MAX_AGE_MS;
    const folder = join(state, "herdr", "resume");
    const locks = () =>
      readdirSync(folder)
        .filter((name) => name.endsWith(".lock"))
        .sort();
    const lockOf = (address: string, socket = SOCKET) => `${coreKey(socket)}-${address}.lock`;
    await writeResumeRecord(state, record({ address: "stopped", at: 1 }));
    await removeResumeRecord(state, SOCKET, "stopped");
    await writeResumeRecord(state, record({ address: "listed", at: 1 }));
    await removeResumeRecord(state, SOCKET, "listed");
    await writeResumeRecord(state, record({ address: "fresh", at: now }));
    await writeResumeRecord(state, record({ socket: "/other.sock", address: "stopped", at: 1 }));
    await removeResumeRecord(state, "/other.sock", "stopped");
    expect(locks()).toHaveLength(4);
    await pruneResumeRecords(state, SOCKET, new Set(["listed"]), now, RESUME_RECORD_MAX_AGE_MS);
    expect(locks()).toEqual(
      [lockOf("fresh"), lockOf("listed"), lockOf("stopped", "/other.sock")].sort(),
    );
    expect(readResumeRecord(state, SOCKET, "fresh")).not.toBeNull();
  });

  test("a prune leaves a lock folder whose lock is held", async () => {
    const state = tempDir();
    const now = 100 * RESUME_RECORD_MAX_AGE_MS;
    await writeResumeRecord(state, record({ address: "t1", at: 1 }));
    await removeResumeRecord(state, SOCKET, "t1");
    await withLock(resumeLockFolder(state, SOCKET, "t1"), async () => {
      await pruneResumeRecords(state, SOCKET, new Set(), now, RESUME_RECORD_MAX_AGE_MS);
      expect(existsSync(resumeLockFolder(state, SOCKET, "t1"))).toBe(true);
    });
  });

  test("a prune that finds a record's lock kept stops there, and the next one takes the rest", async () => {
    const state = tempDir();
    const now = 100 * RESUME_RECORD_MAX_AGE_MS;
    await writeResumeRecord(state, record({ address: "t1", at: 1 }));
    await writeResumeRecord(state, record({ address: "t2", at: 1 }));
    await withLock(resumeLockFolder(state, SOCKET, "t1"), async () => {
      const prune = pruneResumeRecords(state, SOCKET, new Set(), now, RESUME_RECORD_MAX_AGE_MS);
      await expect(prune).resolves.toBeUndefined();
      expect(readResumeRecord(state, SOCKET, "t1")).not.toBeNull();
    });
    await pruneResumeRecords(state, SOCKET, new Set(), now, RESUME_RECORD_MAX_AGE_MS);
    expect(listResumeRecords(state)).toEqual([]);
  }, 20_000);

  test("removes one record and nothing else; removing none is fine", async () => {
    const state = tempDir();
    await writeResumeRecord(state, record());
    await writeResumeRecord(state, record({ address: "t8" }));
    await removeResumeRecord(state, SOCKET, "t7");
    await removeResumeRecord(state, SOCKET, "t7");
    await removeResumeRecord(state, SOCKET, "core-b/t7");
    expect(readResumeRecord(state, SOCKET, "t7")).toBeNull();
    expect(readResumeRecord(state, SOCKET, "t8")).not.toBeNull();
  });

  test("prunes only this core's unlisted records that are older than the limit", async () => {
    const state = tempDir();
    const now = 100 * RESUME_RECORD_MAX_AGE_MS;
    const old = now - RESUME_RECORD_MAX_AGE_MS - 1;
    const fresh = now - RESUME_RECORD_MAX_AGE_MS;
    await writeResumeRecord(state, record({ address: "old-gone", at: old }));
    await writeResumeRecord(state, record({ address: "old-listed", at: old }));
    await writeResumeRecord(state, record({ address: "fresh-gone", at: fresh }));
    await writeResumeRecord(state, record({ socket: "/other.sock", address: "old-gone", at: old }));
    writeFileSync(join(state, "herdr", "resume", "stray.json"), "nope");
    await pruneResumeRecords(state, SOCKET, new Set(["old-listed"]), now, RESUME_RECORD_MAX_AGE_MS);
    expect(readResumeRecord(state, SOCKET, "old-gone")).toBeNull();
    expect(readResumeRecord(state, SOCKET, "old-listed")).not.toBeNull();
    expect(readResumeRecord(state, SOCKET, "fresh-gone")).not.toBeNull();
    expect(readResumeRecord(state, "/other.sock", "old-gone")).not.toBeNull();
    expect(existsSync(join(state, "herdr", "resume", "stray.json"))).toBe(true);
  });

  test("the age limit is seven days", () => {
    expect(RESUME_RECORD_MAX_AGE_MS).toBe(604_800_000);
  });
});

test("a hook can import resume.ts: nothing it reaches loads zod", () => {
  const withZod = [...reachableFiles(join(import.meta.dir, "resume.ts"))].filter((file) =>
    /from "zod"/.test(readFileSync(file, "utf8")),
  );
  expect(withZod).toEqual([]);
});
