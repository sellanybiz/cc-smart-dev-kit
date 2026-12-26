/**
 * The facts about the machine that `worktrees --clean` judges: which Docker containers use a
 * worktree's files, and which programs run from inside it.
 *
 * WHY A PROCESS MATTERS
 *   Removing a worktree a program is using loses that program's files under it — a dev server
 *   started there, an editor, a background command — and on Windows the removal stops half
 *   way and leaves a folder nobody tracks (measured in the project this was ported from,
 *   2026-10-05: a git hook was running `lefthook.exe` from inside the worktree being removed).
 *   So the command asks, and keeps the worktree while something uses it.
 *
 *   Two probes, because they see different things:
 *   - the COMMAND LINES of the running processes (`ps -ww -axo pid=,ppid=,args=` on macOS and
 *     Linux, `Get-CimInstance Win32_Process` on Windows): a program STARTED FROM a file inside
 *     the worktree names that file;
 *   - the WORKING FOLDER of each process (Linux only, `/proc/<pid>/cwd`): a dev server started
 *     with `cd <worktree> && …` names the worktree nowhere in its command line.
 *
 *   The tools this scan runs itself are left out (`git`, `docker`, `ps`, `powershell`): they
 *   are short-lived children of this command, and a `git status` in a worktree would
 *   otherwise keep it forever.
 *
 *   So is the command that is ASKING — `cc-smart-dev-kit worktrees --remove <path>` names the
 *   path in its own command line, and the shell that ran it, and the session above that, name
 *   it in theirs. None of them works in the worktree; they only asked about it. That is why
 *   each program's parent pid is read too: `programsInside` walks the chain up from this
 *   process, and leaves it out of the COMMAND-LINE match alone. A working folder still counts
 *   for every one of them (Linux), so the session or the shell that really sits in the
 *   worktree keeps it.
 *
 * Windows has no `ps` and no `/proc`: there the programs are known by the file they were
 * started from alone — and a folder a program still uses cannot be renamed there anyway, so
 * the move that starts a removal fails and nothing is touched. Only then are the command lines
 * read too, to name who holds it (`commandLinePrograms`).
 */
import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { IGNORE_CASE, isInside, realPath } from "../hooks/git";
import { procPids } from "../machine/proc";
import { isInsideOnDisk } from "../path-compare";
import { programName as shellName } from "../shell/program-name";

/** How long one docker command may take. Docker Desktop that is still starting can hang. */
const DOCKER_TIMEOUT_MS = 5000;

/** How long listing the running programs may take. */
const PROGRAMS_TIMEOUT_MS = 15_000;

/**
 * What lists the running programs on Linux and macOS. `-ax` is the selection: without one, `ps`
 * lists only the processes of the caller's own terminal, and a command run from the Bash tool has
 * none — the session's Claude Code process, its MCP servers and any program started in a terminal
 * would be missing (measured on Linux: 219 processes without it, 580 with it).
 */
export const PS_PROGRAMS_ARGV = ["ps", "-ww", "-axo", "pid=,ppid=,args="];

/** The part of a finished child process this file reads. */
export interface SpawnedOutput {
  exitCode: number | null;
  stdout: { toString(): string };
}

/** Runs a command and waits; `runningPrograms` takes it as a parameter so a test sees the argv. */
export type SpawnSync = (argv: readonly string[]) => SpawnedOutput;

function spawnPrograms(argv: readonly string[]): SpawnedOutput {
  return Bun.spawnSync([...argv], {
    stderr: "pipe",
    stdout: "pipe",
    timeout: PROGRAMS_TIMEOUT_MS,
  });
}

/** A program running on this machine, and how it is known: its command line, or its folder. */
export interface RunningProgram {
  /** The file it was started from, when the command line says (null: only its folder is known). */
  path: null | string;
  pid: number;
  /**
   * The process that started it, when the listing says; absent when unknown. `programsInside`
   * walks it up from this process, to tell the command that ASKED about a worktree — one whose
   * own command line names it — from a program that uses it.
   */
  parentPid?: number;
  /** The folder it works in, when that could be read (Linux only); absent when unknown. */
  cwd?: string;
}

/**
 * What `docker inspect --format` is asked for: each container's name and mounts, one JSON
 * array a line. Only these two — a container's full record also carries its environment,
 * which holds keys. No quote or `|` in it: on Windows `docker` may be a `.cmd` file, and Bun
 * refuses to pass those characters to one.
 */
export const CONTAINER_FORMAT = "[{{json .Name}},{{json .Mounts}}]";

/** A Docker container, running or stopped, and the sources of its bind mounts. */
export interface ContainerMounts {
  /** Without the `/` Docker puts in front. */
  name: string;
  /** Each bind mount's source, in the form Docker reports it. */
  sources: string[];
}

/**
 * Reads the answer to `docker inspect --format CONTAINER_FORMAT`. Only bind mounts count: a
 * named volume lives in Docker's own storage, never in a worktree. Null when a line does not
 * read — then nobody can say which files the containers use.
 */
export function parseContainerMounts(output: string): ContainerMounts[] | null {
  const containers: ContainerMounts[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return null;
    }
    if (!Array.isArray(value)) return null;
    const [name, mounts] = value as unknown[];
    if (typeof name !== "string") return null;
    if (mounts !== null && !Array.isArray(mounts)) return null;
    const listed: unknown[] = mounts ?? [];
    const sources: string[] = [];
    for (const mount of listed) {
      if (typeof mount !== "object" || mount === null) return null;
      const { Source, Type } = mount as Record<string, unknown>;
      if (Type === "bind" && typeof Source === "string") sources.push(Source);
    }
    containers.push({ name: name.replace(/^\//, ""), sources });
  }
  return containers;
}

/**
 * A bind mount's source as a path on this machine. Docker keeps the form it was given
 * (docker/for-win#13432). On Windows that is mostly `D:\a\b`, but a drive can also come as
 * `/d/a/b` (Git Bash), `/mnt/d/a/b` (WSL), or `/run/desktop/mnt/host/d/a/b` and
 * `/host_mnt/d/a/b` (Docker Desktop's own view of the drive). Elsewhere the source is the path.
 */
export function hostPath(source: string, windows: boolean): string {
  if (!windows) return source;
  const drive = /^\/(?:run\/desktop\/mnt\/host\/|host_mnt\/|mnt\/)?([a-zA-Z])(\/.*)?$/.exec(source);
  if (drive?.[1] === undefined) return source;
  return `${drive[1].toUpperCase()}:${drive[2] ?? "/"}`;
}

/**
 * The containers that mount the worktree or something inside it, by name. Removing the folder
 * takes their files away, and Docker cannot start them again. A container that mounts a
 * folder ABOVE the worktree does not count: its mount survives, and counting it would keep
 * every worktree under that folder for good.
 *
 * Both sides are compared as REAL paths: a worktree may be reached through a symlink — `git
 * worktree list` prints the path it was made with — while Docker reports the physical one,
 * and the comparison must see them as one place.
 */
export function containersUsing(
  worktree: string,
  containers: ContainerMounts[],
  ignoreCase = IGNORE_CASE,
): string[] {
  const real = realPath(worktree);
  return containers
    .filter((container) =>
      container.sources.some((source) =>
        isInside(realPath(hostPath(source, ignoreCase)), real, ignoreCase),
      ),
    )
    .map((container) => container.name);
}

/**
 * `<pid><tab><parent pid><tab><file>` lines, the shape PowerShell is asked for. A line that
 * does not hold all three is skipped: it names no file, and there is no folder here to fall
 * back on.
 */
export function parsePrograms(lines: string): RunningProgram[] {
  const programs: RunningProgram[] = [];
  for (const line of lines.split(/\r?\n/)) {
    const fields = line.split("\t");
    const pid = Number(fields[0]?.trim() ?? "");
    const parentPid = Number(fields[1]?.trim() ?? "");
    const path = fields.slice(2).join("\t").trim();
    if (!Number.isInteger(pid) || pid <= 0) continue;
    // pid 1's parent is 0; a process whose parent is unknown is not printed this way.
    if (!Number.isInteger(parentPid) || parentPid < 0) continue;
    if (path === "") continue;
    programs.push({ parentPid, path, pid });
  }
  return programs;
}

/**
 * `<pid><spaces><parent pid><spaces><the whole command line>` lines, the shape
 * `PS_PROGRAMS_ARGV` prints. A process with no arguments left prints its pid and its
 * parent alone, and the parent pid is no file: such a line is skipped, and on Linux its working
 * folder (`/proc/<pid>/cwd`) still says whether it uses a worktree.
 */
export function parseCommandLines(lines: string): RunningProgram[] {
  const programs: RunningProgram[] = [];
  for (const line of lines.split(/\r?\n/)) {
    const text = line.trim();
    if (text === "") continue;
    const afterPid = text.indexOf(" ");
    if (afterPid === -1) continue;
    const pid = Number(text.slice(0, afterPid));
    const rest = text.slice(afterPid + 1).trimStart();
    const afterParent = rest.indexOf(" ");
    if (afterParent === -1) continue;
    const parentPid = Number(rest.slice(0, afterParent));
    const path = rest.slice(afterParent + 1).trim();
    // `ps` prints our own `ps` too; it names no worktree folder, so it falls out anyway.
    if (!Number.isInteger(pid) || pid <= 0) continue;
    if (!Number.isInteger(parentPid) || parentPid < 0) continue;
    if (path === "") continue;
    programs.push({ parentPid, path, pid });
  }
  return programs;
}

/**
 * Does a command line name `folder` — the folder itself, or a path inside it? A command line
 * is not a path, so the folder has to appear with a boundary after it: `/work/app-wt-x` in
 * `/work/app-wt-x/server.ts` counts, and the same text in `/work/app-wt-xyz` does not.
 */
export function mentions(line: string, folder: string): boolean {
  const form = (text: string) => text.replace(/\\/g, "/");
  const inFolder = form(line);
  const at = form(folder).replace(/\/+$/, "").toLowerCase();
  const lower = inFolder.toLowerCase();
  for (let index = lower.indexOf(at); index !== -1; index = lower.indexOf(at, index + 1)) {
    const after = inFolder[index + at.length];
    if (after === undefined || after === "/" || after === " " || after === "'" || after === '"') {
      return true;
    }
  }
  return false;
}

/**
 * The pids of `pid` and of every process that started it, up to pid 1, as far as the listing
 * says — the chain one command runs in. A pid that appears twice ends the walk (a reused pid
 * is no descent), and a process the listing does not hold contributes nothing.
 */
function lineage(programs: RunningProgram[], pid: number): Set<number> {
  const parents = new Map<number, number>();
  for (const program of programs) {
    if (program.parentPid !== undefined) parents.set(program.pid, program.parentPid);
  }
  const chain = new Set<number>([pid]);
  let at = pid;
  for (;;) {
    // pid 1's parent is 0: the chain ends there.
    const parent = parents.get(at);
    if (parent === undefined || parent <= 0 || chain.has(parent)) break;
    chain.add(parent);
    at = parent;
  }
  return chain;
}

/** The tools this scan runs itself: short-lived children that would otherwise keep a worktree. */
const OUR_TOOLS = new Set(["git", "docker", "ps", "powershell", "pgrep"]);

/**
 * The name a line prints for a program: the file it was started from, without its folder, or
 * its pid when only its working folder is known. A Windows file may be quoted, and its folder
 * may hold spaces.
 */
export function programName(program: RunningProgram): string {
  const path = program.path ?? "";
  const windowsFile =
    /^"([^"]*)"/.exec(path)?.[1] ?? /^[a-z]:[\\/].*?\.exe(?=[\s"]|$)/i.exec(path)?.[0];
  const file = windowsFile ?? path.split(/[\s"'`]/)[0] ?? "";
  const base = file.replace(/^.*[\\/]/, "");
  return base === "" ? `pid ${String(program.pid)}` : base;
}

/**
 * The session that removes its own worktree (`--remove`, Linux): the pid of its Claude Code
 * process. Its own MCP servers keep working in the folder after ExitWorktree `keep`, and they
 * would hold it until the session ends (`programsUsing`).
 */
export interface OwnerSession {
  claudePid: number;
}

/** Program names that run commands for a person or a tool: a job under one is never an MCP server. */
const SHELL_NAMES = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "pwsh", "powershell"]);

/** The program's name without `.exe`, `.cmd` and the like, and without a login shell's `-`. */
function bareName(program: RunningProgram): string {
  return shellName(programName(program).replace(/^-/, ""));
}

function isShell(program: RunningProgram): boolean {
  return SHELL_NAMES.has(bareName(program));
}

/**
 * Is this a Claude Code process: `claude`, as `ps` prints its argv[0], or `claude.exe`. A
 * `node …/cli.js` launch differs.
 */
export function isClaude(program: RunningProgram): boolean {
  return bareName(program) === "claude";
}

/**
 * Is `program` a non-shell descendant of the owner's Claude Code process, with no shell in the
 * chain between them? That is how Claude Code starts an MCP server: a direct child, and the
 * server's own helpers below it. Claude Code runs every Bash-tool command as a shell child, so a
 * dev server, a Monitor or a background job always has a shell in its chain and is never
 * skipped. A chain the listing cannot follow to the owner's pid is not an owner's child.
 * The Claude process itself is not one, and neither is any other Claude process in the chain.
 *
 * Limit: Claude Code runs a Bash-tool command as a shell child, but an explicit `exec` in that
 * command replaces the shell, and the job then looks like a direct non-shell child of claude. A
 * program started that way, with only its working folder in the worktree, is skipped.
 */
function ownerChild(
  program: RunningProgram,
  byPid: ReadonlyMap<number, RunningProgram>,
  owner: OwnerSession,
): boolean {
  if (program.pid === owner.claudePid) return false;
  const seen = new Set<number>();
  let at = program;
  for (;;) {
    // Another Claude Code process below an MCP server is another session: it holds the folder.
    if (isShell(at) || isClaude(at)) return false;
    seen.add(at.pid);
    const parent = at.parentPid;
    if (parent === undefined) return false;
    if (parent === owner.claudePid) return true;
    const next = byPid.get(parent);
    if (next === undefined || seen.has(next.pid)) return false;
    at = next;
  }
}

/**
 * The programs of the listing that use `worktree`: one started from a file inside it (its
 * command line names it), or one whose working folder is inside it (Linux). The tools this scan
 * runs itself are left out.
 *
 * With `owner` (a session removing its own worktree), a program that is the owner's non-shell
 * child (`ownerChild`) and ties to the worktree by its working folder alone does not count. A
 * program that was STARTED FROM a file inside still does.
 *
 * So is `ownPid` — the process asking, this one by default — and every process that started
 * it: the command line of `cc-smart-dev-kit worktrees --remove <path>` names the worktree, and
 * so does the shell that ran it, and the session above that. They only asked about it, so
 * they never count. They still count when their WORKING FOLDER is inside the worktree: the
 * session or the shell that really sits there is what keeps it.
 *
 * A worktree can be reached through a symlink: `git worktree list` prints the path it was made
 * with, while `/proc/<pid>/cwd` — and a command line written from it — holds the physical one.
 * So the working folder is compared as a real path on both sides, and a command line is
 * matched against BOTH forms of the worktree.
 *
 * One home for the matching rule: `programsInside` names the same programs.
 */
export function programsUsing(
  programs: RunningProgram[],
  worktree: string,
  ignoreCase = IGNORE_CASE,
  ownPid = process.pid,
  owner?: OwnerSession,
): RunningProgram[] {
  const asking = lineage(programs, ownPid);
  const byPid = new Map(programs.map((program) => [program.pid, program]));
  const real = realPath(worktree);
  const forms = real === worktree ? [worktree] : [worktree, real];
  const found: RunningProgram[] = [];
  for (const program of programs) {
    const named = program.path !== null && forms.some((form) => mentions(program.path ?? "", form));
    const working = program.cwd !== undefined && isInside(realPath(program.cwd), real, ignoreCase);
    if (!named && !working) continue;
    // The chain that asked names the worktree only in its command line — unless one of them
    // works in it, and then `working` says so and it counts.
    if (!working && asking.has(program.pid)) continue;
    if (OUR_TOOLS.has(bareName(program))) continue;
    if (owner !== undefined && !named && ownerChild(program, byPid, owner)) continue;
    found.push(program);
  }
  return found;
}

/** The programs that use `worktree`, each once, sorted by name (`programsUsing`). */
export function programsInside(
  programs: RunningProgram[],
  worktree: string,
  ignoreCase = IGNORE_CASE,
  ownPid = process.pid,
  owner?: OwnerSession,
): string[] {
  const names = new Set<string>();
  for (const program of programsUsing(programs, worktree, ignoreCase, ownPid, owner)) {
    names.add(programName(program));
  }
  return [...names].sort();
}

/** One `docker` call. Null when Docker is not installed; not ok when it fails or takes too long. */
type DockerCall = (args: string[]) => null | { err: string; ok: boolean; out: string };

const docker: DockerCall = (args) => {
  try {
    const run = Bun.spawnSync(["docker", ...args], {
      stderr: "pipe",
      stdout: "pipe",
      timeout: DOCKER_TIMEOUT_MS,
      // The clean may run detached from a hook, with no console of its own on Windows.
      windowsHide: true,
    });
    return {
      err: run.stderr.toString().trim(),
      ok: run.exitCode === 0,
      out: run.stdout.toString().trim(),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return { err: String(error), ok: false, out: "" };
  }
};

/**
 * Docker's own words for "no engine is there": its local pipe or socket is missing, or nothing
 * listens on it. Any other failure may be an engine that runs and did not answer. The first is
 * Docker CLI 28 and newer, the second also older ones on Linux and in WSL, the third older ones
 * on Windows (in Windows' own language: in another it matches nothing, and the worktree stays).
 */
const NO_ENGINE = [
  /failed to connect to the docker API at (?:npipe|unix):\/\/\S+; check if the path is correct and if the daemon is running/,
  /Cannot connect to the Docker daemon at (?:npipe|unix):\/\/\S+\. Is the docker daemon running\?/,
  /open \/\/\.\/pipe\/\S+: The system cannot find the file specified\./,
];

/**
 * Every Docker container, running or stopped, with the sources of its bind mounts. A stopped
 * one counts: Docker starts it again by itself, and a source that is gone by then breaks it
 * (a local database stack once lost the files it mounts that way, after the worktree it had
 * been started from was removed).
 *
 * None when Docker is not installed, and when no engine is running (`NO_ENGINE`): then no
 * container uses a file. "unknown" when it does not answer — Docker Desktop still starting —
 * and then nothing may be removed.
 */
export function dockerMounts(call: DockerCall = docker): "unknown" | ContainerMounts[] {
  const listed = call(["ps", "--all", "--quiet", "--no-trunc"]);
  if (listed === null) return [];
  if (!listed.ok) return NO_ENGINE.some((words) => words.test(listed.err)) ? [] : "unknown";
  const ids = listed.out.split(/\s+/).filter((id) => id !== "");
  if (ids.length === 0) return [];
  // A container removed between the two calls fails this one: the next run asks again.
  const inspected = call(["inspect", "--format", CONTAINER_FORMAT, ...ids]);
  if (inspected === null || !inspected.ok) return "unknown";
  return parseContainerMounts(inspected.out) ?? "unknown";
}

/**
 * Prints `<pid><tab><parent pid><tab><file>` for every running program started from a file, in
 * UTF-8. The parent pid comes along so that the command line of the program asking, and of the
 * chain that started it, can be told from one that uses the worktree (`programsInside`).
 */
const LIST_PROGRAMS = listScript("ExecutablePath");

/**
 * The same lines with each program's whole command line in place of its file. Similar to
 * `src/browser/legacy.ts:WINDOWS_LIST`; not shared yet: that one prints no parent pid
 * (code-structure § 5).
 */
const LIST_COMMAND_LINES = listScript("CommandLine");

function listScript(property: "CommandLine" | "ExecutablePath"): string {
  return (
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
    `Get-CimInstance Win32_Process | Where-Object ${property} | ` +
    `ForEach-Object { "$($_.ProcessId)\`t$($_.ParentProcessId)\`t$($_.${property})" }`
  );
}

/** One PowerShell listing, parsed; "unknown" when it cannot be read. */
function listedByPowerShell(script: string): "unknown" | RunningProgram[] {
  try {
    const run = Bun.spawnSync(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], {
      stderr: "pipe",
      stdout: "pipe",
      timeout: PROGRAMS_TIMEOUT_MS,
      // The clean may run detached from a hook, with no console of its own on Windows.
      windowsHide: true,
    });
    return run.exitCode === 0 ? parsePrograms(run.stdout.toString()) : "unknown";
  } catch {
    // PowerShell missing or not starting: the safe answer keeps every worktree.
    return "unknown";
  }
}

/**
 * The running programs by their command lines (Windows): who names a folder, such as an editor
 * opened on a file in it. Only asked when git could not move the folder, to say who holds it.
 */
export function commandLinePrograms(): "unknown" | RunningProgram[] {
  return listedByPowerShell(LIST_COMMAND_LINES);
}

/** Every running process's working folder, from `/proc` (Linux), by pid. */
function cwdOf(pid: number): string | undefined {
  try {
    return readlinkSync(`/proc/${String(pid)}/cwd`);
  } catch {
    // Another user's process, or one that ended: nothing to see.
    return undefined;
  }
}

/**
 * Every running program that could use a worktree, with what is known about each. "unknown"
 * when they cannot be listed: then nothing may be removed.
 *
 * Linux reads both the command lines and each process's working folder; macOS reads the
 * command lines (no `/proc`); Windows reads the executable paths through PowerShell, since a
 * folder a program's file is in cannot be renamed there.
 */
export function runningPrograms(
  on: NodeJS.Platform = platform(),
  spawn: SpawnSync = spawnPrograms,
): "unknown" | RunningProgram[] {
  if (on === "win32") return listedByPowerShell(LIST_PROGRAMS);
  let lines: string;
  try {
    const run = spawn(PS_PROGRAMS_ARGV);
    if (run.exitCode !== 0) return "unknown";
    lines = run.stdout.toString();
  } catch {
    return "unknown";
  }
  const programs = parseCommandLines(lines);
  if (on !== "linux") return programs;
  for (const pid of procPids()) {
    const cwd = cwdOf(pid);
    if (cwd === undefined) continue;
    const known = programs.find((program) => program.pid === pid);
    if (known === undefined) programs.push({ cwd, path: null, pid });
    else known.cwd = cwd;
  }
  return programs;
}

/** Mount destinations from Linux mountinfo, including same-device bind mounts. */
export function parseMountPoints(text: string): string[] | null {
  const mounts: string[] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const fields = line.split(" ");
    const separator = fields.indexOf("-");
    const destination = fields[4];
    if (
      separator < 6 ||
      fields.length < separator + 4 ||
      !/^\d+$/.test(fields[0] ?? "") ||
      !/^\d+$/.test(fields[1] ?? "") ||
      !/^\d+:\d+$/.test(fields[2] ?? "") ||
      destination === undefined ||
      !destination.startsWith("/") ||
      /\\(?!040|011|012|134)/.test(destination)
    )
      return null;
    mounts.push(
      destination.replace(/\\(040|011|012|134)/g, (_, octal: string) =>
        String.fromCharCode(Number.parseInt(octal, 8)),
      ),
    );
  }
  return mounts.includes("/") ? mounts : null;
}

/**
 * The mount points of this machine (Linux), or a look into one folder for those inside it
 * (Windows, where they show only in the folder's own links: `linksLeadingOut`). "unknown" when
 * they cannot be read.
 */
export type Mounts =
  | "unknown"
  | readonly string[]
  | ((folder: string) => "unknown" | readonly string[]);

/**
 * Is the folder link at `path` one that removing `folder` must not take? On Windows a volume
 * mounted on a folder and a junction are both reparse points. One that Node cannot read as a
 * link is a mounted volume. A junction or a directory link counts when it leads outside, except
 * `node_modules`, the dependency link a removal takes as a link.
 */
function leadsOut(path: string, name: string, folder: string): boolean {
  const stat = lstatSync(path);
  // A file that is a reparse point (a cloud placeholder) mounts nothing.
  if (!stat.isSymbolicLink()) return stat.isDirectory();
  if (name === "node_modules") return false;
  try {
    if (statSync(path).isFile()) return false;
  } catch {
    // Its target is not there now (a disk that is not connected): judged by where it points.
  }
  const target = resolve(dirname(path), readlinkSync(path).replace(/^\\\\\?\\/, ""));
  return !isInsideOnDisk(realPath(target), realPath(folder));
}

/**
 * The folder links inside `folder` that keep it (`leadsOut`). No link is ever followed, and a
 * real `node_modules` folder is not read: what it links to are dependencies, and neither git
 * nor the kit's own removal follows a link. "unknown" when a folder cannot be read.
 */
export function linksLeadingOut(folder: string): "unknown" | string[] {
  const found: string[] = [];
  const folders = [folder];
  try {
    for (let at = folders.pop(); at !== undefined; at = folders.pop()) {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, entry.name);
        if (entry.isSymbolicLink()) {
          if (leadsOut(path, entry.name, folder)) found.push(path);
        } else if (entry.isDirectory() && entry.name !== "node_modules") {
          folders.push(path);
        }
      }
    }
  } catch {
    return "unknown";
  }
  return found;
}

/** One mount guard for worktrees and unregistered remnants. */
export function mountKeptWhy(worktree: string, mounts: Mounts): null | string {
  const listed = typeof mounts === "function" ? mounts(worktree) : mounts;
  if (listed === "unknown")
    return "its mount points could not be read, so it cannot be shown that nothing is mounted in it";
  // A look into the folder names only what is inside it, by the link's own path.
  const mounted =
    typeof mounts === "function"
      ? listed[0]
      : listed.find((path) => isInside(realPath(path), realPath(worktree)));
  return mounted === undefined ? null : `a mount point lies inside it: ${mounted}`;
}

/** Unknown on unsupported systems or an unreadable listing: never assume no mounts. */
export function mountPoints(on: NodeJS.Platform = platform()): Mounts {
  if (on === "win32") return linksLeadingOut;
  if (on !== "linux") return "unknown";
  try {
    return parseMountPoints(readFileSync("/proc/self/mountinfo", "utf8")) ?? "unknown";
  } catch {
    return "unknown";
  }
}
