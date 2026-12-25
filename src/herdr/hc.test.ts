import { expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import {
  coreId,
  coreStatus,
  coreStopped,
  defaultHcRunner,
  HcError,
  type HcRunner,
  hcGet,
  hcKill,
  hcLabel,
  hcList,
  hcNewEnough,
  hcPut,
  hcRead,
  hcRm,
  hcRun,
  hcRunnerWith,
  hcSend,
  hcVersion,
  parseCoreStatus,
  terminalEnded,
} from "./hc";

const terminal = {
  address: "t7",
  state: "live" as const,
  status: { app: "claude-code", state: "blocked", kind: "question", msg: "q" },
  extra: 42,
};
const runner =
  (value: unknown): HcRunner =>
  () => ({ exitCode: 0, stdout: JSON.stringify(value), stderr: "" });
test("tolerant shapes and version", () => {
  expect(hcGet(runner(terminal), "t7")).toEqual({ ...terminal, labels: {} });
  expect(
    hcGet(runner({ ...terminal, name: null, foreground: null, status: null }), "t7").status,
  ).toBeNull();
  expect(hcRun(runner(terminal), ["--bg", "claude"])).toMatchObject({ address: "t7" });
  expect(
    hcList(runner({ terminals: [{ address: "t7", state: "live", status: "working" }] }))
      .terminals[0]?.status,
  ).toBe("working");
  expect(() => hcList(runner({ terminals: [terminal] }))).toThrow(HcError);
  expect(coreId(runner({ core: { id: "core", name: "local" }, version: "0.1.20" }))).toBe("core");
  expect(coreStatus(runner({ core: { id: "core", name: "local" }, version: "0.1.23" }))).toEqual({
    id: "core",
    version: "0.1.23",
  });
  const status = JSON.stringify({ core: { id: "c2", name: "far" }, version: "0.1.22" });
  expect(parseCoreStatus(status)).toEqual({ id: "c2", version: "0.1.22" });
  for (const bad of ["", "not json", "[]", '{"version":"0.1.22"}'])
    expect(parseCoreStatus(bad)).toBeNull();
  // On Linux a core is stopped when its socket file is gone; hc is never run to ask it.
  const socket = join(tempDir(), "core.sock");
  const notRun: HcRunner = () => {
    throw new Error("hc must not run");
  };
  expect(coreStopped(socket, "linux", notRun)).toBe(true);
  writeFileSync(socket, "");
  expect(coreStopped(socket, "linux", notRun)).toBe(false);
  expect(terminalEnded(new HcError("finished", "x"))).toBe(true);
  expect(terminalEnded(new HcError("not_found", "x"))).toBe(true);
  expect(terminalEnded(new HcError("unreachable", "x"))).toBe(false);
  expect(terminalEnded(new Error("finished"))).toBe(false);
  expect(hcVersion(() => ({ exitCode: 0, stdout: "hc 0.1.20\n", stderr: "" }))).toBe("0.1.20");
  for (const v of ["0.1.20", "0.1.21", "0.2.0", "1.0.0"]) expect(hcNewEnough(v)).toBe(true);
  for (const v of ["0.1.19", "bad", "0.1.20-beta"]) expect(hcNewEnough(v)).toBe(false);
});
test("literal argv for every wrapper", () => {
  const calls: string[][] = [];
  const fake: HcRunner = (args) => {
    calls.push(args);
    const verb = args[0];
    return runner(
      verb === "get" || verb === "run"
        ? terminal
        : verb === "ls"
          ? { terminals: [] }
          : verb === "read"
            ? { text: "screen", complete: true, how: "screen" }
            : verb === "put"
              ? { path: "/brief", bytes: 1 }
              : {},
    )(args);
  };
  hcGet(fake, "t7");
  hcList(fake, { all: true, labels: { "kit.lead": "core/t7", "kit.repo": "/repo" } });
  hcRun(fake, ["--bg", "claude", "a;b"]);
  hcSend(fake, "t7", "$(bad)", { ifStatus: "idle" });
  hcKill(fake, "t7");
  hcRm(fake, "t7");
  hcLabel(fake, "t7", { "kit.task": "#7" });
  expect(hcRead(fake, "t7", 5).text).toBe("screen");
  expect(hcPut(fake, "t7", "/brief").path).toBe("/brief");
  expect(calls).toEqual([
    ["get", "--json", "--", "t7"],
    ["ls", "--json", "--all", "--label", "kit.lead=core/t7", "--label", "kit.repo=/repo"],
    ["run", "--json", "--bg", "claude", "a;b"],
    ["send", "--json", "--if", "idle", "--", "t7", "$(bad)"],
    ["kill", "--json", "--", "t7"],
    ["rm", "--json", "--", "t7"],
    ["label", "--json", "--", "t7", "kit.task=#7"],
    ["read", "--json", "--lines", "5", "--", "t7"],
    ["put", "--json", "--", "t7", "/brief"],
  ]);
});
test("errors", () => {
  for (const [exitCode, kind] of [
    [3, "not_found"],
    [7, "needs_target"],
    [9, "blocked"],
    [10, "status_mismatch"],
    [11, "finished"],
  ] as const) {
    try {
      hcGet(
        () => ({
          exitCode,
          stdout: "",
          stderr: JSON.stringify({ error: { kind, message: "problem", hint: "fix" } }),
        }),
        "t7",
      );
      throw new Error("must fail");
    } catch (e) {
      expect(e).toBeInstanceOf(HcError);
      expect(e).toMatchObject({ kind, message: "problem", hint: "fix", exitCode });
    }
  }
  expect(() => hcGet(() => ({ exitCode: 1, stdout: "", stderr: "bad\nmore" }), "t7")).toThrow(
    "bad",
  );
  expect(() => hcGet(() => ({ exitCode: null, stdout: "", stderr: "" }), "t7")).toThrow(HcError);
  expect(() => hcGet(runner({}), "t7")).toThrow(HcError);
  expect(() => hcGet(() => ({ exitCode: 0, stdout: "bad", stderr: "" }), "t7")).toThrow(HcError);
});
test("default runner uses fake hc on PATH and timeout", () => {
  const dir = tempDir(),
    file = join(dir, "hc"),
    log = join(dir, "args");
  writeFileSync(file, '#!/bin/sh\nprintf "%s\\n" "$@" > "$HC_TEST_LOG"\nprintf \'{"ok":true}\'\n');
  chmodSync(file, 0o755);
  const path = process.env.PATH,
    oldLog = process.env.HC_TEST_LOG;
  try {
    process.env.PATH = dir;
    process.env.HC_TEST_LOG = log;
    expect(defaultHcRunner(["a;b", "two words"]).stdout).toBe('{"ok":true}');
    expect(readFileSync(log, "utf8")).toBe("a;b\ntwo words\n");
    writeFileSync(file, '#!/bin/sh\nIFS= read -r line\nprintf "%s" "$line"\n');
    expect(defaultHcRunner(["file", "write"], { stdin: "private brief\n" }).stdout).toBe(
      "private brief",
    );
    writeFileSync(file, "#!/bin/sh\nwhile :; do :; done\n");
    expect(() => hcGet((args) => defaultHcRunner(args, { timeoutMs: 10 }), "t7")).toThrow(HcError);
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    if (oldLog === undefined) delete process.env.HC_TEST_LOG;
    else process.env.HC_TEST_LOG = oldLog;
  }
});
test("a runner with its own environment gives hc that environment, and this process keeps its own", () => {
  const dir = tempDir(),
    file = join(dir, "hc");
  writeFileSync(file, '#!/bin/sh\nprintf "%s" "$HC_SOCKET"\n');
  chmodSync(file, 0o755);
  const path = process.env.PATH,
    socket = process.env.HC_SOCKET;
  try {
    process.env.PATH = dir;
    delete process.env.HC_SOCKET;
    expect(hcRunnerWith({ ...process.env, HC_SOCKET: "/core/a.sock" })(["ls"]).stdout).toBe(
      "/core/a.sock",
    );
    expect(process.env.HC_SOCKET).toBeUndefined();
    expect(defaultHcRunner(["ls"]).stdout).toBe("");
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    if (socket === undefined) delete process.env.HC_SOCKET;
    else process.env.HC_SOCKET = socket;
  }
});
test("hc that cannot be started is an HcError of kind missing", () => {
  const dir = tempDir(),
    path = process.env.PATH;
  try {
    process.env.PATH = dir;
    expect(() => defaultHcRunner(["ls"])).toThrow(expect.objectContaining({ kind: "missing" }));
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  }
});

test("on Windows a core is stopped when hc's status of it fails: a named pipe is no file", () => {
  const calls: string[][] = [];
  const status =
    (exitCode: number): HcRunner =>
    (args) => {
      calls.push(args);
      return { exitCode, stdout: "", stderr: "" };
    };
  const pipe = "\\\\.\\pipe\\herdr-core-user-default.sock";
  expect(coreStopped(pipe, "win32", status(0))).toBe(false);
  expect(coreStopped(pipe, "win32", status(9))).toBe(true);
  expect(calls).toEqual([
    ["server", "status", "--json"],
    ["server", "status", "--json"],
  ]);
});
