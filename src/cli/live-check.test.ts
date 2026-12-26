/**
 * `doctor --live` with a fake `claude` first on PATH: it never reaches a model. The fake
 * plays Claude Code's part for `-p`: the plugin's SessionStart hook; then the worktree,
 * made by Claude Code itself (`.claude/worktrees/<name>`); the plugin's job-route hook before a
 * Bash call in that worktree; then the removal, by Claude Code. So the check reads real hook
 * runs from the log. The test HOME holds a launcher that runs this repo's CLI.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { VERSION } from "../build-info";
import { shellQuote } from "../shell/quote";
import { writeFakeProgram } from "../testing/fake-program";
import { subprocessGuard } from "../testing/port-guard";
import { cleanGitEnv, tempDir } from "../testing/temp";
import { cacheMissRecordFile } from "./cache-miss";
import {
  cacheMissLine,
  installedClaudeVersion,
  LIVE_NAME,
  type LiveDeps,
  type LiveRunner,
  liveRecordFile,
  parseClaudeVersion,
  readLiveRecord,
  runLiveCheck,
} from "./live-check";
import { cliPaths } from "./paths";

const ENTRIES = join(import.meta.dir, "..", "entries");

/**
 * The fake claude, as a bun script. FAKE_CLAUDE_MODE: "play" does it all; "nothing" runs no
 * hook and makes no worktree; "keep" removes nothing; "stay" never enters the worktree.
 */
const FAKE = `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const mode = process.env.FAKE_CLAUDE_MODE;
if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(args) + "\\n");
if (args[0] === "--version") { console.log("2.1.300 (Claude Code)"); process.exit(0); }
if (mode === "nothing") { console.log("done"); process.exit(0); }
const cwd = process.cwd();
const env = process.env;
const guardArgs = (env.FAKE_GUARD_ARGS ?? "").split(" ").filter(Boolean);
const spawn = (argv, at, input) => Bun.spawnSync(argv, {
  cwd: at, env, stdin: Buffer.from(JSON.stringify(input ?? {})), stdout: "pipe", stderr: "pipe",
});
const plugin = (name, input, at) => spawn(["bun", ...guardArgs, env.FAKE_ENTRIES + "/" + name + ".ts"], at, input);
const git = (at, ...a) => spawn(["git", ...a], at);
const name = /name "([^"]+)"/.exec(args.at(-1))[1];
plugin("worktree-leftovers", { hook_event_name: "SessionStart", session_id: "s", cwd, source: "startup" }, cwd);
// Joined, never glued: Claude Code gives a hook the folder with the system's own separator.
const folder = path.join(cwd, ".claude", "worktrees", name);
git(cwd, "worktree", "add", "-q", "-b", "worktree-" + name, folder);
const at = mode === "stay" ? cwd : folder;
plugin("job-route", { hook_event_name: "PreToolUse", session_id: "s", cwd: at, tool_name: "Bash", tool_input: { command: "git status" } }, at);
if (mode !== "keep") {
  git(cwd, "worktree", "remove", folder);
  git(cwd, "branch", "-D", "worktree-" + name);
}
console.log("done");
`;

function fakeClaude(mode: "play" | "nothing" | "keep" | "stay") {
  const home = tempDir("live-home");
  const bin = tempDir("live-bin");
  const script = join(bin, "fake-claude.js");
  writeFileSync(script, FAKE);
  writeFakeProgram(
    bin,
    "claude",
    `exec ${shellQuote(process.execPath)} ${shellQuote(script)} "$@"`,
  );
  const guard = subprocessGuard();
  // The launcher a project's hooks run: here, this repo's CLI. `process.execPath`, never
  // `bun`: the CLI refuses a Bun older than 1.4.3, and PATH's bun may be another one.
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  writeFileSync(
    join(home, ".local", "bin", "cc-smart-dev-kit"),
    `#!/bin/sh\nexec "${process.execPath}" ${guard.args.join(" ")} "${join(ENTRIES, "cli.ts")}" "$@"\n`,
  );
  chmodSync(join(home, ".local", "bin", "cc-smart-dev-kit"), 0o755);
  const calls = join(bin, "calls.log");
  const env: Record<string, string> = {
    ...cleanGitEnv(),
    ...guard.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
    FAKE_CLAUDE_MODE: mode,
    FAKE_CLAUDE_LOG: calls,
    FAKE_ENTRIES: ENTRIES,
    FAKE_GUARD_ARGS: guard.args.join(" "),
  };
  // The settings the live check wrote into the temp repo, as they were when a session ran
  // there: the check removes the temp folder, so they are read on the way past.
  const settings: string[] = [];
  const run: LiveRunner = (argv, { cwd, env: runEnv, timeoutMs }) => {
    if (argv[0] === "claude") {
      const written = join(cwd, ".claude", "settings.json");
      if (existsSync(written)) settings.push(readFileSync(written, "utf8"));
    }
    const result = Bun.spawnSync(argv, {
      cwd,
      env: runEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: timeoutMs,
    });
    return {
      exitCode: result.exitCode ?? 1,
      output: `${result.stdout.toString()}${result.stderr.toString()}`,
    };
  };
  const deps: LiveDeps = { pluginDir: "/plugins/cc-smart-dev-kit", run };
  return { env, run, calls, settings, paths: cliPaths(env), deps };
}

// Each folder of a line as `…/`: written with `/` first, and a Windows drive goes with it.
const shown = (lines: Array<{ ok: boolean; text: string }>) =>
  lines.map(
    (line) =>
      `${line.ok ? "✓" : "✗"} ${line.text.replaceAll("\\", "/").replace(/(?:[A-Za-z]:)?\/[^ ]*\//g, "…/")}`,
  );

describe("doctor --live", () => {
  test("a Claude Code that runs the hooks: every check passes, and the version is recorded", () => {
    const { env, calls, settings, paths, deps } = fakeClaude("play");
    const lines = runLiveCheck(paths, env, deps);
    expect(shown(lines)).toEqual([
      "✓ live, Claude Code's worktrees: the hooks fired (SessionStart, PreToolUse)",
      "✓ live, Claude Code's worktrees: the job-route hook read the command line (it weighed it) before the Bash call",
      `✓ live, Claude Code's worktrees: no WorktreeCreate hook ran; Claude Code made …/${LIVE_NAME}, and the session worked there`,
      `✓ live, Claude Code's worktrees: ExitWorktree removed the folder and the branch worktree-${LIVE_NAME}`,
      "✓ live: passed on Claude Code 2.1.300; recorded",
    ]);
    expect(readLiveRecord(paths.stateDir)).toEqual({
      claudeCode: "2.1.300",
      plugin: VERSION,
      passedAt: expect.any(String),
    });
    // The repo the check makes wires no hook of its own: Claude Code makes the worktree.
    expect(settings).toEqual([]);
    // Each session: this plugin folder, three tools, permission for exactly the calls it
    // makes (no mode that skips the checks), no MCP servers, the prompt last.
    const sessions = readFileSync(calls, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[])
      .filter((args) => args[0] === "-p");
    expect(sessions).toHaveLength(1);
    for (const session of sessions) {
      expect(session.slice(0, -1)).toEqual([
        "-p",
        "--plugin-dir",
        "/plugins/cc-smart-dev-kit",
        "--tools",
        "EnterWorktree,ExitWorktree,Bash",
        "--allowedTools",
        "EnterWorktree,ExitWorktree,Bash(git status:*)",
        "--strict-mcp-config",
        "--no-session-persistence",
      ]);
    }
  });

  test("a Claude Code that runs no hooks and makes no worktree: each check fails, nothing is recorded", () => {
    const { env, paths, deps } = fakeClaude("nothing");
    const lines = runLiveCheck(paths, env, deps);
    expect(lines.filter((line) => !line.ok)).toHaveLength(4);
    expect(lines[0]?.text).toBe(
      "live, Claude Code's worktrees: no SessionStart, PreToolUse hook ran. claude exited 0: done",
    );
    expect(shown(lines)[1]).toBe(
      "✗ live, Claude Code's worktrees: the job-route hook never ran: its log names no weight. claude exited 0: done",
    );
    expect(shown(lines)[3]).toBe(
      `✗ live, Claude Code's worktrees: after ExitWorktree (the session never worked in it) the folder is gone, the branch is gone`,
    );
    expect(existsSync(liveRecordFile(paths.stateDir))).toBe(false);
  });

  test("a session that never entered the worktree fails the 'worked there' checks", () => {
    const { env, paths, deps } = fakeClaude("stay");
    const lines = shown(runLiveCheck(paths, env, deps));
    expect(lines[2]).toBe(
      `✗ live, Claude Code's worktrees: the job-route hook ran in …/plain; expected Claude Code's own …/${LIVE_NAME}`,
    );
  });

  test("a worktree that was not removed fails the removal checks", () => {
    const { env, paths, deps } = fakeClaude("keep");
    const lines = shown(runLiveCheck(paths, env, deps));
    expect(lines[3]).toBe(
      `✗ live, Claude Code's worktrees: after ExitWorktree the folder is still there, the branch worktree-${LIVE_NAME} is still there`,
    );
    expect(existsSync(liveRecordFile(paths.stateDir))).toBe(false);
  });

  test("no Claude Code: one failed line", () => {
    const { env, paths, deps } = fakeClaude("play");
    const lines = runLiveCheck(paths, env, {
      ...deps,
      run: () => ({ exitCode: 127, output: "claude: not found" }),
    });
    expect(lines).toEqual([
      {
        ok: false,
        text: "live: `claude --version` gave no version",
        fix: "install Claude Code, or put its `claude` command on PATH",
      },
    ]);
  });

  test("parseClaudeVersion", () => {
    expect(parseClaudeVersion("2.1.300 (Claude Code)\n")).toBe("2.1.300");
    expect(parseClaudeVersion("nope")).toBeNull();
  });

  test("installedClaudeVersion: a start that failed names no version, whatever its error says", async () => {
    const read = (exitCode: number, output: string) =>
      installedClaudeVersion(async () => ({ exitCode, output }));
    expect(await read(0, "2.1.358 (Claude Code)\n")).toBe("2.1.358");
    expect(await read(1, "error: claude requires Node.js 18.0.0 or newer\n")).toBeNull();
  });

  test("a broken record reads as none", () => {
    const dir = tempDir("state");
    writeFileSync(liveRecordFile(dir), "{ broken");
    expect(readLiveRecord(dir)).toBeNull();
  });

  test("2.2.0: the last prompt-cache miss a status line recorded, as information, when there is one", () => {
    const dir = tempDir("state");
    // 2025-10-15 10:00 UTC: another day than the clock below, so the date shows.
    const at = Date.UTC(2025, 9, 15, 10, 0, 0) / 1000;
    const now = Date.UTC(2025, 9, 16, 9, 0, 0);
    expect(cacheMissLine(dir, now)).toBeNull();
    writeFileSync(cacheMissRecordFile(dir), JSON.stringify({ at, causes: ["tools_changed"] }));
    expect(cacheMissLine(dir, now)).toEqual({
      info: true,
      ok: true,
      text: "live: the last prompt-cache miss a status line showed: tools_changed, at Oct 15 10:00",
    });
    writeFileSync(cacheMissRecordFile(dir), JSON.stringify({ at, causes: null }));
    expect(cacheMissLine(dir, now)?.text).toBe(
      "live: the last prompt-cache miss a status line showed: cause not known, at Oct 15 10:00",
    );
  });

  test("2.2.0: the live check ends with that line", () => {
    const { env, paths, deps } = fakeClaude("nothing");
    mkdirSync(paths.stateDir, { recursive: true });
    const at = Date.UTC(2025, 9, 15, 10, 0, 0) / 1000;
    writeFileSync(
      cacheMissRecordFile(paths.stateDir),
      JSON.stringify({ at, causes: ["tools_changed"] }),
    );
    const lines = runLiveCheck(paths, env, deps);
    expect(lines.at(-1)).toEqual({
      info: true,
      ok: true,
      text: "live: the last prompt-cache miss a status line showed: tools_changed, at Oct 15 10:00",
    });
  });
});
