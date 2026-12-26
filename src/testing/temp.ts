import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { withSlashes } from "../path-compare";
import { shellQuote } from "../shell/quote";
import { systemPath, writeFakeProgram } from "./fake-program";

const created: string[] = [];

/** A fresh temp folder (real path: no symlinks, no 8.3 short names), removed after each test. */
export function tempDir(label = "test"): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `cc-smart-dev-kit-${label}-`)));
  created.push(dir);
  return dir;
}

/**
 * A path with `/` on Windows too: how git prints one, so what a note or a message built from
 * `git worktree list` or `rev-parse` holds, and how Claude Code names a plugin folder to a hook.
 */
export function slashPath(path: string): string {
  return withSlashes(path);
}

const opened: { close(): void }[] = [];

/**
 * Closes `handle` (a database in a temp folder) before the temp folders go, when the test did not:
 * Windows cannot delete a file that is still open.
 */
export function closedWithTemp<T extends { close(): void }>(handle: T): T {
  opened.push(handle);
  return handle;
}

/** How long a folder may stay in use after its test: Windows holds a program's file as it ends. */
const BUSY_FOLDER_MS = 5_000;

/** Bun's `rmSync` ignores `maxRetries`, so the wait is written here. */
function removeFolder(dir: string): void {
  const end = Date.now() + BUSY_FOLDER_MS;
  for (;;) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const busy =
        process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EBUSY";
      if (!busy || Date.now() >= end) throw error;
      Bun.sleepSync(50);
    }
  }
}

/** Removes every temp folder made so far. Runs after each test (bunfig.toml preloads setup.ts). */
export function removeTempDirs(): void {
  for (const handle of opened.splice(0)) handle.close();
  for (const dir of created.splice(0)) removeFolder(dir);
}

/**
 * Runs `run` while no temp folder can be made: the variable that names it points at a folder
 * that is not there (TMPDIR on Linux and macOS, TEMP and TMP on Windows).
 */
export function withoutTempFolder<T>(run: () => T): T {
  const names = ["TMPDIR", "TEMP", "TMP"];
  const before = names.map((name) => process.env[name]);
  const missing = join(tempDir("tmp"), "missing");
  for (const name of names) process.env[name] = missing;
  try {
    return run();
  } finally {
    for (const [at, name] of names.entries()) {
      const value = before[at];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/**
 * A PATH with `dir` first and, of the system's programs, git: `gh` is not found. Linux and macOS
 * link git into `dir`, since its own folder may hold a real `gh`. On Windows git comes with the
 * system's basics (`systemPath`): it starts its own helpers through `sh`.
 */
export function pathWithGit(dir: string): string {
  if (process.platform === "win32") return [dir, ...systemPath()].join(delimiter);
  const git = Bun.which("git");
  if (git === null) throw new Error("this test needs git");
  linkProgram(dir, "git", git);
  return dir;
}

/**
 * Variables a test never inherits from the process that runs it: the Claude session that
 * started the suite, and the desktop it is on. A hook reads them as facts about the machine (a
 * background session, an SSH terminal, a desktop), so a suite run from inside Claude Code would
 * otherwise test another machine than CI. A test that wants one sets it on its own env.
 */
const SESSION_VARIABLES: readonly string[] = [
  "CLAUDECODE",
  "TERM_PROGRAM",
  "LC_TERMINAL",
  "TMUX",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  // Claude Code's Bash tool timeouts: the job route reads them for the timeout it asks for.
  "BASH_DEFAULT_TIMEOUT_MS",
  "BASH_MAX_TIMEOUT_MS",
];
const SESSION_PREFIXES: readonly string[] = [
  "ANTHROPIC_",
  // The kit's own variables (the hook log, a guard's time budget): the session that runs the
  // suite may have set them. A test that wants one of these sets it itself.
  "CC_SMART_DEV_KIT_",
  "CLAUDE_",
  // Herdr's own: a suite run in a Herdr terminal must not hand its token and ids to a hook test.
  "HC_",
  "OSC7577_",
  "SSH_",
  "WARP_",
];

/**
 * The environment without any GIT_* variable, so git in a test never reaches a real repo; and
 * without the Claude session's own variables (`SESSION_VARIABLES`, `SESSION_PREFIXES`), the
 * kit's own included, so a test run from a session sees the same clean machine as CI. `CLAUDE_PROJECT_DIR` goes
 * with them: a test run from a session must not read that session's project. A test that wants
 * one of the kit's variables sets it on its own environment. On Windows the search path is
 * always named `PATH`: the system's own name is `Path`, and a test that adds `PATH` beside it
 * would leave the child two.
 */
export function cleanGitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("GIT_")) continue;
    if (SESSION_VARIABLES.includes(key)) continue;
    if (SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    env[process.platform === "win32" && key.toUpperCase() === "PATH" ? "PATH" : key] = value;
  }
  return {
    ...env,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

/** Runs git in `cwd`; throws with git's own message when it fails. */
export function git(cwd: string, ...args: string[]): string {
  return runTestGit(cwd, args, cleanGitEnv());
}

/**
 * Runs git in `cwd` with `date` as the author and committer date of any commit it makes. Git
 * orders commits by that date, so a test whose history depends on the order pins it here
 * rather than on the wall clock, which can cross a second between two commits.
 */
export function gitAt(date: string, cwd: string, ...args: string[]): string {
  return runTestGit(cwd, args, {
    ...cleanGitEnv(),
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

function runTestGit(cwd: string, args: string[], env: Record<string, string>): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

/**
 * Puts the real `program` into `dir` as `name`, for a test's own PATH: a link to it, or on
 * Windows, where a link needs a right an account may not have, a fake that runs it.
 */
export function linkProgram(dir: string, name: string, program: string): void {
  if (process.platform === "win32") {
    writeFakeProgram(dir, name, `exec ${shellQuote(program)} "$@"`);
  } else symlinkSync(program, join(dir, name));
}

/**
 * The environment with a `git` first on PATH that says it is `version` (`git --version`) and
 * runs the real git for everything else: how a check for an older git is tested on a new one.
 */
export function withGitVersion(
  env: Record<string, string>,
  version: string,
): Record<string, string> {
  const dir = tempDir("old-git");
  const real = Bun.which("git") ?? "/usr/bin/git";
  writeFakeProgram(
    dir,
    "git",
    `if [ "$1" = "--version" ]; then echo "git version ${version}"; exit 0; fi\nexec ${shellQuote(real)} "$@"`,
  );
  return { ...env, PATH: `${dir}${delimiter}${env.PATH ?? ""}` };
}
