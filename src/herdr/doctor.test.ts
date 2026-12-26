import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TEST_HOST_VAR } from "../machine/host";
import { writeResumeRecord } from "../testing/resume-record";
import { tempDir } from "../testing/temp";
import { configuredShellOf, herdrChecks, type WindowsResumeFacts } from "./doctor";
import { defaultHcRunner, type HcRunner } from "./hc";

test("doctor counts children and warns about a blocked independent session", () => {
  const r: HcRunner = (args) => ({
    exitCode: 0,
    stderr: "",
    stdout:
      args[0] === "--version"
        ? "hc 0.1.20"
        : JSON.stringify(
            args[0] === "server"
              ? { core: { id: "core", name: "local" }, version: "0.1.20" }
              : args[0] === "ls"
                ? {
                    terminals: [
                      { address: "t1", state: "live" },
                      { address: "t2", state: "live" },
                    ],
                  }
                : {
                    address: args.at(-1),
                    name: "solo",
                    state: "live",
                    labels:
                      args.at(-1) === "t1"
                        ? { "kit.lead": "core/lead" }
                        : { "kit.independent": "1" },
                    status: { state: "blocked" },
                  },
          ),
  });
  expect(herdrChecks(r, {})).toEqual([
    { ok: true, text: "Herdr: hc 0.1.20 is new enough." },
    { ok: true, text: "Herdr: core core answers." },
    {
      ok: true,
      info: true,
      text: "Herdr: 1 live kit children, 1 independent sessions; 2 blocked.",
    },
    {
      ok: true,
      warn: true,
      text: "Herdr: independent session solo (t2) is blocked; nobody may be watching.",
      fix: "Open its pane: hc attach t2",
    },
  ]);
});

test("Herdr absence is information; old version warns with fix", () => {
  expect(
    herdrChecks(() => {
      throw new Error("missing");
    }),
  ).toEqual([
    {
      ok: true,
      info: true,
      text: "Herdr: hc is not installed; session orchestration is optional.",
    },
  ]);
  const old: HcRunner = () => ({ exitCode: 0, stdout: "hc 0.1.19", stderr: "" });
  expect(herdrChecks(old)).toEqual([
    {
      ok: true,
      warn: true,
      text: "Herdr: hc 0.1.19 is too old (needs 0.1.20).",
      fix: "Update Herdr and hc.",
    },
  ]);
});

function resumeRunner(version: string, terminal: Record<string, unknown>): HcRunner {
  return (args) => ({
    exitCode: 0,
    stderr: "",
    stdout:
      args[0] === "--version"
        ? `hc ${version}`
        : JSON.stringify(
            args[0] === "server"
              ? { core: { id: "core", name: "local" }, version }
              : args[0] === "ls"
                ? { terminals: [] }
                : { address: "t1", state: "live", labels: {}, ...terminal },
          ),
  });
}
// The terminal tests are of Linux, whatever machine runs them; the Windows ones name it.
const IN_PANE = { HC_TERMINAL_ID: "t1", [TEST_HOST_VAR]: JSON.stringify({ platform: "linux" }) };

const KEPT_AND_ABLE =
  "Herdr: this terminal is kept, and its core (hc 0.1.23) can resume a Claude session.";
const REPORTS =
  "Herdr: this terminal comes back after a restart: its Claude session reports to its core.";

/** A socket file that exists (a core that runs) and a state folder with this terminal's record. */
async function paneWorld(recordPid: number | null, reported: "plain" | null = "plain") {
  const stateDir = tempDir();
  const socket = join(tempDir(), "core.sock");
  writeFileSync(socket, "");
  if (recordPid !== null)
    await writeResumeRecord(stateDir, {
      sessionId: "s1",
      cwd: "/repo",
      at: 1,
      pid: recordPid,
      socket,
      address: "t1",
      name: null,
      labels: {},
      child: null,
      agents: [],
      tasks: 0,
      mode: null,
      model: null,
      finished: true,
      reported,
    });
  return { stateDir, env: { ...IN_PANE, HC_TERMINAL_SOCKET: socket } };
}

test("doctor says what it checked for a kept terminal outside Claude: kept, and a core that can resume", () => {
  const kept = resumeRunner("0.1.23", { keep: true });
  // hc has no fact for the terminal's token, so a doctor that is not under a Claude session
  // promises nothing: it says what it read.
  expect(herdrChecks(kept, IN_PANE)[1]).toEqual({ ok: true, text: KEPT_AND_ABLE });
  expect(
    herdrChecks(kept, IN_PANE, () => ({
      stateDir: tempDir(),
      ancestors: [10, 11],
      underClaude: false,
    }))[1],
  ).toEqual({ ok: true, text: KEPT_AND_ABLE });
});

test("doctor under Claude proves the terminal's token by its record, and warns when there is none", async () => {
  const kept = resumeRunner("0.1.23", { keep: true });
  const proof = (stateDir: string) => () => ({
    stateDir,
    ancestors: [20, 21, 22],
    underClaude: true,
  });
  // The hook wrote a record for a Claude process above doctor: the token exists.
  const reporting = await paneWorld(21);
  expect(herdrChecks(kept, reporting.env, proof(reporting.stateDir))[1]).toEqual({
    ok: true,
    text: REPORTS,
  });
  // No record: the session started before this version's hooks (the likely cause), or the pane has no token.
  const silent = await paneWorld(null);
  const unreported = herdrChecks(kept, silent.env, proof(silent.stateDir))[1];
  expect(unreported).toMatchObject({
    warn: true,
    fix: "restart Claude in this pane (a session started before this version runs the old hooks); if it persists, open a new Herdr pane",
  });
  expect(unreported?.text).toContain("has not reported to Herdr yet");
  expect(unreported?.text).not.toContain("token");
  // A record of another Claude process is an earlier session's, not this one's.
  const earlier = await paneWorld(999);
  expect(herdrChecks(kept, earlier.env, proof(earlier.stateDir))[1]).toMatchObject({ warn: true });
});

test("doctor does not say a session reports when its record's last report never went out", async () => {
  const kept = resumeRunner("0.1.23", { keep: true });
  const world = await paneWorld(21, null);
  const check = herdrChecks(kept, world.env, () => ({
    stateDir: world.stateDir,
    ancestors: [20, 21, 22],
    underClaude: true,
  }))[1];
  expect(check).toMatchObject({ warn: true });
  expect(check?.text).toContain("did not reach Herdr yet");
  expect(check?.text).not.toBe(REPORTS);
  expect(check?.fix).toContain("sent again at the next session event");
});

const WIN = { ...IN_PANE, [TEST_HOST_VAR]: JSON.stringify({ platform: "win32" }) };

const windows = (elevated = false, shell: string | null = null): WindowsResumeFacts => ({
  elevated: () => elevated,
  configuredShell: () => shell,
});

const windowsCheck = (facts: WindowsResumeFacts, version = "0.1.23") =>
  herdrChecks(resumeRunner(version, { keep: true }), WIN, undefined, facts)[1];

test("on Windows a kept terminal of a new enough core can resume, with a PowerShell shell or none named", () => {
  for (const shell of [
    null,
    "powershell.exe",
    "pwsh",
    "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
  ])
    expect(windowsCheck(windows(false, shell))).toEqual({ ok: true, text: KEPT_AND_ABLE });
});

test("doctor names what stops a resume on Windows: an elevated core, another shell, an old hc", () => {
  expect(windowsCheck(windows(true))).toMatchObject({
    warn: true,
    text: "Herdr: Herdr's core runs as administrator, so a Claude session does not come back after a restart.",
    fix: "Close Herdr, then start it from a window that is not run as administrator.",
  });
  expect(windowsCheck(windows(false, "C:\\nu\\nu.exe"))).toMatchObject({
    warn: true,
    text: "Herdr: Herdr's shell is nu, and it resumes only in PowerShell, so a Claude session does not come back after a restart.",
  });
  expect(windowsCheck(windows(), "0.1.22")).toMatchObject({
    warn: true,
    fix: expect.stringContaining("hc update"),
  });
});

test("doctor says so on Windows when the kit cannot ask about processes, so no report is sent", () => {
  expect(windowsCheck({ ...windows(), startTimes: () => false })).toMatchObject({
    warn: true,
    text: "Herdr: the kit cannot ask Windows about processes (bun:ffi cannot load), so it cannot send Herdr its resume report, so a Claude session does not come back after a restart.",
    fix: expect.stringContaining("herdr resume <terminal>"),
  });
  expect(windowsCheck({ ...windows(), startTimes: () => true })).toEqual({
    ok: true,
    text: KEPT_AND_ABLE,
  });
});

test("on Windows a stopped core is said, and nothing else is asked of hc: a command could start it", () => {
  const calls: string[] = [];
  const stopped: HcRunner = (args) => {
    calls.push(args.join(" "));
    return args[0] === "--version"
      ? { exitCode: 0, stdout: "hc 0.1.23", stderr: "" }
      : { exitCode: 1, stdout: "", stderr: "no server" };
  };
  const outside = { [TEST_HOST_VAR]: JSON.stringify({ platform: "win32" }) };
  expect(herdrChecks(stopped, outside).slice(1)).toEqual([
    {
      ok: true,
      info: true,
      text: "Herdr: the core is not running, so its kit children were not counted.",
    },
  ]);
  expect(calls).toEqual(["--version", "server status --json"]);
});

// The fake `hc` is a shell script: Windows cannot run one as hc.exe.
test.skipIf(process.platform === "win32")(
  "with the real runner, doctor on Windows asks a running core for its children",
  () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "hc"),
      `#!/bin/sh
case "$1" in
  --version) echo "hc 0.1.23";;
  server) echo '{"core":{"id":"core","name":"local"},"version":"0.1.23"}';;
  ls) echo '{"terminals":[]}';;
esac
`,
    );
    chmodSync(join(dir, "hc"), 0o755);
    const old = process.env.PATH;
    try {
      process.env.PATH = dir;
      const outside = { [TEST_HOST_VAR]: JSON.stringify({ platform: "win32" }) };
      expect(herdrChecks(defaultHcRunner, outside)[1]?.text).toBe("Herdr: core core answers.");
    } finally {
      if (old === undefined) delete process.env.PATH;
      else process.env.PATH = old;
    }
  },
);

test("the shell Herdr's config names is read from its config file, when there is one", () => {
  const appData = tempDir();
  expect(configuredShellOf(appData)).toBeNull();
  mkdirSync(join(appData, "herdr-core"));
  const file = join(appData, "herdr-core", "config.toml");
  writeFileSync(file, 'notes = false\nshell = ["C:/nu/nu.exe", "-l"]\n');
  expect(configuredShellOf(appData)).toBe("C:/nu/nu.exe");
  for (const none of ["notes = false\n", "shell = []\n", "not = [toml\n"]) {
    writeFileSync(file, none);
    expect(configuredShellOf(appData)).toBeNull();
  }
});

test("doctor says what it read, from hc alone, for a pane that is not kept", () => {
  const kept = resumeRunner("0.1.23", { keep: true });
  expect(herdrChecks(resumeRunner("0.1.23", { keep: false }), IN_PANE)[1]).toMatchObject({
    warn: true,
    text: "Herdr: this terminal (t1) is not kept, so Herdr does not bring it back after a restart.",
    fix: "hc keep t1",
  });
  // Outside a Herdr terminal there is nothing to say.
  expect(herdrChecks(kept, {})).toHaveLength(3);
});

test("on an hc core before 0.1.23 doctor names hc update, kept or not", () => {
  const notKept = herdrChecks(resumeRunner("0.1.22", { keep: false }), IN_PANE)[1];
  expect(notKept).toMatchObject({ warn: true });
  expect(notKept?.fix).toContain("hc update");
  expect(notKept?.fix).toContain("hc keep t1");
  const kept = herdrChecks(resumeRunner("0.1.22", { keep: true }), IN_PANE)[1];
  expect(kept).toMatchObject({ warn: true, fix: expect.stringContaining("hc update") });
  expect(kept?.text).toContain("older than 0.1.23");
});

test("the core's own version decides, not the command line's", () => {
  const r: HcRunner = (args) => {
    const base = resumeRunner("0.1.23", { keep: true })(args);
    return args[0] === "server"
      ? {
          ...base,
          stdout: JSON.stringify({ core: { id: "core", name: "local" }, version: "0.1.21" }),
        }
      : base;
  };
  expect(herdrChecks(r, IN_PANE)[1]).toMatchObject({
    warn: true,
    fix: expect.stringContaining("hc update"),
  });
});

test("a core that is down is not asked: hc would start it", () => {
  const calls: string[][] = [];
  const base = resumeRunner("0.1.23", { keep: true });
  const r: HcRunner = (args, opts) => {
    calls.push(args);
    return base(args, opts);
  };
  const socket = join(tempDir(), "gone.sock");
  const check = herdrChecks(r, { ...IN_PANE, HC_TERMINAL_SOCKET: socket })[1];
  expect(check).toMatchObject({ warn: true, fix: "Start Herdr, then run doctor again." });
  expect(calls.some((c) => c[0] === "get")).toBe(false);
  // A socket that exists is a core that runs: it is asked.
  const live = join(tempDir(), "live.sock");
  writeFileSync(live, "");
  expect(herdrChecks(r, { ...IN_PANE, HC_TERMINAL_SOCKET: live })[1]).toEqual({
    ok: true,
    text: KEPT_AND_ABLE,
  });
});

test("with the real runner, doctor says it read this terminal's core when it did, and not before", () => {
  const dir = tempDir();
  const socket = join(dir, "core.sock");
  writeFileSync(socket, "");
  writeFileSync(
    join(dir, "hc"),
    `#!/bin/sh
case "$1" in
  --version) echo "hc 0.1.23";;
  get) echo '{"address":"t1","state":"live","labels":{},"keep":true}';;
  server) echo '{"core":{"id":"core","name":"local"},"version":"0.1.23"}';;
esac
`,
  );
  chmodSync(join(dir, "hc"), 0o755);
  const old = process.env.PATH;
  try {
    process.env.PATH = dir;
    const read = herdrChecks(defaultHcRunner, { ...IN_PANE, HC_TERMINAL_SOCKET: socket });
    expect(read.at(-1)?.text).toBe(
      "Herdr: this terminal's core answered; its kit children were not counted (hc does not document a no-start status read).",
    );
    const unread = herdrChecks(defaultHcRunner, {});
    expect(unread.at(-1)?.text).toBe(
      "Herdr: core not checked (hc does not document a no-start status read).",
    );
  } finally {
    if (old === undefined) delete process.env.PATH;
    else process.env.PATH = old;
  }
});

test("doctor counts a child coming back or in a shell apart from the running ones", () => {
  const r: HcRunner = (args) => ({
    exitCode: 0,
    stderr: "",
    stdout:
      args[0] === "--version"
        ? "hc 0.1.23"
        : JSON.stringify(
            args[0] === "server"
              ? { core: { id: "core", name: "local" }, version: "0.1.23" }
              : args[0] === "ls"
                ? { terminals: ["a", "b", "c"].map((address) => ({ address, state: "live" })) }
                : {
                    address: args.at(-1),
                    state: "live",
                    labels: { "kit.lead": "core/lead" },
                    keep: true,
                    ...(args.at(-1) === "a"
                      ? { pid: 4, status: { app: "claude-code", state: "idle" } }
                      : args.at(-1) === "b"
                        ? {}
                        : {
                            pid: 5,
                            argv: ["/usr/bin/zsh", "-l"],
                            foreground: { argv: ["/usr/bin/zsh", "-l"] },
                          }),
                  },
          ),
  });
  expect(herdrChecks(r, {})[2]).toEqual({
    ok: true,
    info: true,
    text: "Herdr: 1 live kit children, 0 independent sessions; 0 blocked; 1 coming back, 1 without Claude (cc-smart-dev-kit herdr resume <terminal>).",
  });
});
