// @bun
var __require = import.meta.require;

// src/build-info/names.ts
var MARKETPLACE = "cc-smart-dev-kit";
var PLUGIN = "cc-smart-dev-kit";
var PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
var COMMAND = "cc-smart-dev-kit";

// src/cli/paths.ts
import { join as join2, sep } from "path";

// src/gateway/paths.ts
import { homedir } from "os";
import { join } from "path";

// src/machine/host.ts
var TEST_HOST_VAR = "CC_SMART_DEV_KIT_TEST_HOST";
function hostPlatform(env = process.env) {
  const text = env[TEST_HOST_VAR];
  if (!text)
    return process.platform;
  const given = JSON.parse(text);
  return given.platform ?? process.platform;
}

// src/gateway/paths.ts
function homeDir(env = process.env) {
  if (env.HOME)
    return env.HOME;
  if (hostPlatform(env) === "win32" && env.USERPROFILE)
    return env.USERPROFILE;
  return homedir();
}
function routerPaths(env = process.env) {
  const home = homeDir(env);
  return {
    home,
    gatewayConfigFile: join(home, ".config", "cc-smart-dev-kit", "gateway.json"),
    gatewayStateFile: join(home, ".local", "state", "cc-smart-dev-kit", "gateway-state.json"),
    safetyChecksFile: join(home, ".local", "state", "cc-smart-dev-kit", "safety-checks.json"),
    historyDbFile: join(home, ".local", "state", "cc-smart-dev-kit", "history.db")
  };
}

// src/cli/paths.ts
function userConfigFile(env, home) {
  const dir = env.CLAUDE_CONFIG_DIR;
  return dir ? join2(dir, ".claude.json") : join2(home, ".claude.json");
}
function cliPaths(env = process.env) {
  if (env === null || typeof env !== "object" || Array.isArray(env)) {
    throw new TypeError(`cliPaths takes an environment object (like process.env), not ${env === null ? "null" : Array.isArray(env) ? "an array" : typeof env}`);
  }
  const router = routerPaths(env);
  const claudeConfigDir = env.CLAUDE_CONFIG_DIR || join2(router.home, ".claude");
  return {
    ...router,
    claudeConfigDir,
    settingsFile: join2(claudeConfigDir, "settings.json"),
    installedPluginsFile: join2(claudeConfigDir, "plugins", "installed_plugins.json"),
    pluginCacheDir: join2(claudeConfigDir, "plugins", "cache", MARKETPLACE, PLUGIN),
    knownMarketplacesFile: join2(claudeConfigDir, "plugins", "known_marketplaces.json"),
    projectsDir: join2(claudeConfigDir, "projects"),
    userConfigFile: userConfigFile(env, router.home),
    binDir: join2(router.home, ".local", "bin"),
    stateDir: join2(claudeConfigDir, "cc-smart-dev-kit"),
    dataDir: join2(router.home, ".local", "share", "cc-smart-dev-kit"),
    browserOutputDir: join2(router.home, ".local", "share", "cc-smart-dev-kit", "playwright-output"),
    browserTokenFile: join2(router.home, ".config", "cc-smart-dev-kit", "playwright-extension.token"),
    routerCopy: join2(router.home, ".local", "share", "cc-smart-dev-kit", "router.js"),
    routerTaskFile: join2(router.home, ".local", "share", "cc-smart-dev-kit", "router-task.xml"),
    omnirouteTaskFile: join2(router.home, ".local", "share", "cc-smart-dev-kit", "omniroute-task.xml"),
    portalCopy: join2(router.home, ".local", "share", "cc-smart-dev-kit", "portal.js"),
    portalUiFolder: join2(router.home, ".local", "share", "cc-smart-dev-kit", "portal-ui"),
    gitHooksFolder: join2(router.home, ".local", "share", "cc-smart-dev-kit", "git-hooks"),
    portalProjectsFile: join2(claudeConfigDir, "cc-smart-dev-kit", "portal-projects.json"),
    portalLogFile: join2(claudeConfigDir, "cc-smart-dev-kit", "portal.log"),
    portalHeldFile: join2(claudeConfigDir, "cc-smart-dev-kit", "portal-held.json"),
    omnirouteStateFile: join2(claudeConfigDir, "cc-smart-dev-kit", "omniroute.json"),
    routerUnitFile: join2(router.home, ".config", "systemd", "user", "cc-smart-dev-kit-router.service"),
    routerSocketFile: join2(router.home, ".config", "systemd", "user", "cc-smart-dev-kit-router.socket"),
    workflowConfigFile: join2(router.home, ".config", "cc-smart-dev-kit", "workflow.json"),
    machinesFile: join2(router.home, ".config", "cc-smart-dev-kit", "machines.json"),
    tmuxConfFile: join2(router.home, ".tmux.conf"),
    tavilyKeyFile: join2(claudeConfigDir, "cc-smart-dev-kit", "tavily.key")
  };
}

// src/worktrees/auto-clean.ts
import { existsSync as existsSync13, readdirSync as readdirSync11 } from "fs";
import { join as join19 } from "path";

// src/error-message.ts
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/hooks/git.ts
import { readFileSync as readFileSync4, realpathSync as realpathSync2 } from "fs";
import { basename as basename2, dirname as dirname3, join as join4, resolve as resolve3 } from "path";

// src/path-compare.ts
import { statSync } from "fs";
import { dirname, resolve } from "path";
var IGNORE_CASE = process.platform === "win32";
function isInside(path, folder, ignoreCase = IGNORE_CASE) {
  const child = pathForm(path, ignoreCase);
  const parent = pathForm(folder, ignoreCase);
  return child === parent || child.startsWith(`${parent}/`);
}
function pathForm(path, ignoreCase = IGNORE_CASE) {
  const forward = resolve(path.replace(/\\/g, "/")).replace(/\\/g, "/").replace(/\/+$/, "");
  return ignoreCase ? forward.toLowerCase() : forward;
}
function withSlashes(path, platform = process.platform) {
  return platform === "win32" ? path.replaceAll("\\", "/") : path;
}
function samePath(a, b, ignoreCase = IGNORE_CASE) {
  return isInside(a, b, ignoreCase) && isInside(b, a, ignoreCase);
}
function folderId(path) {
  try {
    const stat = statSync(path, { bigint: true });
    return stat.ino === 0n ? null : `${stat.dev}:${stat.ino}`;
  } catch {
    return null;
  }
}
function isInsideOnDisk(path, folder, ignoreCase = IGNORE_CASE) {
  if (isInside(path, folder, ignoreCase))
    return true;
  const target = folderId(folder);
  if (target === null)
    return false;
  let at = resolve(path);
  for (;; ) {
    if (folderId(at) === target)
      return true;
    const up = dirname(at);
    if (up === at)
      return false;
    at = up;
  }
}
function namesFolder(line, folder) {
  const form = (text) => text.replace(/[\\/]+/g, "/").toLowerCase();
  const text = form(line);
  const at = form(folder).replace(/\/$/, "");
  for (let index = text.indexOf(at);index !== -1; index = text.indexOf(at, index + 1)) {
    const after = text[index + at.length];
    if (after === undefined || after === "/" || after === " " || after === "'" || after === '"') {
      return true;
    }
  }
  return false;
}

// src/project/git-env.ts
var REPO_SELECTING_GIT_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_PREFIX",
  "GIT_NAMESPACE"
];
function gitEnv(base) {
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !REPO_SELECTING_GIT_VARS.includes(key))
      env[key] = value;
  }
  return env;
}

// src/workflow/reviews.ts
import { createHash } from "crypto";

// src/setup/lock.ts
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync as readFileSync2,
  readlinkSync,
  statSync as statSync2,
  unlinkSync,
  writeSync
} from "fs";

// src/machine/proc.ts
import { readdirSync, readFileSync } from "fs";
function procPids() {
  try {
    return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number);
  } catch {
    return [];
  }
}
function readProcFile(pid, name) {
  try {
    return readFileSync(`/proc/${String(pid)}/${name}`, "utf8");
  } catch {
    return null;
  }
}
var START_TIME_INDEX = 22 - 3;
function statFieldsAfterName(stat) {
  const end = stat.lastIndexOf(")");
  if (end === -1)
    return null;
  return stat.slice(end + 1).trim().split(/\s+/);
}
function startTimeFromStat(stat) {
  const field = statFieldsAfterName(stat)?.[START_TIME_INDEX];
  return field !== undefined && /^\d+$/.test(field) ? field : null;
}

// src/machine/windows-ffi.ts
function windowsLibrary(platform, bind) {
  let loaded;
  return () => {
    if (loaded === undefined) {
      try {
        loaded = platform === "win32" ? bind(__require("bun:ffi")) : null;
      } catch {
        loaded = null;
      }
    }
    return loaded;
  };
}

// src/machine/windows-process.ts
var UTF8_OUTPUT = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8";
function processListCommand(select, line) {
  return [
    "powershell",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `${UTF8_OUTPUT};Get-CimInstance Win32_Process ${select} | ForEach-Object { "${line}" }`
  ];
}
function bindKernel32({ dlopen }) {
  return dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "i64" },
    GetExitCodeProcess: { args: ["i64", "ptr"], returns: "i32" },
    GetProcessTimes: { args: ["i64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    CloseHandle: { args: ["i64"], returns: "i32" },
    CreateToolhelp32Snapshot: { args: ["u32", "u32"], returns: "i64" },
    Process32FirstW: { args: ["i64", "ptr"], returns: "i32" },
    Process32NextW: { args: ["i64", "ptr"], returns: "i32" },
    FreeConsole: { args: [], returns: "i32" },
    AttachConsole: { args: ["u32"], returns: "i32" },
    CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "i64"], returns: "i64" },
    GetConsoleMode: { args: ["i64", "ptr"], returns: "i32" },
    SetConsoleMode: { args: ["i64", "u32"], returns: "i32" },
    WriteConsoleW: { args: ["i64", "ptr", "u32", "ptr", "ptr"], returns: "i32" }
  }).symbols;
}
var realKernel32 = windowsLibrary(process.platform, bindKernel32);
var NO_HANDLE = 0n;
var INVALID_HANDLE = -1n;
var PROCESS_QUERY_LIMITED_INFORMATION = 4096;
var STILL_ACTIVE = 259;
var TH32CS_SNAPPROCESS = 2;
var ENTRY_BYTES = 568;
var ENTRY_PID = 8;
var ENTRY_PARENT_PID = 32;
var ENTRY_NAME = 44;
var ENTRY_NAME_BYTES = 520;
var FILETIME_EPOCH_MS = 11644473600000n;
function filetimeMs(filetime) {
  return /^\d+$/.test(filetime) ? Number(BigInt(filetime) / 10000n - FILETIME_EPOCH_MS) : null;
}
function startTicks(pid, load = realKernel32) {
  const kernel = load();
  if (kernel === null)
    return null;
  try {
    const handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (handle === NO_HANDLE)
      return null;
    try {
      const code = new Uint32Array(1);
      if (!kernel.GetExitCodeProcess(handle, code) || code[0] !== STILL_ACTIVE)
        return null;
      const created = new BigUint64Array(1);
      const unread = new BigUint64Array(1);
      if (!kernel.GetProcessTimes(handle, created, unread, unread, unread))
        return null;
      return String(created[0]);
    } finally {
      kernel.CloseHandle(handle);
    }
  } catch {
    return null;
  }
}
function refusedProgram(pid, load = realKernel32) {
  const kernel = load();
  if (kernel === null)
    return null;
  try {
    const handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (handle !== NO_HANDLE) {
      kernel.CloseHandle(handle);
      return null;
    }
    return snapshotProcesses(kernel)?.get(pid)?.program ?? null;
  } catch {
    return null;
  }
}
function snapshotProcesses(kernel) {
  const snapshot = kernel.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot === INVALID_HANDLE)
    return null;
  try {
    const bytes = new Uint8Array(ENTRY_BYTES);
    const entry = new DataView(bytes.buffer);
    entry.setUint32(0, ENTRY_BYTES, true);
    const name = Buffer.from(bytes.buffer, ENTRY_NAME, ENTRY_NAME_BYTES);
    const listed = new Map;
    for (let more = kernel.Process32FirstW(snapshot, bytes);more; more = kernel.Process32NextW(snapshot, bytes)) {
      listed.set(entry.getUint32(ENTRY_PID, true), {
        parent: entry.getUint32(ENTRY_PARENT_PID, true),
        program: name.toString("utf16le").split("\x00", 1)[0] ?? ""
      });
    }
    return listed.size === 0 ? null : listed;
  } finally {
    kernel.CloseHandle(snapshot);
  }
}
function startedAfter(parent, child, ticksOf) {
  const own = ticksOf(child);
  const other = ticksOf(parent);
  return own !== null && other !== null && BigInt(other) > BigInt(own);
}
function parentReader(load = realKernel32) {
  const kernel = load();
  if (kernel === null)
    return null;
  let taken;
  try {
    taken = snapshotProcesses(kernel);
  } catch {
    return null;
  }
  if (taken === null)
    return null;
  const listed = taken;
  return (pid) => {
    const parent = listed.get(pid)?.parent;
    if (parent === undefined || parent === 0)
      return null;
    return startedAfter(parent, pid, (one) => startTicks(one, load)) ? null : parent;
  };
}

// src/setup/file-mode.ts
import { chmodSync, fchmodSync } from "fs";
function keepsModes(platform = hostPlatform()) {
  return platform !== "win32";
}
function setFileMode(fileOrFd, mode, platform = hostPlatform()) {
  try {
    if (typeof fileOrFd === "number")
      fchmodSync(fileOrFd, mode);
    else
      chmodSync(fileOrFd, mode);
  } catch (error) {
    if (keepsModes(platform))
      throw error;
  }
}

// src/setup/lock.ts
var FALLBACK_STALE_MS = 10 * 60 * 1000;
var WINDOWS_START_PREFIX = "win:";
var PROC_START_PREFIX = "proc:";
function procStartTime(pid) {
  const stat = readProcFile(pid, "stat");
  return stat === null ? null : startTimeFromStat(stat);
}
function psEnvironment(env) {
  return { ...env.PATH === undefined ? {} : { PATH: env.PATH }, LC_ALL: "C" };
}
function psStartTime(pid) {
  try {
    const result = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], {
      env: psEnvironment(process.env),
      stdout: "pipe",
      stderr: "ignore"
    });
    const text = result.stdout.toString().trim();
    return result.exitCode === 0 && text !== "" ? text : null;
  } catch {
    return null;
  }
}
function processStartTime(pid, like, ticksOf = startTicks) {
  if (like === undefined || like.startsWith(WINDOWS_START_PREFIX)) {
    const ticks = ticksOf(pid);
    if (ticks !== null)
      return `${WINDOWS_START_PREFIX}${ticks}`;
  }
  if (like === undefined || like.startsWith(PROC_START_PREFIX)) {
    const proc = procStartTime(pid);
    if (proc !== null)
      return `${PROC_START_PREFIX}${proc}`;
  }
  if (like === undefined || like.startsWith("ps:")) {
    const ps = psStartTime(pid);
    if (ps !== null)
      return `ps:${ps}`;
  }
  return null;
}
function ownPidNamespace() {
  try {
    return readlinkSync("/proc/self/ns/pid");
  } catch {
    return null;
  }
}

// src/setup/write.ts
import {
  closeSync as closeSync2,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync as mkdirSync2,
  openSync as openSync2,
  readdirSync as readdirSync2,
  readFileSync as readFileSync3,
  readlinkSync as readlinkSync2,
  realpathSync,
  renameSync,
  rmSync,
  statSync as statSync3,
  unlinkSync as unlinkSync2,
  writeFileSync
} from "fs";
import { basename, dirname as dirname2, join as join3, resolve as resolve2 } from "path";
var RENAME_RETRY_MS = [10, 20, 40, 80, 160, 320];
var RENAME_HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
function writeTemp(file, content, mode) {
  const dir = dirname2(file);
  mkdirSync2(dir, { recursive: true });
  const temp = join3(dir, `.${basename(file)}.cc-smart-dev-kit-tmp-${process.pid}-${crypto.randomUUID()}`);
  try {
    const fd = openSync2(temp, "wx", mode);
    try {
      writeFileSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync2(fd);
    }
    setFileMode(temp, mode);
  } catch (error) {
    removeAfterFailure(temp);
    throw error;
  }
  return temp;
}
function removeAfterFailure(path) {
  try {
    rmSync(path, { force: true });
  } catch {}
}
function renameWaits(platform = process.platform) {
  return platform === "win32" ? RENAME_RETRY_MS : [];
}
function targetHeld(error) {
  return RENAME_HELD.has(error.code ?? "");
}
function renameOver(from, to, facts, beforeRename) {
  const rename = facts.rename ?? renameSync;
  const waits = facts.retry === false ? [] : renameWaits(facts.platform);
  for (const wait of waits) {
    try {
      beforeRename?.();
      rename(from, to);
      return;
    } catch (error) {
      if (!targetHeld(error))
        throw error;
      Bun.sleepSync(wait);
    }
  }
  beforeRename?.();
  rename(from, to);
}
function atomicWrite(file, content, mode, beforeRename, facts = {}) {
  const temp = writeTemp(file, content, mode);
  try {
    renameOver(temp, file, facts, beforeRename);
  } catch (error) {
    removeAfterFailure(temp);
    throw error;
  }
}

// src/workflow/reviews.ts
var START_KEPT_MS = 24 * 60 * 60 * 1000;
var COMMIT_SHA = /^[0-9a-f]{40,64}$/;
function repoKey(repo) {
  return createHash("sha256").update(repo).digest("hex").slice(0, 16);
}

// src/hooks/git.ts
var GIT_TIMED_OUT = "timed out";
var GUARD_GIT_TIMEOUT_MS = 5000;
function runGit(cwd, args, env, timeoutMs = 15000, own = {}, input) {
  return spawnGit(cwd, args, env, timeoutMs, own, true, input);
}
function runGitRaw(cwd, args, env, timeoutMs = 15000, own = {}) {
  return spawnGit(cwd, args, env, timeoutMs, own, false);
}
function longPathsEnv(env, platform = process.platform) {
  if (platform !== "win32")
    return env;
  const at = Number(env.GIT_CONFIG_COUNT ?? 0);
  return {
    ...env,
    GIT_CONFIG_COUNT: String(at + 1),
    [`GIT_CONFIG_KEY_${at}`]: "core.longpaths",
    [`GIT_CONFIG_VALUE_${at}`]: "true"
  };
}
var PATHS_PER_GIT_CALL = 200;
function pathBatches(paths) {
  const batches = [];
  for (let at = 0;at < paths.length; at += PATHS_PER_GIT_CALL) {
    batches.push(paths.slice(at, at + PATHS_PER_GIT_CALL));
  }
  return batches;
}
function spawnGit(cwd, args, env, timeoutMs, own, trim, input) {
  const bytes = input === undefined ? undefined : new TextEncoder().encode(input);
  const run = spawnGitBytes(cwd, args, env, timeoutMs, own, bytes);
  const out = new TextDecoder("utf-8", { ignoreBOM: true }).decode(run.out);
  return { ...run, out: trim ? out.trim() : out };
}
function spawnGitBytes(cwd, args, env, timeoutMs, own, input) {
  try {
    const result = Bun.spawnSync(["git", ...args], {
      cwd,
      env: { ...gitEnv(env), ...own },
      stdin: input ?? "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: timeoutMs,
      windowsHide: true
    });
    const err = result.signalCode ? GIT_TIMED_OUT : result.stderr.toString().trim();
    const code = result.signalCode ? null : result.exitCode;
    return { ok: result.exitCode === 0, out: result.stdout, err, code };
  } catch (error) {
    const err = messageOf(error);
    return { ok: false, out: new Uint8Array, err, code: null };
  }
}
function realPath(path) {
  const rest = [];
  let at = resolve3(path);
  for (;; ) {
    try {
      return join4(realpathSync2(at), ...rest);
    } catch {
      const parent = dirname3(at);
      if (parent === at)
        return resolve3(path);
      rest.unshift(basename2(at));
      at = parent;
    }
  }
}
function parseWorktreeList(porcelain) {
  const worktrees = [];
  for (const block of porcelain.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter((line) => line !== "");
    const value = (key) => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1);
    const flag = (key) => lines.some((line) => line === key || line.startsWith(`${key} `));
    const path = value("worktree");
    if (path === undefined)
      continue;
    const lockReason = value("locked")?.trim();
    worktrees.push({
      path,
      head: value("HEAD") ?? "",
      branch: value("branch")?.replace(/^refs\/heads\//, "") ?? null,
      locked: flag("locked"),
      ...lockReason === undefined || lockReason === "" ? {} : { lockReason },
      prunable: flag("prunable"),
      ...flag("bare") ? { bare: true } : {}
    });
  }
  return worktrees;
}
function listWorktrees(cwd, env, timeoutMs = 15000) {
  const listed = runGit(cwd, ["worktree", "list", "--porcelain"], env, timeoutMs);
  if (!listed.ok)
    throw new Error(`git worktree list failed: ${listed.err}`);
  return parseWorktreeList(listed.out);
}
function worktreeAdminDir(worktree) {
  let text;
  try {
    text = readFileSync4(join4(worktree, ".git"), "utf8");
  } catch {
    return null;
  }
  const target = /^gitdir:\s*(.+)$/.exec(text.trim())?.[1]?.trim();
  return target === undefined || target === "" ? null : resolve3(worktree, target);
}
var REFLOG_HEADER = /^[a-f0-9]+ [a-f0-9]+ .*<[^<>]*> (\d+) [+-]\d{4}$/;
function reflogEntryTime(line) {
  const tab = line.indexOf("\t");
  const epoch = REFLOG_HEADER.exec(tab < 0 ? line : line.slice(0, tab))?.[1];
  if (epoch === undefined)
    return null;
  const time = Number(epoch) * 1000;
  return Number.isFinite(time) ? time : null;
}

// src/hooks/sessions.ts
import { existsSync as existsSync2, readdirSync as readdirSync3, readFileSync as readFileSync5, statSync as statSync4 } from "fs";
import { uptime } from "os";
import { join as join5 } from "path";

// src/shell/program-name.ts
function programName(word) {
  return (word.split(/[\\/]/).pop() ?? word).toLowerCase().replace(/\.(exe|cmd|ps1|bat)$/, "");
}

// src/hooks/sessions.ts
function parseSessionRecord(json) {
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null)
    return null;
  const { cwd, name, pid, sessionId, kind, procStart } = value;
  if (typeof cwd !== "string" || typeof pid !== "number" || typeof sessionId !== "string") {
    return null;
  }
  return {
    pid,
    sessionId,
    cwd,
    name: typeof name === "string" ? name : sessionId.slice(0, 8),
    ...typeof kind === "string" ? { kind } : {},
    ...typeof procStart === "string" ? { procStart } : {}
  };
}
function processStart(pid, facts) {
  const platform = facts.platform ?? process.platform;
  if (platform === "win32")
    return (facts.startTicks ?? startTicks)(pid) ?? undefined;
  if (platform !== "linux")
    return;
  const stat = facts.readStat === undefined ? readProcFile(pid, "stat") : facts.readStat(pid);
  return (stat === null ? null : startTimeFromStat(stat)) ?? undefined;
}
function sessionIdentityProved(record, facts = {}) {
  return record.procStart !== undefined && processStart(record.pid, facts) === record.procStart;
}
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
var CLAUDE_PROGRAMS = new Set(["claude", "node", "bun"]);
var FILETIME_TEXT = /^\d{17,19}$/;
function startsDiffer(recorded, actual, platform) {
  if (platform === "win32" && !(FILETIME_TEXT.test(recorded) && FILETIME_TEXT.test(actual))) {
    return false;
  }
  return recorded !== actual;
}
function processGone(holder, facts = {}) {
  if (!(facts.running ?? isRunning)(holder.pid))
    return true;
  const platform = facts.platform ?? process.platform;
  const start = processStart(holder.pid, facts);
  if (start !== undefined) {
    return holder.procStart !== null && startsDiffer(holder.procStart, start, platform);
  }
  if (platform !== "win32")
    return false;
  const bootedAt = Date.now() - (facts.uptimeSeconds ?? uptime()) * 1000;
  if (holder.at !== undefined && holder.at < bootedAt)
    return true;
  const program = (facts.refusedProgram ?? refusedProgram)(holder.pid);
  return program !== null && holder.procStart !== null && !CLAUDE_PROGRAMS.has(programName(program));
}
function sessionRecordOf(claudeConfigDir, pid, facts = {}) {
  if (!(facts.running ?? isRunning)(pid))
    return null;
  const dir = join5(claudeConfigDir, "sessions");
  const file = join5(dir, `${pid}.json`);
  const bootedAt = Date.now() - uptime() * 1000;
  let text;
  try {
    if (statSync4(file).mtimeMs < bootedAt)
      return null;
    text = readFileSync5(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT")
      return null;
    throw new Error(`the record of running session ${pid} cannot be read; retry`);
  }
  const record = parseSessionRecord(text);
  if (record === null) {
    throw new Error(`the record of running session ${pid} in ${dir} cannot be read, so it is unknown where it works`);
  }
  if (record.procStart !== undefined && processGone({ pid, procStart: record.procStart }, facts)) {
    return null;
  }
  return record;
}
function liveSessions(claudeConfigDir, facts = {}) {
  const dir = join5(claudeConfigDir, "sessions");
  if (!existsSync2(dir))
    return [];
  const live = [];
  for (const file of readdirSync3(dir)) {
    const pid = Number(file.replace(/\.json$/, ""));
    if (!file.endsWith(".json") || !Number.isInteger(pid))
      continue;
    const record = sessionRecordOf(claudeConfigDir, pid, facts);
    if (record !== null)
      live.push(record);
  }
  return live;
}

// src/project/config.ts
import { existsSync as existsSync3, readFileSync as readFileSync6 } from "fs";
import { posix, win32 } from "path";

// node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function joinValues(array, separator = "|") {
  return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}

class Cached {
  constructor(getter) {
    this._getter = getter;
    this._value = undefined;
  }
  get value() {
    const getter = this._getter;
    if (getter !== undefined) {
      this._value = getter();
      this._getter = undefined;
    }
    return this._value;
  }
}
function cached(getter) {
  return new Cached(getter);
}
function nullish(input) {
  return input === null || input === undefined;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function rawShape(def) {
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
  return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
  Object.defineProperty(target, key, {
    get() {
      const value = getter();
      assignProp(this, key, value);
      return value;
    },
    enumerable: true,
    configurable: true
  });
}
function putProp(target, key, value) {
  if (key in target)
    assignProp(target, key, value);
  else
    target[key] = value;
}
function mirrorShape(target, source, keys, wrap) {
  const raw = sourceShape(source);
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(raw, key);
    if (!desc.enumerable)
      continue;
    if (desc.get) {
      deferProp(target, key, () => {
        const value = source._zod.def.shape[key];
        return wrap ? wrap(value, key) : value;
      });
    } else
      putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
  }
}
function mirrorProps(target, source) {
  for (const key of Reflect.ownKeys(source)) {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    if (!desc.enumerable)
      continue;
    if (desc.get)
      deferProp(target, key, () => source[key]);
    else
      putProp(target, key, desc.value);
  }
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === undefined)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
var propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== undefined) {
    if (params?.error !== undefined)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function stringifyPrimitive(value) {
  if (typeof value === "bigint")
    return value.toString() + "n";
  if (typeof value === "string")
    return `"${value}"`;
  return `${value}`;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin !== undefined && shape[k]._zod.optout === "optional";
  });
}
var NUMBER_FORMAT_RANGES = /* @__PURE__ */ (() => ({
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-340282346638528860000000000000000000000, 340282346638528860000000000000000000000],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
var BIGINT_FORMAT_RANGES = {
  int64: [/* @__PURE__ */ BigInt("-9223372036854775808"), /* @__PURE__ */ BigInt("9223372036854775807")],
  uint64: [/* @__PURE__ */ BigInt(0), /* @__PURE__ */ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const newShape = {};
  mirrorShape(newShape, schema, maskedKeys(schema, mask));
  return clone(schema, mergeDefs(currDef, { shape: newShape, checks: [] }));
}
function maskedKeys(schema, mask) {
  const raw = sourceShape(schema);
  const keys = [];
  for (const key of Reflect.ownKeys(mask)) {
    if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) {
      throw new Error(`Unrecognized key: "${String(key)}"`);
    }
    if (mask[key])
      keys.push(key);
  }
  return keys;
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const omitted = new Set(maskedKeys(schema, mask));
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
  return clone(schema, mergeDefs(currDef, { shape: newShape, checks: [] }));
}
function extend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = sourceShape(schema);
    for (const key of Reflect.ownKeys(shape)) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== undefined) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
  mirrorProps(newShape, shape);
  return newShape;
}
function safeExtend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
  if (!b?._zod?.def) {
    throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
  }
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const newShape = {};
  mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
  mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
  const def = mergeDefs(a._zod.def, {
    shape: newShape,
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class, schema, mask, name = "partial") {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
  }
  const selected = mask ? new Set(maskedKeys(schema, mask)) : undefined;
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({ type: "optional", innerType: value })));
  return clone(schema, mergeDefs(schema._zod.def, { shape: newShape, checks: [] }));
}
function required(Class, schema, mask) {
  const selected = mask ? new Set(maskedKeys(schema, mask)) : undefined;
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({ type: "nonoptional", innerType: value }));
  return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a;
    (_a = iss).path ?? (_a.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function sizeCaps(defChecks) {
  const caps = [];
  for (const ch of defChecks ?? []) {
    const d = ch._zod.def;
    if (!/_(length|size)$|_equals$/.test(d.check))
      break;
    const max = d.maximum ?? d.length ?? d.size;
    if (max >= 0)
      caps.push([max, ch]);
  }
  return caps;
}
function attachSchema(issues, start, inst) {
  var _a;
  for (let i = start;i < issues.length; i++) {
    (_a = issues[i]).schema ?? (_a.schema = inst);
  }
}
function finalizeIssue(iss, ctx, config) {
  var _a;
  const traits = iss.inst?._zod?.traits;
  if (traits?.has("$ZodType")) {
    if (traits.has("$ZodCheck"))
      (_a = iss).schema ?? (_a.schema = iss.inst);
    else
      iss.schema = iss.inst;
  }
  const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : undefined;
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
  const full = {};
  for (const k of Object.keys(iss)) {
    if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__")
      continue;
    full[k] = iss[k];
  }
  full.path ?? (full.path = []);
  full.message = message;
  if (ctx?.reportInput) {
    full.input = iss.input;
  }
  return full;
}
var highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
  const units = str.length;
  if (!highSurrogate.test(str))
    return units;
  let count = units;
  for (let i = 0;i < units - 1; i++) {
    if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
      count--;
      i++;
    }
  }
  return count;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function parsedType(data) {
  const t = typeof data;
  switch (t) {
    case "number": {
      return Number.isNaN(data) ? "nan" : "number";
    }
    case "object": {
      if (data === null) {
        return "null";
      }
      if (Array.isArray(data)) {
        return "array";
      }
      const obj = data;
      if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) {
        return obj.constructor.name;
      }
    }
  }
  return t;
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}
function members(proto, table) {
  for (const key in table) {
    const desc = Object.getOwnPropertyDescriptor(table, key);
    if (desc.get)
      Object.defineProperty(proto, key, { ...desc, enumerable: false });
    else
      defineBound(proto, key, desc.value);
  }
}
function own(inst, key, value, enumerable = true) {
  Object.defineProperty(inst, key, { configurable: true, writable: true, enumerable, value });
  return value;
}
function hide(inst, key, value) {
  return own(inst, key, value, false);
}
function derived(computes, table) {
  for (const key in computes) {
    const compute = computes[key];
    Object.defineProperty(table, key, {
      configurable: true,
      enumerable: true,
      get() {
        return own(this, key, compute(this));
      },
      set(value) {
        own(this, key, value);
      }
    });
  }
  return table;
}
function defineBound(proto, key, fn) {
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      return this == null ? fn : own(this, key, fn.bind(this));
    },
    set(value) {
      own(this, key, value);
    }
  });
}
function claim(inst, sentinel) {
  const proto = Object.getPrototypeOf(inst);
  return sentinel in proto ? undefined : proto;
}
var installing;
var broke = false;
var breaker = {
  configurable: true,
  get() {
    broke = true;
    return;
  }
};
function defineLazyInternal(inst, key, compute) {
  const proto = Object.getPrototypeOf(inst._zod);
  if (key in proto && installing !== inst._zod) {
    installing = undefined;
    return;
  }
  installing = inst._zod;
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      Object.defineProperty(this, key, breaker);
      const outer = broke;
      broke = false;
      try {
        const value = compute(this);
        if (broke)
          delete this[key];
        else
          Object.defineProperty(this, key, { configurable: true, writable: true, value });
        broke = broke || outer;
        return value;
      } catch (err) {
        delete this[key];
        broke = broke || outer;
        throw err;
      }
    },
    set(value) {
      Object.defineProperty(this, key, { configurable: true, writable: true, value });
    }
  });
}
function installLazyProp(inst, key, make, enumerable) {
  const proto = claim(inst, key);
  if (!proto)
    return;
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      const desc = { configurable: true, writable: true, enumerable, value: undefined };
      Object.defineProperty(this, key, desc);
      desc.value = make(this);
      Object.defineProperty(this, key, desc);
      return desc.value;
    },
    set(value) {
      Object.defineProperty(this, key, { configurable: true, writable: true, enumerable, value });
    }
  });
}
var CONSTANT_CATCH = "~constantCatch";
function constantCatch(value) {
  const fn = () => value;
  fn[CONSTANT_CATCH] = true;
  return fn;
}

// node_modules/zod/v4/core/core.js
var _a;
var NEVER = /* @__PURE__ */ Object.freeze({
  status: "aborted"
});
var _zodDesc = { value: undefined, enumerable: false };
var _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
  const E = _E;
  if (E) {
    const saved = E.stackTraceLimit;
    if (typeof saved === "number") {
      try {
        E.stackTraceLimit = 0;
      } catch {
        _E = null;
        return new Definition;
      }
      try {
        return new Definition;
      } finally {
        E.stackTraceLimit = saved;
      }
    }
  }
  return new Definition;
}
function $constructor(name, initializer, proto, params) {
  const zodProto = {};
  function Internals(def) {
    this.def = def;
    this.constr = _;
    this.traits = new Set;
  }
  Internals.prototype = zodProto;
  const protoMembers = proto;
  const initialized = protoMembers && new WeakSet;
  function init(inst, def) {
    if (!inst._zod) {
      _zodDesc.value = new Internals(def);
      try {
        Object.defineProperty(inst, "_zod", _zodDesc);
      } finally {
        _zodDesc.value = undefined;
      }
    } else if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer(inst, def);
    if (initialized) {
      const own = Object.getPrototypeOf(inst);
      const ctorProto = inst._zod.constr.prototype;
      let up = own;
      while (up && up !== ctorProto)
        up = Object.getPrototypeOf(up);
      const target = up ?? own;
      if (!initialized.has(target)) {
        initialized.add(target);
        members(target, protoMembers);
      }
    }
    const proto = _.prototype;
    for (const k in proto) {
      if (!Object.prototype.hasOwnProperty.call(proto, k))
        continue;
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;

  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    const inst = params?.Parent ? newError(Definition) : this;
    init(inst, def);
    const deferred = inst._zod.deferred;
    if (deferred) {
      for (const fn of deferred) {
        fn();
      }
      inst._zod.deferred = undefined;
    }
    const pp = globalThis.__zod_globalConfig?.postProcessor;
    if (pp)
      pp(inst);
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}

class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a = globalThis).__zod_globalConfig ?? (_a.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  if (newConfig)
    Object.assign(globalConfig, newConfig);
  return globalConfig;
}
// node_modules/zod/v4/core/errors.js
function _getMessage() {
  const internals = this._zod;
  internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
  return internals.message;
}
function _setMessage(value) {
  this._zod.message = value;
}
var _messageDesc = {
  get: _getMessage,
  set: _setMessage,
  enumerable: true,
  configurable: true
};
var _issuesDesc = { value: undefined, enumerable: false };
var _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
var initializer = (inst, def) => {
  inst.name = "$ZodError";
  _issuesDesc.value = def;
  Object.defineProperty(inst, "issues", _issuesDesc);
  _issuesDesc.value = undefined;
  Object.defineProperty(inst, "message", _messageDesc);
  const proto = Object.getPrototypeOf(inst);
  if (!_installedToString.has(proto)) {
    _installedToString.add(proto);
    Object.defineProperty(proto, "toString", {
      configurable: true,
      enumerable: false,
      get() {
        const value = () => this.message;
        Object.defineProperty(this, "toString", { value, configurable: true, writable: true });
        return value;
      },
      set(value) {
        Object.defineProperty(this, "toString", { value, configurable: true, writable: true });
      }
    });
  }
};
var $ZodError = $constructor("$ZodError", initializer);
var $ZodRealError = $constructor("$ZodError", initializer, undefined, {
  Parent: Error
});
function node(obj, key, make) {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) {
    if (key === "__proto__") {
      Object.defineProperty(obj, key, { value: make(), writable: true, enumerable: true, configurable: true });
    } else {
      obj[key] = make();
    }
  }
  return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error.issues) {
    if (sub.path.length > 0) {
      node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error, mapper = (issue) => issue.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error, path = []) => {
    for (const issue of error.issues) {
      if (issue.code === "invalid_union" && issue.errors.length) {
        issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
      } else if (issue.code === "invalid_key") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else if (issue.code === "invalid_element") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else {
        const fullpath = [...path, ...issue.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (el === "_errors") {
              if (terminal)
                curr._errors.push(mapper(issue));
              i++;
              continue;
            }
            if (!Object.prototype.hasOwnProperty.call(curr, el)) {
              Object.defineProperty(curr, el, {
                value: { _errors: [] },
                enumerable: true,
                writable: true,
                configurable: true
              });
            }
            const node = curr[el];
            if (terminal) {
              node._errors.push(mapper(issue));
            }
            curr = node;
            i++;
          }
        }
      }
    }
  };
  processError(error);
  return fieldErrors;
}

// node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
  return { callee: params?.callee ?? callee, Err: params?.Err };
}
var _parse = (_Err) => {
  const fn = (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
    const result = schema._zod.run({ value, issues: [] }, ctx);
    if (result instanceof Promise) {
      throw new $ZodAsyncError;
    }
    if (result.issues.length) {
      const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
      captureStackTrace(e, _params?.callee ?? fn);
      throw e;
    }
    return result.value;
  };
  return fn;
};
var _parseAsync = (_Err) => {
  const fn = async (schema, value, _ctx, params) => {
    const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
    let result = schema._zod.run({ value, issues: [] }, ctx);
    if (result instanceof Promise)
      result = await result;
    if (result.issues.length) {
      const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
      captureStackTrace(e, params?.callee ?? fn);
      throw e;
    }
    return result.value;
  };
  return fn;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length ? failure(_Err, result.issues, ctx) : { success: true, data: result.value };
};
function failure(Err, issues, ctx) {
  let error;
  return {
    success: false,
    get error() {
      if (!error) {
        error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
        issues = undefined;
        ctx = undefined;
      }
      return error;
    },
    set error(e) {
      error = e;
      issues = undefined;
      ctx = undefined;
    }
  };
}
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? failure(_Err, result.issues, ctx) : { success: true, data: result.value };
};
var COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
var COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
var validate = (schema, value, _ctx) => {
  const validator = schema._zod.bag.validator;
  if (validator !== undefined) {
    if (validator(value) !== COMPILE_INVALID)
      return true;
    if (validator.definite === true && _ctx === undefined)
      return false;
  }
  return validateFallback(schema, value, _ctx);
};
function validateFallback(schema, value, _ctx) {
  const ctx = _ctx ? { ..._ctx, async: false, abortEarly: true } : { async: false, abortEarly: true };
  const fallbackRun = schema._zod.bag.fallbackRun;
  let result;
  if (fallbackRun) {
    ctx[COMPILE_FALLBACK] = true;
    result = fallbackRun({ value, issues: [] }, ctx);
  } else {
    result = schema._zod.run({ value, issues: [] }, ctx);
  }
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length === 0;
}
var validateAsync = async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true, abortEarly: true } : { async: true, abortEarly: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length === 0;
};
var _encode = (_Err) => {
  const parse = _parse(_Err);
  const fn = (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
    return parse(schema, value, ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _decode = (_Err) => {
  const parse = _parse(_Err);
  const fn = (schema, value, _ctx, _params) => {
    return parse(schema, value, _ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _encodeAsync = (_Err) => {
  const parseAsync = _parseAsync(_Err);
  const fn = async (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
    return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _decodeAsync = (_Err) => {
  const parseAsync = _parseAsync(_Err);
  const fn = async (schema, value, _ctx, _params) => {
    return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/zod/v4/core/regexes.js
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
  return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
var uuid = (version) => {
  if (!version)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
var email = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
  return new RegExp(_emoji, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
function anchor(source) {
  return new RegExp(`^${source}$`);
}
var date = /* @__PURE__ */ anchor(dateSource);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
  const opts = ["Z"];
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const qualified = `${timeSource({ precision: args.precision, seconds: true })}(?:${opts.join("|")})`;
  const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var anyString = /^[\s\S]{0,}$/;
var integer = /^-?\d+$/;
var number = /^-?\d+(?:\.\d+)?$/;
var boolean = /^(?:true|false)$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;

// node_modules/zod/v4/core/checks.js
var $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a = inst._zod).onattach ?? (_a.onattach = []);
});
var _whenHasLength = (payload) => {
  const val = payload.value;
  return !nullish(val) && val.length !== undefined;
};
var numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
var $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin: numericOriginMap[typeof payload.value] ?? origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin: numericOriginMap[typeof payload.value] ?? origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units > def.maximum ? codePointLength(input) : units;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a, _b;
  $ZodCheck.init(inst, def);
  if (def.pattern)
    (_a = inst._zod).check ?? (_a.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});

// node_modules/zod/v4/core/doc.js
class Doc {
  constructor(args = [], closed = {}) {
    this.content = [];
    this.indent = 0;
    this.args = args;
    this.closed = closed;
  }
  indented(fn) {
    this.indent += 1;
    try {
      fn(this);
    } finally {
      this.indent -= 1;
    }
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split(`
`).filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const content = this?.content ?? [``];
    const factory = new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {
${content.join(`
`)}
};`);
    return factory(...Object.values(this.closed));
  }
}

// node_modules/zod/v4/core/versions.js
var version = {
  major: 4,
  minor: 6,
  patch: 7
};

// node_modules/zod/v4/core/schemas.js
var $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const defChecks = inst._zod.def.checks;
  const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks, ctx) => {
      if (payload.memo)
        return payload;
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError;
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            attachSchema(payload.issues, currLen, inst);
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          attachSchema(payload.issues, currLen, inst);
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary) => {
            return handleCanaryResult(canary, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return result.then((result) => runChecks(result, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
}, {
  get "~standard"() {
    return hide(this, "~standard", standardProps(this));
  },
  set "~standard"(value) {
    own(this, "~standard", value);
  }
});
var toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync2(inst, value) {
  const ctx = { async: true };
  return toStandardResult(await inst._zod.run({ value, issues: [] }, ctx), ctx);
}
function standardProps(inst) {
  return {
    validate: (value) => {
      const ctx = { async: false };
      try {
        const r = inst._zod.run({ value, issues: [] }, ctx);
        if (!(r instanceof Promise))
          return toStandardResult(r, ctx);
      } catch (_) {}
      return validateAsync2(inst, value);
    },
    vendor: "zod",
    version: 1
  };
}
var $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = def.pattern ?? anyString;
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_) {}
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
var $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
var $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === undefined)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid(v));
  } else
    def.pattern ?? (def.pattern = uuid());
  $ZodStringFormat.init(inst, def);
});
var $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
var URL_BAD_FORMAT = 1;
var URL_UNPARSEABLE = 2;
function canParseURL(input) {
  try {
    if (typeof URL !== "undefined" && typeof URL.canParse === "function")
      return URL.canParse(input);
    new URL(input);
    return true;
  } catch {
    return false;
  }
}
function validateURL(trimmed, def) {
  if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) {
    return canParseURL(trimmed) || URL_UNPARSEABLE;
  }
  return parseURLObject(trimmed, def);
}
function parseURLObject(trimmed, def) {
  if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) {
    return URL_BAD_FORMAT;
  }
  try {
    if (typeof URL !== "undefined") {
      const URLStatic = URL;
      if (typeof URLStatic.parse === "function")
        return URLStatic.parse(trimmed) ?? URL_UNPARSEABLE;
    }
    return new URL(trimmed);
  } catch {
    return URL_UNPARSEABLE;
  }
}
var asciiTabOrNewline = /[\t\n\r]/g;
function stripTabAndNewline(value) {
  return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
  hostname.lastIndex = 0;
  return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
  protocol.lastIndex = 0;
  return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
var $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      const url = validateURL(trimmed, def);
      if (url === URL_BAD_FORMAT) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid URL format",
          input: payload.value,
          inst,
          continue: !def.abort
        });
        return;
      }
      if (url === URL_UNPARSEABLE) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          input: payload.value,
          inst,
          continue: !def.abort
        });
        return;
      }
      if (url === true) {
        payload.value = stripTabAndNewline(trimmed);
        return;
      }
      if (def.hostname && !urlHostnameOk(url, def.hostname)) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid hostname",
          pattern: def.hostname.source,
          input: payload.value,
          inst,
          continue: !def.abort
        });
      }
      if (def.protocol && !urlProtocolOk(url, def.protocol)) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid protocol",
          pattern: def.protocol.source,
          input: payload.value,
          inst,
          continue: !def.abort
        });
      }
      payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  if (def.length !== undefined && (!Number.isInteger(def.length) || def.length < 1))
    throw new Error(`Invalid nanoid length: ${def.length}`);
  def.pattern ?? (def.pattern = def.length === undefined ? nanoid : nanoidOfLength(def.length));
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
var $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
var $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date);
  $ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration);
  $ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
});
var ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
  if (!ipv6Alphabet.test(value))
    return false;
  return canParseURL(`http://[${value}]`);
}
var $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (!isValidIPv6(payload.value)) {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
  const parts = value.split("/");
  if (parts.length !== 2)
    return false;
  const [address, prefix] = parts;
  if (!prefix)
    return false;
  const prefixNum = Number(prefix);
  if (`${prefixNum}` !== prefix)
    return false;
  if (prefixNum < 0 || prefixNum > 128)
    return false;
  return isValidIPv6(address);
}
var $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (!isValidCIDRv6(payload.value)) {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
var base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
var $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64Charset);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
  if (!base64urlCharset.test(data))
    return false;
  const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return isValidBase64(padded);
}
var $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64urlCharset);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
var $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = number;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : undefined : undefined;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
var $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
var $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
function capSize(inst, size) {
  const caps = sizeCaps(inst._zod.def.checks);
  if (!caps.length)
    return;
  const cap = Math.min(...caps.map((c) => c[0]));
  const parse = inst._zod.parse;
  inst._zod.parse = (payload, ctx) => {
    const n = size(payload.value);
    if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
      for (const [max, ch] of sizeCaps(inst._zod.def.checks)) {
        if (n > max && ch._zod.def.when(payload)) {
          const start = payload.issues.length;
          ch._zod.check(payload);
          payload.issues[start].continue = false;
          attachSchema(payload.issues, start, inst);
          return payload;
        }
      }
    }
    return parse(payload, ctx);
  };
}
var arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
var $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
    const proms = [];
    const abortEarly = ctx?.abortEarly;
    for (let i = 0;i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result) => handleArrayResult(result, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
        if (abortEarly && result.issues.length !== 0 && aborted(result))
          break;
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
  capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
  const isPresent = key in input;
  const isOptionalOut = optout === "optional";
  if (!isPresent && isOptionalOut && optin === "optional") {
    return;
  }
  if (result.issues.length) {
    if (optin !== undefined && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && optin === undefined) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: undefined,
        path: [key]
      });
    }
    return;
  }
  if (result.value === undefined) {
    if (isPresent || optin === "defaulted" && !isOptionalOut) {
      final.value[key] = undefined;
    }
  } else {
    final.value[key] = result.value;
  }
}
var NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  const ownSymbols = Object.getOwnPropertySymbols(def.shape);
  const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
  const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
  for (const k of allKeys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    allKeys,
    symbolKeys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t = _catchall.def.type;
  const optin = _catchall.optin;
  const optout = _catchall.optout;
  let seen = 0;
  for (const key in input) {
    if (abortEarly && payload.issues.length !== seen) {
      if (aborted(payload, seen))
        break;
      seen = payload.issues.length;
    }
    if (keySet.has(key))
      continue;
    if (key === "__proto__") {
      if (t === "never")
        unrecognized.push(key);
      continue;
    }
    if (t === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx);
    if (r instanceof Promise) {
      proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
    } else {
      handlePropertyResult(r, payload, key, input, optin, optout);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst,
      continue: true
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
var $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  const sh = desc?.get ? desc.get.raw : def.shape ?? {};
  if (sh) {
    const get = () => {
      const newSh = { ...sh };
      Object.defineProperty(def, "shape", { value: newSh });
      get.raw = newSh;
      return newSh;
    };
    get.raw = sh;
    Object.defineProperty(def, "shape", { get });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazyInternal(inst, "propValues", (zod) => {
    const shape = zod.def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        if (!Object.prototype.hasOwnProperty.call(propValues, key)) {
          assignProp(propValues, key, new Set);
        }
        for (const v of field.values)
          propValues[key].add(v);
        if (field.optin !== undefined)
          propValues[key].add(undefined);
      }
    }
    return propValues;
  });
  const isObject2 = isObject;
  const catchall = def.catchall;
  let value;
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
    const proms = [];
    const shape = value.shape;
    const abortEarly = ctx?.abortEarly;
    let seen = payload.issues.length;
    for (const key of value.allKeys) {
      if (abortEarly && payload.issues.length !== seen) {
        if (aborted(payload, seen))
          break;
        seen = payload.issues.length;
      }
      if (key === "__proto__")
        continue;
      const el = shape[key];
      const optin = el._zod.optin;
      const optout = el._zod.optout;
      const r = el._zod.run({ value: input[key], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
      } else {
        handlePropertyResult(r, payload, key, input, optin, optout);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
  };
});
var $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const memo = globalConfig.memoizer;
  const generateFastpass = (shape) => {
    const normalized = _normalized.value;
    const syms = normalized.symbolKeys;
    const doc = new Doc(["payload", "ctx"], { shape, inst, memo, syms });
    const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
    doc.write(`const input = payload.value;`);
    const ids = Object.create(null);
    let counter = 0;
    for (const key of normalized.allKeys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
    for (const key of normalized.allKeys) {
      if (key === "__proto__")
        continue;
      const id = ids[key];
      const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
      const isPresent = `${k} in input`;
      const schema = shape[key];
      const optin = schema?._zod?.optin;
      const isOptionalIn = optin !== undefined;
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(k)};`);
      if (isOptionalIn && isOptionalOut) {
        const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
        doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
        if (optin === "defaulted") {
          doc.write(`newResult[${k}] = ${id}.value;`);
        } else {
          doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
        }
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    return doc.compile();
  };
  let fastpass;
  const isObject2 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval2 = allowsEval;
  const fastEnabled = jit && allowsEval2.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
    }
    return superParse(payload, ctx);
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
var $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== undefined) ? "optional" : undefined);
  defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : undefined);
  defineLazyInternal(inst, "values", (zod) => {
    if (zod.def.options.every((o) => o._zod.values)) {
      return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return;
  });
  defineLazyInternal(inst, "pattern", (zod) => {
    if (zod.def.options.every((o) => o._zod.pattern)) {
      const patterns = zod.def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results) => {
      return handleUnionResults(results, payload, inst, ctx);
    });
  };
});
var $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left, right]) => {
        return handleIntersectionResults(payload, left, right);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    if (Object.prototype.hasOwnProperty.call(newObj, "__proto__"))
      delete newObj.__proto__;
    for (const key of sharedKeys) {
      if (key === "__proto__")
        continue;
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0;index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = new Map;
  let unrecIssue;
  const keyIssues = new Map;
  const collect = (iss, side) => {
    let keys;
    if (iss.code === "unrecognized_keys" && !iss.path?.length) {
      unrecIssue ?? (unrecIssue = iss);
      keys = iss.keys;
    } else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
      const k = String(iss.path[0]);
      if (!keyIssues.has(k))
        keyIssues.set(k, iss);
      keys = [k];
    } else {
      return false;
    }
    for (const k of keys) {
      if (!unrecKeys.has(k))
        unrecKeys.set(k, {});
      unrecKeys.get(k)[side] = true;
    }
    return true;
  };
  for (const iss of left.issues) {
    if (!collect(iss, "l"))
      result.issues.push(iss);
  }
  for (const iss of right.issues) {
    if (!collect(iss, "r"))
      result.issues.push(iss);
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length) {
    const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
    if (aggregated.length)
      result.issues.push({ ...unrecIssue, keys: aggregated });
    for (const k of bothKeys) {
      if (!aggregated.includes(k) && keyIssues.has(k))
        result.issues.push(keyIssues.get(k));
    }
  }
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    if (aborted(result))
      return result;
    throw new Error(`Unmergable intersection. Error path: ` + `${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
var $ZodRecord = /* @__PURE__ */ $constructor("$ZodRecord", (inst, def) => {
  $ZodType.init(inst, def);
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isPlainObject(input)) {
      payload.issues.push({
        expected: "record",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    const values = def.keyType._zod.values;
    if (values && !def.partial) {
      payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
      const recordKeys = new Set;
      for (const key of values) {
        if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
          recordKeys.add(typeof key === "number" ? key.toString() : key);
          if (key === "__proto__")
            continue;
          const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
          if (keyResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (keyResult.issues.length) {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
            continue;
          }
          const outKey = keyResult.value;
          if (outKey === "__proto__")
            continue;
          const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
          if (result instanceof Promise) {
            proms.push(result.then((result) => {
              if (result.issues.length) {
                payload.issues.push(...prefixIssues(key, result.issues));
              }
              payload.value[outKey] = result.value;
            }));
          } else {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }
        }
      }
      let unrecognized;
      for (const key in input) {
        if (!recordKeys.has(key)) {
          if (def.mode === "loose") {
            if (key === "__proto__")
              continue;
            payload.value[key] = input[key];
          } else {
            unrecognized = unrecognized ?? [];
            unrecognized.push(key);
          }
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized,
          continue: true
        });
      }
    } else {
      payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
      let unrecognized;
      for (const key of Reflect.ownKeys(input)) {
        if (key === "__proto__")
          continue;
        if (!Object.prototype.propertyIsEnumerable.call(input, key))
          continue;
        let keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
        if (keyResult instanceof Promise) {
          throw new Error("Async schemas not supported in object keys currently");
        }
        const checkNumericKey = typeof key === "string" && number.test(key) && keyResult.issues.length;
        if (checkNumericKey) {
          const retryResult = def.keyType._zod.run({ value: Number(key), issues: [] }, ctx);
          if (retryResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (retryResult.issues.length === 0) {
            keyResult = retryResult;
          }
        }
        if (keyResult.issues.length) {
          if (def.mode === "loose") {
            payload.value[key] = input[key];
          } else if (values) {
            unrecognized = unrecognized ?? [];
            unrecognized.push(key);
          } else {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
          }
          continue;
        }
        const outKey = keyResult.value;
        if (outKey === "__proto__")
          continue;
        const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((result) => {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }));
        } else {
          if (result.issues.length) {
            payload.issues.push(...prefixIssues(key, result.issues));
          }
          payload.value[outKey] = result.value;
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized,
          continue: true
        });
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
var $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  defineLazyInternal(inst, "pattern", (zod) => {
    const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
    return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
  });
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  globalConfig.memoizer?.guard(inst);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output) => {
        payload.value = output;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError;
    }
    payload.value = _out;
    return payload;
  };
});
function handleOptionalResult(payload, result) {
  payload.value = result.issues.length ? undefined : result.value;
  return payload;
}
var $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
  inst._zod.optout = "optional";
  defineLazyInternal(inst, "values", (zod) => {
    const values = zod.def.innerType._zod.values;
    return values ? new Set([...values, undefined]) : undefined;
  });
  defineLazyInternal(inst, "pattern", (zod) => {
    const pattern = zod.def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === undefined) {
      if (def.innerType._zod.optin !== "defaulted")
        return payload;
      const result = def.innerType._zod.run({ value: payload.value, issues: [] }, ctx);
      if (result instanceof Promise)
        return result.then((result) => handleOptionalResult(payload, result));
      return handleOptionalResult(payload, result);
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
  defineLazyInternal(inst, "pattern", (zod) => {
    const pattern = zod.def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : undefined;
  });
  defineLazyInternal(inst, "values", (zod) => {
    return zod.def.innerType._zod.values ? new Set([...zod.def.innerType._zod.values, null]) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "defaulted";
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleDefaultResult(result, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === undefined) {
    payload.value = def.defaultValue;
  }
  return payload;
}
var $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "defaulted";
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => {
    const v = zod.def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== undefined)) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleNonOptionalResult(result, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === undefined) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
function handleCatchResult(payload, result, def, ctx) {
  if (!result.issues.length) {
    payload.value = result.value;
    if (result.memo)
      payload.memo = true;
    return payload;
  }
  payload.value = def.catchValue({
    ...result,
    value: payload.value,
    error: {
      issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
    },
    input: payload.value
  });
  return payload;
}
var $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run({ value: payload.value, issues: [] }, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleCatchResult(payload, result, def, ctx));
    }
    return handleCatchResult(payload, result, def, ctx);
  };
});
var $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
  defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
  defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right) => handlePipeResult(right, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left) => handlePipeResult(left, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues }, ctx);
}
var $ZodPreprocess = /* @__PURE__ */ $constructor("$ZodPreprocess", (inst, def) => {
  $ZodPipe.init(inst, def);
});
var $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  if (!payload.memo)
    payload.value = Object.freeze(payload.value);
  return payload;
}
var $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r) => handleRefineResult(r, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      path: [...inst._zod.def.path ?? []],
      continue: !inst._zod.def.abort
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
// node_modules/zod/v4/core/memoizer.js
class $ZodCyclicError extends Error {
  constructor() {
    super(`Cannot parse a reference cycle that closes through a transform`);
    this.name = "ZodCyclicError";
  }
}
var STATE = "~memo";
var NO_ISSUES = [];
function isRef(value) {
  return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
  return issues.map((iss) => iss.path ? { ...iss, path: iss.path.slice() } : { ...iss });
}
var recursive = /* @__PURE__ */ new WeakMap;
var NONE = 0;
var ASSUMED = 1;
var PROVEN = 2;
function isRecursive(inst, stack, resolve) {
  const cached = recursive.get(inst);
  if (cached !== undefined)
    return cached ? PROVEN : NONE;
  if (stack.has(inst))
    return PROVEN;
  stack.add(inst);
  let result = NONE;
  const check = (child) => {
    if (result !== PROVEN && child?._zod) {
      const answer = isRecursive(child, stack, resolve);
      if (answer > result)
        result = answer;
    }
  };
  const shape = (sh, spread) => {
    let answer = NONE;
    for (const key of Reflect.ownKeys(sh)) {
      const desc = Object.getOwnPropertyDescriptor(sh, key);
      if (spread && !desc.enumerable)
        continue;
      const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
      if (child > answer)
        answer = child;
    }
    return answer;
  };
  const merge = (answer) => {
    if (answer > result)
      result = answer;
  };
  const def = inst._zod.def;
  const kind = def.type;
  switch (kind) {
    case "object": {
      const raw = rawShape(def);
      merge(raw ? shape(raw, true) : ASSUMED);
      check(def.catchall);
      break;
    }
    case "array":
      check(def.element);
      break;
    case "tuple":
      for (const el of def.items)
        check(el);
      check(def.rest);
      break;
    case "record":
    case "map":
      check(def.keyType);
      check(def.valueType);
      break;
    case "set":
      check(def.valueType);
      break;
    case "union":
      for (const el of def.options)
        check(el);
      break;
    case "intersection":
      check(def.left);
      check(def.right);
      break;
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
    case "nonoptional":
    case "promise":
    case "success":
      check(def.innerType);
      break;
    case "pipe":
      check(def.in);
      check(def.out);
      break;
    case "function":
      check(def.input);
      check(def.output);
      break;
    case "lazy": {
      const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : undefined);
      merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
      break;
    }
    case "template_literal":
    case "string":
    case "number":
    case "int":
    case "boolean":
    case "bigint":
    case "symbol":
    case "undefined":
    case "null":
    case "void":
    case "never":
    case "any":
    case "unknown":
    case "date":
    case "nan":
    case "enum":
    case "literal":
    case "file":
    case "transform":
    case "custom":
      break;
    default: {
      for (const key in def) {
        const desc = Object.getOwnPropertyDescriptor(def, key);
        if (!desc || desc.get)
          continue;
        const value = desc.value;
        if (!value || typeof value !== "object")
          continue;
        if (value._zod)
          check(value);
        else if (Array.isArray(value))
          for (const el of value)
            check(el);
      }
    }
  }
  stack.delete(inst);
  return settle(inst, result);
}
function settle(inst, answer) {
  if (answer !== ASSUMED)
    recursive.set(inst, answer === PROVEN);
  return answer;
}
function bucketFor(state, inst) {
  let bucket = state.buckets.get(inst);
  if (!bucket) {
    bucket = new WeakMap;
    state.buckets.set(inst, bucket);
  }
  return bucket;
}
var handoff;
var open = [];
var memo = {
  alloc(_inst, payload, empty) {
    const bucket = handoff;
    if (!bucket)
      return empty;
    handoff = undefined;
    const entry = { value: empty, issues: null };
    bucket.set(payload.value, entry);
    open.push(entry);
    return empty;
  },
  guard(inst) {
    var _a;
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred.push(() => {
      const base = inst._zod.parse;
      const wrapped = (payload, ctx) => {
        if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value))
          throw new $ZodCyclicError;
        return base(payload, ctx);
      };
      inst._zod.parse = wrapped;
      if (inst._zod.run === base)
        inst._zod.run = wrapped;
    });
  },
  attach(inst) {
    var _a;
    let isRecursiveInst;
    let rechecked = false;
    let lastCtx;
    let lastBucket;
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred.push(() => {
      const base = inst._zod.parse;
      const wrapped = (payload, ctx) => {
        if (isRecursiveInst === undefined) {
          const walked = isRecursive(inst, new Set, false);
          if (walked === NONE) {
            inst._zod.parse = base;
            if (inst._zod.run === wrapped)
              inst._zod.run = base;
            return base(payload, ctx);
          }
          if (walked === PROVEN || rechecked)
            isRecursiveInst = true;
          else
            rechecked = true;
        }
        const input = payload.value;
        if (!isRef(input))
          return base(payload, ctx);
        let state = ctx[STATE];
        if (!state) {
          state = { buckets: new WeakMap, backEdges: undefined };
          ctx[STATE] = state;
        }
        let bucket;
        if (lastCtx === ctx) {
          bucket = lastBucket;
        } else {
          bucket = bucketFor(state, inst);
          lastCtx = ctx;
          lastBucket = bucket;
        }
        const hit = bucket.get(input);
        if (hit) {
          payload.value = hit.value;
          if (hit.issues) {
            if (hit.issues.length)
              payload.issues.push(...cloneIssues(hit.issues));
          } else {
            payload.memo = true;
            state.backEdges ?? (state.backEdges = new WeakSet);
            state.backEdges.add(hit.value);
          }
          return payload;
        }
        handoff = bucket;
        const depth = open.length;
        const result = base(payload, ctx);
        handoff = undefined;
        const entry = open.length > depth ? open.pop() : undefined;
        if (result instanceof Promise) {
          return result.then((r) => {
            if (entry)
              entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
            return r;
          });
        }
        if (entry)
          entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
        return result;
      };
      inst._zod.parse = wrapped;
      if (inst._zod.run === base)
        inst._zod.run = wrapped;
    });
  }
};
function memoizer() {
  return memo;
}
function isBackEdge(ctx, value) {
  const backEdges = ctx[STATE]?.backEdges;
  return backEdges !== undefined && isRef(value) && backEdges.has(value);
}
// node_modules/zod/v4/locales/en.js
var error = () => {
  const Sizable = {
    string: { unit: "characters", verb: "to have" },
    file: { unit: "bytes", verb: "to have" },
    array: { unit: "items", verb: "to have" },
    set: { unit: "items", verb: "to have" },
    map: { unit: "entries", verb: "to have" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "email address",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datetime",
    date: "ISO date",
    time: "ISO time",
    duration: "ISO duration",
    ipv4: "IPv4 address",
    ipv6: "IPv6 address",
    mac: "MAC address",
    cidrv4: "IPv4 range",
    cidrv6: "IPv6 range",
    base64: "base64-encoded string",
    base64url: "base64url-encoded string",
    json_string: "JSON string",
    e164: "E.164 number",
    currency_code: "currency code",
    credit_card: "credit card number",
    iban: "IBAN",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  function getTypeName(type, input) {
    if (type === "number" && typeof input === "number" && !Number.isFinite(input)) {
      return String(input);
    }
    return TypeDictionary[type] ?? type;
  }
  return (issue) => {
    switch (issue.code) {
      case "invalid_type": {
        const expected = getTypeName(issue.expected);
        const receivedType = parsedType(issue.input);
        const received = getTypeName(receivedType, issue.input);
        return `Invalid input: expected ${expected}, received ${received}`;
      }
      case "invalid_value":
        if (issue.values.length === 1)
          return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
        return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
      case "too_big": {
        const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
        const sizing = getSizing(issue.origin);
        if (sizing)
          return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
        return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
        const sizing = getSizing(issue.origin);
        if (sizing) {
          return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
        }
        return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue;
        if (_issue.format === "starts_with") {
          return `Invalid string: must start with "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Invalid string: must end with "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Invalid string: must include "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Invalid string: must match pattern ${_issue.pattern}`;
        return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
      }
      case "not_multiple_of":
        return `Invalid number: must be a multiple of ${issue.divisor}`;
      case "unrecognized_keys":
        return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
      case "invalid_key":
        return `Invalid key in ${issue.origin}`;
      case "invalid_union":
        if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) {
          const opts = issue.options.map((o) => `'${o}'`).join(" | ");
          return `Invalid discriminator value. Expected ${opts}`;
        }
        if (issue.inclusive === false) {
          return "Invalid input: more than one option matched";
        }
        return "Invalid input";
      case "invalid_element":
        return `Invalid value in ${issue.origin}`;
      default:
        return `Invalid input`;
    }
  };
};
function en_default() {
  return {
    localeError: error()
  };
}
// node_modules/zod/v4/core/registries.js
var _a2;
class $ZodRegistry {
  constructor() {
    this._map = new WeakMap;
    this._idmap = new Map;
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = new WeakMap;
    this._idmap = new Map;
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : undefined;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry;
}
(_a2 = globalThis).__zod_globalRegistry ?? (_a2.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
  if (def.checks)
    def.checks = [...def.checks];
  return def;
}
function _string(Class, params) {
  return new Class(snapshotChecks({ type: "string", ...normalizeParams(params) }));
}
function _email(Class, params) {
  return new Class({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _guid(Class, params) {
  return new Class({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuid(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuidv4(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
function _uuidv6(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
function _uuidv7(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
function _url(Class, params) {
  return new Class({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _emoji2(Class, params) {
  return new Class({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _nanoid(Class, params) {
  return new Class({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid(Class, params) {
  return new Class({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid2(Class, params) {
  return new Class({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ulid(Class, params) {
  return new Class({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _xid(Class, params) {
  return new Class({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ksuid(Class, params) {
  return new Class({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv4(Class, params) {
  return new Class({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv6(Class, params) {
  return new Class({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv4(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv6(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64(Class, params) {
  return new Class({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64url(Class, params) {
  return new Class({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _e164(Class, params) {
  return new Class({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _jwt(Class, params) {
  return new Class({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _isoDateTime(Class, params) {
  return new Class({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDate(Class, params) {
  return new Class({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _isoTime(Class, params) {
  return new Class({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDuration(Class, params) {
  return new Class({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _number(Class, params) {
  return new Class(snapshotChecks({ type: "number", checks: [], ...normalizeParams(params) }));
}
function _int(Class, params) {
  return new Class({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
function _boolean(Class, params) {
  return new Class({
    type: "boolean",
    ...normalizeParams(params)
  });
}
function _unknown(Class) {
  return new Class({
    type: "unknown"
  });
}
function _never(Class, params) {
  return new Class({
    type: "never",
    ...normalizeParams(params)
  });
}
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
function _normalize(form) {
  return _overwrite((input) => input.normalize(form));
}
function _trim() {
  return _overwrite((input) => input.trim());
}
function _toLowerCase() {
  return _overwrite((input) => input.toLowerCase());
}
function _toUpperCase() {
  return _overwrite((input) => input.toUpperCase());
}
function _slugify() {
  return _overwrite((input) => slugify(input));
}
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    ...normalizeParams(params)
  });
}
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
function _superRefine(fn, params) {
  const ch = _check((payload) => {
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, ch._zod.def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        if (!("input" in _issue))
          _issue.input = payload.value;
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
// node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
  for (const source of sources) {
    for (const key of Reflect.ownKeys(source)) {
      if (Object.prototype.propertyIsEnumerable.call(source, key)) {
        assignProp(target, key, source[key]);
      }
    }
  }
  return target;
}
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {}),
    io: params?.io ?? "output",
    counter: 0,
    seen: new Map,
    sharedDefsExtractedFor: undefined,
    sharedEmitDoneFor: undefined,
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    intersections: [],
    deferred: [],
    external: params?.external ?? undefined
  };
}
function handleUnrepresentable(schema, ctx, json, params, message) {
  const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({ zodSchema: schema, path: params.path, message }) : ctx.unrepresentable;
  if (result === "any")
    return false;
  if (result === undefined || result === "throw")
    throw new Error(message);
  Object.assign(json, result);
  return true;
}
function processSchema(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: undefined, path: _params.path };
  ctx.seen.set(schema, result);
  ctx.sharedDefsExtractedFor = undefined;
  ctx.sharedEmitDoneFor = undefined;
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      processSchema(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx.metadataRegistry.get(schema);
  if (meta)
    assignProps(result.schema, meta);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a = result.schema).default ?? (_a.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function encodeJSONPointerSegment(segment) {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external)
    return;
  const idToSchema = new Map;
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id) => id);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}` };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    if (entry[1] === root && !entry[1].schema.id) {
      return { ref: uriPrefix };
    }
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + encodeJSONPointerSegment(defId) };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema = seen.schema;
    for (const key in schema) {
      delete schema[key];
    }
    schema.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error("Cycle detected: " + `#/${seen.cycle?.join("/")}/<root>` + '\n\nSet the `cycles` parameter to `"ref"` to resolve cyclical schemas with defs.');
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
      }
    }
  }
  if (ctx.external)
    ctx.sharedDefsExtractedFor = ctx.external;
}
function compactTypeUnion(schema) {
  const options = schema.anyOf;
  if (!Array.isArray(options) || options.length === 0 || schema.type !== undefined)
    return;
  const types = [];
  for (const option of options) {
    if (!option || typeof option !== "object")
      return;
    compactTypeUnion(option);
    const keys = Object.keys(option);
    if (keys.length !== 1 || keys[0] !== "type")
      return;
    const type = option.type;
    for (const member of Array.isArray(type) ? type : [type]) {
      if (typeof member !== "string")
        return;
      if (!types.includes(member))
        types.push(member);
    }
  }
  delete schema.anyOf;
  schema.type = types.length === 1 ? types[0] : types;
}
var FOLDABLE_KEYS = new Set(["type", "properties", "required", "additionalProperties"]);
var UNION_KEYS = ["oneOf", "anyOf"];
function undeclaredConstraint(member) {
  const extra = member.additionalProperties;
  if (extra === undefined || extra === false || typeof extra !== "object" || extra === null)
    return null;
  return Object.keys(extra).length ? extra : null;
}
function foldObjects(members) {
  const objects = [];
  for (const member of members) {
    if (typeof member !== "object" || member.type !== "object")
      return null;
    for (const key in member) {
      if (!FOLDABLE_KEYS.has(key))
        return null;
    }
    objects.push(member);
  }
  const properties = {};
  const required = new Set;
  for (const object of objects) {
    for (const key in object.properties) {
      if (Object.prototype.hasOwnProperty.call(properties, key))
        continue;
      const parts = [];
      for (const other of objects) {
        const part = other.properties?.[key] ?? undeclaredConstraint(other);
        if (part === null || part === undefined)
          continue;
        if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part)))
          parts.push(part);
      }
      const merged = parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts };
      assignProp(properties, key, merged);
    }
    for (const key of object.required ?? [])
      required.add(key);
  }
  const folded = { type: "object", properties };
  if (required.size)
    folded.required = [...required];
  if (objects.every((object) => object.additionalProperties === false)) {
    folded.additionalProperties = false;
  } else {
    const constraints = [];
    for (const object of objects) {
      const constraint = undeclaredConstraint(object);
      if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint)))
        constraints.push(constraint);
    }
    if (constraints.length === 1)
      folded.additionalProperties = constraints[0];
    else if (constraints.length > 1)
      folded.additionalProperties = { allOf: constraints };
  }
  return folded;
}
function foldIntersection(json) {
  const allOf = json.allOf;
  if (!Array.isArray(allOf) || allOf.length < 2)
    return;
  for (const key of FOLDABLE_KEYS)
    if (key in json)
      return;
  const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
  let folded = null;
  if (!unions.length) {
    folded = foldObjects(allOf);
  } else {
    const union = unions[0];
    const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
    if (Object.keys(union).length !== 1)
      return;
    const rest = allOf.filter((m) => m !== union);
    const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
    if (branches.some((b) => !b))
      return;
    folded = { [keyword]: branches };
  }
  if (!folded)
    return;
  delete json.allOf;
  assignProps(json, folded);
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema = seen.def ?? seen.schema;
    const _cached = { ...schema };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema.allOf = schema.allOf ?? [];
        schema.allOf.push(refSchema);
      } else {
        assignProps(schema, refSchema);
      }
      assignProps(schema, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema,
      path: seen.path ?? []
    });
  };
  if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
    for (const entry of [...ctx.seen.entries()].reverse()) {
      flattenRef(entry[0]);
    }
    if (ctx.target !== "openapi-3.0") {
      for (const entry of ctx.seen.entries()) {
        compactTypeUnion(entry[1].def ?? entry[1].schema);
      }
    }
    for (const rewrite of ctx.deferred)
      rewrite();
    if (ctx.intersections.length) {
      const carriers = new Map;
      for (const seen of ctx.seen.values()) {
        for (const json of [seen.schema, seen.def]) {
          const allOf = json?.allOf;
          if (!Array.isArray(allOf))
            continue;
          const existing = carriers.get(allOf);
          if (existing)
            existing.push(json);
          else
            carriers.set(allOf, [json]);
        }
      }
      for (const allOf of ctx.intersections) {
        for (const json of carriers.get(allOf) ?? [])
          foldIntersection(json);
      }
    }
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") {}
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== undefined && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.def && seen.defId) {
        if (seen.def.id === seen.defId)
          delete seen.def.id;
        assignProp(defs, seen.defId, seen.def);
      }
    }
  }
  if (ctx.external)
    ctx.sharedEmitDoneFor = ctx.external;
  if (ctx.external) {} else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: new Set };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  processSchema(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  processSchema(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
// node_modules/zod/v4/core/json-schema-processors.js
var narrowMin = (agg, key, value) => {
  if (agg[key] === undefined || value > agg[key])
    agg[key] = value;
};
var narrowMax = (agg, key, value) => {
  if (agg[key] === undefined || value < agg[key])
    agg[key] = value;
};
var narrowBoth = (agg, value) => {
  narrowMin(agg, "minimum", value);
  narrowMax(agg, "maximum", value);
};
var addDivisor = (agg, value) => {
  agg.multipleOf ?? (agg.multipleOf = []);
  if (!agg.multipleOf.includes(value))
    agg.multipleOf.push(value);
};
var addPattern = (agg, pattern) => {
  agg.patterns ?? (agg.patterns = new Set);
  agg.patterns.add(pattern);
};
var intersectMime = (agg, mime) => {
  agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
var setFormat = (agg, format) => {
  agg.format = format;
  if (format.includes("int"))
    agg.isInt = true;
};
var minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
var maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
var formatContributor = (ranges) => (agg, def) => {
  setFormat(agg, def.format);
  const [minimum, maximum] = ranges[def.format];
  narrowMin(agg, "minimum", minimum);
  narrowMax(agg, "maximum", maximum);
};
var contributors = {
  greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
  less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
  multiple_of: (agg, def) => addDivisor(agg, def.value),
  number_format: formatContributor(NUMBER_FORMAT_RANGES),
  bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
  min_length: minContributor,
  max_length: maxContributor,
  length_equals: (agg, def) => narrowBoth(agg, def.length),
  min_size: minContributor,
  max_size: maxContributor,
  size_equals: (agg, def) => narrowBoth(agg, def.size),
  string_format: (agg, def) => {
    setFormat(agg, def.format);
    if (def.pattern)
      addPattern(agg, def.pattern);
    if (def.format === "base64" || def.format === "base64url")
      agg.contentEncoding = def.format;
    if (def.local || def.precision === -1)
      agg.laxFormat = true;
  },
  mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
  const agg = {};
  const def = schema._zod.def;
  const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
  for (const ch of list)
    contributors[ch._zod.def.check]?.(agg, ch._zod.def);
  const bag = schema._zod.bag;
  if (bag.minimum !== undefined)
    narrowMin(agg, "minimum", bag.minimum);
  if (bag.exclusiveMinimum !== undefined)
    narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
  if (bag.maximum !== undefined)
    narrowMax(agg, "maximum", bag.maximum);
  if (bag.exclusiveMaximum !== undefined)
    narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
  if (bag.multipleOf !== undefined)
    addDivisor(agg, bag.multipleOf);
  if (bag.format !== undefined) {
    agg.format ?? (agg.format = bag.format);
    if (bag.format.includes("int"))
      agg.isInt = true;
  }
  if (bag.mime)
    intersectMime(agg, bag.mime);
  for (const pattern of bag.patterns ?? [])
    addPattern(agg, pattern);
  return agg;
}
var formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
};
var exactPatterns = new Map([
  [base64Charset, base64],
  [base64urlCharset, base64url]
]);
var exactPattern = (p) => exactPatterns.get(p) ?? p;
var stringProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  json.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minLength = minimum;
  if (typeof maximum === "number")
    json.maxLength = maximum;
  if (format) {
    json.format = formatMap[format] ?? format;
    if (json.format === "")
      delete json.format;
    if (format === "time" || laxFormat) {
      delete json.format;
    }
  }
  if (contentEncoding)
    json.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const patternList = [...patterns].map(exactPattern);
    if (patternList.length === 1)
      json.pattern = patternList[0].source;
    else if (patternList.length > 1) {
      json.allOf = [
        ...patternList.map((regex) => ({
          ...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
var numberProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
  json.type = isInt ? "integer" : "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json.minimum = exclusiveMinimum;
      json.exclusiveMinimum = true;
    } else {
      json.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json.maximum = exclusiveMaximum;
      json.exclusiveMaximum = true;
    } else {
      json.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json.maximum = maximum;
  }
  if (multipleOf) {
    const divisors = new Set;
    for (const divisor of multipleOf) {
      if (Number.isFinite(divisor) && divisor !== 0)
        divisors.add(Math.abs(divisor));
      else
        handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
    }
    const [first, ...rest] = divisors;
    if (first !== undefined)
      json.multipleOf = first;
    if (rest.length)
      json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
  }
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
  json.type = "boolean";
};
var neverProcessor = (_schema, _ctx, json, _params) => {
  json.not = {};
};
var unknownProcessor = (_schema, _ctx, _json, _params) => {};
var enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.length === 0) {
    json.not = {};
    return;
  }
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
var customProcessor = (schema, ctx, json, params) => {
  handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
var transformProcessor = (schema, ctx, json, params) => {
  handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
var arrayProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = processSchema(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
function inputOptin(schema) {
  const def = schema._zod.def;
  if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) {
    return inputOptin(def.out);
  }
  if (def.type === "catch") {
    return inputOptin(def.innerType);
  }
  return schema._zod.optin;
}
var objectProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const shape = def.shape;
  const symbolKeys = Object.getOwnPropertySymbols(shape);
  if (symbolKeys.length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) {
    return;
  }
  json.type = "object";
  json.properties = {};
  for (const key in shape) {
    assignProp(json.properties, key, processSchema(shape[key], ctx, {
      ...params,
      path: [...params.path, "properties", key]
    }));
  }
  const requiredKeys = [];
  for (const key of Object.keys(shape)) {
    const field = def.shape[key];
    if (ctx.io === "input" ? inputOptin(field) === undefined : field._zod.optout === undefined) {
      requiredKeys.push(key);
    }
  }
  if (requiredKeys.length > 0) {
    json.required = requiredKeys;
  }
  if (def.catchall?._zod.def.type === "never") {
    json.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx.io === "output")
      json.additionalProperties = false;
  } else if (def.catchall) {
    json.additionalProperties = processSchema(def.catchall, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
var unionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => processSchema(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
var intersectionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const a = processSchema(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = processSchema(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => ("allOf" in val) && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
  ctx.intersections.push(allOf);
};
function stringifyKeyNames(bySchema, json, visited) {
  if (json.$ref) {
    if (visited.has(json))
      return json;
    visited.add(json);
    const def = bySchema.get(json)?.def;
    if (!def)
      return json;
    const inlined = stringifyKeyNames(bySchema, def, visited);
    return inlined === def ? json : inlined;
  }
  for (const keyword of ["anyOf", "oneOf"]) {
    const branches = json[keyword];
    if (!Array.isArray(branches))
      continue;
    const mapped = branches.map((branch) => stringifyKeyNames(bySchema, branch, visited));
    if (mapped.some((branch, i) => branch !== branches[i]))
      json = { ...json, [keyword]: mapped };
  }
  const types = Array.isArray(json.type) ? json.type : [json.type];
  const numericType = !types.includes("string") && types.some((t) => t === "number" || t === "integer");
  const values = json.enum ?? (json.const !== undefined ? [json.const] : undefined);
  if (!numericType && !values?.some((v) => typeof v === "number"))
    return json;
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, format, id, ...rest } = json;
  if (rest.enum)
    rest.enum = rest.enum.map((v) => typeof v === "number" ? String(v) : v);
  else if (typeof rest.const === "number")
    rest.const = String(rest.const);
  if (!numericType)
    return rest;
  rest.type = "string";
  if (!values)
    rest.pattern = (types.includes("number") ? number : integer).source;
  return rest;
}
var pendingRecords = new WeakMap;
function rewriteKeyNames(ctx) {
  const bySchema = new Map;
  for (const entry of ctx.seen.values()) {
    if (entry.def && !bySchema.has(entry.schema))
      bySchema.set(entry.schema, entry);
  }
  const rewrites = new Map;
  for (const record of pendingRecords.get(ctx) ?? []) {
    const seen = ctx.seen.get(record);
    const names = (seen?.def ?? seen?.schema)?.propertyNames;
    if (!names || names === true || rewrites.has(names))
      continue;
    const rewritten = stringifyKeyNames(bySchema, names, new Set);
    if (rewritten !== names)
      rewrites.set(names, rewritten);
  }
  if (!rewrites.size)
    return;
  for (const entry of ctx.seen.values()) {
    for (const carrier of [entry.schema, entry.def]) {
      const rewritten = carrier && rewrites.get(carrier.propertyNames);
      if (rewritten)
        carrier.propertyNames = rewritten;
    }
  }
}
var recordProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  const keyType = def.keyType;
  const patterns = aggregateChecks(keyType).patterns;
  if (def.mode === "loose" && patterns && patterns.size > 0) {
    const valueSchema = processSchema(def.valueType, ctx, {
      ...params,
      path: [...params.path, "patternProperties", "*"]
    });
    json.patternProperties = {};
    for (const pattern of patterns) {
      assignProp(json.patternProperties, exactPattern(pattern).source, valueSchema);
    }
  } else {
    if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
      json.propertyNames = processSchema(def.keyType, ctx, {
        ...params,
        path: [...params.path, "propertyNames"]
      });
      let pending = pendingRecords.get(ctx);
      if (!pending) {
        pending = [];
        pendingRecords.set(ctx, pending);
        ctx.deferred.push(() => rewriteKeyNames(ctx));
      }
      pending.push(schema);
    }
    json.additionalProperties = processSchema(def.valueType, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
  const keyValues = keyType._zod.values;
  const omittableOnInput = ctx.io === "input" && inputOptin(def.valueType) !== undefined;
  if (keyValues && !def.partial && !omittableOnInput) {
    const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
    if (validKeyValues.length > 0) {
      json.required = validKeyValues.map(String);
    }
  }
};
var nullableProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const inner = processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
  let unrepresentable = false;
  const serialized = JSON.stringify(value, (_, val) => {
    if (typeof val !== "bigint")
      return val;
    unrepresentable = true;
    return null;
  });
  if (!unrepresentable)
    return JSON.parse(serialized);
  handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
  return UNREPRESENTABLE_DEFAULT;
}
var defaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
  if (value !== UNREPRESENTABLE_DEFAULT)
    json.default = value;
};
var prefaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io !== "input")
    return;
  const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
  if (value !== UNREPRESENTABLE_DEFAULT)
    json._prefault = value;
};
var catchProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(undefined);
  } catch {
    handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
    return;
  }
  json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  processSchema(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
// node_modules/zod/v4/classic/errors.js
var _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
  Object.defineProperty(proto, key, {
    configurable: true,
    enumerable: false,
    get() {
      const value = make(this);
      Object.defineProperty(this, key, { value, configurable: true, writable: true });
      return value;
    },
    set(value) {
      Object.defineProperty(this, key, { value, configurable: true, writable: true });
    }
  });
}
var initializer2 = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  const proto = Object.getPrototypeOf(inst);
  if (_installedErrorProtos.has(proto))
    return;
  _installedErrorProtos.add(proto);
  _lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
  _lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
  _lazyMethod(proto, "addIssue", (self) => (issue) => {
    self.issues.push(issue);
    self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
  });
  _lazyMethod(proto, "addIssues", (self) => (issues) => {
    self.issues.push(...issues);
    self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
  });
  Object.defineProperty(proto, "isEmpty", {
    configurable: true,
    enumerable: false,
    get() {
      return this.issues.length === 0;
    }
  });
};
var ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer2, undefined, {
  Parent: Error
});

// node_modules/zod/v4/classic/parse.js
var parse2 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);

// node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
  if (!globalConfig.localeError)
    config(en_default());
}
function _ensureDefaultMemoizer() {
  if (!globalConfig.memoizer)
    config({ memoizer: memoizer() });
}
var ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  _ensureDefaultLocale();
  $ZodType.init(inst, def);
  inst.def = def;
  inst.type = def.type;
  return inst;
}, {
  check(...chks) {
    const def = this.def;
    return this.clone(mergeDefs(def, {
      checks: [
        ...def.checks ?? [],
        ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
      ]
    }), { parent: true });
  },
  with(...chks) {
    return this.check(...chks);
  },
  clone(def, params) {
    return clone(this, def, params);
  },
  brand() {
    return this;
  },
  register(reg, meta) {
    reg.add(this, meta);
    return this;
  },
  refine(check, params) {
    return this.check(refine(check, params));
  },
  superRefine(refinement, params) {
    return this.check(superRefine(refinement, params));
  },
  overwrite(fn) {
    return this.check(_overwrite(fn));
  },
  optional() {
    return optional(this);
  },
  exactOptional() {
    return exactOptional(this);
  },
  nullable() {
    return nullable(this);
  },
  nullish() {
    return optional(nullable(this));
  },
  nonoptional(params) {
    return nonoptional(this, params);
  },
  array() {
    return array(this);
  },
  or(arg) {
    return union([this, arg]);
  },
  and(arg) {
    return intersection(this, arg);
  },
  transform(tx) {
    return pipe(this, transform(tx));
  },
  default(d) {
    return _default(this, d);
  },
  prefault(d) {
    return prefault(this, d);
  },
  catch(params) {
    return _catch(this, params);
  },
  pipe(target) {
    return pipe(this, target);
  },
  readonly() {
    return readonly(this);
  },
  describe(description) {
    const cl = this.clone();
    globalRegistry.add(cl, { description });
    return cl;
  },
  meta(...args) {
    if (args.length === 0)
      return globalRegistry.get(this);
    const cl = this.clone();
    globalRegistry.add(cl, args[0]);
    return cl;
  },
  isOptional() {
    return this.safeParse(undefined).success;
  },
  isNullable() {
    return this.safeParse(null).success;
  },
  apply(fn, ...args) {
    return args.length === 0 ? fn(this) : fn(this, ...args);
  },
  get "~standard"() {
    return hide(this, "~standard", {
      ...standardProps(this),
      jsonSchema: {
        input: createStandardJSONSchemaMethod(this, "input"),
        output: createStandardJSONSchemaMethod(this, "output")
      }
    });
  },
  set "~standard"(value) {
    own(this, "~standard", value);
  },
  parse: function _parse(data, params) {
    return parse2(this, data, params, { callee: _parse });
  },
  parseAsync: async function _parseAsync(data, params) {
    return await parseAsync(this, data, params, { callee: _parseAsync });
  },
  safeParse(data, params) {
    return safeParse(this, data, params);
  },
  async safeParseAsync(data, params) {
    return safeParseAsync(this, data, params);
  },
  get spa() {
    return this?.safeParseAsync;
  },
  set spa(value) {
    own(this, "spa", value);
  },
  validate(data, params) {
    return validate(this, data, params);
  },
  validateAsync(data, params) {
    return validateAsync(this, data, params);
  },
  encode: function _encode(data, params) {
    return encode(this, data, params, { callee: _encode });
  },
  decode: function _decode(data, params) {
    return decode(this, data, params, { callee: _decode });
  },
  encodeAsync: async function _encodeAsync(data, params) {
    return await encodeAsync(this, data, params, { callee: _encodeAsync });
  },
  decodeAsync: async function _decodeAsync(data, params) {
    return await decodeAsync(this, data, params, { callee: _decodeAsync });
  },
  safeEncode(data, params) {
    return safeEncode(this, data, params);
  },
  safeDecode(data, params) {
    return safeDecode(this, data, params);
  },
  async safeEncodeAsync(data, params) {
    return safeEncodeAsync(this, data, params);
  },
  async safeDecodeAsync(data, params) {
    return safeDecodeAsync(this, data, params);
  },
  toJSONSchema(params) {
    return createToJSONSchemaMethod(this, {})(params);
  },
  get description() {
    return globalRegistry.get(this)?.description;
  },
  get _def() {
    return this._zod.def;
  }
});
var _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /* @__PURE__ */ derived({
  format: (inst) => aggregateChecks(inst).format ?? null,
  minLength: (inst) => aggregateChecks(inst).minimum ?? null,
  maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
  regex(...args) {
    return this.check(_regex(...args));
  },
  includes(...args) {
    return this.check(_includes(...args));
  },
  startsWith(...args) {
    return this.check(_startsWith(...args));
  },
  endsWith(...args) {
    return this.check(_endsWith(...args));
  },
  min(...args) {
    return this.check(_minLength(...args));
  },
  max(...args) {
    return this.check(_maxLength(...args));
  },
  length(...args) {
    return this.check(_length(...args));
  },
  nonempty(...args) {
    return this.check(_minLength(1, ...args));
  },
  lowercase(params) {
    return this.check(_lowercase(params));
  },
  uppercase(params) {
    return this.check(_uppercase(params));
  },
  trim() {
    return this.check(_trim());
  },
  normalize(...args) {
    return this.check(_normalize(...args));
  },
  toLowerCase() {
    return this.check(_toLowerCase());
  },
  toUpperCase() {
    return this.check(_toUpperCase());
  },
  slugify() {
    return this.check(_slugify());
  }
}));
var ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
}, {
  email(params) {
    return this.check(_email(ZodEmail, params));
  },
  url(params) {
    return this.check(_url(ZodURL, params));
  },
  jwt(params) {
    return this.check(_jwt(ZodJWT, params));
  },
  emoji(params) {
    return this.check(_emoji2(ZodEmoji, params));
  },
  guid(params) {
    return this.check(_guid(ZodGUID, params));
  },
  uuid(params) {
    return this.check(_uuid(ZodUUID, params));
  },
  uuidv4(params) {
    return this.check(_uuidv4(ZodUUID, params));
  },
  uuidv6(params) {
    return this.check(_uuidv6(ZodUUID, params));
  },
  uuidv7(params) {
    return this.check(_uuidv7(ZodUUID, params));
  },
  nanoid(params) {
    return this.check(_nanoid(ZodNanoID, params));
  },
  cuid(params) {
    return this.check(_cuid(ZodCUID, params));
  },
  cuid2(params) {
    return this.check(_cuid2(ZodCUID2, params));
  },
  ulid(params) {
    return this.check(_ulid(ZodULID, params));
  },
  base64(params) {
    return this.check(_base64(ZodBase64, params));
  },
  base64url(params) {
    return this.check(_base64url(ZodBase64URL, params));
  },
  xid(params) {
    return this.check(_xid(ZodXID, params));
  },
  ksuid(params) {
    return this.check(_ksuid(ZodKSUID, params));
  },
  ipv4(params) {
    return this.check(_ipv4(ZodIPv4, params));
  },
  ipv6(params) {
    return this.check(_ipv6(ZodIPv6, params));
  },
  cidrv4(params) {
    return this.check(_cidrv4(ZodCIDRv4, params));
  },
  cidrv6(params) {
    return this.check(_cidrv6(ZodCIDRv6, params));
  },
  e164(params) {
    return this.check(_e164(ZodE164, params));
  },
  datetime(params) {
    return this.check(_isoDateTime(ZodISODateTime, params));
  },
  date(params) {
    return this.check(_isoDate(ZodISODate, params));
  },
  time(params) {
    return this.check(_isoTime(ZodISOTime, params));
  },
  duration(params) {
    return this.check(_isoDuration(ZodISODuration, params));
  }
});
function string2(params) {
  return _string(ZodString, params);
}
var ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
var ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
  inst.isFinite = true;
}, /* @__PURE__ */ derived({
  minValue: (inst) => {
    const { minimum, exclusiveMinimum } = aggregateChecks(inst);
    return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
  },
  maxValue: (inst) => {
    const { maximum, exclusiveMaximum } = aggregateChecks(inst);
    return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
  },
  isInt: (inst) => {
    const { isInt, multipleOf } = aggregateChecks(inst);
    return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
  },
  format: (inst) => aggregateChecks(inst).format ?? null
}, {
  gt(value, params) {
    return this.check(_gt(value, params));
  },
  gte(value, params) {
    return this.check(_gte(value, params));
  },
  min(value, params) {
    return this.check(_gte(value, params));
  },
  lt(value, params) {
    return this.check(_lt(value, params));
  },
  lte(value, params) {
    return this.check(_lte(value, params));
  },
  max(value, params) {
    return this.check(_lte(value, params));
  },
  int(params) {
    return this.check(int(params));
  },
  safe(params) {
    return this.check(int(params));
  },
  positive(params) {
    return this.check(_gt(0, params));
  },
  nonnegative(params) {
    return this.check(_gte(0, params));
  },
  negative(params) {
    return this.check(_lt(0, params));
  },
  nonpositive(params) {
    return this.check(_lte(0, params));
  },
  multipleOf(value, params) {
    return this.check(_multipleOf(value, params));
  },
  step(value, params) {
    return this.check(_multipleOf(value, params));
  },
  finite() {
    return this;
  }
}));
function number2(params) {
  return _number(ZodNumber, params);
}
var ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return _int(ZodNumberFormat, params);
}
var ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean2(params) {
  return _boolean(ZodBoolean, params);
}
var ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unknownProcessor(inst, ctx, json, params);
});
function unknown() {
  return _unknown(ZodUnknown);
}
var ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
  return _never(ZodNever, params);
}
var ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
  inst.element = def.element;
}, {
  min(n, params) {
    return this.check(_minLength(n, params));
  },
  nonempty(params) {
    return this.check(_minLength(1, params));
  },
  max(n, params) {
    return this.check(_maxLength(n, params));
  },
  length(n, params) {
    return this.check(_length(n, params));
  },
  unwrap() {
    return this.element;
  }
});
function array(element, params) {
  return _array(ZodArray, element, params);
}
var ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
  installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
  keyof() {
    return _enum(Object.keys(this._zod.def.shape));
  },
  catchall(catchall) {
    return this.clone(mergeDefs(this._zod.def, { catchall }));
  },
  passthrough() {
    return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
  },
  loose() {
    return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
  },
  strict() {
    return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
  },
  strip() {
    return this.clone(mergeDefs(this._zod.def, { catchall: undefined }));
  },
  extend(incoming) {
    return extend(this, incoming);
  },
  safeExtend(incoming) {
    return safeExtend(this, incoming);
  },
  merge(other) {
    return merge(this, other);
  },
  pick(mask) {
    return pick(this, mask);
  },
  omit(mask) {
    return omit(this, mask);
  },
  partial(...args) {
    return partial(ZodOptional, this, args[0]);
  },
  exactPartial(...args) {
    return partial(ZodExactOptional, this, args[0], "exactPartial");
  },
  required(...args) {
    return required(ZodNonOptional, this, args[0]);
  }
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...normalizeParams(params)
  };
  return new ZodObject(def);
}
function strictObject(shape, params) {
  return new ZodObject({
    type: "object",
    shape,
    catchall: never(),
    ...normalizeParams(params)
  });
}
var ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
var ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
var ZodRecord = /* @__PURE__ */ $constructor("ZodRecord", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodRecord.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
  if (!valueType || !valueType._zod) {
    return new ZodRecord({
      type: "record",
      keyType: string2(),
      valueType: keyType,
      ...normalizeParams(valueType)
    });
  }
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
var ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
  inst.enum = def.entries;
  inst.options = [...inst._zod.values];
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
var ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        if (!("input" in _issue))
          _issue.input = payload.value;
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output) => {
        payload.value = output;
        return payload;
      });
    }
    payload.value = output;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
var ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
var ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
var ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
var ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
var ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
  });
}
var ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
  });
}
var ZodPreprocess = /* @__PURE__ */ $constructor("ZodPreprocess", (inst, def) => {
  ZodPipe.init(inst, def);
  $ZodPreprocess.init(inst, def);
});
var ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
var ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
}
function preprocess(fn, schema) {
  return new ZodPreprocess({
    type: "pipe",
    in: transform(fn),
    out: schema
  });
}
// src/build-info/index.ts
var info = {
  version: "7.6.3",
  repo: "sellanybiz/cc-smart-dev-kit",
  dependencies: [
    {
      name: "frontend-design",
      marketplace: "claude-plugins-official"
    }
  ]
};
var VERSION = info.version;
var MARKETPLACE_SOURCE = info.repo;
var DEPENDENCIES = info.dependencies;
var MARKETPLACE_ADD_COMMAND = `claude plugin marketplace add ${MARKETPLACE_SOURCE}`;
var PLUGIN_INSTALL_COMMAND = `claude plugin install ${PLUGIN_ID}`;
var PLUGIN_UPDATE_COMMAND = `claude plugin update ${PLUGIN_ID}`;

// src/jobs/kind-defaults.ts
var KIND_NAME = /^[a-z0-9][a-z0-9:._-]*$/;

// src/jobs/kinds.ts
var matchRuleSchema = union([
  strictObject({
    tool: string2().min(1),
    sub: array(string2().min(1)).optional(),
    flags: array(string2().min(1)).optional(),
    argIncludes: string2().min(1).optional(),
    valued: array(string2().min(1)).optional()
  }),
  strictObject({
    script: string2().min(1)
  })
]);
var kindSpecSchema = strictObject({
  printOnly: array(string2().min(1)).optional(),
  noSlotForFiles: boolean2().optional(),
  skipWords: array(string2().min(1)).optional(),
  valuedFlags: array(string2().min(1)).optional(),
  match: array(matchRuleSchema).optional(),
  about: string2().min(1).optional(),
  gb: unknown().optional(),
  filesGb: unknown().optional(),
  maxFiles: unknown().optional(),
  workers: unknown().optional(),
  light: unknown().optional()
});
var kindsSchema = record(string2().regex(KIND_NAME, "a kind's name is lower-case letters, digits and : . _ -"), kindSpecSchema);

// src/setup/user-json.ts
var BOM = "\uFEFF";
function withoutBom(text) {
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}
function parseUserJson(text) {
  return JSON.parse(withoutBom(text));
}

// src/setup/managed-json.ts
function isObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// src/shell/kit-invocation.ts
var INERT = new Set([
  "[",
  "[[",
  "awk",
  "cat",
  "chmod",
  "chown",
  "cp",
  "diff",
  "echo",
  "egrep",
  "fgrep",
  "file",
  "git",
  "grep",
  "head",
  "less",
  "ln",
  "ls",
  "man",
  "mkdir",
  "more",
  "mv",
  "printf",
  "readlink",
  "realpath",
  "rg",
  "rm",
  "sed",
  "stat",
  "tail",
  "tee",
  "test",
  "touch",
  "type",
  "wc",
  "which"
]);

// src/shell/command.ts
var MAX_NESTING = 3;
var ESCAPE = { bash: "\\", powershell: "`" };
var SINGLE = { bash: "'", powershell: "'\u2018\u2019\u201A\u201B" };
var DOUBLE = { bash: '"', powershell: '"\u201C\u201D\u201E' };
var oneOf = (chars, char) => char !== "" && chars.includes(char);
var CONTINUATION = {
  bash: /\\\r?\n/y,
  powershell: /`[ \t]*\r?\n/y
};
var SEPARATORS = new Set([`
`, "\r", "&", "(", ")", ";", "|"]);
var HERE_STRING = /@(["'])\r?\n([\s\S]*?)\r?\n\1@/y;
var ARRAY_ASSIGNMENT = /(?:^|\s)[A-Za-z_][A-Za-z0-9_]*\+?=$/;
var MAX_INNER = 8;
var isBlank = (char) => char === " " || char === "\t";
function opensBraceSubstitution(text, at) {
  return text.startsWith("${", at) && /^[ \t\n|]$/.test(text.charAt(at + 2));
}
function braceSubstitutionClose(text, from) {
  const read = lex(text.slice(from), {
    blind: false,
    dialect: "bash",
    join: false,
    substitution: true
  });
  return read.open ? -1 : from + read.end;
}
function bracesReserved(current) {
  if (current.trim() === "" || current.trimEnd().endsWith(" ]]"))
    return true;
  return !/[$`]/.test(current) && wordsOf(current).every((word) => BEFORE_BRACE.has(word));
}
function definesFunction(current, separator, empty) {
  if (!`({\r
`.includes(separator) || /[$`=]/.test(current))
    return false;
  const words = wordsOf(current);
  const from = words.findIndex((word) => !KEYWORDS.has(word));
  const own = from === -1 ? [] : words.slice(from);
  return own[0] === "function" ? own.length === 2 : own.length === 1 && empty;
}
function lex(text, options) {
  const { blind, dialect, join } = options;
  const bash = dialect === "bash";
  const escaper = ESCAPE[dialect];
  const single = SINGLE[dialect];
  const double = DOUBLE[dialect];
  const segments = [];
  const piped = [];
  const expanded = [];
  const groups = [];
  const starts = [];
  const functions = [];
  const joins = [];
  let group = options.outer ?? null;
  const enterGroup = (array = false) => {
    group = { depth: (group?.depth ?? 0) + 1, outer: group, ...array ? { array } : {} };
  };
  const leaveGroup = () => {
    if (group === (options.outer ?? null))
      return;
    const body = bodies.at(-1);
    if (body?.brace === false && body.level === group)
      closeBody();
    group = group?.outer ?? null;
  };
  const bodies = [];
  let functionBodies = 0;
  let functionHeader = false;
  let functionLost = false;
  const openBody = (brace) => {
    bodies.push({ brace, level: group, ofFunction: functionHeader });
    if (functionHeader)
      functionBodies++;
    functionHeader = false;
  };
  const closeBody = () => {
    if (bodies.pop()?.ofFunction === true)
      functionBodies--;
  };
  const closeBrace = () => {
    const body = bodies.at(-1);
    if (body?.brace === true && body.level === group)
      closeBody();
  };
  const cases = [];
  const owed = [];
  let open = false;
  let unparsable = false;
  let at = 0;
  let afterPipe = false;
  let matching = null;
  let semicolons = null;
  const push = (piece, from, filledIn = false, inner = group, start = null, inFunction = false) => {
    segments.push(piece);
    piped.push(from);
    expanded.push(filledIn);
    groups.push(inner);
    starts.push(start);
    functions.push(inFunction || functionHeader || functionLost || functionBodies > 0);
  };
  function addInner(inner, body, filledIn = false) {
    const depth = (options.depth ?? 0) + 1;
    if (depth > MAX_INNER) {
      open = true;
      return;
    }
    const outer = { depth: (group?.depth ?? 0) + 1, outer: group };
    const read = lex(inner, { blind, dialect, join, body: body && !blind, depth, outer });
    if (read.open)
      open = true;
    if (read.unparsable)
      unparsable = true;
    for (let i = 0;i < read.segments.length; i++) {
      push(read.segments[i] ?? "", read.piped[i] ?? null, filledIn || read.expanded[i] === true, read.groups[i] ?? outer, null, read.functions[i] === true);
    }
  }
  function skipBodies() {
    for (const { quoted, script, stripTabs, word } of owed.splice(0)) {
      let line = at;
      let closedAt = -1;
      let bodyEnd = text.length;
      while (line < text.length) {
        const end = text.indexOf(`
`, line);
        const stop = end === -1 ? text.length : end;
        const content = text.slice(line, stop).replace(/\r$/, "");
        if ((stripTabs ? content.replace(/^\t+/, "") : content) === word) {
          closedAt = Math.min(stop + 1, text.length);
          bodyEnd = line;
          break;
        }
        line = stop + 1;
      }
      if (closedAt === -1 && blind)
        continue;
      if (script) {
        const body = text.slice(at, bodyEnd);
        addInner(body, false, !quoted && /[$`]/.test(body));
      } else if (!quoted)
        addInner(text.slice(at, bodyEnd), true);
      if (closedAt === -1) {
        open = true;
        at = text.length;
      } else {
        at = closedAt;
      }
    }
  }
  function arithmeticEnd(from) {
    if (text.charAt(from + 1) !== "(")
      return -1;
    if (matching === null || semicolons === null) {
      matching = new Int32Array(text.length).fill(-1);
      semicolons = new Int32Array(text.length + 1);
      const stack = [];
      for (let i = 0;i < text.length; i++) {
        const char = text.charAt(i);
        semicolons[i + 1] = (semicolons[i] ?? 0) + (char === ";" ? 1 : 0);
        if (char === "(")
          stack.push(i);
        else if (char === ")") {
          const opened = stack.pop();
          if (opened !== undefined)
            matching[opened] = i;
        }
      }
    }
    const close = matching[from] ?? -1;
    if (close === -1)
      return -1;
    const closes = text.charAt(close - 1) === ")" && close - 1 > from + 1;
    const plain = (semicolons[close] ?? 0) === (semicolons[from] ?? 0);
    return closes && plain ? close + 1 : -1;
  }
  function readArithmetic(end) {
    addInner(text.slice(at + 3, end - 2), true);
    const piece = text.slice(at, end);
    at = end;
    return piece;
  }
  function readSingle(ansi) {
    let end = at + 1;
    while (end < text.length) {
      const char = text.charAt(end);
      if (ansi && char === "\\") {
        end += 2;
        continue;
      }
      if (oneOf(single, char)) {
        if (!bash && oneOf(single, text.charAt(end + 1))) {
          end += 2;
          continue;
        }
        break;
      }
      end++;
    }
    if (end >= text.length)
      open = true;
    const piece = text.slice(at, end + 1);
    at = Math.min(end + 1, text.length);
    return piece;
  }
  function readBacktick() {
    let end = at + 1;
    while (end < text.length && text.charAt(end) !== "`") {
      end += text.charAt(end) === "\\" ? 2 : 1;
    }
    if (end >= text.length) {
      open = true;
      const piece = text.slice(at);
      at = text.length;
      return piece;
    }
    addInner(text.slice(at + 1, end).replace(/\\([`\\$])/g, "$1"), false);
    const piece = text.slice(at, end + 1);
    at = end + 1;
    return piece;
  }
  function readDouble(closes, substitutions = 0) {
    const mark = segments.length;
    let raw = "";
    if (closes) {
      raw = text.charAt(at);
      at++;
    }
    while (at < text.length) {
      const char = text.charAt(at);
      const next = text.charAt(at + 1);
      if (closes && oneOf(double, char)) {
        if (!bash && oneOf(double, next)) {
          raw += char + next;
          at += 2;
          continue;
        }
        at++;
        return raw + char;
      }
      if (char === escaper && next !== "") {
        raw += char + next;
        at += 2;
      } else if (bash && char === "$" && next === "$") {
        raw += "$$";
        at += 2;
      } else if (char === "$" && (next === "(" || braceSubstitution()) && substitutions >= MAX_INNER) {
        open = true;
        raw += char;
        at++;
      } else if (char === "$" && next === "(") {
        const end = bash ? arithmeticEnd(at + 1) : -1;
        if (end === -1) {
          at += 2;
          enterGroup();
          raw += `$(${read(")", substitutions + 1).raw}`;
          leaveGroup();
        } else {
          raw += readArithmetic(end);
        }
      } else if (bash && char === "`") {
        raw += readBacktick();
      } else if (braceSubstitution()) {
        raw += readBraceSubstitution(substitutions);
      } else {
        raw += char;
        at++;
      }
    }
    if (!closes)
      return raw;
    open = true;
    segments.length = mark;
    piped.length = mark;
    expanded.length = mark;
    groups.length = mark;
    starts.length = mark;
    functions.length = mark;
    return raw;
  }
  function hereDocOpener() {
    let pos = at + 2;
    const stripTabs = text.charAt(pos) === "-";
    if (stripTabs)
      pos++;
    while (isBlank(text.charAt(pos)))
      pos++;
    let word = "";
    let quoted = false;
    while (pos < text.length) {
      const char = text.charAt(pos);
      if (/\s/.test(char) || "<>;&|()".includes(char))
        break;
      if (char === "'" || char === '"') {
        const close = text.indexOf(char, pos + 1);
        if (close === -1)
          return null;
        word += text.slice(pos + 1, close);
        quoted = true;
        pos = close + 1;
      } else if (char === "\\") {
        word += text.charAt(pos + 1);
        quoted = true;
        pos += 2;
      } else {
        word += char;
        pos++;
      }
    }
    return word === "" ? null : { end: pos, quoted, script: false, stripTabs, word };
  }
  const braceSubstitution = () => bash && opensBraceSubstitution(text, at);
  function readBraceSubstitution(substitutions) {
    const pipe = text.charAt(at + 2) === "|" ? "|" : "";
    at += 2 + pipe.length;
    const substitution = read("}", substitutions + 1);
    if (!substitution.closed)
      open = true;
    return `\${${pipe}${substitution.raw}`;
  }
  function closesAtOnce() {
    let end = at + 1;
    while (isBlank(text.charAt(end)))
      end++;
    return text.charAt(end) === ")";
  }
  function isGroupBrace(char, wordStart) {
    if (char !== "{" && char !== "}")
      return false;
    if (!bash)
      return true;
    const after = text.charAt(at + 1);
    return wordStart && (after === "" || /\s/.test(after) || char === "}" && /[;&|)]/.test(after));
  }
  function casePattern(current, char, next) {
    const words = current.trim();
    const command = words.replace(/^(?:(?:do|then|else|elif|if|while|until|!|time(?:\s+-p)?)\s+)+/, "");
    const level = group;
    let top = cases.at(-1);
    if (top?.level === level && /^esac(?![\w-])/.test(command)) {
      cases.pop();
      top = cases.at(-1);
    }
    const starts = /^case\s[\s\S]*\sin(?:\s|$)/.test(command) && !/\sin\s+esac(?![\w-])/.test(command);
    if (starts) {
      top = { level, pattern: true };
      cases.push(top);
    }
    if (top?.level !== level)
      return false;
    if (char === ";" && (next === ";" || next === "&"))
      top.pattern = true;
    if (!top.pattern)
      return false;
    if (char === ")") {
      top.pattern = false;
      return true;
    }
    return char === "(" && (words === "" || starts && /\sin$/.test(command));
  }
  function read(closer, substitutions = 0) {
    const nested = closer !== null;
    let raw = "";
    let current = "";
    let currentStart = at;
    let depth = 0;
    let braces = 0;
    let wordStart = true;
    let afterClose = false;
    let stdinShell = null;
    const take = (piece, blank = false) => {
      current += piece;
      raw += piece;
      wordStart = blank;
      afterClose = false;
    };
    while (at < text.length) {
      const char = text.charAt(at);
      const next = text.charAt(at + 1);
      if (join && char === escaper) {
        const continuation = CONTINUATION[dialect];
        continuation.lastIndex = at;
        if (continuation.test(text)) {
          joins.push([at, continuation.lastIndex]);
          if (!bash)
            take(" ", true);
          at = continuation.lastIndex;
          continue;
        }
      }
      if (!blind) {
        if (char === escaper && next !== "" && next !== `
` && next !== "\r") {
          take(char + next);
          at += 2;
          continue;
        }
        if (oneOf(single, char)) {
          take(readSingle(false));
          continue;
        }
        if (oneOf(double, char)) {
          take(readDouble(true, substitutions));
          continue;
        }
        if (bash && char === "$" && next === "$") {
          take("$$");
          at += 2;
          continue;
        }
        if (bash && char === "$" && next === "'") {
          at++;
          take(`$${readSingle(true)}`);
          continue;
        }
        if (bash && char === "`") {
          take(readBacktick());
          continue;
        }
        const arithmetic = bash && char === "$" && next === "(" ? arithmeticEnd(at + 1) : -1;
        if (arithmetic !== -1) {
          take(readArithmetic(arithmetic));
          continue;
        }
        const processSubstitution = bash && (char === "<" || char === ">") && wordStart;
        const arraySubexpression = !bash && char === "@" && wordStart;
        if (next === "(" && (char === "$" || processSubstitution || arraySubexpression) && substitutions < MAX_INNER) {
          at += 2;
          enterGroup();
          const substitution = read(")", substitutions + 1);
          leaveGroup();
          if (!substitution.closed)
            open = true;
          take(`${char}(${substitution.raw}`);
          continue;
        }
        if (braceSubstitution()) {
          if (substitutions < MAX_INNER) {
            take(readBraceSubstitution(substitutions));
            continue;
          }
          open = true;
        }
        if (closer === "}" && char === "}" && depth === 0 && braces === 0 && current.trim() === "") {
          push(current, afterPipe ? segments[segments.length - 1] ?? null : null, false, group, currentStart);
          afterPipe = false;
          at++;
          return { closed: true, raw: `${raw}}` };
        }
        if (char === "#" && wordStart && !afterClose) {
          const end = text.indexOf(`
`, at);
          at = end === -1 ? text.length : end;
          continue;
        }
        if (!bash && char === "<" && next !== "#")
          unparsable = true;
        if (!bash && char === "<" && next === "#" && wordStart) {
          const end = text.indexOf("#>", at + 2);
          if (end === -1)
            open = true;
          at = end === -1 ? text.length : end + 2;
          take(" ", true);
          continue;
        }
        if (!bash && wordStart && text.startsWith("--%", at) && /^\s?$/.test(text.charAt(at + 3))) {
          let end = at;
          while (end < text.length && text.charAt(end) !== `
` && text.charAt(end) !== "|")
            end++;
          take(text.slice(at, end));
          at = end;
          continue;
        }
      }
      if (bash && char === "<" && next === "<") {
        if (text.charAt(at + 2) === "<") {
          take("<<<");
          at += 3;
          continue;
        }
        const opener = hereDocOpener();
        if (opener === null) {
          take("<<");
          at += 2;
          continue;
        }
        stdinShell ??= readsStdinShell(current);
        owed.push({ ...opener, script: stdinShell });
        take(text.slice(at, opener.end));
        at = opener.end;
        continue;
      }
      if (!bash && char === "@" && (next === '"' || next === "'")) {
        HERE_STRING.lastIndex = at;
        const quoted = HERE_STRING.exec(text);
        if (quoted !== null) {
          if (next === '"' || blind)
            addInner(quoted[2] ?? "", true);
          take(`${next}${next}`);
          at = HERE_STRING.lastIndex;
          continue;
        }
      }
      if (bash && !blind && char === "|" && current.endsWith(">") && !current.endsWith("\\>")) {
        take(char);
        at++;
        continue;
      }
      if (!blind && char === "&" && (current.endsWith(">") && !current.endsWith(`${escaper}>`) || bash && next === ">")) {
        take(char);
        at++;
        continue;
      }
      if (SEPARATORS.has(char) || isGroupBrace(char, wordStart) || blind && bash && char === "`" || blind && braceSubstitution()) {
        const pattern = !blind && bash ? casePattern(current, char, next) : false;
        const emptyGroup = char === "(" && closesAtOnce();
        if (functionHeader && current.trim() !== "") {
          functionHeader = false;
          functionLost = true;
        } else if (bash && !pattern && definesFunction(current, char, emptyGroup)) {
          functionHeader = true;
        }
        push(current, afterPipe ? segments[segments.length - 1] ?? null : null, false, group, currentStart);
        afterPipe = char === "|";
        if (!pattern && closer === ")" && char === ")" && depth === 0) {
          at++;
          return { closed: true, raw: `${raw})` };
        }
        if (!pattern && closer === "}" && char === ")" && depth === 0) {
          return { closed: false, raw };
        }
        if (!pattern && nested && char === "(")
          depth++;
        if (!pattern && nested && char === ")")
          depth--;
        if (closer === "}" && char === "{" && current.trim() === "")
          braces++;
        if (closer === "}" && char === "}" && braces > 0)
          braces--;
        if (!pattern && char === "(") {
          enterGroup(bash && ARRAY_ASSIGNMENT.test(current));
          if (functionHeader && !emptyGroup)
            openBody(false);
        } else if (!pattern && char === ")")
          leaveGroup();
        else if (bash && char === "{" && (functionHeader || bracesReserved(current)))
          openBody(true);
        else if (bash && char === "}" && bracesReserved(current))
          closeBrace();
        current = "";
        stdinShell = null;
        raw += char;
        at++;
        wordStart = true;
        afterClose = char === ")";
        if (char === `
`)
          skipBodies();
        currentStart = at;
        continue;
      }
      if (bash && char === "}" && wordStart && oneOf("<>", next) && bracesReserved(current)) {
        closeBrace();
      }
      take(char, isBlank(char));
      at++;
    }
    push(current, afterPipe ? segments[segments.length - 1] ?? null : null, false, group, currentStart);
    return { closed: false, raw };
  }
  if (options.body === true)
    readDouble(false);
  else if (options.substitution === true)
    readBraceSubstitution(0);
  else
    read(null);
  return { end: at, expanded, functions, groups, joins, open, piped, segments, starts, unparsable };
}
function shellSteps(command, { blindWhenOpen = false, dialect = "bash", joinLines = false } = {}) {
  const read = lex(command, { blind: false, dialect, join: joinLines });
  if (read.unparsable)
    return [];
  const chosen = read.open && blindWhenOpen ? lex(command, { blind: true, dialect, join: joinLines }) : read;
  return chosen.segments.map((text, index) => {
    const start = chosen.starts[index];
    return {
      expanded: chosen.expanded[index] === true,
      pipedFrom: chosen.piped[index] ?? null,
      ...chosen.groups[index] ? { subshell: chosen.groups[index] } : {},
      ...typeof start === "number" && !joinLines ? { start } : {},
      ...chosen.functions[index] === true ? { inFunction: true } : {},
      text
    };
  });
}
var ANSI_ESCAPES = {
  a: "\x07",
  b: "\b",
  e: "\x1B",
  E: "\x1B",
  f: "\f",
  n: `
`,
  r: "\r",
  t: "\t",
  v: "\v"
};
function ansiText(body) {
  return body.replace(/\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/gs, (_, code) => {
    const kind = code.charAt(0);
    if (kind === "x" || kind === "u" || kind === "U") {
      return String.fromCodePoint(Number.parseInt(code.slice(1), 16));
    }
    if (/[0-7]/.test(kind))
      return String.fromCharCode(Number.parseInt(code, 8) & 255);
    if (kind === "c")
      return String.fromCharCode(code.charCodeAt(1) & 31);
    return ANSI_ESCAPES[code] ?? code;
  });
}
var POWERSHELL_ESCAPES = {
  "0": "\x00",
  a: "\x07",
  b: "\b",
  e: "\x1B",
  f: "\f",
  n: `
`,
  r: "\r",
  t: "\t",
  v: "\v"
};
function wordsOf(segment, dialect = "bash") {
  return wordsWithFill(segment, dialect).map((one) => one.text);
}
var EXPANDS = {
  bash: /[A-Za-z_0-9{([@*#?$!-]/,
  powershell: /[A-Za-z_0-9{(?$^:]/
};
function wordsWithFill(segment, dialect = "bash") {
  return readWords(segment, dialect);
}
function readWords(segment, dialect, starts) {
  const bash = dialect === "bash";
  const escaper = ESCAPE[dialect];
  const single = SINGLE[dialect];
  const double = DOUBLE[dialect];
  const expands = EXPANDS[dialect];
  const words = [];
  let word = "";
  let inWord = false;
  let at = 0;
  let wordStart = 0;
  let quoted = false;
  let filled = false;
  const end = () => {
    if (inWord) {
      words.push({ text: word, filled });
      starts?.push(wordStart);
    }
    word = "";
    inWord = false;
    quoted = false;
    filled = false;
  };
  const begin = () => {
    if (!inWord)
      wordStart = at;
    inWord = true;
  };
  const add = (piece) => {
    word += piece;
    begin();
  };
  const startsExpansion = (after) => expands.test(after) || after === "" || /\s/.test(after) || after === escaper || oneOf(double, after);
  const addExpandable = (char, after) => {
    if (char === "$" && startsExpansion(after) || bash && char === "`")
      filled = true;
    add(char);
  };
  let closes = null;
  const closeOf = (open) => {
    closes ??= parenCloses(segment);
    return closes[open] ?? -1;
  };
  let braceOpen = false;
  let braceTried = { from: -1, close: -1 };
  const braceCloseOf = (from) => {
    if (!bash || braceOpen || !opensBraceSubstitution(segment, from))
      return -1;
    if (braceTried.from !== from) {
      braceTried = { from, close: braceSubstitutionClose(segment, from) };
      if (braceTried.close === -1)
        braceOpen = true;
    }
    return braceTried.close;
  };
  const addSubstitution = (from, close) => {
    add(segment.slice(from, close));
    filled = true;
    i = close;
  };
  let i = 0;
  while (i < segment.length) {
    at = i;
    const char = segment.charAt(i);
    const next = segment.charAt(i + 1);
    if (/\s/.test(char)) {
      end();
      i++;
    } else if (char === escaper && next === `
`) {
      i += 2;
    } else if (char === escaper) {
      quoted = true;
      add(next === "" ? char : bash ? next : POWERSHELL_ESCAPES[next] ?? next);
      i += 2;
    } else if (bash && (char === "$" || !inWord && (char === "<" || char === ">")) && next === "(" && closeOf(i + 1) !== -1) {
      addSubstitution(i, closeOf(i + 1));
    } else if (braceCloseOf(i) !== -1) {
      addSubstitution(i, braceCloseOf(i));
    } else if (!bash && !inWord && char === "@" && next === "(" && powershellParenClose(segment, i + 1) !== -1) {
      const close = powershellParenClose(segment, i + 1);
      add(segment.slice(i, close));
      filled = true;
      i = close;
    } else if (bash && char === "&" && next === ">") {
      end();
      add(char);
      i++;
    } else if (char === "<" || char === ">") {
      const bothStreams = bash && !quoted && char === ">" && word === "&";
      if (!bothStreams && (quoted || !/^\d+$/.test(word)))
        end();
      while (oneOf("<>", segment.charAt(i)))
        add(segment.charAt(i++));
      if (oneOf("&|", segment.charAt(i)))
        add(segment.charAt(i++));
    } else if (bash && char === "$" && next === "$") {
      filled = true;
      add("$$");
      i += 2;
    } else if (bash && char === "$" && next === "'") {
      let close = i + 2;
      while (close < segment.length && segment.charAt(close) !== "'") {
        close += segment.charAt(close) === "\\" ? 2 : 1;
      }
      add(ansiText(segment.slice(i + 2, Math.min(close, segment.length))));
      quoted = true;
      i = close + 1;
    } else if (bash && char === "$" && next === '"') {
      begin();
      i++;
    } else if (oneOf(single, char)) {
      quoted = true;
      begin();
      i++;
      while (i < segment.length) {
        const inside = segment.charAt(i);
        if (oneOf(single, inside)) {
          if (bash || !oneOf(single, segment.charAt(i + 1)))
            break;
          add(inside);
          i += 2;
          continue;
        }
        add(inside);
        i++;
      }
      i++;
    } else if (oneOf(double, char)) {
      quoted = true;
      begin();
      i++;
      while (i < segment.length) {
        const inside = segment.charAt(i);
        const after = segment.charAt(i + 1);
        if (oneOf(double, inside)) {
          if (bash || !oneOf(double, after))
            break;
          add(inside);
          i += 2;
          continue;
        }
        if (bash && inside === "$" && after === "$") {
          filled = true;
          add("$$");
          i += 2;
          continue;
        }
        const substitution = bash && inside === "$" && after === "(" ? closeOf(i + 1) : braceCloseOf(i);
        if (substitution !== -1) {
          addSubstitution(i, substitution);
          continue;
        }
        if (inside === escaper && after !== "") {
          if (!bash)
            add(POWERSHELL_ESCAPES[after] ?? after);
          else if ('$`"\\'.includes(after))
            add(after);
          else if (after !== `
`)
            add(inside + after);
          i += 2;
          continue;
        }
        addExpandable(inside, after);
        i++;
      }
      i++;
    } else {
      addExpandable(char, next);
      i++;
    }
  }
  end();
  return words;
}
function parenCloses(text) {
  const closes = new Int32Array(text.length).fill(-1);
  const open = [];
  const quoteEnd = (quote, from, escapes) => {
    for (let at = from;at < text.length; at++) {
      const char = text.charAt(at);
      if (escapes && char === "\\")
        at++;
      else if (char === quote)
        return at;
    }
    return -1;
  };
  for (let i = 0;i < text.length; i++) {
    const char = text.charAt(i);
    const next = text.charAt(i + 1);
    if (char === "\\" || char === "$" && next === "$") {
      i++;
    } else if (char === "`") {
      i = quoteEnd("`", i + 1, true);
    } else if (open.at(-1) === -1) {
      if (char === '"')
        open.pop();
      else if (char === "$" && next === "(")
        open.push(++i);
    } else if (char === "'") {
      i = quoteEnd("'", i + 1, false);
    } else if (char === "$" && next === "'") {
      i = quoteEnd("'", i + 2, true);
    } else if (char === '"') {
      open.push(-1);
    } else if (char === "(") {
      open.push(i);
    } else if (char === ")") {
      const at = open.pop();
      if (at !== undefined && at >= 0)
        closes[at] = i + 1;
    }
    if (i === -1)
      break;
  }
  return closes;
}
function powershellParenClose(text, open) {
  const single = SINGLE.powershell;
  const double = DOUBLE.powershell;
  const quoteEnd = (quotes, from, escapes) => {
    for (let at = from;at < text.length; at++) {
      const char = text.charAt(at);
      if (escapes && char === "`")
        at++;
      else if (oneOf(quotes, char)) {
        if (!oneOf(quotes, text.charAt(at + 1)))
          return at;
        at++;
      }
    }
    return -1;
  };
  let depth = 0;
  for (let i = open;i < text.length; i++) {
    const char = text.charAt(i);
    if (char === "`")
      i++;
    else if (oneOf(single, char))
      i = quoteEnd(single, i + 1, false);
    else if (oneOf(double, char))
      i = quoteEnd(double, i + 1, true);
    else if (char === "(")
      depth++;
    else if (char === ")" && --depth === 0)
      return i + 1;
    if (i === -1)
      return -1;
  }
  return -1;
}
var KEYWORDS = new Set([
  "!",
  "do",
  "done",
  "elif",
  "else",
  "fi",
  "if",
  "then",
  "until",
  "while"
]);
var BEFORE_BRACE = new Set([...KEYWORDS, "-p", "coproc", "esac", "time"]);
var ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
var CHANGE_DIR = new Set([
  "cd",
  "chdir",
  "popd",
  "pushd",
  "set-location",
  "sl"
]);
var REDIRECTION = /^\d*(<<<|<<|<>|<|>>|>\||>|&>>|&>)(?!\()(.*)$/s;
var DURATION = (word) => /^\d+(?:\.\d+)?[smhd]?$/.test(word);
var CPU_MASK = (word) => /^(?:0x)?[0-9a-f]+(?:[,-][0-9a-f]+)*$/i.test(word);
var WRAPPERS = {
  builtin: { long: [], short: "" },
  busybox: { long: [], short: "" },
  chrt: {
    long: [
      "--sched-runtime",
      "--sched-period",
      "--sched-deadline",
      "--sched-priority",
      "--reset-on-fork"
    ],
    short: "PT",
    skip: (word) => /^-?\d+$/.test(word)
  },
  command: { inert: ["-v", "-V"], long: [], short: "" },
  "cross-env": { long: [], short: "" },
  doas: { long: [], short: "uC" },
  env: {
    long: ["--unset", "--chdir", "--split-string"],
    short: "uCS",
    split: { long: "--split-string", short: "S" }
  },
  exec: { long: [], short: "a" },
  flock: {
    long: ["--timeout", "--conflict-exit-code", "--command"],
    short: "wEc",
    skip: () => true,
    runs: { long: "--command", short: "c" }
  },
  ionice: { long: ["--class", "--classdata", "--pid", "--pgid"], short: "cnpPu" },
  nice: { long: ["--adjustment"], short: "n" },
  nohup: { long: [], short: "" },
  nsenter: {
    long: ["--target", "--setuid", "--setgid", "--root", "--wd", "--wdns", "--env"],
    short: "tSG"
  },
  script: {
    long: ["--command", "--log-out", "--log-in", "--logging-format", "--timing", "--output-limit"],
    short: "cEOI",
    skip: () => true,
    runs: { long: "--command", short: "c" }
  },
  setsid: { long: [], short: "" },
  stdbuf: { long: ["--input", "--output", "--error"], short: "ioe" },
  sudo: {
    long: [
      "--user",
      "--group",
      "--host",
      "--prompt",
      "--close-from",
      "--chdir",
      "--chroot",
      "--command-timeout",
      "--other-user"
    ],
    short: "ughpCDRTU"
  },
  taskset: { long: ["--cpu-list"], short: "c", skip: CPU_MASK },
  time: { long: ["--format", "--output"], short: "fo" },
  timeout: { long: ["--signal", "--kill-after"], short: "sk", skip: DURATION },
  unbuffer: { long: [], short: "" },
  xargs: {
    long: [
      "--arg-file",
      "--delimiter",
      "--eof",
      "--max-args",
      "--max-chars",
      "--max-lines",
      "--max-procs",
      "--replace",
      "--process-slot-var"
    ],
    short: "adEILnPs"
  }
};
var SHELLS = new Set([
  "bash",
  "dash",
  "fish",
  "ksh",
  "mksh",
  "sh",
  "zsh"
]);
var CLAUDE_PACKAGE = /^@anthropic-ai\/claude-code(?:@[^/]*)?$/;
var PACKAGE_RUNNERS = new Set(["bunx", "npx", "pnpx"]);
function packageCommand(program, args) {
  let rest;
  if (PACKAGE_RUNNERS.has(program))
    rest = args;
  else if (program === "pnpm" && args[0] === "dlx")
    rest = args.slice(1);
  else
    return null;
  for (let index = 0;index < rest.length; index++) {
    const word = rest[index] ?? "";
    if (word === "--") {
      const pkg = rest[index + 1];
      return pkg !== undefined && CLAUDE_PACKAGE.test(pkg) ? { args: rest.slice(index + 2), program: "claude" } : null;
    }
    const name = word.split("=")[0] ?? word;
    if (name === "-p" || name === "--package") {
      const inline = word.includes("=") ? word.slice(word.indexOf("=") + 1) : undefined;
      const pkg = inline ?? rest[index + 1];
      if (pkg === undefined || !CLAUDE_PACKAGE.test(pkg))
        return null;
      const after = rest.slice(index + (inline === undefined ? 2 : 1));
      const command = after[0] === "claude" ? after.slice(1) : after;
      return { args: [...command], program: "claude" };
    }
    if (word.startsWith("-")) {
      index += /^--(?:registry|prefix|cache|userconfig)$/.test(name) ? 1 : 0;
      continue;
    }
    return CLAUDE_PACKAGE.test(word) ? { args: rest.slice(index + 1), program: "claude" } : null;
  }
  return null;
}
function shortFlags(arg, valued) {
  let flags = "";
  for (let i = 1;i < arg.length; i++) {
    const letter = arg.charAt(i);
    flags += letter;
    if (valued.includes(letter)) {
      const attached = arg.slice(i + 1);
      return {
        flags,
        value: attached.startsWith("=") ? attached.slice(1) : attached,
        wantsNext: i === arg.length - 1
      };
    }
  }
  return { flags, value: "", wantsNext: false };
}
function isShort(arg) {
  return /^-[^-]/.test(arg);
}
function afterWrapper(words, from, spec) {
  let index = from;
  let skipped = false;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--")
      return { index: index + 1 };
    if (!isShort(word) && !word.startsWith("--")) {
      if (!skipped && spec.skip?.(word) === true) {
        skipped = true;
        index++;
        continue;
      }
      break;
    }
    const name = word.split("=")[0] ?? word;
    if (spec.inert?.some((inert) => inert === name || inert === word) === true)
      return;
    if (word.startsWith("--")) {
      const valued = spec.long.includes(name) && !word.includes("=");
      if (spec.split !== undefined && name === spec.split.long) {
        const value = valued ? words[index + 1] ?? "" : word.slice(name.length + 1);
        const to = index + (valued ? 2 : 1);
        return { index, split: { from: index, to, value, keep: null } };
      }
      if (spec.runs !== undefined && name === spec.runs.long) {
        const value = valued ? words[index + 1] ?? "" : word.slice(name.length + 1);
        return { index, runs: { from: index, to: index + (valued ? 2 : 1), value } };
      }
      index += valued ? 2 : 1;
      continue;
    }
    const { flags, wantsNext } = shortFlags(word, spec.short);
    if (spec.split !== undefined && flags.endsWith(spec.split.short)) {
      const value = wantsNext ? words[index + 1] ?? "" : word.slice(flags.length + 1);
      const before = flags.slice(0, -1);
      const to = index + (wantsNext ? 2 : 1);
      return {
        index,
        split: { from: index, to, value, keep: before === "" ? null : `-${before}` }
      };
    }
    if (spec.runs !== undefined && flags.endsWith(spec.runs.short)) {
      const value = wantsNext ? words[index + 1] ?? "" : word.slice(flags.length + 1);
      return { index, runs: { from: index, to: index + (wantsNext ? 2 : 1), value } };
    }
    index += wantsNext ? 2 : 1;
  }
  return { index };
}
function invocationOf(words) {
  let list = [...words];
  let splits = 0;
  let index = 0;
  while (index < list.length) {
    const word = list[index] ?? "";
    if (ASSIGNMENT.test(word) || KEYWORDS.has(word)) {
      index++;
      continue;
    }
    const redirection = REDIRECTION.exec(word);
    if (redirection !== null) {
      index += (redirection[2] ?? "") === "" ? 2 : 1;
      continue;
    }
    const spec = WRAPPERS[programName(word)];
    if (spec === undefined)
      break;
    const after = afterWrapper(list, index + 1, spec);
    if (after === undefined)
      return;
    if (after.split !== undefined && splits < MAX_NESTING) {
      const { from, keep, to, value } = after.split;
      const kept = keep === null ? [] : [keep];
      list = [...list.slice(0, from), ...kept, ...wordsOf(value), ...list.slice(to)];
      splits++;
      continue;
    }
    if (after.runs !== undefined && splits < MAX_NESTING) {
      const { from, to, value } = after.runs;
      list = [...list.slice(0, from), ...wordsOf(value), ...list.slice(to)];
      index = from;
      splits++;
      continue;
    }
    index = after.split === undefined ? after.index : after.split.to;
  }
  const first = list[index];
  if (first === undefined)
    return;
  const program = programName(first);
  const ran = packageCommand(program, list.slice(index + 1));
  const started = program === START_PROCESS ? startProcess(list.slice(index + 1)) : null;
  const command = started ?? ran;
  return {
    args: command?.args ?? list.slice(index + 1),
    computed: isComputedWord(first),
    prefix: [...list.slice(0, index), ...started?.prefix ?? []],
    program: command?.program ?? program,
    word: first
  };
}
function isComputedWord(word) {
  if (word === "{}")
    return true;
  if (!/[$`]/.test(word))
    return false;
  return /[$`(){}[\]\s]/.test(programName(word));
}
var START_PROCESS_PARAMETERS = new Map([
  ["argumentlist", true],
  ["credential", true],
  ["erroraction", true],
  ["errorvariable", true],
  ["filepath", true],
  ["informationaction", true],
  ["informationvariable", true],
  ["loaduserprofile", false],
  ["nonewwindow", false],
  ["outbuffer", true],
  ["outvariable", true],
  ["passthru", false],
  ["pipelinevariable", true],
  ["redirectstandarderror", true],
  ["redirectstandardinput", true],
  ["redirectstandardoutput", true],
  ["usenewenvironment", false],
  ["verb", true],
  ["wait", false],
  ["warningaction", true],
  ["warningvariable", true],
  ["windowstyle", true],
  ["workingdirectory", true]
]);
function startProcessParameter(word) {
  const match = /^-([A-Za-z]\w*)(?::(.*))?$/.exec(word);
  const given = match?.[1]?.toLowerCase() ?? "";
  if (given === "")
    return null;
  const names = [...START_PROCESS_PARAMETERS.keys()].filter((name) => name.startsWith(given));
  const [name] = names;
  if (names.length !== 1 || name === undefined)
    return null;
  return { name, takesValue: START_PROCESS_PARAMETERS.get(name) === true, value: match?.[2] };
}
function continuesArray(args, index) {
  return (args[index] ?? "").endsWith(",") || (args[index + 1] ?? "").startsWith(",");
}
function arrayAt(args, from, first) {
  const words = [first];
  let next = from + 1;
  while (next < args.length && continuesArray([words.at(-1) ?? "", args[next] ?? ""], 0)) {
    words.push(args[next] ?? "");
    next++;
  }
  return { words, next };
}
function arrayElements(words) {
  return words.flatMap((word) => {
    const inner = /^@\(([\s\S]*)\)$/.exec(word)?.[1];
    return inner === undefined ? [word] : wordsOf(inner, "powershell");
  }).join(" ").split(",").flatMap((part) => wordsOf(part)).filter((one) => one !== "");
}
function startProcess(args) {
  let file = null;
  let list = null;
  let fresh = null;
  const positional = [];
  for (let index = 0;index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      positional.push(...args.slice(index + 1).map((word) => [word]));
      break;
    }
    const parameter = startProcessParameter(arg);
    if (parameter === null) {
      if (!arg.startsWith("-") || continuesArray(args, index)) {
        const array = arrayAt(args, index, arg);
        positional.push(array.words);
        index = array.next - 1;
      }
      continue;
    }
    const { name, takesValue } = parameter;
    let value;
    if (takesValue) {
      const inline = parameter.value;
      const from = inline === undefined ? index + 1 : index;
      if (from < args.length) {
        const array = arrayAt(args, from, inline ?? args[from] ?? "");
        value = array.words;
        index = array.next - 1;
      }
    }
    if (name === "filepath" && value !== undefined)
      file = value[0] ?? null;
    else if (name === "argumentlist" && value !== undefined)
      list = arrayElements(value);
    else if (name === "usenewenvironment")
      fresh = arg;
  }
  file ??= positional[0]?.[0] ?? null;
  list ??= arrayElements(positional.slice(1).flat());
  if (file === null)
    return null;
  return {
    args: list,
    prefix: fresh === null ? [] : [START_PROCESS, fresh],
    program: programName(file)
  };
}
var START_PROCESS = "start-process";
var WRITING_REDIRECTIONS = new Set([">", ">>", ">|", "&>", "&>>", "<>"]);
var VALUED_SHELL_OPTION = /^[-+][A-Za-z]*[oO]$/;
var VALUED_SHELL_LONG_OPTIONS = new Set(["--init-file", "--rcfile"]);
function shellArgsOf(args) {
  let command = false;
  let stdin = false;
  let optionsEnded = false;
  let operand;
  for (let index = 0;index < args.length; index++) {
    const arg = args[index] ?? "";
    const redirection = REDIRECTION.exec(arg);
    if (redirection !== null) {
      if ((redirection[2] ?? "") === "")
        index++;
      if ((redirection[1] ?? "").startsWith("<<"))
        stdin = true;
      continue;
    }
    if (operand !== undefined)
      continue;
    if (!optionsEnded && (arg === "--" || arg === "-")) {
      optionsEnded = true;
    } else if (!optionsEnded && arg.startsWith("--")) {
      if (VALUED_SHELL_LONG_OPTIONS.has(arg))
        index++;
    } else if (!optionsEnded && /^[-+]./.test(arg)) {
      if (arg.startsWith("-")) {
        command ||= arg.includes("c");
        stdin ||= arg.includes("s");
      }
      if (VALUED_SHELL_OPTION.test(arg))
        index++;
    } else {
      operand = index;
    }
  }
  return { command, operand, stdin };
}
function shellTakesStdin(args) {
  const { command, operand, stdin } = shellArgsOf(args);
  return !command && (stdin || operand === undefined);
}
function readsStdinShell(segment) {
  const invocation = invocationOf(wordsOf(segment));
  return invocation !== undefined && SHELLS.has(invocation.program) && shellTakesStdin(invocation.args);
}
var FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
var FIND_VALUED = new Set([
  "-amin",
  "-anewer",
  "-atime",
  "-cmin",
  "-cnewer",
  "-context",
  "-ctime",
  "-fls",
  "-fprint",
  "-fprint0",
  "-fprintf",
  "-fstype",
  "-gid",
  "-group",
  "-iname",
  "-inum",
  "-ipath",
  "-iregex",
  "-iwholename",
  "-links",
  "-lname",
  "-maxdepth",
  "-mindepth",
  "-mmin",
  "-mtime",
  "-name",
  "-newer",
  "-path",
  "-perm",
  "-printf",
  "-regex",
  "-regextype",
  "-samefile",
  "-size",
  "-type",
  "-uid",
  "-used",
  "-user",
  "-wholename",
  "-xtype"
]);
var WATCH_VALUED = new Set(["--equexit", "--interval"]);
var SU_VALUED = new Set([
  "--command",
  "--group",
  "--session-command",
  "--shell",
  "--supp-group",
  "--whitelist-environment"
]);
var PARALLEL_VALUED = new Set([
  "--arg-file",
  "--arg-file-sep",
  "--arg-sep",
  "--block",
  "--colsep",
  "--delay",
  "--delimiter",
  "--env",
  "--eof",
  "--halt",
  "--header",
  "--jobs",
  "--joblog",
  "--load",
  "--max-args",
  "--max-lines",
  "--max-procs",
  "--memfree",
  "--nice",
  "--profile",
  "--recend",
  "--recstart",
  "--results",
  "--retries",
  "--rpl",
  "--sshlogin",
  "--sshloginfile",
  "--tagstring",
  "--timeout",
  "--workdir",
  "--basefile",
  "--bf",
  "--block-size",
  "--bt",
  "--ctagstring",
  "--filter",
  "--group-by",
  "--id",
  "--jl",
  "--limit",
  "--max-chars",
  "--memsuspend",
  "--res",
  "--return",
  "--ssh",
  "--ssh-delay",
  "--term-seq",
  "--tf",
  "--tmpdir",
  "--tmpl",
  "--trc",
  "--wd"
]);
var PARALLEL_SWITCHES = new Set([
  "--bar",
  "--dry-run",
  "--eta",
  "--group",
  "--keep-order",
  "--line-buffer",
  "--pipe",
  "--progress",
  "--quote",
  "--shebang",
  "--tag",
  "--ungroup",
  "--verbose",
  "--will-cite",
  "--xargs"
]);
var PARALLEL_SOURCES = new Set([":::", "::::", ":::+", "::::+"]);
var PARALLEL_LONG = [...PARALLEL_VALUED, ...PARALLEL_SWITCHES];

// src/tasks/deploy/format.ts
var DEPLOY_ENVS = ["staging", "prod"];
var DEPLOY_ENVS_RISK_FIRST = [...DEPLOY_ENVS].reverse();
var DEPLOY_STEPS = ["before", "after"];
var DEPLOY_TYPES = ["blocking", "non-blocking"];
var DEPLOY_FLAGS = [
  "needs-yes",
  "twice-safe",
  "spends-money",
  "real-people",
  "destructive"
];
var DEPLOY_TASK_ID = /^(prod|staging)-\d{8}-\d{6}(-\d+)?$/;
var instant = string2().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, "Expected a UTC date-time ending in Z").refine((value) => {
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 19) === value.slice(0, 19);
}, "Expected a calendar date-time that exists");
var deployTaskSchema = object({
  id: string2().regex(DEPLOY_TASK_ID),
  title: string2().min(1).max(200),
  env: _enum(DEPLOY_ENVS),
  status: _enum(["open", "done", "dropped"]),
  deploy: _enum(DEPLOY_STEPS),
  type: _enum(DEPLOY_TYPES),
  twin: string2().regex(DEPLOY_TASK_ID).optional(),
  flags: array(_enum(DEPLOY_FLAGS)).optional(),
  created: instant,
  closed: instant.optional(),
  from: string2().optional(),
  refs: array(string2()).optional(),
  evidence: string2().optional()
}).passthrough();

// src/workflow/repo-path.ts
function normalizeRepoPath(raw) {
  const text = raw.trim().replaceAll("\\", "/");
  if (/\p{Cc}/u.test(text))
    return { ok: false, problem: "control" };
  if (/[*?]/.test(text))
    return { ok: false, problem: "pattern" };
  const kept = text.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (kept.length === 0)
    return { ok: false, problem: "root" };
  if (text.startsWith("/") || /^[A-Za-z]:/.test(text))
    return { ok: false, problem: "absolute" };
  if (kept.includes(".."))
    return { ok: false, problem: "up" };
  const folder = text.endsWith("/") || text.endsWith("/.");
  return { ok: true, path: `${kept.join("/")}${folder ? "/" : ""}` };
}

// src/workflow/schema.ts
var PERCENT = { kind: "whole", max: 100, min: 1 };
var AT_LEAST_ZERO = { kind: "whole", min: 0 };
var PHASE_COUNT = { kind: "whole", max: 50, min: 1 };
function numberSchema(rule) {
  const whole = number2().int().min(rule.min);
  return rule.max === undefined ? whole : whole.max(rule.max);
}
var NUMBER_RULES = {
  "alerts.usagePercent": PERCENT,
  "fixesAfterReview.lines": AT_LEAST_ZERO,
  "fixesAfterReview.files": AT_LEAST_ZERO,
  "fixesAfterReview.percent": AT_LEAST_ZERO,
  "plans.maxPhases": PHASE_COUNT,
  "slopAudit.everyPlans": AT_LEAST_ZERO
};
function numberField(key) {
  return numberSchema(NUMBER_RULES[key]).optional();
}
var LABEL_RULE = "a label name of 1-50 characters on one line, with no comma, not starting with -";
function isLabelName(name) {
  return name.length >= 1 && name.length <= 50 && !name.startsWith("-") && !/[\p{Cc}\p{Cf},]/u.test(name) && name.trim() === name;
}
var labelSchema = string2().refine(isLabelName, LABEL_RULE);
function labelsClash(labels) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  if (same(labels.foundLabel, labels.readyLabel)) {
    return `issues.foundLabel and issues.readyLabel are both ${labels.foundLabel}: the ready label is only a person's to add, so the kit's found label must be another word`;
  }
  if (same(labels.fixedLabel, labels.readyLabel)) {
    return `issues.fixedLabel and issues.readyLabel are both ${labels.fixedLabel}: the ready label is only a person's to add, so the kit's fixed label must be another word`;
  }
  if (same(labels.foundLabel, labels.fixedLabel)) {
    return `issues.foundLabel and issues.fixedLabel are both ${labels.foundLabel}: an issue could not be told found from fixed`;
  }
  return null;
}
var RUN_MODES = ["ask", "solo", "lead-children", "coordinator"];
function normalizeMergeFile(raw) {
  const parsed = normalizeRepoPath(raw);
  if (parsed.ok)
    return parsed;
  const shown = JSON.stringify(raw);
  const why = {
    control: `${shown} holds a control character`,
    pattern: `${shown} holds a pattern character (* or ?): name the path itself, and a whole folder with a trailing / (like plugin/dist/)`,
    root: `${shown} is the root: name the files or folders under it`,
    absolute: `${shown} is absolute: write it relative to the repository root`,
    up: `${shown} leaves the repository: no .. segments`
  };
  return { ok: false, why: why[parsed.problem] };
}
var mergeFilesSchema = array(string2()).transform((paths, context) => {
  const normalised = [];
  for (const [index, raw] of paths.entries()) {
    const parsed = normalizeMergeFile(raw);
    if (!parsed.ok) {
      context.issues.push({ code: "custom", input: raw, message: parsed.why, path: [index] });
      return NEVER;
    }
    if (!normalised.includes(parsed.path))
      normalised.push(parsed.path);
  }
  return normalised;
});
function normalizeAppendOnlyFolder(raw) {
  const parsed = normalizeMergeFile(raw);
  if (!parsed.ok || parsed.path.endsWith("/"))
    return parsed;
  return {
    ok: false,
    why: `${JSON.stringify(raw)} is not a folder: plans.appendOnly names folders, each ending in /`
  };
}
var appendOnlySchema = array(string2()).transform((paths, context) => {
  const folders = [];
  for (const [index, raw] of paths.entries()) {
    const parsed = normalizeAppendOnlyFolder(raw);
    if (!parsed.ok) {
      context.issues.push({ code: "custom", input: raw, message: parsed.why, path: [index] });
      return NEVER;
    }
    if (!folders.includes(parsed.path))
      folders.push(parsed.path);
  }
  return folders;
});
var WORKFLOW_KEY_ALIASES = {
  autoCommit: "allowCommit",
  autoPush: "allowPush",
  autoMerge: "allowMerge"
};
function oldNamesIn(raw) {
  return Object.keys(WORKFLOW_KEY_ALIASES).filter((old) => Object.hasOwn(raw, old)).map((old) => ({
    old,
    current: WORKFLOW_KEY_ALIASES[old],
    both: Object.hasOwn(raw, WORKFLOW_KEY_ALIASES[old])
  }));
}
function withCurrentNames(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return raw;
  const moved = { ...raw };
  for (const old of Object.keys(WORKFLOW_KEY_ALIASES)) {
    if (!Object.hasOwn(moved, old))
      continue;
    const current = WORKFLOW_KEY_ALIASES[old];
    if (!Object.hasOwn(moved, current))
      moved[current] = moved[old];
    delete moved[old];
  }
  return moved;
}
function readWithCurrentNames(raw, context) {
  const moved = withCurrentNames(raw);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return moved;
  const current = moved;
  for (const old of oldNamesIn(raw)) {
    if (old.both)
      continue;
    const checked = workflowObjectSchema.shape[old.current].safeParse(current[old.current]);
    if (checked.success)
      continue;
    const reason = checked.error.issues.map((issue) => issue.message).join(", ");
    context.issues.push({
      code: "custom",
      input: current[old.current],
      message: `${reason} (${old.old} is the old name of ${old.current})`,
      path: [old.old]
    });
    delete current[old.current];
  }
  return current;
}
var workflowObjectSchema = strictObject({
  allowCommit: boolean2().optional(),
  allowPush: boolean2().optional(),
  openPr: _enum(["off", "draft", "ready"]).optional(),
  allowMerge: boolean2().optional(),
  mergeMethod: _enum(["merge", "squash", "rebase"]).optional(),
  deleteBranch: boolean2().optional(),
  reviewBeforePush: boolean2().optional(),
  reviewAgents: array(string2().min(1)).min(1).refine((agents) => new Set(agents).size === agents.length, "an agent is listed twice").optional(),
  fixesAfterReview: strictObject({
    lines: numberField("fixesAfterReview.lines"),
    files: numberField("fixesAfterReview.files"),
    percent: numberField("fixesAfterReview.percent")
  }).optional(),
  clearWorktreeAfterMerge: boolean2().optional(),
  plans: strictObject({
    maxPhases: numberField("plans.maxPhases"),
    mergeFiles: mergeFilesSchema.optional(),
    appendOnly: appendOnlySchema.optional()
  }).optional(),
  issues: strictObject({
    enabled: boolean2().optional(),
    allowPublic: boolean2().optional(),
    watch: unknown().optional(),
    watchMinutes: unknown().optional(),
    foundLabel: labelSchema.optional(),
    fixedLabel: labelSchema.optional(),
    readyLabel: labelSchema.optional()
  }).superRefine((issues, context) => {
    const clash = labelsClash({
      fixedLabel: issues.fixedLabel ?? workflowDefaults.issues.fixedLabel,
      foundLabel: issues.foundLabel ?? workflowDefaults.issues.foundLabel,
      readyLabel: issues.readyLabel ?? workflowDefaults.issues.readyLabel
    });
    if (clash !== null)
      context.addIssue({ code: "custom", message: clash });
  }).optional(),
  alerts: strictObject({
    events: unknown().optional(),
    sound: unknown().optional(),
    usagePercent: numberField("alerts.usagePercent")
  }).transform(({ events: _events, sound: _sound, ...usage }) => usage).optional(),
  slopAudit: strictObject({
    everyPlans: numberField("slopAudit.everyPlans")
  }).optional(),
  crew: unknown().optional()
});
var workflowSchema = preprocess(readWithCurrentNames, workflowObjectSchema);
var personalWorkflowSchema = preprocess(readWithCurrentNames, workflowObjectSchema.extend({
  plans: strictObject({
    maxPhases: numberField("plans.maxPhases"),
    runMode: _enum(RUN_MODES).optional()
  }).optional(),
  switches: strictObject({ jobRoute: boolean2().optional(), leadHint: boolean2().optional() }).optional()
}));
var workflowDefaults = {
  allowCommit: false,
  allowPush: false,
  openPr: "off",
  allowMerge: false,
  mergeMethod: "merge",
  deleteBranch: false,
  reviewBeforePush: true,
  reviewAgents: ["cc-smart-dev-kit:senior-engineer"],
  fixesAfterReview: {
    lines: 200,
    files: 10,
    percent: 20
  },
  clearWorktreeAfterMerge: true,
  issues: {
    enabled: true,
    allowPublic: false,
    foundLabel: "kit:found",
    fixedLabel: "fixed-unreleased",
    readyLabel: "kit:ready"
  },
  alerts: {
    usagePercent: 85
  },
  slopAudit: {
    everyPlans: 5
  },
  plans: {
    maxPhases: 10,
    mergeFiles: [],
    appendOnly: [],
    runMode: "ask"
  }
};
var SWITCH_NAMES = [
  "statusLine",
  "sessionNames",
  "jobRoute",
  "updateHold",
  "leadHint"
];
var POLICY_KEYS = [
  "allowCommit",
  "allowPush",
  "openPr",
  "allowMerge",
  "mergeMethod",
  "deleteBranch",
  "reviewBeforePush",
  "reviewAgents",
  "fixesAfterReview.lines",
  "fixesAfterReview.files",
  "fixesAfterReview.percent",
  "clearWorktreeAfterMerge",
  "issues.enabled",
  "issues.allowPublic",
  "issues.foundLabel",
  "issues.fixedLabel",
  "issues.readyLabel",
  "alerts.usagePercent",
  "slopAudit.everyPlans",
  "plans.maxPhases",
  "plans.runMode",
  "plans.mergeFiles",
  "plans.appendOnly"
];
var PERSONAL_ONLY_KEYS = ["plans.runMode"];
var SWITCH_KEYS = SWITCH_NAMES.map((name) => `switches.${name}`);
var WORKFLOW_KEYS = [...POLICY_KEYS, ...SWITCH_KEYS];
var PERSONAL_ONLY_REASONS = {
  "plans.runMode": "a committed value would spend every teammate's usage",
  "switches.statusLine": "the status line is per person, per machine",
  "switches.updateHold": "the update hold is per person, per machine",
  "switches.leadHint": "the lead-model hint is per person, per machine"
};

// src/project/config-facts.ts
var CONFIG_PATH = ".claude/cc-smart-dev-kit.json";

class CcSmartDevKitConfigError extends Error {
  name = "CcSmartDevKitConfigError";
}

class CcSmartDevKitVersionError extends CcSmartDevKitConfigError {
  name = "CcSmartDevKitVersionError";
}

class CcSmartDevKitRetiredFieldError extends CcSmartDevKitConfigError {
  name = "CcSmartDevKitRetiredFieldError";
}

// src/project/version-range.ts
var NUMBER = "(?:x|X|\\*|0|[1-9]\\d*)";
var IDENT = "[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*";
var PARTIAL = `v?${NUMBER}(?:\\.${NUMBER}(?:\\.${NUMBER}(?:-${IDENT})?(?:\\+${IDENT})?)?)?`;
var COMPARATOR = new RegExp(`^(?:[<>]=?|=|\\^|~)?${PARTIAL}$`);
var HYPHEN = new RegExp(`^(${PARTIAL})\\s+-\\s+(${PARTIAL})$`);
function isValidRange(range) {
  const alternatives = range.split("||").map((part) => part.trim());
  if (alternatives.some((part) => part === ""))
    return false;
  return alternatives.every((part) => {
    if (HYPHEN.test(part))
      return true;
    const comparators = part.replace(/([<>]=?|=|\^|~)\s+/g, "$1").split(/\s+/);
    return comparators.every((comparator) => COMPARATOR.test(comparator));
  });
}
function satisfiesRange(version, range) {
  if (!isValidRange(range))
    throw new Error(`"${range}" is not a valid version range`);
  return Bun.semver.satisfies(version, range);
}
var RANGE_START = /^\s*(>=|>|\^|~|=|<=|<)?\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/;
function lowestAllowed(range) {
  let lowest = null;
  for (const part of range.split("||")) {
    const match = RANGE_START.exec(part);
    if (match === null)
      return null;
    const version = match[1]?.startsWith("<") ? "0.0.0" : `${match[2]}.${match[3] ?? "0"}.${match[4] ?? "0"}`;
    if (lowest === null || Bun.semver.order(version, lowest) < 0)
      lowest = version;
  }
  return lowest;
}
var NO_TOP = "999999.0.0";
var WRITTEN_VERSION = new RegExp(`v?(${NUMBER})(?:\\.(${NUMBER})(?:\\.(${NUMBER})(?:-(${IDENT}))?(?:\\+${IDENT})?)?)?`, "g");
function partNumber(part) {
  return part === undefined || /^[xX*]$/.test(part) ? 0 : Number(part);
}
function allowsNewer(version, range) {
  if (!isValidRange(range))
    throw new Error(`"${range}" is not a valid version range`);
  const candidates = [NO_TOP];
  for (const match of range.matchAll(WRITTEN_VERSION)) {
    const major = partNumber(match[1]);
    const minor = partNumber(match[2]);
    const patch = partNumber(match[3]);
    const pre = match[4] === undefined ? "" : `-${match[4]}`;
    candidates.push(`${major}.${minor}.${patch}${pre}`, `${major}.${minor}.${patch + 1}`, `${major}.${minor + 1}.0`, `${major + 1}.0.0`);
  }
  return candidates.some((candidate) => Bun.semver.order(candidate, version) > 0 && Bun.semver.satisfies(candidate, range));
}

// src/project/config.ts
var PLUGIN_HOOK_NAMES = [
  "fable-session",
  "tier-view",
  "after-merge",
  "review-record",
  "subagent-background",
  "builder-finish",
  "verify-gate",
  "keep-going",
  "agent-usage",
  "herdr-resume",
  "worktree-leftovers",
  "session-name",
  "task-start"
];
var RETIRED_HOOK_NAMES = [
  "serena-root",
  "crew-role",
  "lead-notes",
  "message-guard",
  "git-guard",
  "merge-guard",
  "deploy-guard",
  "main-folder-guard",
  "agent-guard",
  "session-escape-guard"
];
var UNSWITCHABLE_HOOK_NAMES = ["job-route"];
var RETIRED_WORKTREE_FIELDS = ["prefix", "setup", "engine"];
var deployCommandEntry = union([string2(), matchRuleSchema], { error: "is not a command or a match rule" }).superRefine((entry, ctx) => {
  if (typeof entry !== "string")
    return;
  const steps = shellSteps(entry);
  if (steps.every((step) => step.text.trim() === ""))
    ctx.addIssue({
      code: "custom",
      message: `${JSON.stringify(entry)} holds no command: write one command, such as \`vercel --prod\``
    });
  else if (steps.length > 1)
    ctx.addIssue({
      code: "custom",
      message: `${JSON.stringify(entry)} holds more than one command or a shell construct (;, &&, ||, |, &, a new line, $(\u2026), a here-doc or a group): write one plain command, such as \`vercel --prod\`; extra words in a run still match`
    });
});
var deployCommandList = array(deployCommandEntry).min(1, "is an empty list: list at least one command, or remove the key");
var inCheckout = string2().min(1).refine((path) => !posix.isAbsolute(path) && !win32.isAbsolute(path) && !path.split(/[\\/]/).includes(".."), "must be relative to the checkout root, without ..").refine((path) => !path.includes("\\"), "use / as the separator").refine((path) => !path.split("/").includes("."), "must not contain . segments");
var IGNORED_TASK_SCHEMAS = {
  releaseBranch: string2().trim().min(1).optional(),
  legacyFolders: array(inCheckout).optional()
};
var IGNORED_TASK_FIELDS = Object.keys(IGNORED_TASK_SCHEMAS);
var ccSmartDevKitConfigSchema = strictObject({
  requires: string2().refine(isValidRange, 'not a valid version range (like ">=1.2" or "^1.2")').optional(),
  worktrees: strictObject({
    base: string2().min(1),
    guardMainFolder: boolean2().optional(),
    autoClean: boolean2().optional(),
    rebuildable: array(inCheckout.refine((path) => /[^*?/[\]{},!.]/.test(path), "names nothing; list the folder or file name")).optional(),
    bases: record(string2(), string2().min(1)).refine((bases) => Object.keys(bases).every((prefix) => prefix.endsWith("/")), {
      error: (issue) => {
        const given = issue.input;
        const wrong = typeof given === "object" && given !== null ? Object.keys(given).find((prefix) => !prefix.endsWith("/")) : undefined;
        return `"${wrong ?? "a prefix"}" must end with "/" (a branch-name prefix, like "release/")`;
      }
    }).optional()
  }).optional(),
  protectedBranches: array(string2().min(1)).min(1).optional(),
  checks: strictObject({ fast: string2().trim().min(1) }).optional(),
  sessionNames: boolean2().optional(),
  instructions: boolean2().optional(),
  autoMode: array(string2().min(1)).optional(),
  jobs: strictObject({ kinds: kindsSchema.optional(), route: boolean2().optional() }).optional(),
  tasks: strictObject({
    dir: inCheckout.optional(),
    staleDays: number2().int().min(1).optional(),
    envs: array(_enum(DEPLOY_ENVS)).min(1).refine((envs) => new Set(envs).size === envs.length, "Each environment once").optional(),
    deployCommands: strictObject({ prod: deployCommandList.optional(), staging: deployCommandList.optional() }).refine((commands) => Object.keys(commands).length > 0, "is empty: list the commands for an environment, or remove the key").optional(),
    ...IGNORED_TASK_SCHEMAS
  }).superRefine((tasks, ctx) => {
    if (tasks.envs?.length === 0)
      return;
    const envs = tasks.envs ?? DEPLOY_ENVS;
    for (const env of Object.keys(tasks.deployCommands ?? {}))
      if (!envs.includes(env))
        ctx.addIssue({
          code: "custom",
          path: ["deployCommands", env],
          message: `is not one of tasks.envs (${envs.join(", ")}): remove it, or add ${env} to tasks.envs`
        });
  }).optional(),
  workflow: workflowSchema.optional(),
  ownHooks: array(_enum([...PLUGIN_HOOK_NAMES, ...RETIRED_HOOK_NAMES, ...UNSWITCHABLE_HOOK_NAMES])).optional()
});
function describeIssue(issue) {
  const field = issue.path.length > 0 ? issue.path.join(".") : "(top level)";
  if (issue.code === "unrecognized_keys") {
    const keys = issue.keys.map((key) => field === "(top level)" ? key : `${field}.${key}`);
    return `${keys.join(", ")}: unknown field (a newer cc-smart-dev-kit may be needed)`;
  }
  return `${field}: ${issue.message}`;
}
function checkRequires(file, raw, pluginVersion) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return;
  const requires = raw.requires;
  if (typeof requires !== "string" || !isValidRange(requires))
    return;
  if (satisfiesRange(pluginVersion, requires))
    return;
  if (!allowsNewer(pluginVersion, requires)) {
    const lowest = lowestAllowed(requires);
    const [major, minor] = lowest?.split(".") ?? [];
    const example = lowest === null || lowest === "0.0.0" ? "" : ` (for example >=${major}.${minor})`;
    throw new CcSmartDevKitVersionError(`${file}: this project's requires ${requires} does not let in cc-smart-dev-kit ` + `${pluginVersion}, which is newer; widen requires in that file${example}`);
  }
  throw new CcSmartDevKitVersionError(`${file}: this project needs cc-smart-dev-kit ${requires}; you have ${pluginVersion}; ` + `run ${PLUGIN_UPDATE_COMMAND}`);
}
function retiredFieldMessage(field) {
  return `worktrees.${field} is no longer supported: remove it \u2014 Claude Code's own worktrees need none. \`${COMMAND} project init\` removes it (README \xA7 Worktrees).`;
}
function retiredFieldsOf(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return [];
  const worktrees = raw.worktrees;
  if (typeof worktrees !== "object" || worktrees === null || Array.isArray(worktrees))
    return [];
  return RETIRED_WORKTREE_FIELDS.filter((field) => Object.hasOwn(worktrees, field));
}
function checkRetiredFields(where, raw) {
  const found = retiredFieldsOf(raw);
  if (found.length === 0)
    return;
  throw new CcSmartDevKitRetiredFieldError(`Invalid ${where}: ${found.map(retiredFieldMessage).join(" ")}`);
}
function checkPersonalOnlyFields(where, raw) {
  const workflow = isObject2(raw) ? raw.workflow : undefined;
  for (const key of PERSONAL_ONLY_KEYS) {
    const [group, field] = key.split(".");
    const settings = isObject2(workflow) ? workflow[group ?? ""] : undefined;
    if (!isObject2(settings) || !Object.hasOwn(settings, field ?? ""))
      continue;
    throw new CcSmartDevKitConfigError(`Invalid ${where}: workflow.${key} is your own setting, not the project's, because ${PERSONAL_ONLY_REASONS[key]}: remove it from this file and run \`${COMMAND} workflow set ${key} <value>\` in your own terminal.`);
  }
}
function loadCcSmartDevKitConfig(file, pluginVersion = VERSION) {
  if (!existsSync3(file))
    return null;
  return parseCcSmartDevKitConfig(readFileSync6(file, "utf8"), file, pluginVersion);
}
function parseCcSmartDevKitConfig(text, where, pluginVersion = VERSION) {
  let raw;
  try {
    raw = parseUserJson(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CcSmartDevKitConfigError(`Invalid ${where}: not valid JSON (${reason})`);
  }
  return checkCcSmartDevKitConfig(raw, where, pluginVersion);
}
function checkCcSmartDevKitConfig(raw, where, pluginVersion = VERSION) {
  checkRequires(where, raw, pluginVersion);
  checkRetiredFields(where, raw);
  checkPersonalOnlyFields(where, raw);
  const parsed = ccSmartDevKitConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(describeIssue).join("; ");
    throw new CcSmartDevKitConfigError(`Invalid ${where}: ${issues}`);
  }
  return parsed.data;
}

// src/project/locate.ts
import { existsSync as existsSync4, realpathSync as realpathSync3, statSync as statSync5 } from "fs";
import { join as join6 } from "path";
var MIN_GIT_VERSION = "2.31.0";
var RESOLVE_GIT_TIMEOUT_MS = 5000;
var GIT_NOT_FOUND = "git was not found, so this project's own values cannot be read. Install git, then try again.";
function gitNotFound(error) {
  const why = messageOf(error);
  return /not found in \$PATH|ENOENT/.test(why) ? new Error(GIT_NOT_FOUND) : error;
}
var GIT_TIMED_OUT2 = "git did not answer in time";
var GIT_TIMED_OUT_FIX = "run `git status` in this folder; if that hangs too, fix git first, then run this again";

class GitTimedOutError extends Error {
  constructor() {
    super(`${GIT_TIMED_OUT2}: ${GIT_TIMED_OUT_FIX}`);
    this.name = "GitTimedOutError";
  }
}
var NO_TIME_LEFT = {
  ok: false,
  stdout: "",
  stderr: "no time left in the hook's budget",
  timedOut: true
};
function callLimit(timeoutMs, timeFor) {
  return timeFor === undefined ? timeoutMs : timeFor(timeoutMs);
}
function gitIn(cwd, env, timeoutMs = RESOLVE_GIT_TIMEOUT_MS, timeFor) {
  return (args) => {
    const limit = callLimit(timeoutMs, timeFor);
    if (limit <= 0)
      return NO_TIME_LEFT;
    try {
      const result = Bun.spawnSync(["git", ...args], {
        cwd,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: limit,
        windowsHide: true
      });
      return {
        ok: result.exitCode === 0,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
        timedOut: result.exitedDueToTimeout === true
      };
    } catch (error) {
      throw gitNotFound(error);
    }
  };
}
function requireGitVersionText(out) {
  const match = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(out);
  if (!match)
    return;
  const version = `${match[1]}.${match[2]}.${match[3] ?? "0"}`;
  if (Bun.semver.order(version, MIN_GIT_VERSION) < 0) {
    throw new Error(`git 2.31 or newer is needed; you have git ${version}. Update git.`);
  }
}
function requireGitVersion(git) {
  requireGitVersionText(git(["--version"]).stdout);
}
function mainCheckoutFrom(list, cwd) {
  if (list.timedOut === true)
    throw new GitTimedOutError;
  if (!list.ok)
    throw new Error(`git worktree list failed in ${cwd}: ${list.stderr.trim()}`);
  const [main] = parseWorktreeList(list.stdout);
  if (main === undefined || main.bare === true)
    return null;
  if (!existsSync4(main.path) || main.prunable) {
    throw new Error(`The main checkout of the repo at ${cwd} is missing: ${main.path} was moved or deleted. ` + 'If you moved it, run "git worktree repair" in its new folder.');
  }
  return realpathSync3(main.path);
}
function findMainCheckout(git, cwd) {
  return mainCheckoutFrom(git(["worktree", "list", "--porcelain"]), cwd);
}
function revParseParts(revParse) {
  const [top, gitDir, common] = revParse.stdout.trim().split(`
`);
  if (!revParse.ok || top?.startsWith("--"))
    return "not-understood";
  if (!top || !gitDir || !common)
    return "outside";
  return { common, gitDir, top };
}
function checkoutRoots(parts) {
  const root = realpathSync3(parts.top);
  const commonDir = realpathSync3(parts.common);
  return { commonDir, isWorktree: realpathSync3(parts.gitDir) !== commonDir, root };
}
function locateCheckout(cwd, options = {}) {
  if (!existsSync4(cwd) || !statSync5(cwd).isDirectory()) {
    throw new Error(`resolveProject: ${cwd} is not a folder`);
  }
  const git = gitIn(cwd, gitEnv(options.env ?? process.env), undefined, options.timeFor);
  const revParse = git([
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--absolute-git-dir",
    "--git-common-dir"
  ]);
  if (revParse.timedOut === true)
    throw new GitTimedOutError;
  const parts = revParseParts(revParse);
  if (parts === "not-understood") {
    requireGitVersion(git);
    if (revParse.ok) {
      throw new Error("git did not understand rev-parse --path-format: git 2.31 or newer is needed.");
    }
    return null;
  }
  if (parts === "outside")
    return null;
  const roots = checkoutRoots(parts);
  return {
    ...roots,
    mainCheckout: roots.isWorktree ? findMainCheckout(git, cwd) : roots.root
  };
}
function projectFileFor(checkout) {
  const { root, mainCheckout } = checkout;
  const own = join6(root, CONFIG_PATH);
  if (existsSync4(own))
    return own;
  if (mainCheckout === null || mainCheckout === root)
    return null;
  const main = join6(mainCheckout, CONFIG_PATH);
  return existsSync4(main) ? main : null;
}

// src/project/resolve.ts
function loadProjectConfig(checkout, pluginVersion) {
  const file = projectFileFor(checkout);
  const config = file === null ? null : loadCcSmartDevKitConfig(file, pluginVersion);
  return { ...checkout, config, configFile: config === null ? null : file };
}

// src/tasks/context.ts
import { realpathSync as realpathSync4 } from "fs";

// src/mcp/task-server-name.ts
var TASKS_SERVER_NAME = `${COMMAND}-tasks`;

// src/tasks/words.ts
var TASK_TOOLS_ALLOW_RULE = `mcp__${TASKS_SERVER_NAME}__*`;
var TASK_COMMAND = `${COMMAND} task`;
var MAX_PHASE = 8;
var PHASE_RULE = `1-${MAX_PHASE} characters: ASCII letters, digits, ".", "_" and "-", a letter or a digit at each end, never "--"`;
var OVERLAP_NOTE = "Overlap:";
var OVERLAP_WARNS = `the answer warns, and both plans get an ${OVERLAP_NOTE} note`;
var PLAN_FILES_WORDS = `Plan task only: the repo-relative paths the plan changes, with / separators; a folder ends in /. Two plans overlap when a path is equal or inside the other's folder (inside a plans.appendOnly folder, only the same file). An overlap with a reserved or running plan never refuses: ${OVERLAP_WARNS}. The list replaces the stored one; an empty list clears it.`;

// src/tasks/context.ts
function projectKey(repo) {
  return repoKey(repo);
}
function projectKeyOf(checkout, cwd) {
  return projectKey(checkout === null ? realpathSync4(cwd) : checkout.mainCheckout ?? checkout.root);
}

// src/update/state.ts
import {
  appendFileSync,
  existsSync as existsSync5,
  mkdirSync as mkdirSync3,
  readdirSync as readdirSync4,
  readFileSync as readFileSync7,
  rmSync as rmSync2,
  statSync as statSync6,
  writeFileSync as writeFileSync2
} from "fs";
import { join as join7 } from "path";
var CHECK_INTERVAL_MS = 60 * 60 * 1000;
var LOG_MAX_BYTES = 256 * 1024;
var UNREACHABLE_FAILS_AFTER_HOURS = 24;
var UNREACHABLE_FAILS_AFTER_MS = UNREACHABLE_FAILS_AFTER_HOURS * 60 * 60 * 1000;
function ensureDir(dir) {
  mkdirSync3(dir, { recursive: true, mode: 448 });
}
function isoSeconds(ms) {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}
function appendLogLine(logFile, line, nowMs) {
  ensureDir(join7(logFile, ".."));
  try {
    if (statSync6(logFile).size > LOG_MAX_BYTES) {
      const text = readFileSync7(logFile, "utf8");
      const keep = text.slice(text.length - LOG_MAX_BYTES / 2);
      writeFileSync2(logFile, keep.slice(keep.indexOf(`
`) + 1), { mode: 384 });
    }
  } catch {}
  appendFileSync(logFile, `${isoSeconds(nowMs)} ${line}
`, { mode: 384 });
}

// src/worktrees/auto-state.ts
import { createHash as createHash2 } from "crypto";
import { mkdirSync as mkdirSync4, readFileSync as readFileSync8 } from "fs";
import { dirname as dirname4, join as join8 } from "path";
var AUTO_CLEAN_TRIGGERS = ["merge", "session"];
var AUTO_CLEAN_INTERVAL_MS = 60 * 60 * 1000;
var LOOK_INTERVAL_MS = 10 * 60 * 1000;
var removedSchema = object({
  branch: string2().nullable(),
  name: string2(),
  path: string2(),
  why: string2()
});
var keptSchema = object({ name: string2(), path: string2(), why: string2() });
var recordSchema = object({
  base: string2(),
  kept: array(keptSchema),
  lastRunAt: number2(),
  removed: array(removedSchema),
  repo: string2(),
  seq: number2()
});
var toldSchema = object({ seq: number2() });
var lookedSchema = object({ at: number2() });
function autoCleanLog(stateDir) {
  return join8(stateDir, "worktrees-auto-clean.log");
}
function autoCleanFiles(stateDir, repo) {
  const key = createHash2("sha256").update(pathForm(repo)).digest("hex").slice(0, 16);
  const dir = join8(stateDir, "worktrees-auto-clean");
  return {
    log: autoCleanLog(stateDir),
    looked: join8(dir, `${key}.looked.json`),
    lookLock: join8(dir, `${key}.looked.lock`),
    result: join8(dir, `${key}.json`),
    told: join8(dir, `${key}.told.json`)
  };
}
function readJson(file, schema) {
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync8(file, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
function writeJson(file, value) {
  mkdirSync4(dirname4(file), { recursive: true, mode: 448 });
  atomicWrite(file, `${JSON.stringify(value, null, 2)}
`, 384);
}
function readRepoRecord(files) {
  return readJson(files.result, recordSchema);
}
function readTold(files) {
  return readJson(files.told, toldSchema)?.seq ?? 0;
}
function hourlyDue(record, nowMs) {
  if (record === null)
    return true;
  return nowMs - record.lastRunAt >= AUTO_CLEAN_INTERVAL_MS || record.lastRunAt > nowMs + 60000;
}
function recordRun(files, repo, run) {
  const before = readRepoRecord(files);
  const told = readTold(files);
  const unchanged = { removed: before?.removed ?? [], seq: before?.seq ?? 0 };
  const removals = run.removed.length === 0 ? unchanged : {
    removed: [
      ...before !== null && before.seq > told ? before.removed : [],
      ...run.removed
    ],
    seq: Math.max(before?.seq ?? 0, told) + 1
  };
  writeJson(files.result, {
    base: run.base,
    kept: run.kept,
    lastRunAt: run.now,
    repo,
    ...removals
  });
}
function recordStart(files, repo, nowMs) {
  const before = readRepoRecord(files);
  writeJson(files.result, before === null ? { base: "", kept: [], lastRunAt: nowMs, removed: [], repo, seq: 0 } : { ...before, lastRunAt: nowMs });
}

// src/tasks/work/graph.ts
function isOpen(task) {
  return task.status === "pending" || task.status === "in_progress";
}
function inProgressFirst(a, b) {
  return Number(b.status === "in_progress") - Number(a.status === "in_progress") || a.number - b.number;
}
var BLOCK_REFUSAL_WORDS = {
  under: "it sits above this task",
  cycle: "it would make a blocker cycle",
  through: "it already waits for this task, through a parent"
};

class TaskGraph {
  byId;
  children = new Map;
  added = new Map;
  constructor(tasks) {
    this.byId = new Map(tasks.map((task) => [task.id, task]));
    for (const task of tasks) {
      if (!task.parentId)
        continue;
      const siblings = this.children.get(task.parentId);
      if (siblings)
        siblings.push(task);
      else
        this.children.set(task.parentId, [task]);
    }
  }
  childrenOf(id) {
    return this.children.get(id) ?? [];
  }
  waitsOf(id) {
    return [...this.byId.get(id)?.waitsFor ?? [], ...this.added.get(id) ?? []];
  }
  addWait(id, ref) {
    const waits = this.added.get(id);
    if (waits)
      waits.push(ref);
    else
      this.added.set(id, [ref]);
  }
  ancestorsOf(task) {
    const up = [];
    const seen = new Set([task.id]);
    for (let parent = this.byId.get(task.parentId ?? "");parent && !seen.has(parent.id); parent = this.byId.get(parent.parentId ?? "")) {
      seen.add(parent.id);
      up.push(parent);
    }
    return up;
  }
  holdingUnder(id) {
    const seen = new Set([id]);
    const result = [];
    const walk = (parent) => {
      for (const child of this.childrenOf(parent)) {
        if (seen.has(child.id) || child.type === "non-blocking")
          continue;
        seen.add(child.id);
        if (isOpen(child))
          result.push(child);
        walk(child.id);
      }
    };
    walk(id);
    return result.sort(inProgressFirst);
  }
  waitsFor(start, target) {
    const reached = new Set;
    const pending = [start];
    while (pending.length) {
      const id = pending.pop();
      if (!id || reached.has(id))
        continue;
      if (id === target)
        return true;
      reached.add(id);
      pending.push(...this.waitsOf(id), ...this.holdingUnder(id).map((held) => held.id));
    }
    return false;
  }
}
function blockRefusal(graph, task, other) {
  if (graph.ancestorsOf(task).some((up) => up.id === other.id))
    return "under";
  const seen = new Set;
  const pending = [other.id];
  while (pending.length) {
    const id = pending.pop();
    if (!id || seen.has(id))
      continue;
    if (id === task.id)
      return "cycle";
    seen.add(id);
    pending.push(...graph.waitsOf(id));
  }
  return graph.waitsFor(other.id, task.id) ? "through" : null;
}

// src/tasks/work/queries.ts
function hasFilesTable(db) {
  return db.sqlite.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_files'").get() !== null;
}
function storedFiles(db, project) {
  const files = new Map;
  if (!hasFilesTable(db))
    return files;
  for (const row of db.sqlite.query("SELECT f.task_id,f.path FROM task_files f JOIN tasks t ON t.id=f.task_id WHERE t.project=? ORDER BY f.path").all(project)) {
    const paths = files.get(row.task_id) ?? [];
    paths.push(row.path);
    files.set(row.task_id, paths);
  }
  return files;
}
function allTasks(db, project) {
  const dependencies = new Map;
  for (const row of db.sqlite.query("SELECT d.task_id,d.waits_for FROM task_deps d JOIN tasks t ON t.id=d.task_id WHERE t.project=? ORDER BY d.waits_for").all(project)) {
    const refs = dependencies.get(row.task_id) ?? [];
    refs.push(row.waits_for);
    dependencies.set(row.task_id, refs);
  }
  const files = storedFiles(db, project);
  return db.sqlite.query("SELECT * FROM tasks WHERE project=? ORDER BY number").all(project).map((row) => ({
    id: row.id,
    number: row.number,
    project: row.project,
    parentId: row.parent_id,
    kind: row.kind,
    subject: row.subject,
    description: row.description,
    status: row.status,
    plan: row.plan,
    phase: row.phase,
    agent: row.agent ?? null,
    branch: row.branch ?? null,
    worktree: row.worktree ?? null,
    base: row.base ?? null,
    createdBy: row.created_by,
    creator: row.created_pid == null ? null : {
      pid: row.created_pid,
      procStart: row.created_start ?? null,
      sessionId: row.created_by
    },
    claim: row.claim_pid === null ? null : { pid: row.claim_pid, procStart: row.claim_start, sessionId: row.claim_session },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at,
    waitsFor: dependencies.get(row.id) ?? [],
    type: row.blocking === 0 ? "non-blocking" : "blocking",
    files: files.get(row.id) ?? [],
    lead: row.lead_handout == null ? null : {
      sessionId: row.lead_session ?? null,
      pid: row.lead_pid ?? null,
      procStart: row.lead_start ?? null,
      holder: row.lead_child === 1 ? "child" : "self",
      handoutId: row.lead_handout
    },
    stackedOn: row.stacked_on ?? null
  }));
}

// src/tasks/work/read.ts
import { existsSync as existsSync8 } from "fs";

// src/tasks/work/db.ts
import { Database } from "bun:sqlite";
import { chmodSync as chmodSync2, existsSync as existsSync6, mkdirSync as mkdirSync5, renameSync as renameSync2, rmSync as rmSync3, writeFileSync as writeFileSync3 } from "fs";
import { dirname as dirname5, join as join9 } from "path";
var WORK_SCHEMA_VERSION = 7;
var LEGACY_LIFT_REASON = "lift legacy nested task";
var WRITE_TIMEOUT_MS = 3000;
var HOOK_TIMEOUT_MS = 200;
var NEWER_STORE = `the task store was made by a newer kit version: update the kit (${COMMAND} update)`;
function workDbFile(paths) {
  return join9(paths.stateDir, "tasks", "work.db");
}
var SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO meta VALUES ('min_compatible','1');
CREATE TABLE tasks(id TEXT PRIMARY KEY, project TEXT NOT NULL, number INTEGER NOT NULL,
 parent_id TEXT REFERENCES tasks(id), kind TEXT NOT NULL DEFAULT 'task' CHECK(kind IN ('task','plan','phase')),
 subject TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK(status IN ('pending','in_progress','done','dropped')),
 plan TEXT, phase TEXT, crew_id TEXT, created_by TEXT, claim_pid INTEGER, claim_start TEXT, claim_session TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_at INTEGER, UNIQUE(project,number));
CREATE UNIQUE INDEX task_plan ON tasks(project,plan) WHERE kind='plan';
CREATE UNIQUE INDEX task_phase ON tasks(project,plan,phase) WHERE kind='phase';
CREATE INDEX task_status ON tasks(project,status);
CREATE INDEX task_parent ON tasks(parent_id);
CREATE INDEX task_crew ON tasks(project,crew_id);
CREATE TABLE task_deps(task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, waits_for TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, PRIMARY KEY(task_id,waits_for));
CREATE TABLE task_notes(id INTEGER PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), text TEXT NOT NULL, session_id TEXT, crew_id TEXT, at INTEGER NOT NULL);
CREATE TABLE acks(project TEXT NOT NULL, task_ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(project,task_ref));
CREATE TABLE task_events(id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, project TEXT NOT NULL, number INTEGER NOT NULL,
 at INTEGER NOT NULL, action TEXT NOT NULL CHECK(action IN ('created','changed','noted','closed','deleted')),
 changes TEXT NOT NULL, session_id TEXT, session_name TEXT, crew_id TEXT, pid INTEGER, reason TEXT);
CREATE INDEX task_event_task ON task_events(task_id,id);
CREATE INDEX task_event_number ON task_events(project,number);
`;
var MIGRATIONS = [
  "ALTER TABLE tasks ADD COLUMN blocking INTEGER NOT NULL DEFAULT 1 CHECK(blocking IN (0,1))",
  `ALTER TABLE tasks ADD COLUMN agent TEXT;
   ALTER TABLE tasks ADD COLUMN branch TEXT;
   ALTER TABLE tasks ADD COLUMN worktree TEXT;
   ALTER TABLE tasks ADD COLUMN base TEXT;`,
  repairTaskLayers,
  `ALTER TABLE tasks ADD COLUMN created_pid INTEGER;
   ALTER TABLE tasks ADD COLUMN created_start TEXT;
   CREATE INDEX IF NOT EXISTS task_note_task ON task_notes(task_id);`,
  `CREATE TABLE IF NOT EXISTS task_files(task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, path TEXT NOT NULL, PRIMARY KEY(task_id,path));
   ALTER TABLE tasks ADD COLUMN lead_session TEXT;
   ALTER TABLE tasks ADD COLUMN lead_pid INTEGER;
   ALTER TABLE tasks ADD COLUMN lead_start TEXT;
   ALTER TABLE tasks ADD COLUMN lead_child INTEGER NOT NULL DEFAULT 0 CHECK(lead_child IN (0,1));
   ALTER TABLE tasks ADD COLUMN lead_handout TEXT;`,
  "ALTER TABLE tasks ADD COLUMN stacked_on TEXT"
];

class BackupFailure extends Error {
}
function restoreHolds(sqlite, projects, originalHolds, moved) {
  for (const tasks of projects.values()) {
    const graph = new TaskGraph(tasks.map((task) => {
      const row = moved.get(task.id);
      if (!row)
        return task;
      return {
        ...task,
        parentId: row.parent_id,
        type: row.blocking === 0 ? "non-blocking" : "blocking"
      };
    }));
    for (const task of graph.byId.values())
      for (const held of originalHolds.get(task.id) ?? []) {
        if (graph.waitsOf(task.id).includes(held.id))
          continue;
        const refusal = blockRefusal(graph, task, held);
        if (refusal) {
          sqlite.query("INSERT INTO task_events(task_id,project,number,at,action,changes,reason) VALUES (?,?,?,?,'noted',?,?)").run(task.id, task.project, task.number, Date.now(), JSON.stringify({
            note: [
              null,
              `hold on #${held.number} not restored: ${BLOCK_REFUSAL_WORDS[refusal]}`
            ]
          }), LEGACY_LIFT_REASON);
          continue;
        }
        sqlite.query("INSERT OR IGNORE INTO task_deps(task_id,waits_for) VALUES (?,?)").run(task.id, held.id);
        graph.addWait(task.id, held.id);
      }
  }
}
function repairTaskLayers(sqlite, file) {
  const nestedExists = sqlite.query("SELECT 1 FROM tasks t JOIN tasks p ON p.id=t.parent_id WHERE t.kind='task' AND p.kind='task' LIMIT 1").get();
  if (!nestedExists)
    return;
  const rows = sqlite.query("SELECT id,project,number,parent_id,kind,blocking,status FROM tasks ORDER BY project,number").all();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const originalHolds = new Map;
  const reader = { sqlite, writable: false, close() {} };
  const projects = new Map;
  for (const project of new Set(rows.map((row) => row.project))) {
    const tasks = allTasks(reader, project);
    projects.set(project, tasks);
    const before = new TaskGraph(tasks);
    for (const task of tasks)
      if (task.kind === "task" && before.childrenOf(task.id).some((child) => child.kind === "task"))
        originalHolds.set(task.id, before.holdingUnder(task.id));
  }
  let backed = false;
  const move = (row, parent, above) => {
    if (!backed) {
      if (!existsSync6(`${file}.v4.bak`)) {
        try {
          writeFileSync3(`${file}.v4.bak.tmp`, sqlite.serialize(), { mode: 384 });
          renameSync2(`${file}.v4.bak.tmp`, `${file}.v4.bak`);
        } catch (error) {
          let cleanup = "";
          try {
            rmSync3(`${file}.v4.bak.tmp`, { force: true });
          } catch (cleanupError) {
            cleanup = ` Temporary backup cleanup also failed: ${String(cleanupError)}.`;
          }
          throw new BackupFailure(`task lift needs a backup: ${error instanceof Error ? error.message : String(error)}. Fix: free disk space and check folder rights for ${dirname5(file)}. The next task call tries again.${cleanup}`);
        }
      }
      backed = true;
    }
    const blocking = parent.blocking === 0 ? 0 : row.blocking;
    sqlite.query("UPDATE tasks SET parent_id=?,blocking=? WHERE id=?").run(above?.id ?? null, blocking, row.id);
    sqlite.query("INSERT INTO task_events(task_id,project,number,at,action,changes,reason) VALUES (?,?,?,?,'changed',?,?)").run(row.id, row.project, row.number, Date.now(), JSON.stringify({
      parent: [`#${parent.number}`, above === null ? null : `#${above.number}`],
      ...blocking !== row.blocking ? { type: ["blocking", "non-blocking"] } : {}
    }), LEGACY_LIFT_REASON);
    row.parent_id = above?.id ?? null;
    row.blocking = blocking;
  };
  for (;; ) {
    const nested = rows.find((row) => row.kind === "task" && byId.get(row.parent_id ?? "")?.kind === "task");
    if (!nested) {
      restoreHolds(sqlite, projects, originalHolds, byId);
      return;
    }
    const chain = [];
    const positions = new Map;
    let up = nested;
    while (up) {
      const at = positions.get(up.id);
      if (at !== undefined) {
        const lowest = chain.slice(at).filter((row) => row.kind === "task").sort((a, b) => a.number - b.number || a.id.localeCompare(b.id))[0];
        if (!lowest) {
          up = undefined;
          break;
        }
        const parent = byId.get(lowest.parent_id ?? "");
        if (!parent)
          throw new Error("missing cycle parent");
        move(lowest, parent, null);
        break;
      }
      positions.set(up.id, chain.length);
      chain.push(up);
      up = byId.get(up.parent_id ?? "");
    }
    if (up)
      continue;
    const parent = byId.get(nested.parent_id ?? "");
    if (!parent)
      throw new Error("missing legacy task parent");
    move(nested, parent, byId.get(parent.parent_id ?? "") ?? null);
  }
}
function openWorkDb(file, options) {
  const hook = options.mode === "hook";
  const fresh = !existsSync6(file);
  if (hook && fresh)
    throw new Error("task store does not exist");
  if (!hook)
    mkdirSync5(dirname5(file), { recursive: true, mode: 448 });
  const sqlite = new Database(file, { create: !hook, readwrite: true });
  let writeRefusal;
  try {
    sqlite.run(`PRAGMA busy_timeout = ${hook ? HOOK_TIMEOUT_MS : WRITE_TIMEOUT_MS}`);
    sqlite.run("PRAGMA foreign_keys = ON");
    if (!hook) {
      chmodSync2(dirname5(file), 448);
      chmodSync2(file, 384);
      if (fresh)
        sqlite.run("PRAGMA journal_mode = WAL");
      sqlite.run("BEGIN IMMEDIATE");
      try {
        const version = sqlite.query("PRAGMA user_version").get()?.user_version ?? 0;
        if (version < 1) {
          sqlite.run(SCHEMA);
          sqlite.run("PRAGMA user_version = 1");
        }
        for (let at = Math.max(version, 1);at < WORK_SCHEMA_VERSION; at += 1) {
          const step = MIGRATIONS[at - 1];
          if (step === undefined)
            throw new Error(`no migration from task schema ${at}`);
          if (typeof step === "string")
            sqlite.run(step);
          else
            step(sqlite, file);
          sqlite.run(`PRAGMA user_version = ${at + 1}`);
        }
        const minimum = Number(sqlite.query("SELECT value FROM meta WHERE key='min_compatible'").get()?.value ?? 1);
        if (minimum <= WORK_SCHEMA_VERSION)
          repairTaskLayers(sqlite, file);
        sqlite.run("COMMIT");
      } catch (error) {
        sqlite.run("ROLLBACK");
        if (error instanceof BackupFailure)
          writeRefusal = error.message;
        else
          throw error;
      }
    }
    const minimum = Number(sqlite.query("SELECT value FROM meta WHERE key='min_compatible'").get()?.value ?? WORK_SCHEMA_VERSION);
    if (hook || writeRefusal !== undefined || minimum > WORK_SCHEMA_VERSION)
      sqlite.run("PRAGMA query_only = ON");
    return {
      sqlite,
      writable: !hook && writeRefusal === undefined && minimum <= WORK_SCHEMA_VERSION,
      ...writeRefusal === undefined ? {} : { writeRefusal },
      close: () => sqlite.close()
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

// src/hooks/session-pid.ts
function sessionPid(env, ppid) {
  const pid = Number(env.CLAUDE_PID ?? ppid);
  return Number.isInteger(pid) && pid > 1 ? pid : null;
}

// src/worktrees/machine-facts.ts
import { readdirSync as readdirSync6, readFileSync as readFileSync9, readlinkSync as readlinkSync3, statSync as statSync7 } from "fs";
import { platform } from "os";
import { dirname as dirname7, join as join11, resolve as resolve4 } from "path";

// src/worktrees/folder-links.ts
import {
  existsSync as existsSync7,
  lstatSync as lstatSync2,
  readdirSync as readdirSync5,
  realpathSync as realpathSync5,
  rmdirSync,
  unlinkSync as unlinkSync3
} from "fs";
import { basename as basename3, dirname as dirname6, join as join10, win32 as win322 } from "path";
var kernel32 = windowsLibrary(process.platform, ({ dlopen }) => dlopen("kernel32.dll", {
  FindClose: { args: ["i64"], returns: "i32" },
  FindFirstFileW: { args: ["ptr", "ptr"], returns: "i64" }
}).symbols);
var FIND_DATA = { attributes: 0, bytes: 592, tag: 36 };
var FILE_ATTRIBUTE_DIRECTORY = 16;
var FILE_ATTRIBUTE_REPARSE_POINT = 1024;
var IO_REPARSE_TAG_AF_UNIX = 2147483683;
function isSocketFile(path) {
  const kernel = kernel32();
  if (kernel === null)
    return false;
  const found = Buffer.alloc(FIND_DATA.bytes);
  const name = Buffer.from(`${win322.toNamespacedPath(path)}\x00`, "utf16le");
  const handle = kernel.FindFirstFileW(name, found);
  if (BigInt(handle) === -1n)
    return false;
  kernel.FindClose(handle);
  const attributes = found.readUInt32LE(FIND_DATA.attributes);
  return (attributes & FILE_ATTRIBUTE_DIRECTORY) === 0 && (attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0 && found.readUInt32LE(FIND_DATA.tag) === IO_REPARSE_TAG_AF_UNIX;
}
var DISK = {
  lstat: lstatSync2,
  realpath: realpathSync5.native,
  isSocket: isSocketFile
};
function entryKind(path, listed, disk = DISK) {
  if (!listed.isSymbolicLink())
    return listed.isDirectory() ? "folder" : "file";
  let stat;
  try {
    stat = disk.lstat(path);
  } catch (error) {
    if (disk.isSocket(path))
      return "file";
    throw error;
  }
  if (stat.isSymbolicLink())
    return "link";
  if (!stat.isDirectory())
    return "file";
  const own = join10(disk.realpath(dirname6(path)), basename3(path));
  return samePath(disk.realpath(path), own) ? "folder" : "mount";
}
function takeOutLinks(folder, options = {}) {
  const unlink = options.unlink ?? unlinkSync3;
  const folders = [folder];
  for (let at = folders.pop();at !== undefined; at = folders.pop()) {
    options.read?.push(at);
    let entries;
    try {
      entries = readdirSync5(at, { withFileTypes: true });
    } catch (error) {
      const { code } = error;
      return `a folder in it could not be read: ${at} (${code})`;
    }
    for (const entry of entries) {
      const path = join10(at, entry.name);
      try {
        const kind = entryKind(path, entry);
        if (kind === "mount")
          return `a disk is mounted in it: ${path}`;
        if (kind === "folder")
          folders.push(path);
        else if (kind === "link" && options.stays?.(path) !== true)
          unlink(path);
      } catch (error) {
        const { code } = error;
        return `a folder link in it could not be taken out: ${path} (${code})`;
      }
    }
  }
  return null;
}
function removeLinksAndEmptyFolders(folder) {
  const read = [];
  takeOutLinks(folder, { read });
  for (const at of read.reverse()) {
    try {
      rmdirSync(at);
    } catch {}
  }
  return !existsSync7(folder);
}

// src/worktrees/machine-facts.ts
var DOCKER_TIMEOUT_MS = 5000;
var PROGRAMS_TIMEOUT_MS = 15000;
var PS_PROGRAMS_ARGV = ["ps", "-ww", "-axo", "pid=,ppid=,args="];
function spawnPrograms(argv) {
  return Bun.spawnSync([...argv], {
    stderr: "pipe",
    stdout: "pipe",
    timeout: PROGRAMS_TIMEOUT_MS
  });
}
var CONTAINER_FORMAT = "[{{json .Name}},{{json .Mounts}}]";
function parseContainerMounts(output) {
  const containers = [];
  for (const line of output.split(/\r?\n/)) {
    if (line.trim() === "")
      continue;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return null;
    }
    if (!Array.isArray(value))
      return null;
    const [name, mounts] = value;
    if (typeof name !== "string")
      return null;
    if (mounts !== null && !Array.isArray(mounts))
      return null;
    const listed = mounts ?? [];
    const sources = [];
    for (const mount of listed) {
      if (typeof mount !== "object" || mount === null)
        return null;
      const { Source, Type } = mount;
      if (Type === "bind" && typeof Source === "string")
        sources.push(Source);
    }
    containers.push({ name: name.replace(/^\//, ""), sources });
  }
  return containers;
}
function hostPath(source, windows) {
  if (!windows)
    return source;
  const drive = /^\/(?:run\/desktop\/mnt\/host\/|host_mnt\/|mnt\/)?([a-zA-Z])(\/.*)?$/.exec(source);
  if (drive?.[1] === undefined)
    return source;
  return `${drive[1].toUpperCase()}:${drive[2] ?? "/"}`;
}
function containersUsing(worktree, containers, ignoreCase = IGNORE_CASE) {
  const real = realPath(worktree);
  return containers.filter((container) => container.sources.some((source) => isInside(realPath(hostPath(source, ignoreCase)), real, ignoreCase))).map((container) => container.name);
}
function parsePrograms(lines) {
  const programs = [];
  for (const line of lines.split(/\r?\n/)) {
    const fields = line.split("\t");
    const pid = Number(fields[0]?.trim() ?? "");
    const parentPid = Number(fields[1]?.trim() ?? "");
    const path = fields.slice(2).join("\t").trim();
    if (!Number.isInteger(pid) || pid <= 0)
      continue;
    if (!Number.isInteger(parentPid) || parentPid < 0)
      continue;
    if (path === "")
      continue;
    programs.push({ parentPid, path, pid });
  }
  return programs;
}
function parseCommandLines(lines) {
  const programs = [];
  for (const line of lines.split(/\r?\n/)) {
    const text = line.trim();
    if (text === "")
      continue;
    const afterPid = text.indexOf(" ");
    if (afterPid === -1)
      continue;
    const pid = Number(text.slice(0, afterPid));
    const rest = text.slice(afterPid + 1).trimStart();
    const afterParent = rest.indexOf(" ");
    if (afterParent === -1)
      continue;
    const parentPid = Number(rest.slice(0, afterParent));
    const path = rest.slice(afterParent + 1).trim();
    if (!Number.isInteger(pid) || pid <= 0)
      continue;
    if (!Number.isInteger(parentPid) || parentPid < 0)
      continue;
    if (path === "")
      continue;
    programs.push({ parentPid, path, pid });
  }
  return programs;
}
function lineage(programs, pid) {
  const parents = new Map;
  for (const program of programs) {
    if (program.parentPid !== undefined)
      parents.set(program.pid, program.parentPid);
  }
  const chain = new Set([pid]);
  let at = pid;
  for (;; ) {
    const parent = parents.get(at);
    if (parent === undefined || parent <= 0 || chain.has(parent))
      break;
    chain.add(parent);
    at = parent;
  }
  return chain;
}
var OUR_TOOLS = new Set(["git", "docker", "ps", "powershell", "pgrep"]);
function programName2(program) {
  const path = program.path ?? "";
  const windowsFile = /^"([^"]*)"/.exec(path)?.[1] ?? /^[a-z]:[\\/].*?\.exe(?=[\s"]|$)/i.exec(path)?.[0];
  const file = windowsFile ?? path.split(/[\s"'`]/)[0] ?? "";
  const base = file.replace(/^.*[\\/]/, "");
  return base === "" ? `pid ${String(program.pid)}` : base;
}
var SHELL_NAMES = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "pwsh", "powershell"]);
function bareName(program) {
  return programName(programName2(program).replace(/^-/, ""));
}
function isShell(program) {
  return SHELL_NAMES.has(bareName(program));
}
function isClaude(program) {
  return bareName(program) === "claude";
}
function ownerChild(program, byPid, owner) {
  if (program.pid === owner.claudePid)
    return false;
  const seen = new Set;
  let at = program;
  for (;; ) {
    if (isShell(at) || isClaude(at))
      return false;
    seen.add(at.pid);
    const parent = at.parentPid;
    if (parent === undefined)
      return false;
    if (parent === owner.claudePid)
      return true;
    const next = byPid.get(parent);
    if (next === undefined || seen.has(next.pid))
      return false;
    at = next;
  }
}
function programsUsing(programs, worktree, ignoreCase = IGNORE_CASE, ownPid = process.pid, owner) {
  const asking = lineage(programs, ownPid);
  const byPid = new Map(programs.map((program) => [program.pid, program]));
  const real = realPath(worktree);
  const forms = real === worktree ? [worktree] : [worktree, real];
  const found = [];
  for (const program of programs) {
    const named = program.path !== null && forms.some((form) => namesFolder(program.path ?? "", form));
    const working = program.cwd !== undefined && isInside(realPath(program.cwd), real, ignoreCase);
    if (!named && !working)
      continue;
    if (!working && asking.has(program.pid))
      continue;
    if (OUR_TOOLS.has(bareName(program)))
      continue;
    if (owner !== undefined && !named && ownerChild(program, byPid, owner))
      continue;
    found.push(program);
  }
  return found;
}
function programsInside(programs, worktree, ignoreCase = IGNORE_CASE, ownPid = process.pid, owner) {
  const names = new Set;
  for (const program of programsUsing(programs, worktree, ignoreCase, ownPid, owner)) {
    names.add(programName2(program));
  }
  return [...names].sort();
}
var docker = (args) => {
  try {
    const run = Bun.spawnSync(["docker", ...args], {
      stderr: "pipe",
      stdout: "pipe",
      timeout: DOCKER_TIMEOUT_MS,
      windowsHide: true
    });
    return {
      err: run.stderr.toString().trim(),
      ok: run.exitCode === 0,
      out: run.stdout.toString().trim()
    };
  } catch (error) {
    if (error.code === "ENOENT")
      return null;
    return { err: String(error), ok: false, out: "" };
  }
};
function dockerMounts(call = docker) {
  const listed = call(["ps", "--all", "--quiet", "--no-trunc"]);
  if (listed === null)
    return [];
  if (!listed.ok)
    return "unknown";
  const ids = listed.out.split(/\s+/).filter((id) => id !== "");
  if (ids.length === 0)
    return [];
  const inspected = call(["inspect", "--format", CONTAINER_FORMAT, ...ids]);
  if (inspected === null || !inspected.ok)
    return "unknown";
  return parseContainerMounts(inspected.out) ?? "unknown";
}
var LIST_PROGRAMS = listScript("ExecutablePath");
var LIST_COMMAND_LINES = listScript("CommandLine");
function listScript(property) {
  return processListCommand(`| Where-Object ${property}`, `$($_.ProcessId)\`t$($_.ParentProcessId)\`t$($_.${property})`);
}
function listedByPowerShell(command) {
  try {
    const run = Bun.spawnSync(command, {
      stderr: "pipe",
      stdout: "pipe",
      timeout: PROGRAMS_TIMEOUT_MS,
      windowsHide: true
    });
    return run.exitCode === 0 ? parsePrograms(run.stdout.toString()) : "unknown";
  } catch {
    return "unknown";
  }
}
function commandLinePrograms() {
  return listedByPowerShell(LIST_COMMAND_LINES);
}
function cwdOf(pid) {
  try {
    return readlinkSync3(`/proc/${String(pid)}/cwd`);
  } catch {
    return;
  }
}
function runningPrograms(on = platform(), spawn = spawnPrograms) {
  if (on === "win32")
    return listedByPowerShell(LIST_PROGRAMS);
  let lines;
  try {
    const run = spawn(PS_PROGRAMS_ARGV);
    if (run.exitCode !== 0)
      return "unknown";
    lines = run.stdout.toString();
  } catch {
    return "unknown";
  }
  const programs = parseCommandLines(lines);
  if (on !== "linux")
    return programs;
  for (const pid of procPids()) {
    const cwd = cwdOf(pid);
    if (cwd === undefined)
      continue;
    const known = programs.find((program) => program.pid === pid);
    if (known === undefined)
      programs.push({ cwd, path: null, pid });
    else
      known.cwd = cwd;
  }
  return programs;
}
function parseMountPoints(text) {
  const mounts = [];
  for (const line of text.split(`
`)) {
    if (line === "")
      continue;
    const fields = line.split(" ");
    const separator = fields.indexOf("-");
    const destination = fields[4];
    if (separator < 6 || fields.length < separator + 4 || !/^\d+$/.test(fields[0] ?? "") || !/^\d+$/.test(fields[1] ?? "") || !/^\d+:\d+$/.test(fields[2] ?? "") || destination === undefined || !destination.startsWith("/") || /\\(?!040|011|012|134)/.test(destination))
      return null;
    mounts.push(destination.replace(/\\(040|011|012|134)/g, (_, octal) => String.fromCharCode(Number.parseInt(octal, 8))));
  }
  return mounts.includes("/") ? mounts : null;
}
function leadsOut(path, name, folder) {
  if (name === "node_modules")
    return false;
  try {
    if (statSync7(path).isFile())
      return false;
  } catch {}
  const target = resolve4(dirname7(path), readlinkSync3(path).replace(/^\\\\\?\\/, ""));
  return !isInsideOnDisk(realPath(target), realPath(folder));
}
function linksLeadingOut(folder) {
  const found = [];
  const folders = [folder];
  try {
    for (let at = folders.pop();at !== undefined; at = folders.pop()) {
      for (const entry of readdirSync6(at, { withFileTypes: true })) {
        const path = join11(at, entry.name);
        const kind = entryKind(path, entry);
        if (kind === "mount" || kind === "link" && leadsOut(path, entry.name, folder)) {
          found.push(path);
        } else if (kind === "folder" && entry.name !== "node_modules") {
          folders.push(path);
        }
      }
    }
  } catch {
    return "unknown";
  }
  return found;
}
function mountKeptWhy(worktree, mounts) {
  const listed = typeof mounts === "function" ? mounts(worktree) : mounts;
  if (listed === "unknown")
    return "its mount points could not be read, so it cannot be shown that nothing is mounted in it";
  const mounted = typeof mounts === "function" ? listed[0] : listed.find((path) => isInside(realPath(path), realPath(worktree)));
  return mounted === undefined ? null : `a mount point lies inside it: ${mounted}`;
}
function mountPoints(on = platform()) {
  if (on === "win32")
    return linksLeadingOut;
  if (on !== "linux")
    return "unknown";
  try {
    return parseMountPoints(readFileSync9("/proc/self/mountinfo", "utf8")) ?? "unknown";
  } catch {
    return "unknown";
  }
}

// src/jobs/ancestry.ts
var MAX_DEPTH = 128;
function numberAfterName(stat, index) {
  const value = Number(statFieldsAfterName(stat)?.[index]);
  return Number.isInteger(value) && value >= 0 ? value : null;
}
function parentPidFromStat(stat) {
  return numberAfterName(stat, 1);
}
function ancestorsBy(pid, parentOf) {
  const ancestors = [];
  const seen = new Set([pid]);
  let current = pid;
  while (ancestors.length < MAX_DEPTH) {
    const parent = parentOf(current);
    if (parent === null || parent === 0 || seen.has(parent))
      break;
    ancestors.push(parent);
    seen.add(parent);
    current = parent;
  }
  return ancestors;
}
function ancestorPids(pid, readStat) {
  return ancestorsBy(pid, (one) => {
    const stat = readStat(one);
    return stat === null ? null : parentPidFromStat(stat);
  });
}
function cutOffSession(chain, facts) {
  const env = facts.env ?? process.env;
  const claude = sessionPid(env, 0);
  if (claude === null || chain.includes(claude))
    return null;
  const running = facts.running ?? isRunning;
  const session = {
    platform: "win32",
    startTicks: facts.startTicks ?? startTicks,
    running
  };
  const top = chain.findLast((one) => running(one));
  const topStart = top === undefined ? null : session.startTicks(top);
  if (topStart === null)
    return null;
  try {
    const dir = facts.claudeConfigDir ?? cliPaths(env).claudeConfigDir;
    const record = sessionRecordOf(dir, claude, session);
    return record?.procStart !== undefined && sessionIdentityProved(record, session) && BigInt(topStart) > BigInt(record.procStart) ? claude : null;
  } catch {
    return null;
  }
}
function listedParents(programs) {
  const rows = programs();
  if (rows === "unknown")
    return null;
  const parents = new Map(rows.map((p) => [p.pid, p.parentPid]));
  return (pid) => parents.get(pid) ?? null;
}
function processAncestors(pid, platform = process.platform, programs = runningPrograms, windows = {}) {
  if (platform === "linux")
    return ancestorPids(pid, readProcStat);
  const native = platform === "win32" ? (windows.snapshot ?? parentReader)() : null;
  const parents = native ?? listedParents(programs);
  if (parents === null)
    return [];
  const ancestors = ancestorsBy(pid, parents);
  if (platform !== "win32")
    return ancestors;
  const claude = cutOffSession([pid, ...ancestors], windows);
  return claude === null ? ancestors : [...ancestors, claude, ...ancestorsBy(claude, parents)];
}
var readProcStat = (pid) => readProcFile(pid, "stat");

// src/tasks/work/identity.ts
var cached2 = new Map;

// src/tasks/work/read.ts
function readWorkStore(paths, body) {
  let db;
  try {
    const file = workDbFile(paths);
    if (!existsSync8(file))
      return { state: "none" };
    db = openWorkDb(file, { mode: "hook" });
    return { state: "ready", value: body(db) };
  } catch (error) {
    return { state: "unreadable", why: error instanceof Error ? error.message : String(error) };
  } finally {
    db?.close();
  }
}

// src/worktrees/paths.ts
import { basename as basename4, dirname as dirname8, join as join12 } from "path";
var WORKTREES_FOLDER_SEGMENTS = [".claude", "worktrees"];
var WORKTREES_GITIGNORE_ENTRY = `${WORKTREES_FOLDER_SEGMENTS.join("/")}/`;
function worktreesFolder(repoRoot) {
  return join12(repoRoot, ...WORKTREES_FOLDER_SEGMENTS);
}
function worktreeBranch(name) {
  return `worktree-${name}`;
}
var SUBAGENT_NAME_PREFIX = "agent-";
var SUBAGENT_BRANCH_PREFIX = worktreeBranch(SUBAGENT_NAME_PREFIX);
function worktreeFolders(repoRoot, listed) {
  const folders = new Set([worktreesFolder(repoRoot)]);
  for (const one of listed.slice(1))
    folders.add(join12(dirname8(one.path)));
  return [...folders];
}

// src/worktrees/scan.ts
import { existsSync as existsSync11, mkdtempSync, readdirSync as readdirSync9, readlinkSync as readlinkSync5, rmSync as rmSync4, statSync as statSync11 } from "fs";
import { tmpdir } from "os";
import { basename as basename6, isAbsolute, join as join17, relative } from "path";

// src/hooks/gh.ts
var GH_TIMEOUT_MS = 1e4;
function ghMissing(env) {
  try {
    return Bun.which("gh", { PATH: env.PATH ?? "" }) === null;
  } catch {
    return false;
  }
}
function ghSpawnOptions({ env, folder, timeoutMs }) {
  return {
    ...folder === undefined ? {} : { cwd: folder },
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutMs,
    windowsHide: true
  };
}
function ghEnded(code, signal, out, err) {
  if (signal !== null && signal !== undefined) {
    const kind = signal === "SIGTERM" ? "timeout" : "failed";
    return { code: null, err: err.trim(), kind, out, signal };
  }
  return { code, err: err.trim(), kind: code === 0 ? "ok" : "failed", out };
}
function ghNotStarted(error, env) {
  return {
    code: null,
    err: messageOf(error),
    kind: ghMissing(env) ? "missing" : "failed",
    out: ""
  };
}
function runGhSync(args, call) {
  try {
    const run = Bun.spawnSync(["gh", ...args], { ...ghSpawnOptions(call), stdin: "ignore" });
    return ghEnded(run.exitCode, run.signalCode, run.stdout.toString(), run.stderr.toString());
  } catch (error) {
    return ghNotStarted(error, call.env);
  }
}

// src/hooks/local-files.ts
import {
  closeSync as closeSync3,
  lstatSync as lstatSync3,
  openSync as openSync3,
  readdirSync as readdirSync7,
  readFileSync as readFileSync10,
  readlinkSync as readlinkSync4,
  readSync
} from "fs";
import { join as join13 } from "path";
var REBUILDABLE = [
  /(?:^|\/)(?:node_modules|bower_components|jspm_packages|\.venv|venv|\.tox|\.nox|\.bundle|\.gradle|\.pnpm-store|\.yarn\/cache)\/$/,
  /(?:^|\/)(?:dist|build|out|target|coverage|\.next|\.nuxt|\.output|\.svelte-kit|\.turbo|\.vercel|\.parcel-cache|\.angular|storybook-static|test-results|playwright-report|htmlcov|\.nyc_output)\/$/,
  /(?:^|\/)supabase\/\.temp\/cli-latest$/,
  /(?:^|\/)(?:\.cache|\.vite|\.eslintcache|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.hypothesis|\.terraform|\.dart_tool)\/?$/,
  /\.(?:tsbuildinfo|pyc|pyo)$/,
  /(?:^|\/)\.DS_Store$/,
  /(?:^|\/)Thumbs\.db$/,
  /(?:^|\/)next-env\.d\.ts$/,
  /(?:^|\/)(?:npm-debug|yarn-debug|yarn-error|pnpm-debug|lerna-debug)\.log/,
  /(?:^|\/)logs\/$/,
  /\.log$/
];
var MAX_COMPARED = 2000;
var INCLUDE_COPY_SLACK_MS = 120000;
var FIRST_REFLOG_BYTES = 4096;
function setupTime(worktree) {
  const admin = worktreeAdminDir(worktree);
  if (admin === null)
    return null;
  const times = [];
  try {
    const time = lstatSync3(join13(admin, "commondir")).mtimeMs;
    if (Number.isFinite(time))
      times.push(time);
  } catch {}
  try {
    const fd = openSync3(join13(admin, "logs", "HEAD"), "r");
    try {
      const buffer = Buffer.alloc(FIRST_REFLOG_BYTES);
      const size = readSync(fd, buffer, 0, buffer.length, 0);
      const text = buffer.toString("utf8", 0, size);
      const end = text.indexOf(`
`);
      if (end !== -1 || size < buffer.length) {
        const time = reflogEntryTime(end === -1 ? text : text.slice(0, end));
        if (time !== null)
          times.push(time);
      }
    } finally {
      closeSync3(fd);
    }
  } catch {}
  return times.length === 0 ? null : Math.min(...times);
}
function untouchedCopy(worktree, mainCheckout, entry) {
  try {
    const here = lstatSync3(join13(worktree, entry));
    if (!here.isFile() || !lstatSync3(join13(mainCheckout, entry)).isFile())
      return false;
    const setup = setupTime(worktree);
    return setup !== null && here.mtimeMs <= setup + INCLUDE_COPY_SLACK_MS;
  } catch {
    return false;
  }
}
function parseIgnored(porcelain) {
  return porcelain.split("\x00").filter((entry) => entry.startsWith("!! ")).map((entry) => entry.slice(3));
}
function sameAsMain(worktree, mainCheckout, path) {
  let budget = MAX_COMPARED;
  const same = (relative) => {
    if (--budget < 0)
      return false;
    const here = join13(worktree, relative);
    const there = join13(mainCheckout, relative);
    try {
      const a = lstatSync3(here);
      const b = lstatSync3(there);
      if (a.isSymbolicLink() || b.isSymbolicLink()) {
        return a.isSymbolicLink() && b.isSymbolicLink() && readlinkSync4(here) === readlinkSync4(there);
      }
      if (a.isDirectory()) {
        return b.isDirectory() && readdirSync7(here).every((entry) => same(join13(relative, entry)));
      }
      return a.isFile() && b.isFile() && a.size === b.size && readFileSync10(here).equals(readFileSync10(there));
    } catch {
      return false;
    }
  };
  return same(path.replace(/\/$/, ""));
}
function rebuildableGlobs(config) {
  return (config?.worktrees?.rebuildable ?? []).map((pattern) => new Bun.Glob(`**/${pattern}`));
}
function safeEntry(worktree, mainCheckout, entry, patterns) {
  if (patterns.some((pattern) => pattern.match(entry)))
    return true;
  if (REBUILDABLE.some((pattern) => pattern.test(entry))) {
    if (!entry.endsWith("/cli-latest"))
      return true;
    try {
      if (lstatSync3(join13(worktree, entry)).isFile())
        return true;
    } catch {
      return false;
    }
  }
  return mainCheckout !== null && (sameAsMain(worktree, mainCheckout, entry) || untouchedCopy(worktree, mainCheckout, entry));
}
function localFiles(worktree, mainCheckout, env, patterns, timeoutMs = 30000) {
  const status = runGit(worktree, [
    "--no-optional-locks",
    "status",
    "--porcelain",
    "-z",
    "--ignored=traditional",
    "--untracked-files=normal"
  ], env, timeoutMs);
  if (!status.ok)
    return null;
  const safe = (entry) => safeEntry(worktree, mainCheckout, entry, patterns);
  const onlySafeInside = (entry) => {
    if (!entry.endsWith("/"))
      return false;
    let budget = MAX_COMPARED;
    const visit = (path) => {
      if (--budget < 0)
        return false;
      try {
        if (!lstatSync3(join13(worktree, path)).isDirectory())
          return safe(path);
        const folder = `${path.replace(/\/$/, "")}/`;
        return safe(folder) || readdirSync7(join13(worktree, path)).every((name) => visit(`${folder}${name}`));
      } catch {
        return false;
      }
    };
    return visit(entry);
  };
  return parseIgnored(status.out).filter((entry) => !safe(entry) && !onlySafeInside(entry));
}

// src/hooks/unsaved-changes.ts
import { lstatSync as lstatSync4 } from "fs";
import { join as join14 } from "path";
var NO_FILE = "000000";
var FILE_MODES = new Set(["100644", "100755"]);
function hasUnsavedChanges(folder, ref, env, options = {}) {
  return savedFingerprint(folder, ref, env, options) === null;
}
function savedFingerprint(folder, ref, env, options = {}) {
  const read = readFolder(folder, env, options);
  if (read === null)
    return null;
  const { wanted, versions, fingerprint } = read;
  if (!allAbsent(folder, ref, wanted.absent, env))
    return null;
  return allInHistory(folder, ref, versions, env) ? fingerprint : null;
}
function folderFingerprint(folder, env, options = {}) {
  return readFolder(folder, env, options)?.fingerprint ?? null;
}
function readFolder(folder, env, options) {
  const status = runGitRaw(folder, ["--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=all"], env);
  if (!status.ok)
    return null;
  const wanted = readStatus(status.out, folder, options.ownDeletions === true);
  if (wanted === null)
    return null;
  const hashed = hashFiles(folder, wanted.toHash, env);
  if (hashed === null)
    return null;
  const fingerprint = [status.out, ...hashed.map((item) => `${item.path}\x00${item.version}`)].join("\x00\x00");
  return { wanted, versions: [...wanted.versions, ...hashed], fingerprint };
}
function readStatus(out, folder, ownDeletions) {
  const wanted = { versions: [], toHash: [], absent: [] };
  const entries = out.split("\x00");
  for (let index = 0;index < entries.length; index++) {
    const entry = entries[index] ?? "";
    if (entry === "")
      continue;
    const kind = entry[0];
    if (kind === "?") {
      const path = entry.slice(2);
      if (!isPlainFile(join14(folder, path)))
        return null;
      wanted.toHash.push(path);
      continue;
    }
    if (kind !== "1" && kind !== "2")
      return null;
    const fields = entry.split(" ");
    const fixed = kind === "1" ? 8 : 9;
    if (fields.length <= fixed)
      return null;
    const [, xy = "", sub = "", , modeIndex = "", modeFolder = "", , hashIndex = ""] = fields;
    const path = fields.slice(fixed).join(" ");
    if (sub !== "N...")
      return null;
    const staged = xy[0] !== ".";
    const inFolder = xy[1] !== ".";
    if (staged && !wantVersion(wanted, path, modeIndex, hashIndex))
      return null;
    if (inFolder) {
      if (modeFolder === NO_FILE) {
        if (!ownDeletions)
          wanted.absent.push(path);
      } else if (FILE_MODES.has(modeFolder) && isPlainFile(join14(folder, path))) {
        wanted.toHash.push(path);
      } else
        return null;
    }
    if (kind === "2") {
      index++;
      const from = entries[index];
      if (from === undefined || from === "")
        return null;
      if (!isPresent(join14(folder, from)))
        wanted.absent.push(from);
    }
  }
  return wanted;
}
function wantVersion(wanted, path, mode, hash) {
  if (mode === NO_FILE) {
    wanted.absent.push(path);
    return true;
  }
  if (!FILE_MODES.has(mode))
    return false;
  wanted.versions.push({ path, version: `${mode} ${hash}` });
  return true;
}
function isPlainFile(path) {
  try {
    return lstatSync4(path).isFile();
  } catch {
    return false;
  }
}
function isPresent(path) {
  try {
    lstatSync4(path);
    return true;
  } catch {
    return false;
  }
}
function fileMode(path) {
  return (lstatSync4(path).mode & 73) !== 0 ? "100755" : "100644";
}
function hashFiles(folder, paths, env) {
  const filtered = filteredPaths(folder, paths, env);
  if (filtered === null)
    return null;
  const plain = paths.filter((path) => !filtered.has(path));
  const raw = paths.filter((path) => filtered.has(path));
  const versions = [];
  for (const [list, flags] of [
    [plain, []],
    [raw, ["--no-filters"]]
  ]) {
    const hashed = hashChunks(folder, list, flags, env);
    if (hashed === null)
      return null;
    versions.push(...hashed);
  }
  return versions;
}
function filteredPaths(folder, paths, env) {
  const filtered = new Set;
  for (const chunk of pathBatches(paths)) {
    const run = runGitRaw(folder, ["check-attr", "-z", "filter", "ident", "--", ...chunk], env);
    if (!run.ok)
      return null;
    const parts = run.out.split("\x00");
    for (let at = 0;at + 2 < parts.length; at += 3) {
      const value = parts[at + 2];
      if (value !== "unspecified" && value !== "unset")
        filtered.add(parts[at] ?? "");
    }
  }
  return filtered;
}
function hashChunks(folder, paths, flags, env) {
  const versions = [];
  for (const chunk of pathBatches(paths)) {
    const run = runGit(folder, ["hash-object", ...flags, "--", ...chunk], env);
    if (!run.ok)
      return null;
    const hashes = run.out.split(`
`);
    if (hashes.length !== chunk.length)
      return null;
    for (const [at, path] of chunk.entries()) {
      try {
        versions.push({ path, version: `${fileMode(join14(folder, path))} ${hashes[at]}` });
      } catch {
        return null;
      }
    }
  }
  return versions;
}
function allAbsent(folder, ref, paths, env) {
  for (const chunk of pathBatches(paths)) {
    const run = runGitRaw(folder, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--name-only", ref, "--", ...chunk], env);
    if (!run.ok)
      return false;
    const onRef = new Set(run.out.split("\x00"));
    if (chunk.some((path) => onRef.has(path)))
      return false;
  }
  return true;
}
function allInHistory(folder, ref, versions, env) {
  const paths = [...new Set(versions.map((item) => item.path))];
  const seen = new Set;
  for (const chunk of pathBatches(paths)) {
    const run = runGitRaw(folder, [
      "--literal-pathspecs",
      "log",
      "--format=",
      "--raw",
      "-z",
      "--no-abbrev",
      "--no-renames",
      "--root",
      "--diff-merges=first-parent",
      ref,
      "--not",
      "HEAD",
      "--",
      ...chunk
    ], env);
    if (!run.ok)
      return false;
    const tokens = run.out.split("\x00");
    for (let at = 0;at < tokens.length - 1; at++) {
      const meta = (tokens[at] ?? "").replace(/^\n+/, "");
      if (!meta.startsWith(":"))
        continue;
      const [, newMode, , newBlob] = meta.slice(1).split(" ");
      const path = tokens[at + 1] ?? "";
      seen.add(`${path}\x00${newMode} ${newBlob}`);
      at++;
    }
  }
  return versions.every((item) => seen.has(`${item.path}\x00${item.version}`));
}

// src/hooks/worktree-leftovers.ts
import { closeSync as closeSync4, existsSync as existsSync10, fstatSync, openSync as openSync4, readSync as readSync2, statSync as statSync9 } from "fs";
import { basename as basename5, join as join15, resolve as resolve6 } from "path";

// src/worktrees/in-progress.ts
import { existsSync as existsSync9, readFileSync as readFileSync11, statSync as statSync8 } from "fs";
import { resolve as resolve5 } from "path";
var BISECT = { ending: "`git bisect reset`", what: "a bisect" };
var REBASE = { ending: "`git rebase --abort`", what: "a rebase" };
var AM = { ending: "`git am --abort`", what: "a git am" };
var REBASE_OR_AM = {
  ending: "`git rebase --abort`, or `git am --abort` for a git am",
  what: "a rebase or a git am"
};
var MERGE = { ending: "`git merge --abort`", what: "a merge" };
var CHERRY_PICK = { ending: "`git cherry-pick --abort`", what: "a cherry-pick" };
var REVERT = { ending: "`git revert --abort`", what: "a revert" };
var SERIES = {
  ending: "`git cherry-pick --quit`, or `git revert --quit` for a revert series",
  what: "a cherry-pick or revert series"
};
var OPERATIONS = [
  { ...BISECT, kind: "file", namesBranch: true, path: "BISECT_START" },
  { ...REBASE, kind: "file", namesBranch: true, path: "rebase-merge/head-name" },
  { ...REBASE, kind: "file", namesBranch: true, path: "rebase-apply/head-name" },
  { ...AM, kind: "file", namesBranch: false, path: "rebase-apply/applying" },
  { ...REBASE, kind: "folder", namesBranch: false, path: "rebase-merge" },
  { ...REBASE_OR_AM, kind: "folder", namesBranch: false, path: "rebase-apply" },
  { ...MERGE, kind: "file", namesBranch: false, path: "MERGE_HEAD" },
  { ...CHERRY_PICK, kind: "file", namesBranch: false, path: "CHERRY_PICK_HEAD" },
  { ...REVERT, kind: "file", namesBranch: false, path: "REVERT_HEAD" },
  { ...SERIES, kind: "folder", namesBranch: false, path: "sequencer" }
];
function readInProgress(worktree, env, timeoutMs) {
  if (!existsSync9(worktree))
    return { running: [], state: "read" };
  const located = runGit(worktree, ["rev-parse", ...OPERATIONS.flatMap((operation) => ["--git-path", operation.path])], env, timeoutMs);
  if (!located.ok)
    return { state: "unreadable", why: located.err };
  const paths = located.out.split(/\r?\n/);
  if (paths.length !== OPERATIONS.length) {
    return {
      state: "unreadable",
      why: `git named ${String(paths.length)} paths, not ${String(OPERATIONS.length)}`
    };
  }
  const running = [];
  for (const [index, operation] of OPERATIONS.entries()) {
    const marker = resolve5(worktree, paths[index] ?? "");
    let text = "";
    try {
      if (operation.kind === "folder")
        statSync8(marker);
      else
        text = readFileSync11(marker, "utf8");
    } catch (error) {
      const code = error.code;
      if (code === "ENOENT" || code === "ENOTDIR")
        continue;
      const why = error instanceof Error ? error.message : String(error);
      return { state: "unreadable", why: `${marker} cannot be read (${why})` };
    }
    running.push({
      branch: operation.namesBranch ? text.trim() : null,
      ending: operation.ending,
      what: operation.what
    });
  }
  return { running, state: "read" };
}
function inProgressWhy(worktree, env, timeoutMs) {
  const read = readInProgress(worktree, env, timeoutMs);
  if (read.state === "unreadable") {
    return `git could not say whether a bisect, rebase, git am, merge, cherry-pick or revert is in progress in it (${read.why}), so it is kept`;
  }
  const first = read.running[0];
  return first === undefined ? null : `${first.what} is in progress (end it in that worktree with ${first.ending})`;
}
function branchInProgressWhy(worktree, branch, env) {
  const read = readInProgress(worktree, env);
  if (read.state === "unreadable") {
    return `${read.why} in ${worktree}, so it is not proved that nothing there bisects or rebases it`;
  }
  const returnsToIt = read.running.some((one) => one.branch === branch || one.branch === `refs/heads/${branch}`);
  return returnsToIt ? `a worktree is bisecting or rebasing it, at ${worktree}` : null;
}

// src/hooks/checked-config.ts
var CHECKED_FILE_MAX_BYTES = 256 * 1024;

// src/hooks/worktree-leftovers.ts
var REFLOG_TAIL_BYTES = 8 * 1024;
function lastReflogTime(file, now) {
  try {
    const fd = openSync4(file, "r");
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - REFLOG_TAIL_BYTES);
      const buffer = Buffer.alloc(Math.min(size, REFLOG_TAIL_BYTES));
      const length = readSync2(fd, buffer, 0, buffer.length, start);
      const tail = buffer.toString("utf8", 0, length);
      const end = tail.lastIndexOf(`
`);
      if (end < 0)
        return null;
      const previous = tail.lastIndexOf(`
`, end - 1);
      if (start > 0 && previous < 0)
        return null;
      const time = reflogEntryTime(tail.slice(previous + 1, end));
      return time !== null && time <= now ? time : null;
    } finally {
      closeSync4(fd);
    }
  } catch {
    return null;
  }
}
function idleMinutesOrNull(worktree, now) {
  const admin = worktreeAdminDir(worktree);
  if (admin === null)
    return null;
  let last = lastReflogTime(join15(admin, "logs", "HEAD"), now) ?? 0;
  for (const file of ["index", "HEAD"]) {
    try {
      last = Math.max(last, statSync9(join15(admin, file)).mtimeMs);
    } catch {}
  }
  return last === 0 ? null : (now - last) / 60000;
}

// src/jobs/windows.ts
function processIsGone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

// src/project/generated.ts
var MARKED_VALUES = new Set(["set", "true"]);

// src/workflow/review-cover.ts
function parseGitVersion(out) {
  const match = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(out);
  return match === null ? null : `${match[1]}.${match[2]}.${match[3] ?? "0"}`;
}

// src/worktrees/agent-lock.ts
import { readdirSync as readdirSync8, readFileSync as readFileSync12, realpathSync as realpathSync6, statSync as statSync10, utimesSync } from "fs";
import { join as join16 } from "path";
function parseClaudeLock(reason) {
  const match = /^claude (agent|session) (.{1,255}) \(pid (\d{1,10})(?: start (.{1,255}))?\)$/.exec(reason);
  if (match === null)
    return null;
  const pid = Number(match[3]);
  if (!Number.isSafeInteger(pid) || pid <= 0)
    return null;
  const kind = match[1];
  const name = match[2];
  if (kind !== "agent" && kind !== "session" || name === undefined)
    return null;
  return { kind, name, pid, start: match[4] ?? null };
}
var procParentOf = (pid) => {
  const stat = readProcStat(pid);
  return stat === null ? null : parentPidFromStat(stat);
};
function callerParentOf(claudeConfigDir, platform = process.platform, ancestors = processAncestors) {
  if (platform !== "win32")
    return procParentOf;
  let chain;
  return (pid) => {
    if (chain === undefined) {
      const up = [process.pid, ...ancestors(process.pid, platform, undefined, { claudeConfigDir })];
      chain = new Map(up.slice(1).map((parent, at) => [up[at] ?? 0, parent]));
    }
    return chain.get(pid) ?? null;
  };
}
function lockFile(worktree) {
  const admin = worktreeAdminDir(worktree);
  return admin === null ? null : join16(admin, "locked");
}
function lockWrittenAt(worktree) {
  const file = lockFile(worktree);
  if (file === null)
    return null;
  try {
    return statSync10(file).mtimeMs;
  } catch {
    return null;
  }
}
function setLockWrittenAt(worktree, writtenAt) {
  const file = lockFile(worktree);
  if (file === null)
    return false;
  try {
    utimesSync(file, writtenAt / 1000, writtenAt / 1000);
    return true;
  } catch {
    return false;
  }
}
function writtenElsewhere(lock, platform) {
  if (platform !== "win32" || lock.start === null)
    return false;
  const written = filetimeMs(lock.start);
  return written === null || written < 0;
}
var CLOCK_SLACK_MS = 2000;
function lockerIs(lock, startTime, writtenAt, platform) {
  if (writtenElsewhere(lock, platform))
    return null;
  const prefix = platform === "win32" ? WINDOWS_START_PREFIX : PROC_START_PREFIX;
  if (lock.start !== null && /^\d+$/.test(lock.start)) {
    const actual = startTime(lock.pid, `${prefix}${lock.start}`);
    return actual === null ? null : actual === `${prefix}${lock.start}`;
  }
  if (platform !== "win32" || lock.start !== null)
    return null;
  const actual = startTime(lock.pid, prefix);
  const written = writtenAt();
  if (actual === null || !actual.startsWith(prefix) || written === null)
    return null;
  const started = filetimeMs(actual.slice(prefix.length));
  return started === null ? null : started <= written + CLOCK_SLACK_MS;
}
function ownsClaudeLock(lock, callerPid, parent, startTime, writtenAt = () => null, platform = process.platform) {
  if (![callerPid, ...ancestorsBy(callerPid, parent)].includes(lock.pid))
    return false;
  return lockerIs(lock, startTime, writtenAt, platform) === true;
}
function agentFinished(agentId, worktreePath, claudeConfigDir) {
  if (claudeConfigDir === undefined || !/^[A-Za-z0-9_-]+$/.test(agentId))
    return false;
  try {
    const target = realpathSync6(worktreePath);
    const projects = join16(claudeConfigDir, "projects");
    let found = false;
    for (const project of readdirSync8(projects, { withFileTypes: true })) {
      if (!project.isDirectory())
        continue;
      const folder = join16(projects, project.name);
      for (const session of readdirSync8(folder, { withFileTypes: true })) {
        if (!session.isDirectory())
          continue;
        const file = join16(folder, session.name, "subagents", `agent-${agentId}.meta.json`);
        let text;
        try {
          text = readFileSync12(file, "utf8");
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ENOENT")
            continue;
          return false;
        }
        const parsed = JSON.parse(text);
        if (parsed === null || typeof parsed !== "object" || !("finished" in parsed) || parsed.finished !== true || !("worktreePath" in parsed) || typeof parsed.worktreePath !== "string" || !samePath(realpathSync6(parsed.worktreePath), target))
          return false;
        found = true;
      }
    }
    return found;
  } catch {
    return false;
  }
}

// src/worktrees/verdict.ts
var MIN_MERGE_TREE_GIT = "2.38.0";
var IDLE_MINUTES = 60;
function verdict(facts, contents, idleLimit = IDLE_MINUTES) {
  if (facts.locked) {
    return { finished: false, held: false, why: "locked with `git worktree lock`" };
  }
  if (facts.sessionName !== null) {
    return {
      finished: false,
      held: true,
      why: `Claude session "${facts.sessionName}" works in it`
    };
  }
  if (facts.programs !== "unknown" && facts.programs.length > 0) {
    return { finished: false, held: true, why: programsWhy(facts.programs) };
  }
  if (facts.containers !== "unknown" && facts.containers.length > 0) {
    return { finished: false, held: true, why: containersWhy(facts.containers) };
  }
  if (facts.innerWorktree !== null) {
    return {
      finished: false,
      held: false,
      why: `another worktree lives inside it: ${facts.innerWorktree}`
    };
  }
  if (facts.aheadOfBase > 0 && facts.mergedBy === null && !facts.heldByBranch && !facts.parked) {
    const commits = facts.aheadOfBase === 1 ? "1 commit" : `${String(facts.aheadOfBase)} commits`;
    const tooOld = facts.gitTooOld === null ? "" : ` (git ${facts.gitTooOld} is too old to replay it onto ${facts.base}: git ${MIN_MERGE_TREE_GIT} or newer is needed)`;
    return { finished: false, held: false, why: `${commits} not on ${facts.base}${tooOld}` };
  }
  if (facts.inProgress !== null) {
    return { finished: false, held: false, why: facts.inProgress };
  }
  if (facts.idleMinutes < idleLimit && !facts.parked) {
    return {
      finished: false,
      held: true,
      why: `git used it ${String(Math.floor(facts.idleMinutes))} min ago`
    };
  }
  if (facts.programs === "unknown") {
    return {
      finished: false,
      held: true,
      why: "the running programs could not be listed, so it is unknown whether one runs from its files"
    };
  }
  if (facts.containers === "unknown") {
    return {
      finished: false,
      held: true,
      why: "Docker did not answer, so it is unknown whether a container uses its files \u2014 start Docker and run again"
    };
  }
  const found = contents();
  if (found.uncommitted)
    return { finished: false, held: false, why: "uncommitted changes" };
  if (found.localFiles.length > 0) {
    const shown = found.localFiles.slice(0, 3).join(", ");
    const more = found.localFiles.length > 3 ? ` and ${String(found.localFiles.length - 3)} more` : "";
    return {
      finished: false,
      held: false,
      why: `local files git does not keep: ${shown}${more}`
    };
  }
  const heldBy = facts.mergedBy === null && facts.aheadOfBase > 0 ? facts.heldByBranch : null;
  return heldBy ? { finished: true, note: mergedNote(facts), heldBy } : { finished: true, note: mergedNote(facts) };
}
function mergedNote(facts) {
  if (facts.mergedBy === null)
    return facts.heldByBranch ? `its work is held by ${facts.heldByBranch}` : null;
  if (facts.mergedBy === "cherry")
    return `every commit is on ${facts.base} under another sha`;
  if (facts.mergedBy === "replay")
    return `merging it into ${facts.base} changes nothing`;
  return "its pull request is merged";
}
function containersWhy(names) {
  const shown = names.slice(0, 3).map((name) => `"${name}"`).join(", ");
  if (names.length === 1)
    return `Docker container ${shown} uses its files`;
  const more = names.length > 3 ? ` and ${String(names.length - 3)} more` : "";
  return `Docker containers ${shown}${more} use its files`;
}
function programsWhy(names) {
  const shown = names.slice(0, 3).join(", ");
  const more = names.length > 3 ? ` and ${String(names.length - 3)} more` : "";
  return names.length === 1 ? `a program runs from its files: ${shown}` : `programs run from its files: ${shown}${more}`;
}

// src/worktrees/scan.ts
var PARKED_END = /(?:-removing-\d{13})+$/;
function parkedOriginal(path) {
  const found = PARKED_END.exec(path);
  return found === null || found.index === 0 ? null : path.slice(0, found.index);
}
function isParkedWorktree(path) {
  return parkedOriginal(path) !== null;
}
function forgottenLine(path) {
  return `forgot ${path} (its folder was already gone). A worktree on a disk that is not connected reads ` + `the same way: lock one there (\`git worktree lock "${path}"\`) and prune leaves it alone.`;
}
function fetchBase(repo, base, env, timeoutMs = 30000) {
  return runGit(repo, ["-c", "credential.interactive=never", "fetch", "origin", base, "--quiet"], env, timeoutMs).ok;
}
function innerWorktreeOf(worktree, all) {
  const listed = all.find((other) => isInside(other.path, worktree) && !isInside(worktree, other.path));
  if (listed !== undefined)
    return listed.path;
  const claudeOwn = worktreesFolder(worktree);
  let entries;
  try {
    entries = readdirSync9(claudeOwn);
  } catch {
    return null;
  }
  for (const entry of entries) {
    const folder = join17(claudeOwn, entry);
    try {
      if (statSync11(folder).isDirectory() && readdirSync9(folder).length > 0)
        return folder;
    } catch {}
  }
  return null;
}
function projectRebuildable(mainCheckout) {
  try {
    return rebuildableGlobs(loadCcSmartDevKitConfig(join17(mainCheckout, CONFIG_PATH)));
  } catch {
    return [];
  }
}
function contentsOf(worktree, mainCheckout, ref, env, parked = false) {
  const changed = hasUnsavedChanges(worktree, ref, env, { ownDeletions: parked });
  if (changed)
    return { localFiles: [], uncommitted: true };
  const ignored = localFiles(worktree, mainCheckout, env, projectRebuildable(mainCheckout));
  if (ignored === null) {
    return { localFiles: ["(git could not list the ignored files)"], uncommitted: false };
  }
  return { localFiles: ignored, uncommitted: false };
}
function recordedKeepWhy(branch, recorded) {
  if (!recorded.ok) {
    return `the task store cannot be read (${recorded.why}), so nothing proves no task records it`;
  }
  const number = recorded.byBranch.get(branch);
  return number === undefined ? null : `task #${String(number)} still records it`;
}
function cherryOnBase(repo, baseRef, head, env) {
  const run = runGit(repo, ["cherry", baseRef, head], env);
  if (!run.ok)
    return false;
  const lines = run.out.split(`
`).filter((line) => line.trim() !== "");
  return lines.length > 0 && lines.every((line) => line.startsWith("-"));
}
var GH_PR_LIMIT = "30";
function pullRequestState(repo, branch, head, env) {
  const run = runGhSync([
    "pr",
    "list",
    "--head",
    branch,
    "--state",
    "all",
    "--json",
    "state,headRefOid",
    "--limit",
    GH_PR_LIMIT
  ], { env, folder: repo, timeoutMs: GH_TIMEOUT_MS });
  if (run.kind !== "ok")
    return "unknown";
  let parsed;
  try {
    parsed = JSON.parse(run.out || "null");
  } catch {
    return "unknown";
  }
  if (!Array.isArray(parsed))
    return "unknown";
  const rows = parsed.filter((row) => row !== null && typeof row === "object");
  const at = (state) => rows.some((row) => row.state === state && row.headRefOid === head);
  if (at("MERGED"))
    return "merged";
  if (rows.some((row) => row.state === "OPEN"))
    return "open";
  return at("CLOSED") ? "closed" : "none";
}
function pullRequestMerged(repo, branch, head, env) {
  return pullRequestState(repo, branch, head, env) === "merged";
}
function objectFolder(repo, env) {
  const common = runGit(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"], env);
  if (!common.ok || common.out === "")
    return null;
  const dir = mkdtempSync(join17(tmpdir(), `${COMMAND}-worktrees-`));
  const objects = join17(common.out, "objects");
  return {
    dir,
    own: {
      GIT_OBJECT_DIRECTORY: dir,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: `"${objects.replaceAll("\\", "\\\\").replaceAll('"', "\\\"")}"`
    }
  };
}
function replayOntoBase(repo, baseRef, head, env) {
  const base = runGit(repo, ["rev-parse", "--verify", "--quiet", `${baseRef}^{tree}`], env);
  if (!base.ok || !COMMIT_SHA.test(base.out))
    return "unknown";
  const objects = objectFolder(repo, env);
  if (objects === null)
    return "unknown";
  try {
    const merged = runGit(repo, ["merge-tree", "--write-tree", "--no-messages", baseRef, head], env, GUARD_GIT_TIMEOUT_MS, objects.own);
    if (!merged.ok)
      return "unknown";
    const tree = merged.out.split(`
`)[0] ?? "";
    if (!COMMIT_SHA.test(tree))
      return "unknown";
    return tree === base.out ? "nothing" : "changes";
  } finally {
    rmSync4(objects.dir, { recursive: true, force: true });
  }
}
function replayerFor(repo, env) {
  const asked = runGit(repo, ["--version"], env);
  const version = asked.ok ? parseGitVersion(asked.out) : null;
  const tooOld = version !== null && Bun.semver.order(version, MIN_MERGE_TREE_GIT) < 0 ? version : null;
  return {
    tooOld,
    replay: (baseRef, head) => tooOld === null ? replayOntoBase(repo, baseRef, head, env) : "unknown"
  };
}
function holdsSubmodule(worktree, env) {
  const status = runGit(worktree, ["submodule", "status"], env);
  return status.ok && status.out.trim() !== "";
}
function workOnBase(repo, baseRef, head, branch, env, replayer) {
  const replay = replayer.replay(baseRef, head);
  if (replay === "nothing")
    return "replay";
  if (replay === "changes")
    return null;
  if (cherryOnBase(repo, baseRef, head, env))
    return "cherry";
  if (branch !== null && pullRequestMerged(repo, branch, head, env))
    return "pull request";
  return null;
}
function workOnRef(repo, ref, head, env, replayer = replayerFor(repo, env)) {
  const ancestor = runGit(repo, ["merge-base", "--is-ancestor", head, ref], env);
  if (ancestor.ok)
    return "ancestor";
  if (ancestor.code !== 1)
    return "unknown";
  const replay = replayer.replay(ref, head);
  if (replay === "nothing")
    return "replay";
  return replay === "changes" ? "missing" : "unknown";
}
var INITIAL_PID_NAMESPACE = `pid:[${4026531836}]`;
function staleClaudeLock(listed, look) {
  const lock = parseClaudeLock(listed.lockReason ?? "");
  if (!listed.locked || lock === null || !lockPlatform(look))
    return false;
  return lockerGone(listed, look) && (lock.kind === "session" || finishedAgent(lock.name, listed.path, look));
}
function lockerGone(listed, look) {
  const lock = parseClaudeLock(listed.lockReason ?? "");
  if (lock === null || !lockPlatform(look) || writtenElsewhere(lock, look.platform))
    return false;
  const numeric = lock.start !== null && /^\d+$/.test(lock.start);
  if (look.platform !== "win32" && lock.kind === "session" && !numeric)
    return false;
  if (look.processIsGone(lock.pid))
    return true;
  const writtenAt = () => lockWrittenAt(listed.path);
  return lockerIs(lock, look.processStartTime, writtenAt, look.platform) === false;
}
function lockPlatform(look) {
  return look.platform === "win32" || look.platform === "linux" && look.pidNamespace === INITIAL_PID_NAMESPACE;
}
function ownsLock(listed, look) {
  const lock = parseClaudeLock(listed.lockReason ?? "");
  return lock !== null && ownsClaudeLock(lock, process.pid, look.parentOf, look.processStartTime, () => lockWrittenAt(listed.path), look.platform);
}
function finishedAgent(name, path, look) {
  return /^agent-[A-Za-z0-9_-]+$/.test(name) && look.agentFinished(name.slice(6), path);
}
function releasableClaudeLock(listed, look) {
  if (staleClaudeLock(listed, look))
    return true;
  if (!look.ownerMode || !lockPlatform(look))
    return false;
  const lock = parseClaudeLock(listed.lockReason ?? "");
  return lock !== null && ownsLock(listed, look) && (lock.kind === "session" || finishedAgent(lock.name, listed.path, look));
}
function ownerSession(listed, look) {
  if (!look.ownerMode || !lockPlatform(look) || look.programs === "unknown")
    return;
  const lock = parseClaudeLock(listed.lockReason ?? "");
  if (lock !== null && ownsLock(listed, look))
    return { claudePid: lock.pid };
  for (const pid of ancestorsBy(process.pid, look.parentOf)) {
    const program = look.programs.find((one) => one.pid === pid);
    if (program !== undefined && isClaude(program))
      return { claudePid: pid };
  }
  return;
}
function holdingBranch(repo, listed, all, env) {
  const containing = runGit(repo, ["for-each-ref", "--contains", listed.head, "--format=%(refname)", "refs/heads/"], env);
  if (!containing.ok)
    return null;
  const prefix = "refs/heads/";
  const holders = new Set(containing.out.split(`
`).filter((ref) => ref.startsWith(prefix)).map((ref) => ref.slice(prefix.length)));
  for (const other of all) {
    if (other.branch !== null && other.branch !== listed.branch && holders.has(other.branch) && !other.prunable && !samePath(other.path, listed.path) && existsSync11(other.path)) {
      return other.branch;
    }
  }
  return null;
}
function provedFinishedBuilder(listed, look) {
  const lock = parseClaudeLock(listed.lockReason ?? "");
  if (lock !== null)
    return lock.kind === "agent";
  if (listed.locked)
    return false;
  return finishedAgent(basename6(listed.path), listed.path, look);
}
function judgeOne(repo, listed, all, look, idle) {
  const ahead = runGit(repo, ["rev-list", "--count", `${look.ref}..${listed.head}`], look.env);
  if (!ahead.ok) {
    return {
      finished: false,
      held: false,
      why: `git could not compare it with ${look.label}`
    };
  }
  const aheadOfBase = Number(ahead.out);
  const owner = ownerSession(listed, look);
  const session = look.sessions.find((one) => one.pid !== owner?.claudePid && isInside(realPath(one.cwd), realPath(listed.path)));
  const parked = isParkedWorktree(listed.path) && listed.branch !== null;
  const mountWhy = () => mountKeptWhy(listed.path, look.mounts);
  if (parked) {
    const why = mountWhy();
    if (why !== null)
      return { finished: false, held: false, why };
  }
  const mergedBy = aheadOfBase > 0 ? workOnBase(repo, look.ref, listed.head, listed.branch, look.env, look.replayer) : null;
  const facts = {
    aheadOfBase,
    heldByBranch: aheadOfBase > 0 && mergedBy === null && provedFinishedBuilder(listed, look) ? holdingBranch(repo, listed, all, look.env) : null,
    base: look.label,
    containers: look.containers === "unknown" ? "unknown" : containersUsing(listed.path, look.containers),
    gitTooOld: look.replayer.tooOld,
    idleMinutes: idle ?? 0,
    inProgress: inProgressWhy(listed.path, look.env),
    innerWorktree: innerWorktreeOf(listed.path, all),
    locked: listed.locked && !releasableClaudeLock(listed, look),
    mergedBy,
    parked,
    programs: look.programs === "unknown" ? "unknown" : programsInside(look.programs, listed.path, undefined, undefined, owner),
    sessionName: session?.name ?? null
  };
  const judged = verdict(facts, () => contentsOf(listed.path, repo, look.ref, look.env, isParkedWorktree(listed.path)), look.idleLimit);
  if (judged.finished && !parked && look.platform === "win32") {
    const why = mountWhy();
    if (why !== null)
      return { finished: false, held: false, why };
  }
  return judged;
}
function machineFactsOf(options) {
  const platform = options.facts?.platform ?? process.platform;
  return {
    containers: options.facts?.containers ?? dockerMounts(),
    mounts: options.facts?.mounts ?? mountPoints(platform),
    programs: options.facts?.programs ?? runningPrograms(),
    sessions: options.facts?.sessions ?? liveSessions(options.claudeConfigDir),
    processStartTime: options.facts?.processStartTime ?? processStartTime,
    processIsGone: options.facts?.processIsGone ?? processIsGone,
    platform,
    pidNamespace: options.facts?.pidNamespace === undefined ? ownPidNamespace() : options.facts.pidNamespace
  };
}
function baseRefOf(options) {
  return {
    label: options.against?.label ?? options.base,
    ref: options.against?.ref ?? `refs/remotes/origin/${options.base}`
  };
}
function comparedWith(options) {
  return options.against?.label ?? `origin/${options.base}`;
}
function seeingLongPaths(options) {
  return { ...options, env: longPathsEnv(options.env, options.facts?.platform) };
}
function lookAt(repo, options) {
  return {
    ...machineFactsOf(options),
    parentOf: options.facts?.parentOf ?? callerParentOf(options.claudeConfigDir, options.facts?.platform),
    agentFinished: options.facts?.agentFinished ?? ((agentId, worktreePath) => agentFinished(agentId, worktreePath, options.claudeConfigDir)),
    ownerMode: options.ownerMode === true,
    env: options.env,
    idleLimit: options.idleLimit,
    ...baseRefOf(options),
    now: options.now ?? Date.now(),
    replayer: replayerFor(repo, options.env)
  };
}
function lockLine(listed, look, onBase = false) {
  const reason = listed.lockReason;
  if (reason === undefined)
    return "locked with `git worktree lock` (locker cannot be proved gone)";
  const lock = parseClaudeLock(reason);
  if (lock === null)
    return `locked: ${reason} (locker cannot be proved gone)`;
  if (writtenElsewhere(lock, look.platform))
    return `locked: ${reason} (written by another system, such as WSL or a container: its locker cannot be judged here)`;
  if (lock.kind === "agent") {
    const gone = lockerGone(listed, look);
    if (gone)
      return `the session that locked it has ended, but builder ${lock.name} could not be proved finished; check its work, then \`git worktree unlock "${listed.path}"\` and \`${COMMAND} worktrees --remove "${listed.path}"\``;
    if (look.platform !== "win32" && (lock.start === null || !/^\d+$/.test(lock.start)))
      return `locked by live or unprovable Claude session's builder ${lock.name}; its lock has no start time, so no one can prove they own it \u2014 it goes when that session ends and the builder is proved finished`;
    return `locked by live or unprovable Claude session's builder ${lock.name}; its lead removes it after the merge, or it goes when that session ends and it is proved finished`;
  }
  return `locked by live or unprovable Claude session ${lock.name}${onBase ? "; its work is on the base \u2014 that session leaves it with ExitWorktree (keep) and runs `worktrees --remove`, or it goes when that session ends" : "; its locker is not proved gone"}`;
}
function scanWorktrees(repo, given) {
  const options = seeingLongPaths(given);
  const { env } = options;
  const { label: againstLabel, ref: againstRef } = baseRefOf(options);
  if (!runGit(repo, ["rev-parse", "--verify", "--quiet", againstRef], env).ok) {
    throw new Error(options.against === undefined ? `origin/${options.base} is not known here \u2014 run \`git fetch origin ${options.base}\` first` : `${againstLabel} is not known here`);
  }
  const look = lookAt(repo, options);
  const all = listWorktrees(repo, env);
  const [main, ...others] = all;
  const scanned = main === undefined ? [] : [{ idleMinutes: null, listed: main, state: "main" }];
  for (const listed of others) {
    if (listed.locked && (!existsSync11(listed.path) || !releasableClaudeLock(listed, look))) {
      const onBase = (listed.lockReason ?? "").startsWith("claude session ") && ["ancestor", "replay"].includes(workOnRef(repo, look.ref, listed.head, env, look.replayer));
      scanned.push({
        idleMinutes: idleMinutesOrNull(listed.path, look.now),
        listed,
        state: { finished: false, held: false, why: lockLine(listed, look, onBase) }
      });
      continue;
    }
    if (listed.prunable || !existsSync11(listed.path)) {
      scanned.push({ idleMinutes: null, listed, state: "gone" });
      continue;
    }
    const idle = idleMinutesOrNull(listed.path, look.now);
    scanned.push({ idleMinutes: idle, listed, state: judgeOne(repo, listed, all, look, idle) });
  }
  return scanned;
}
var REMOVAL_TIMEOUT_MS = 10 * 60000;
function ownLinks(folder, env) {
  let tracked = null;
  return (path) => {
    if (isAbsolute(readlinkSync5(path)))
      return false;
    if (tracked === null) {
      const listed = runGitRaw(folder, ["ls-files", "-z", "--stage"], env);
      tracked = new Set(listed.ok ? listed.out.split("\x00").filter((line) => line.startsWith("120000 ")).map((line) => line.slice(line.indexOf("\t") + 1)) : []);
    }
    return tracked.has(withSlashes(relative(folder, path)));
  };
}
function removeWorktree(repo, listed, given) {
  const options = seeingLongPaths(given);
  let all;
  try {
    all = listWorktrees(repo, options.env);
  } catch {
    return { said: [`kept ${listed.path}: git could not list the worktrees`], status: "kept" };
  }
  const current = all.find((one) => samePath(one.path, listed.path));
  if (current === undefined || !existsSync11(current.path)) {
    return {
      said: [`kept ${listed.path}: its folder is gone \u2014 \`${COMMAND} worktrees\` forgets it`],
      status: "kept"
    };
  }
  const look = lookAt(repo, options);
  if (current.locked && !releasableClaudeLock(current, look)) {
    return { said: [`kept ${current.path}: ${lockLine(current, look)}`], status: "kept" };
  }
  const fresh = judgeOne(repo, current, all, look, idleMinutesOrNull(current.path, look.now));
  if (!fresh.finished) {
    return {
      said: [`kept ${listed.path}: ${fresh.why}`],
      status: fresh.held ? "held" : "kept"
    };
  }
  let released = false;
  let writtenAt = null;
  const keptAfterUnlock = (removal, path = current.path) => {
    if (!released)
      return removal;
    const relocked = runGit(repo, ["worktree", "lock", "--reason", current.lockReason ?? "", path], options.env);
    removal.said.push(relocked.ok ? `locked ${path} again, with the same reason` : `note: ${path} could not be locked again (${relocked.err}); its removal is not finished`);
    if (relocked.ok && writtenAt !== null && !setLockWrittenAt(path, writtenAt)) {
      removal.said.push(`note: the lock of ${path} has a new time, so it may read as live for longer`);
    }
    return removal;
  };
  if (current.locked) {
    let check;
    try {
      check = listWorktrees(repo, options.env).find((one) => samePath(one.path, current.path));
    } catch {
      return {
        said: [`kept ${listed.path}: git could not revalidate its stale lock`],
        status: "kept"
      };
    }
    if (check === undefined || check.head !== current.head || check.branch !== current.branch || check.lockReason !== current.lockReason || !releasableClaudeLock(check, look)) {
      return { said: [`kept ${listed.path}: lock state changed during removal`], status: "kept" };
    }
    writtenAt = lockWrittenAt(current.path);
    const unlocked = runGit(repo, ["worktree", "unlock", current.path], options.env);
    if (!unlocked.ok) {
      return {
        said: [`kept ${current.path}: stale lock could not be unlocked (${unlocked.err})`],
        status: "kept"
      };
    }
    released = true;
  }
  const alreadyParked = isParkedWorktree(listed.path);
  const parked = alreadyParked ? listed.path : `${listed.path}-removing-${String(Date.now())}`;
  if (!alreadyParked) {
    const moved = runGit(repo, ["worktree", "move", listed.path, parked], options.env);
    if (!moved.ok) {
      if (holdsSubmodule(listed.path, options.env)) {
        return keptAfterUnlock({
          said: [
            `kept ${listed.path}: it holds a git submodule, and git cannot move or remove such a ` + `worktree. Commit and push the work in it, delete the folder by hand, and run ` + `\`${COMMAND} worktrees\` again: a worktree whose folder is gone is forgotten.`
          ],
          status: "kept"
        });
      }
      const naming = look.platform === "win32" ? options.facts?.commandLines ?? commandLinePrograms() : "unknown";
      const holders = naming === "unknown" ? [] : programsInside(naming, listed.path);
      const named = holders.length === 0 ? "" : `; these name it: ${holders.join(", ")}`;
      return keptAfterUnlock({
        said: [
          `kept ${listed.path}: a program may still work in it \u2014 a terminal, a background command, ` + `or an MCP server restarted while a session was in it${named} (${moved.err})`
        ],
        status: "held"
      });
    }
  }
  if (look.platform === "win32") {
    const stays = takeOutLinks(parked, {
      stays: ownLinks(parked, options.env),
      unlink: options.facts?.unlink
    });
    if (stays !== null) {
      const where = alreadyParked ? `kept ${parked}` : `moved ${listed.path} to ${parked}, then kept it`;
      return keptAfterUnlock({ said: [`${where}: ${stays}`], status: "failed" }, parked);
    }
  }
  const own = { ownDeletions: alreadyParked };
  const proof = savedFingerprint(parked, look.ref, options.env, own);
  const proved = proof !== null && folderFingerprint(parked, options.env, own) === proof;
  const removed = runGit(repo, proved ? ["worktree", "remove", "--force", parked] : ["worktree", "remove", parked], options.env, REMOVAL_TIMEOUT_MS);
  if (!removed.ok) {
    return keptAfterUnlock({
      said: [
        alreadyParked ? `could not remove ${parked}: ${removed.err}` : `moved ${listed.path} to ${parked}, then could not remove it: ${removed.err}`
      ],
      status: "failed"
    }, parked);
  }
  const said = [
    current.locked ? `unlocked stale Claude lock and removed ${listed.path}` : `removed ${listed.path}`
  ];
  if (look.platform === "win32" && existsSync11(parked) && !removeLinksAndEmptyFolders(parked)) {
    said.push(`${parked} stays: something in it is neither a link nor an empty folder`);
  }
  if (listed.branch !== null) {
    const outcome = tryDeleteBranch(repo, look.ref, comparedWith(options), listed.branch, options.env, options.recorded);
    said.push(outcome.kind === "not-on-ref" && fresh.heldBy !== undefined ? `kept branch ${listed.branch}: its work is held by ${fresh.heldBy}, not yet on ${refName(fresh.heldBy, look.label, options.against !== undefined)}` : branchOutcomeLine(listed.branch, comparedWith(options), outcome));
  }
  return { said, status: "removed" };
}
function deleteBranchOnRef(repo, ref, label, branch, env, recorded) {
  return branchOutcomeLine(branch, label, tryDeleteBranch(repo, ref, label, branch, env, recorded));
}
function branchOutcomeLine(branch, label, outcome) {
  if (outcome.kind === "deleted") {
    return `deleted branch ${branch}${outcome.note === undefined ? "" : ` (${outcome.note})`}`;
  }
  if (outcome.kind === "not-on-ref") {
    return `kept branch ${branch}: it has commits that are not on ${label}`;
  }
  return `kept branch ${branch}: ${outcome.text}`;
}
function refName(holder, label, customRef) {
  return !customRef && holder === label ? `origin/${label}` : label;
}
function judgeBranchOnRef(repo, ref, label, branch, env) {
  const head = runGit(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], env);
  const sha = head.ok ? head.out.trim() : "";
  if (!COMMIT_SHA.test(sha)) {
    return { kind: "git-error", text: head.err || `git could not read the branch ${branch}` };
  }
  const ahead = runGit(repo, ["rev-list", "--count", `${ref}..${sha}`], env);
  if (!ahead.ok) {
    return { kind: "git-error", text: ahead.err || `git could not compare it with ${label}` };
  }
  if (ahead.out === "0")
    return { kind: "on-ref", sha };
  return workOnBase(repo, ref, sha, branch, env, replayerFor(repo, env)) !== null ? { kind: "on-ref", sha } : { kind: "not-on-ref" };
}
function usedByWorktree(repo, branch, env) {
  let worktrees;
  try {
    worktrees = listWorktrees(repo, env);
  } catch (error) {
    const why = messageOf(error);
    return `${why}, so it is not proved that no worktree uses it`;
  }
  const checkedOut = worktrees.find((worktree) => worktree.branch === branch);
  if (checkedOut !== undefined)
    return `a worktree has it checked out, at ${checkedOut.path}`;
  for (const worktree of worktrees) {
    const walking = branchInProgressWhy(worktree.path, branch, env);
    if (walking !== null)
      return walking;
  }
  return null;
}
function forgetBranchConfig(repo, branch, env) {
  const removed = runGit(repo, ["config", "--remove-section", `branch.${branch}`], env, undefined, {
    LC_ALL: "C"
  });
  if (removed.ok)
    return null;
  if (removed.code === 128 && /no such section/i.test(removed.err))
    return null;
  return removed.err === "" ? `git config exited ${String(removed.code)}` : removed.err;
}
function deleteJudgedBranch(repo, branch, sha, env, recorded) {
  const keep = recordedKeepWhy(branch, recorded);
  if (keep !== null)
    return { kind: "recorded", text: keep };
  const usedBy = usedByWorktree(repo, branch, env);
  if (usedBy !== null)
    return { kind: "git-error", text: usedBy };
  const deleted = runGit(repo, ["update-ref", "-d", `refs/heads/${branch}`, sha], env);
  if (deleted.ok) {
    const stays = forgetBranchConfig(repo, branch, env);
    return stays === null ? { kind: "deleted" } : { kind: "deleted", note: `its [branch] config section stays: ${stays}` };
  }
  const now = runGit(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], env);
  return {
    kind: "git-error",
    text: now.ok && now.out.trim() !== sha ? "it moved after it was judged, so it stays" : deleted.err
  };
}
function tryDeleteBranch(repo, ref, label, branch, env, recorded) {
  const keep = recordedKeepWhy(branch, recorded);
  if (keep !== null)
    return { kind: "recorded", text: keep };
  const judged = judgeBranchOnRef(repo, ref, label, branch, env);
  return judged.kind === "on-ref" ? deleteJudgedBranch(repo, branch, judged.sha, env, recorded) : judged;
}
function deleteMergedBranch(repo, base, branch, env, recorded) {
  return deleteBranchOnRef(repo, baseRefOf({ base }).ref, comparedWith({ base }), branch, env, recorded);
}
function pruneWorktrees(repo, env) {
  runGit(repo, ["worktree", "prune"], env);
}

// src/worktrees/branch-sweep.ts
function recordedBranches(paths, project) {
  const read = readWorkStore(paths, (db) => allTasks(db, project).filter(isOpen));
  if (read.state === "unreadable")
    return { ok: false, why: read.why };
  const byBranch = new Map;
  if (read.state === "ready") {
    for (const task of read.value) {
      if (task.branch !== null && !byBranch.has(task.branch))
        byBranch.set(task.branch, task.number);
    }
  }
  return { ok: true, byBranch };
}

// src/worktrees/clean.ts
import { basename as basename7 } from "path";

// src/machine/hold-port.ts
import { createServer } from "net";
function codeOf(error) {
  return error instanceof Error && "code" in error ? String(error.code) : "unknown error";
}
function holdPort(port) {
  return new Promise((done) => {
    const server = createServer((socket) => {
      socket.destroy();
    });
    server.once("error", (error) => {
      const code = codeOf(error);
      done(code === "EADDRINUSE" ? { taken: true } : { error: code });
    });
    server.listen({ exclusive: true, host: "127.0.0.1", port }, () => {
      done({ held: server });
    });
  });
}

// src/ports.ts
var LOCK_PORTS = {
  worktreesClean: 27641
};

// src/worktrees/scan-parked.ts
import { existsSync as existsSync12, lstatSync as lstatSync5, readdirSync as readdirSync10, rmSync as rmSync5 } from "fs";
import { join as join18, relative as relative2 } from "path";
function parkedAtOf(path) {
  if (!isParkedWorktree(path))
    return null;
  const found = /-removing-(\d{13})$/.exec(path);
  return found?.[1] === undefined ? null : Number(found[1]);
}
function strayParkedFolders(repo, env, earlier = []) {
  let all;
  try {
    all = listWorktrees(repo, env);
  } catch {
    return [];
  }
  const folders = new Set([
    ...worktreeFolders(repo, all),
    ...worktreeFolders(repo, earlier)
  ]);
  const found = [];
  for (const folder of folders) {
    let names;
    try {
      names = readdirSync10(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      const path = join18(folder, name);
      const parkedAt = parkedAtOf(path);
      if (parkedAt === null || all.some((listed) => samePath(listed.path, path)))
        continue;
      try {
        if (!lstatSync5(path).isDirectory())
          continue;
      } catch {
        continue;
      }
      found.push({ parkedAt, path });
    }
  }
  return found.sort((a, b) => a.path.localeCompare(b.path));
}
var MTIME_SLACK_MS = 2000;
var MAX_ENTRIES = 1e5;
function walkLeftover(root, limitMs) {
  const walk = {
    crossesMount: false,
    unreadable: false,
    newer: { count: 0, first: [] },
    tooMany: false
  };
  let rootDevice;
  try {
    rootDevice = lstatSync5(root).dev;
  } catch {
    walk.unreadable = true;
    return walk;
  }
  const folders = [root];
  let seen = 0;
  for (let folder = folders.pop();folder !== undefined; folder = folders.pop()) {
    let entries;
    try {
      entries = readdirSync10(folder, { withFileTypes: true });
    } catch {
      walk.unreadable = true;
      continue;
    }
    for (const entry of entries) {
      seen += 1;
      if (seen > MAX_ENTRIES) {
        walk.tooMany = true;
        return walk;
      }
      const path = join18(folder, entry.name);
      let stat;
      let kind;
      try {
        kind = entryKind(path, entry);
        stat = lstatSync5(path);
      } catch {
        if (!entry.isSymbolicLink() || kind !== "file")
          walk.unreadable = true;
        continue;
      }
      if (stat.dev !== rootDevice || kind === "mount") {
        walk.crossesMount = true;
        continue;
      }
      if (kind === "folder") {
        folders.push(path);
      } else if (stat.mtimeMs > limitMs) {
        walk.newer.count += 1;
        if (walk.newer.first.length < 3)
          walk.newer.first.push(relative2(root, path));
      }
    }
  }
  return walk;
}
function gitEntryWhy(folder) {
  const dotGit = join18(folder, ".git");
  let stat;
  try {
    stat = lstatSync5(dotGit);
  } catch (error) {
    return error.code === "ENOENT" ? null : "its .git entry cannot be read";
  }
  if (stat.isDirectory())
    return "it holds a git repository of its own";
  if (!stat.isFile())
    return "its .git entry is neither a file nor a folder";
  const admin = worktreeAdminDir(folder);
  if (admin === null)
    return "its .git file cannot be read";
  return existsSync12(admin) ? `git still has an administrative folder for it: ${admin}` : null;
}
function strayKeptWhy(stray, machine) {
  const mountWhy = mountKeptWhy(stray.path, machine.mounts);
  if (mountWhy !== null)
    return mountWhy;
  const entry = gitEntryWhy(stray.path);
  if (entry !== null)
    return entry;
  const session = machine.sessions.find((one) => isInside(realPath(one.cwd), realPath(stray.path)));
  const facts = {
    aheadOfBase: 0,
    base: "",
    containers: machine.containers === "unknown" ? "unknown" : containersUsing(stray.path, machine.containers),
    gitTooOld: null,
    idleMinutes: 0,
    inProgress: null,
    innerWorktree: null,
    locked: false,
    mergedBy: null,
    parked: true,
    programs: machine.programs === "unknown" ? "unknown" : programsInside(machine.programs, stray.path),
    sessionName: session?.name ?? null
  };
  const judged = verdict(facts, () => ({ localFiles: [], uncommitted: false }), 0);
  if (!judged.finished)
    return judged.why;
  const walk = walkLeftover(stray.path, stray.parkedAt + MTIME_SLACK_MS);
  if (walk.unreadable)
    return "its files could not all be read";
  if (walk.crossesMount)
    return "it crosses a mount point";
  if (walk.tooMany)
    return `it holds more than ${String(MAX_ENTRIES)} entries, too many for a remnant`;
  if (walk.newer.count > 0) {
    const more = walk.newer.count > walk.newer.first.length ? ` and ${String(walk.newer.count - walk.newer.first.length)} more` : "";
    return `files were written in it after the removal moved it: ${walk.newer.first.join(", ")}${more}`;
  }
  return null;
}
function finishStrays(repo, options, say, strays = strayParkedFolders(repo, options.env)) {
  const pass = { kept: [], removed: [] };
  if (strays.length === 0)
    return pass;
  const machine = machineFactsOf(options);
  for (const stray of strays) {
    const why = strayKeptWhy(stray, machine);
    if (why !== null) {
      pass.kept.push({ path: stray.path, why });
      continue;
    }
    const stays = machine.platform === "win32" ? takeOutLinks(stray.path, { unlink: options.facts?.unlink }) : null;
    if (stays !== null) {
      pass.kept.push({ path: stray.path, why: stays });
      continue;
    }
    try {
      rmSync5(stray.path, { recursive: true });
    } catch (error) {
      pass.kept.push({
        path: stray.path,
        why: `it could not be removed: ${error instanceof Error ? error.message : String(error)}`
      });
      continue;
    }
    pass.removed.push(stray.path);
    say(`removed ${stray.path} (left by a removal that stopped halfway; git no longer lists it)`);
  }
  return pass;
}

// src/worktrees/clean.ts
async function takeCleanLock() {
  const hold = await holdPort(LOCK_PORTS.worktreesClean);
  return "held" in hold ? { lock: hold.held } : hold;
}
async function holdCleanLock() {
  const hold = await takeCleanLock();
  return "lock" in hold ? hold.lock : null;
}
function canGo(worktree) {
  return worktree.state === "gone" || typeof worktree.state === "object" && worktree.state.finished;
}
function whyFinished(worktree, base) {
  const { state } = worktree;
  if (typeof state === "object" && state.finished && state.note !== null)
    return state.note;
  return `every commit is on ${base}`;
}
function cleanFinished(repo, scanned, judged, say) {
  const going = scanned.filter(canGo);
  const removed = [];
  const kept = [];
  const failed = [];
  for (const worktree of going) {
    if (worktree.state === "gone")
      continue;
    say(`removing ${worktree.listed.path} \u2026`);
    const removal = removeWorktree(repo, worktree.listed, judged);
    for (const said of removal.said)
      say(`  ${said}`);
    const name = basename7(worktree.listed.path);
    if (removal.status === "removed") {
      removed.push({
        branch: worktree.listed.branch,
        name,
        path: worktree.listed.path,
        why: whyFinished(worktree, judged.against?.label ?? judged.base)
      });
    } else if (removal.status === "failed") {
      failed.push({
        name,
        path: worktree.listed.path,
        why: removal.said[0] ?? removal.status
      });
    } else {
      const prefix = `kept ${worktree.listed.path}: `;
      const said = removal.said[0] ?? removal.status;
      kept.push({
        name,
        path: worktree.listed.path,
        why: said.startsWith(prefix) ? said.slice(prefix.length) : said
      });
    }
  }
  pruneWorktrees(repo, judged.env);
  const forgotten = [];
  for (const worktree of going) {
    if (worktree.state !== "gone")
      continue;
    forgotten.push(worktree.listed.path);
    say(forgottenLine(worktree.listed.path));
    if (worktree.listed.branch !== null) {
      say(`  ${deleteMergedBranch(repo, judged.base, worktree.listed.branch, judged.env, judged.recorded)}`);
    }
  }
  for (const worktree of scanned) {
    const { state } = worktree;
    if (typeof state === "object" && !state.finished) {
      kept.push({
        name: basename7(worktree.listed.path),
        path: worktree.listed.path,
        why: state.why
      });
    }
  }
  return { failed, forgotten, kept, removed };
}
function cleanWithStrays(repo, scanned, judged, say, before = strayParkedFolders(repo, judged.env, scanned.map((worktree) => worktree.listed))) {
  const report = cleanFinished(repo, scanned, judged, say);
  const after = strayParkedFolders(repo, judged.env, scanned.map((worktree) => worktree.listed));
  const union = new Map;
  for (const stray of [...before, ...after])
    union.set(realPath(stray.path), stray);
  return { report, strays: finishStrays(repo, judged, say, [...union.values()]) };
}

// src/worktrees/command.ts
var DEFAULT_BASE = "main";
var ORIGIN_HEAD_ARGS = ["rev-parse", "--symbolic-full-name", "refs/remotes/origin/HEAD"];
function originHeadName(out) {
  const prefix = "refs/remotes/origin/";
  const ref = out.trim();
  return ref.startsWith(prefix) ? ref.slice(prefix.length) : "";
}
function baseBranch(checkout, env, repo) {
  if (checkout !== null) {
    const config = loadProjectConfig(checkout).config;
    const base = config?.worktrees?.base;
    if (base !== undefined)
      return { base, from: "config" };
  }
  const head = runGit(repo, ORIGIN_HEAD_ARGS, env);
  const name = head.ok ? originHeadName(head.out) : "";
  return name === "" ? { base: DEFAULT_BASE, from: "default" } : { base: name, from: "origin" };
}

// src/worktrees/auto-clean.ts
var GIT_LOCKS = ["index.lock", "HEAD.lock", "packed-refs.lock"];
function refLockUnder(dir, depth = 0) {
  if (depth > 8)
    return null;
  try {
    for (const entry of readdirSync11(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const found = refLockUnder(join19(dir, entry.name), depth + 1);
        if (found !== null)
          return found;
      } else if (entry.name.endsWith(".lock")) {
        return entry.name;
      }
    }
  } catch {}
  return null;
}
function gitLockHeld(gitDir) {
  for (const name of GIT_LOCKS) {
    if (existsSync13(join19(gitDir, name)))
      return name;
  }
  return refLockUnder(join19(gitDir, "refs"));
}
function sessionsToKeep(deps, claudeConfigDir) {
  const running = deps.facts?.sessions ?? liveSessions(claudeConfigDir);
  if (deps.keep === undefined)
    return running;
  return [
    ...running,
    { cwd: deps.keep, name: "the session that started the clean", pid: 0, sessionId: "starting" }
  ];
}
function summary(repo, trigger, removed, forgotten, failed, kept, leftovers) {
  const parts = [
    `${repo} (${trigger}): removed ${String(removed.length)}${removed.length === 0 ? "" : ` (${removed.join(", ")})`}`
  ];
  if (forgotten > 0)
    parts.push(`forgot ${String(forgotten)}`);
  if (leftovers.removed.length > 0) {
    parts.push(`finished ${String(leftovers.removed.length)} leftover folder${leftovers.removed.length === 1 ? "" : "s"} (${leftovers.removed.join(", ")})`);
  }
  if (leftovers.kept.length > 0) {
    parts.push(`left ${String(leftovers.kept.length)} leftover folder${leftovers.kept.length === 1 ? "" : "s"} (${leftovers.kept.map((one) => `${one.path}: ${one.why}`).join("; ")})`);
  }
  if (failed.length > 0) {
    parts.push(`could not finish removing ${String(failed.length)} (${failed.map((one) => one.why).join("; ")})`);
  }
  parts.push(`kept ${String(kept)}`);
  return parts.join("; ");
}
async function runAutoClean(repo, trigger, deps) {
  const { env, paths } = deps;
  const log = (line) => {
    try {
      appendLogLine(autoCleanLog(paths.stateDir), line, deps.now());
    } catch {}
  };
  let lock = null;
  try {
    const checkout = locateCheckout(repo, { env });
    if (checkout === null) {
      log(`${repo} (${trigger}): not a git checkout; nothing done`);
      return "failed";
    }
    const project = loadProjectConfig(checkout);
    if (project.config?.worktrees?.autoClean === false) {
      log(`${repo} (${trigger}): worktrees.autoClean is false; nothing done`);
      return "off";
    }
    const main = project.mainCheckout ?? project.root;
    if (!samePath(main, repo)) {
      log(`${repo} (${trigger}): not the main checkout (${main}); nothing done`);
      return "failed";
    }
    const held = gitLockHeld(checkout.commonDir);
    if (held !== null) {
      log(`${main} (${trigger}): git is writing here (${held}); skipped this round`);
      return "git-busy";
    }
    const { base } = baseBranch(checkout, env, main);
    lock = await (deps.hold ?? holdCleanLock)();
    if (lock === null)
      return "busy";
    const files = autoCleanFiles(paths.stateDir, main);
    const now = deps.now();
    if (trigger === "session" && !hourlyDue(readRepoRecord(files), now))
      return "recent";
    recordStart(files, main, now);
    if (!fetchBase(main, base, env)) {
      log(`${main} (${trigger}): could not fetch origin/${base}; judging against the copy here`);
    }
    const judged = {
      base,
      claudeConfigDir: paths.claudeConfigDir,
      env,
      now,
      facts: { ...deps.facts, sessions: sessionsToKeep(deps, paths.claudeConfigDir) },
      recorded: recordedBranches(paths, projectKeyOf(checkout, repo))
    };
    const scanned = scanWorktrees(main, judged);
    const { report, strays: leftovers } = cleanWithStrays(main, scanned, judged, () => {
      return;
    });
    recordRun(files, main, { base, kept: report.kept, now, removed: report.removed });
    log(summary(main, trigger, report.removed.map((one) => one.name), report.forgotten.length, report.failed, report.kept.length, leftovers));
    return "cleaned";
  } catch (error) {
    log(`${repo} (${trigger}): error: ${messageOf(error)}`);
    return "failed";
  } finally {
    lock?.close();
  }
}

// src/entries/worktrees-clean.ts
var [repo, said, keep] = process.argv.slice(2);
var trigger = AUTO_CLEAN_TRIGGERS.find((one) => one === said);
if (repo === undefined || trigger === undefined) {
  console.error(`${COMMAND} worktrees clean: expected <repo> <${AUTO_CLEAN_TRIGGERS.join("|")}> [<session folder>], got: ${process.argv.slice(2).join(" ")}`);
  process.exit(2);
}
await runAutoClean(repo, trigger, {
  env: process.env,
  ...keep !== undefined && { keep },
  now: () => Date.now(),
  paths: cliPaths(process.env)
});
process.exit(0);
