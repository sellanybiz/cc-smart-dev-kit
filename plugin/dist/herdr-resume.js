// @bun
var __require = import.meta.require;

// src/hooks/run.ts
import { appendFileSync as appendFileSync2 } from "fs";

// src/cli/paths.ts
import { join as join2, sep } from "path";

// src/build-info/names.ts
var MARKETPLACE = "cc-smart-dev-kit";
var PLUGIN = "cc-smart-dev-kit";
var PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
var COMMAND = "cc-smart-dev-kit";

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

// src/error-message.ts
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/gateway/plain-text.ts
var CONTROL = /[\p{Cc}\p{Cf}]/gu;
var CONTROL_BUT_LINES = /[^\P{Cc}\n\t]|\p{Cf}/gu;
function plainText(text, options = {}) {
  return text.replace(options.keepNewlines === true ? CONTROL_BUT_LINES : CONTROL, " ");
}
function cutText(text, max) {
  if (text.length <= max)
    return text;
  let end = Math.max(0, max);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 55296 && last <= 56319)
    end -= 1;
  return text.slice(0, end);
}
function oneLine(text, max, options = {}) {
  const flat = options.ascii === true ? text.replace(/\s+/g, " ").replace(/[^\x20-\x7e]/g, "?") : plainText(text).replace(/\s+/g, " ");
  const line = flat.trim();
  return line.length > max ? `${cutText(line, max)}${options.mark ?? ""}` : line;
}
function maskedTail(secret) {
  return secret.length >= 12 ? `****${secret.slice(-4)}` : "****";
}
var KNOWN_SECRET_MIN = 4;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function knownSecretForms(known) {
  const forms = new Map;
  for (const secret of known) {
    if (secret.length < KNOWN_SECRET_MIN)
      continue;
    const once = JSON.stringify(secret).slice(1, -1);
    const twice = JSON.stringify(once).slice(1, -1);
    for (const form of [secret, once, twice])
      if (!forms.has(form))
        forms.set(form, secret);
  }
  return [...forms].map(([form, secret]) => ({ form, secret })).sort((a, b) => b.form.length - a.form.length);
}
function maskSecrets(text, known = []) {
  let out = text;
  for (const { form, secret } of knownSecretForms(known)) {
    out = out.split(form).join(maskedTail(secret));
  }
  return out.replace(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g, "****@****").replace(/(\\?")([^"\\]{0,64}(?:key|token|secret|password|authorization)[^"\\]{0,64})\1(\s{0,4}):(\s{0,4})\1[^"\\]{0,512}\1/gi, "$1$2$1$3:$4$1****$1").replace(/\b(Bearer|Basic)\s{1,4}[A-Za-z0-9._~+/=-]{1,512}/gi, "$1 ****").replace(/\bsk-[A-Za-z0-9_-]{1,512}/g, (key) => `sk-${maskedTail(key)}`).replace(/(key|token|secret|password)(\W{0,3}[:=]\W{0,3})(?!\*{4}|sk-\*{4})([^\s"'`\\,;&<>(){}[\]]{4,256})/gi, (_match, name, separator, value) => `${name}${separator}${maskedTail(value)}`).replace(/[A-Za-z0-9_-]{32,512}/g, (run) => run.includes("__") || UUID.test(run) ? run : maskedTail(run));
}
function maskedLine(text, known, max, options = {}) {
  return oneLine(maskSecrets(text, known), max, options);
}

// src/project/locate.ts
import { existsSync as existsSync3, realpathSync as realpathSync2, statSync as statSync3 } from "fs";
import { join as join5 } from "path";

// src/path-compare.ts
var IGNORE_CASE = process.platform === "win32";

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

// src/setup/lock.ts
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync as readFileSync2,
  readlinkSync,
  statSync,
  unlinkSync,
  writeSync
} from "fs";
import { hostname } from "os";
import { join as join3 } from "path";

// src/machine/proc.ts
import { readdirSync, readFileSync } from "fs";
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
var GENERIC_READ_WRITE = 3221225472;
var FILE_SHARE_READ_WRITE = 3;
var OPEN_EXISTING = 3;
var ENABLE_PROCESSED_OUTPUT = 1;
var ENABLE_VIRTUAL_TERMINAL_PROCESSING = 4;
var FILETIME_EPOCH_MS = 11644473600000n;
function filetimeMs(filetime) {
  return /^\d+$/.test(filetime) ? Number(BigInt(filetime) / 10000n - FILETIME_EPOCH_MS) : null;
}
var utf16 = (text) => Buffer.from(text, "utf16le");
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
function writeToAttachedConsole(kernel, text) {
  const output = kernel.CreateFileW(utf16("CONOUT$\x00"), GENERIC_READ_WRITE, FILE_SHARE_READ_WRITE, null, OPEN_EXISTING, 0, NO_HANDLE);
  if (output === INVALID_HANDLE)
    return false;
  try {
    const mode = new Uint32Array(1);
    if (!kernel.GetConsoleMode(output, mode))
      return false;
    const [before = 0] = mode;
    const escapes = (before & ENABLE_VIRTUAL_TERMINAL_PROCESSING) !== 0;
    const wanted = before | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING;
    if (!escapes && !kernel.SetConsoleMode(output, wanted))
      return false;
    try {
      const written = new Uint32Array(1);
      return kernel.WriteConsoleW(output, utf16(text), text.length, written, null) !== 0 && written[0] === text.length;
    } finally {
      if (!escapes)
        kernel.SetConsoleMode(output, before);
    }
  } finally {
    kernel.CloseHandle(output);
  }
}
function writeToConsoleOf(pid, text, load = realKernel32) {
  const kernel = load();
  if (kernel === null)
    return false;
  try {
    kernel.FreeConsole();
    if (!kernel.AttachConsole(pid))
      return false;
    try {
      return writeToAttachedConsole(kernel, text);
    } finally {
      kernel.FreeConsole();
    }
  } catch {
    return false;
  }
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
var LOCK_FILE = "lock";
var TAKEOVER_SUFFIX = ".takeover";
var WINDOWS_START_PREFIX = "win:";
var PROC_START_PREFIX = "proc:";

class LockBusyError extends Error {
  name = "LockBusyError";
}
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
var ownPidns;
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
function parseLock(text) {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.pid !== "number" || typeof parsed.time !== "number" || typeof parsed.token !== "string") {
      return null;
    }
    return {
      pid: parsed.pid,
      startTime: typeof parsed.startTime === "string" ? parsed.startTime : null,
      host: typeof parsed.host === "string" ? parsed.host : "",
      pidns: typeof parsed.pidns === "string" ? parsed.pidns : null,
      time: parsed.time,
      token: parsed.token
    };
  } catch {
    return null;
  }
}
function readHeld(file) {
  let stat;
  try {
    stat = statSync(file);
  } catch (error) {
    if (error.code === "ENOENT")
      return null;
    throw error;
  }
  let info;
  try {
    info = parseLock(readFileSync2(file, "utf8"));
  } catch (error) {
    const code = error.code;
    if (code === "ENOENT")
      return null;
    if (code !== "EACCES" && code !== "EPERM")
      throw error;
    info = null;
  }
  return { info, ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size };
}
function sameHeld(a, b) {
  if (a.info && b.info)
    return a.info.token === b.info.token;
  if (a.info || b.info)
    return false;
  return a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.size === b.size;
}
function holderIsGone(holder, lastSeenMs, fallbackStaleMs, startTimeOf = processStartTime) {
  const oldEnough = Date.now() - lastSeenMs > fallbackStaleMs;
  if (holder === null || holder.host !== hostname())
    return oldEnough;
  ownPidns ??= ownPidNamespace();
  const theirs = holder.pidns ?? null;
  if (theirs !== null && ownPidns !== null && theirs !== ownPidns)
    return oldEnough;
  if (!isAlive(holder.pid))
    return true;
  if (holder.startTime === null)
    return oldEnough;
  const now = startTimeOf(holder.pid, holder.startTime);
  if (now === null)
    return oldEnough;
  return now !== holder.startTime;
}
function isStale(held, fallbackStaleMs) {
  return holderIsGone(held.info, held.info?.time ?? held.mtimeMs, fallbackStaleMs);
}
function tryCreate(file, info, mode) {
  let fd;
  try {
    fd = openSync(file, "wx", mode);
  } catch (error) {
    if (error.code === "EEXIST")
      return false;
    throw error;
  }
  try {
    setFileMode(fd, mode);
    writeSync(fd, JSON.stringify(info));
  } finally {
    closeSync(fd);
  }
  return true;
}
var ownStartTime;
function currentHolder() {
  ownStartTime ??= processStartTime(process.pid);
  ownPidns ??= ownPidNamespace();
  return { pid: process.pid, startTime: ownStartTime, host: hostname(), pidns: ownPidns };
}
function newLockInfo() {
  return { ...currentHolder(), time: Date.now(), token: crypto.randomUUID() };
}
function takeOverStale(file, judged, fallbackStaleMs, mode) {
  const claim = `${file}${TAKEOVER_SUFFIX}`;
  const me = newLockInfo();
  if (!tryCreate(claim, me, mode)) {
    const other = readHeld(claim);
    if (other && isStale(other, fallbackStaleMs)) {
      const again = readHeld(claim);
      if (again && sameHeld(again, other))
        unlinkSync(claim);
    }
    return false;
  }
  try {
    const now = readHeld(file);
    if (now && sameHeld(now, judged))
      unlinkSync(file);
    return true;
  } finally {
    if (readHeld(claim)?.info?.token === me.token)
      unlinkSync(claim);
  }
}
async function withLock(stateDir, fn, options = {}) {
  mkdirSync(stateDir, { recursive: true });
  const file = join3(stateDir, LOCK_FILE);
  const mine = newLockInfo();
  const deadline = Date.now() + (options.waitMs ?? 0);
  const fallbackStaleMs = options.fallbackStaleMs ?? FALLBACK_STALE_MS;
  const mode = options.mode ?? 384;
  for (;; ) {
    mine.time = Date.now();
    let created;
    try {
      created = tryCreate(file, mine, mode);
    } catch (error) {
      if (error.code !== "ENOENT" || Date.now() > deadline)
        throw error;
      mkdirSync(stateDir, { recursive: true });
      continue;
    }
    if (created)
      break;
    const held = readHeld(file);
    if (held === null)
      continue;
    if (isStale(held, fallbackStaleMs) && takeOverStale(file, held, fallbackStaleMs, mode)) {
      continue;
    }
    if (Date.now() >= deadline) {
      const info = held.info;
      const where = info && info.host !== hostname() ? ` on ${info.host || "another host"}` : "";
      const who = info ? `process ${info.pid}${where}` : "another run";
      throw new LockBusyError(`cc-smart-dev-kit is busy: ${who} holds ${file}. Wait for it to finish, then try again.`);
    }
    await Bun.sleep(100);
  }
  try {
    return await fn();
  } finally {
    if (readHeld(file)?.info?.token === mine.token)
      unlinkSync(file);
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
  statSync as statSync2,
  unlinkSync as unlinkSync2,
  writeFileSync
} from "fs";
import { basename, dirname, join as join4, resolve } from "path";
var RENAME_RETRY_MS = [10, 20, 40, 80, 160, 320];
var RENAME_HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
function writeTemp(file, content, mode) {
  const dir = dirname(file);
  mkdirSync2(dir, { recursive: true });
  const temp = join4(dir, `.${basename(file)}.cc-smart-dev-kit-tmp-${process.pid}-${crypto.randomUUID()}`);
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
// src/hooks/git.ts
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

// src/project/config-facts.ts
import { existsSync as existsSync2 } from "fs";

// src/setup/user-json.ts
import { readFileSync as readFileSync4 } from "fs";
var BOM = "\uFEFF";
function withoutBom(text) {
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}
function parseUserJson(text) {
  return JSON.parse(withoutBom(text));
}
function readUserJson(file) {
  return parseUserJson(readFileSync4(file, "utf8"));
}

// src/project/config-facts.ts
var CONFIG_PATH = ".claude/cc-smart-dev-kit.json";
function readOwnHooks(file) {
  if (!existsSync2(file))
    return null;
  try {
    const raw = readUserJson(file);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      return [];
    const listed = raw.ownHooks;
    return Array.isArray(listed) ? listed.filter((name) => typeof name === "string") : [];
  } catch {
    return [];
  }
}

// src/project/locate.ts
var MIN_GIT_VERSION = "2.31.0";
var RESOLVE_GIT_TIMEOUT_MS = 5000;
var GIT_NOT_FOUND = "git was not found, so this project's own values cannot be read. Install git, then try again.";
function gitNotFound(error) {
  const why = messageOf(error);
  return /not found in \$PATH|ENOENT/.test(why) ? new Error(GIT_NOT_FOUND) : error;
}
var GIT_TIMED_OUT = "git did not answer in time";
var GIT_TIMED_OUT_FIX = "run `git status` in this folder; if that hangs too, fix git first, then run this again";

class GitTimedOutError extends Error {
  constructor() {
    super(`${GIT_TIMED_OUT}: ${GIT_TIMED_OUT_FIX}`);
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
  if (!existsSync3(main.path) || main.prunable) {
    throw new Error(`The main checkout of the repo at ${cwd} is missing: ${main.path} was moved or deleted. ` + 'If you moved it, run "git worktree repair" in its new folder.');
  }
  return realpathSync2(main.path);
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
  const root = realpathSync2(parts.top);
  const commonDir = realpathSync2(parts.common);
  return { commonDir, isWorktree: realpathSync2(parts.gitDir) !== commonDir, root };
}
function locateCheckout(cwd, options = {}) {
  if (!existsSync3(cwd) || !statSync3(cwd).isDirectory()) {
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
  const own = join5(root, CONFIG_PATH);
  if (existsSync3(own))
    return own;
  if (mainCheckout === null || mainCheckout === root)
    return null;
  const main = join5(mainCheckout, CONFIG_PATH);
  return existsSync3(main) ? main : null;
}
function ownHooksOf(checkout) {
  const file = projectFileFor(checkout);
  return file === null ? [] : readOwnHooks(file) ?? [];
}

// src/hooks/ask-log.ts
import { join as join6 } from "path";

// src/hooks/jsonl-log.ts
import { appendFileSync, mkdirSync as mkdirSync3, readFileSync as readFileSync5, statSync as statSync4 } from "fs";
import { dirname as dirname2 } from "path";

// src/update/state.ts
var CHECK_INTERVAL_MS = 60 * 60 * 1000;
var LOG_MAX_BYTES = 256 * 1024;
var UNREACHABLE_FAILS_AFTER_HOURS = 24;
var UNREACHABLE_FAILS_AFTER_MS = UNREACHABLE_FAILS_AFTER_HOURS * 60 * 60 * 1000;

// src/hooks/jsonl-log.ts
function cutBack(file) {
  let size;
  try {
    size = statSync4(file).size;
  } catch {
    return;
  }
  if (size <= LOG_MAX_BYTES)
    return;
  const text = readFileSync5(file, "utf8");
  const keep = text.slice(text.length - LOG_MAX_BYTES / 2);
  atomicWrite(file, keep.slice(keep.indexOf(`
`) + 1), 384);
}
function appendJsonLine(file, value) {
  mkdirSync3(dirname2(file), { recursive: true, mode: 448 });
  cutBack(file);
  appendFileSync(file, `${JSON.stringify(value)}
`, { mode: 384 });
}

// src/hooks/ask-log.ts
var ASK_LOG_FILE = "guard-asks.jsonl";
var ASK_REASON_MAX = 200;
function askLogFile(stateDir) {
  return join6(stateDir, ASK_LOG_FILE);
}
function appendAsk(file, ask) {
  appendJsonLine(file, ask);
}

// src/hooks/checked-config.ts
import { createHash } from "crypto";
import {
  accessSync,
  constants,
  existsSync as existsSync4,
  mkdirSync as mkdirSync4,
  readdirSync as readdirSync3,
  readFileSync as readFileSync6,
  statSync as statSync5,
  unlinkSync as unlinkSync3
} from "fs";
import { dirname as dirname3, join as join7 } from "path";

// src/build-info/index.ts
var info = {
  version: "7.6.2",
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

// src/hooks/checked-config.ts
var PARSER_FINGERPRINT = "33902c98a0c477c16b16f7a2ad00c854f3e10c06ed8366c3ea6454c2e8492030";
var CHECKED_DIR = "checked";
var CHECKED_CACHE_LIMIT = 64;
var CHECKED_FILE_MAX_BYTES = 256 * 1024;
var CHECKED_TEMP_MAX_AGE_MS = 60000;
var ENTRY_FORMAT = 1;
var TEMP_NAME = /^\..+\.cc-smart-dev-kit-tmp-/;
var PARSE = {
  project: (sibling, text, where) => sibling.checkProjectText(text, where),
  workflow: (sibling, text, where) => sibling.checkWorkflowText(text, where)
};
function reinstallMessage(why) {
  return `The plugin's config checker is not usable (${why}): run \`${PLUGIN_INSTALL_COMMAND}\` to reinstall the plugin, then try again.`;
}
async function loadSibling() {
  const built = join7(import.meta.dir, "config-check.js");
  const entry = existsSync4(built) ? built : join7(import.meta.dir, "..", "entries", "config-check.ts");
  const loaded = await import(entry);
  for (const name of ["checkProjectText", "checkWorkflowText"]) {
    if (typeof loaded[name] !== "function") {
      throw new Error(`${entry} exports no ${name}`);
    }
  }
  return loaded;
}
function checkedKey(fingerprint, kind, bytes) {
  return createHash("sha256").update(`${fingerprint}
${kind}
`).update(bytes).digest("hex");
}
function readEntry(file, key, kind) {
  try {
    const entry = JSON.parse(readFileSync6(file, "utf8"));
    if (entry?.format !== ENTRY_FORMAT || entry.key !== key || entry.kind !== kind)
      return null;
    const { value } = entry;
    const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject ? value : null;
  } catch {
    return null;
  }
}
function prune(dir, nowMs) {
  const entries = [];
  for (const name of readdirSync3(dir)) {
    const path = join7(dir, name);
    try {
      if (TEMP_NAME.test(name)) {
        if (nowMs - statSync5(path).mtimeMs > CHECKED_TEMP_MAX_AGE_MS)
          unlinkSync3(path);
      } else if (name.endsWith(".json")) {
        entries.push({ path, mtimeMs: statSync5(path).mtimeMs });
      }
    } catch {}
  }
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const old of entries.slice(0, Math.max(0, entries.length - (CHECKED_CACHE_LIMIT - 1)))) {
    try {
      unlinkSync3(old.path);
    } catch {}
  }
}
function writeEntry(dir, key, kind, value) {
  try {
    if (!existsSync4(dir)) {
      mkdirSync4(dir, { recursive: true, mode: 448 });
      setFileMode(dir, 448);
    }
    prune(dir, Date.now());
    const entry = { format: ENTRY_FORMAT, key, kind, value };
    atomicWrite(join7(dir, `${key}.json`), JSON.stringify(entry), 384);
  } catch {}
}
async function loadCheckedFile(file, kind, { paths }) {
  if (!existsSync4(file))
    return { ok: true, value: null, fact: "none" };
  const bytes = readFileSync6(file);
  const cacheable = bytes.length <= CHECKED_FILE_MAX_BYTES;
  const dir = join7(paths.stateDir, CHECKED_DIR);
  const key = checkedKey(PARSER_FINGERPRINT, kind, bytes);
  if (cacheable) {
    const hit = readEntry(join7(dir, `${key}.json`), key, kind);
    if (hit !== null)
      return { ok: true, value: hit, fact: "cached" };
  }
  let sibling;
  try {
    sibling = await loadSibling();
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ok: false, message: reinstallMessage(why), fact: "broken" };
  }
  const answer = PARSE[kind](sibling, bytes.toString("utf8"), file);
  if (answer.fingerprint !== PARSER_FINGERPRINT) {
    const why = "it was built from another version of the plugin than this hook";
    return { ok: false, message: reinstallMessage(why), fact: "broken" };
  }
  if (!answer.ok)
    return { ok: false, message: answer.message, fact: "broken" };
  if (cacheable)
    writeEntry(dir, key, kind, answer.value);
  return { ok: true, value: answer.value, fact: "checked" };
}
async function loadCheckedProject(checkout, options) {
  const file = projectFileFor(checkout);
  if (file === null) {
    return { ok: true, project: { ...checkout, config: null, configFile: null }, fact: "none" };
  }
  const checked = await loadCheckedFile(file, "project", options);
  if (!checked.ok)
    return checked;
  return {
    ok: true,
    project: { ...checkout, config: checked.value, configFile: file },
    fact: checked.fact
  };
}

// src/hooks/io.ts
var SILENT = {};
function parseHookInput(text) {
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function stringField(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function askReason(result) {
  if (result.stdout === undefined)
    return null;
  try {
    const value = JSON.parse(result.stdout);
    const output = value.hookSpecificOutput;
    if (output?.permissionDecision !== "ask")
      return null;
    return typeof output.permissionDecisionReason === "string" ? output.permissionDecisionReason : "";
  } catch {
    return null;
  }
}

// src/hooks/run.ts
var HOOK_LOG_ENV = "CC_SMART_DEV_KIT_HOOK_LOG";
function crashResult(spec, why, input, event, context) {
  const line = {
    exitCode: spec.crashExitCode ?? 0,
    stderr: `cc-smart-dev-kit ${spec.name}: ${why}`
  };
  if (spec.onCrash === undefined)
    return line;
  try {
    return spec.onCrash(why, input, event, context);
  } catch {
    return line;
  }
}
function recordAsk(spec, input, result, context) {
  const reason = askReason(result);
  if (reason === null)
    return result;
  try {
    appendAsk(askLogFile(context.paths.stateDir), {
      at: context.nowMs,
      hook: spec.name,
      session: stringField(input?.session_id) ?? "",
      tool: stringField(input?.tool_name) ?? "",
      reason: maskedLine(reason, [], ASK_REASON_MAX, { mark: "..." })
    });
  } catch (error) {
    const note = `cc-smart-dev-kit ${spec.name}: the ask could not be recorded (${messageOf(error)})`;
    return { ...result, stderr: result.stderr === undefined ? note : `${result.stderr}
${note}` };
  }
  return result;
}
async function answer(spec, input, context, observed) {
  const { env } = context;
  let event = "";
  try {
    if (input === null) {
      return crashResult(spec, "the hook input is not JSON", null, "", context);
    }
    const named = stringField(input.hook_event_name);
    if (named === null || !spec.events.includes(named))
      return SILENT;
    event = named;
    const early = await spec.beforeProject?.(input, event, context);
    if (early)
      return early;
    const cwd = stringField(input.cwd);
    const outside = spec.outsideGit ?? (() => SILENT);
    if (cwd === null)
      return await outside(input, event, "the hook input has no cwd", context);
    let checkout;
    try {
      checkout = locateCheckout(cwd, { env });
    } catch (error) {
      return await outside(input, event, messageOf(error), context);
    }
    if (checkout === null)
      return await outside(input, event, `${cwd} is not in a git checkout`, context);
    if (spec.alwaysOn !== true && ownHooksOf(checkout).includes(spec.name))
      return SILENT;
    const loaded = await loadCheckedProject(checkout, { paths: context.paths });
    observed.config = loaded.fact;
    if (!loaded.ok) {
      return await spec.onConfigProblem(loaded.message, input, event, checkout, context);
    }
    return await spec.run({
      input,
      event,
      cwd,
      project: loaded.project,
      env,
      paths: context.paths,
      nowMs: context.nowMs,
      ...context.start !== undefined && { start: context.start }
    });
  } catch (error) {
    return crashResult(spec, messageOf(error), input, event, context);
  }
}
async function handleHook(spec, text, env, nowMs = Date.now(), start, observed = {}) {
  const context = {
    env,
    paths: cliPaths(env),
    nowMs,
    ...start !== undefined && { start }
  };
  const input = parseHookInput(text);
  const result = await answer(spec, input, context, observed);
  return recordAsk(spec, input, result, context);
}
function logRun(spec, text, result, env, nowMs, observed) {
  const file = env[HOOK_LOG_ENV];
  if (file === undefined || file === "")
    return;
  try {
    const input = parseHookInput(text);
    const facts = input === null ? {} : spec.logFacts?.(input, { env, paths: cliPaths(env), nowMs }) ?? {};
    appendFileSync2(file, `${JSON.stringify({
      hook: spec.name,
      event: stringField(input?.hook_event_name),
      cwd: stringField(input?.cwd),
      exitCode: result.exitCode ?? 0,
      ...observed.config !== undefined && { config: observed.config },
      stdout: (result.stdout ?? "").slice(0, 2000),
      ...Object.keys(facts).length === 0 ? {} : { facts }
    })}
`);
  } catch {}
}
async function runHookEntry(spec) {
  const text = await Bun.stdin.text();
  const nowMs = Date.now();
  const observed = {};
  const result = await handleHook(spec, text, process.env, nowMs, undefined, observed);
  logRun(spec, text, result, process.env, nowMs, observed);
  if (result.stdout !== undefined)
    await Bun.write(Bun.stdout, result.stdout);
  if (result.stderr !== undefined)
    await Bun.write(Bun.stderr, `${result.stderr}
`);
  process.exit(result.exitCode ?? 0);
}

// src/hooks/herdr-resume.ts
import { spawnSync } from "child_process";
import {
  appendFileSync as appendFileSync3,
  closeSync as closeSync4,
  constants as constants2,
  existsSync as existsSync7,
  openSync as openSync4,
  readFileSync as readFileSync10,
  readlinkSync as readlinkSync3,
  writeSync as writeSync2
} from "fs";
import { uptime as uptime3 } from "os";

// src/herdr/resume.ts
import { createHash as createHash2 } from "crypto";
import { existsSync as existsSync5, mkdirSync as mkdirSync6, readdirSync as readdirSync4, readFileSync as readFileSync7, rmdirSync, rmSync as rmSync2 } from "fs";
import { isAbsolute, join as join9 } from "path";

// src/herdr/brief.ts
import { chmodSync as chmodSync2, mkdirSync as mkdirSync5, realpathSync as realpathSync3 } from "fs";
import { dirname as dirname4, join as join8 } from "path";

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

// src/herdr/brief.ts
async function writePrivate(file, text) {
  const folder = dirname4(file);
  mkdirSync5(folder, { recursive: true, mode: 448 });
  chmodSync2(folder, 448);
  atomicWrite(file, text, 384);
}

// src/herdr/launch-argv.ts
function readPermissions(folder) {
  const path = /^[A-Za-z]:[\\/]/.test(folder) ? `/${folder.charAt(0).toLowerCase()}${folder.slice(2).replaceAll("\\", "/")}` : folder;
  const literal = path.replace(/[\\[\]*?]/g, "\\$&");
  return { allow: [`Read(/${literal}/**)`] };
}
function commandLineJson(settings) {
  return JSON.stringify(settings).replace(/[^\x20-\x7e]|[!%&;<>^|]/g, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
function launchArgv(platform, launch) {
  const { env, head, readFolder, args } = launch;
  const permissions = readFolder === null ? null : { permissions: readPermissions(readFolder) };
  if (platform === "win32") {
    const settings = {
      ...env !== null && Object.keys(env).length > 0 ? { env } : {},
      ...permissions
    };
    const flags = Object.keys(settings).length > 0 ? ["--settings", commandLineJson(settings)] : [];
    return ["claude", ...head, ...flags, ...args];
  }
  const words = env === null ? [] : ["env", ...Object.entries(env).map(([name, value]) => `${name}=${value}`)];
  const flags = permissions === null ? [] : ["--settings", JSON.stringify(permissions)];
  return [...words, "claude", ...head, ...flags, ...args];
}

// src/herdr/resume.ts
var MAX_FRAME_BYTES = 8192;
var MAX_ARGV = 64;
var CONTROL_CHARACTER = /\p{Cc}/u;
function base64(text) {
  return Buffer.from(text, "utf8").toString("base64");
}
function osc7577Report(report) {
  const { argv, cwd } = report;
  if (argv.length === 0 || argv.length > MAX_ARGV)
    return null;
  if (cwd !== undefined && !isAbsolute(cwd))
    return null;
  if ([...argv, cwd ?? ""].some((value) => CONTROL_CHARACTER.test(value)))
    return null;
  const argvField = `argv=${argv.map(base64).join(",")}`;
  const cwdField = cwd === undefined ? "" : `:cwd=${base64(cwd)}`;
  const body = `pid=${String(report.pid)}:time=${String(report.time)}:${argvField}${cwdField}`;
  const mac = createHash2("sha256").update(`${body}:${report.token}`).digest("hex");
  const frame = `\x1B]7577;${body}:mac=${mac}\x1B\\`;
  return Buffer.byteLength(frame) > MAX_FRAME_BYTES ? null : frame;
}
var KIT_HERDR_CHILD = "KIT_HERDR_CHILD";
function encodeChildLaunch(child) {
  return JSON.stringify(child);
}
function childLaunchVars(child) {
  return { [KIT_HERDR_CHILD]: encodeChildLaunch(child) };
}
function childLaunchOf(value) {
  if (typeof value !== "object" || value === null)
    return null;
  const fields = value;
  const addDir = stringField(fields.addDir);
  const model = stringField(fields.model);
  const effort = stringField(fields.effort);
  if (fields.v !== 1 || addDir === null || model === null || effort === null)
    return null;
  const mode = fields.mode === undefined ? undefined : stringField(fields.mode);
  const worktree = fields.worktree === undefined ? undefined : stringField(fields.worktree);
  const name = fields.name === undefined ? undefined : stringField(fields.name);
  const { labels } = fields;
  if (mode === null || worktree === null || name === null || labels !== undefined && !isTextMap(labels))
    return null;
  return {
    v: 1,
    addDir,
    model,
    effort,
    ...mode === undefined ? {} : { mode },
    ...worktree === undefined ? {} : { worktree },
    ...name === undefined ? {} : { name },
    ...labels === undefined ? {} : { labels }
  };
}
function parseChildLaunch(value) {
  if (value === undefined)
    return null;
  try {
    return childLaunchOf(JSON.parse(value));
  } catch {
    return null;
  }
}
var RESUME_TURN_ENV = "CLAUDE_CODE_RESUME_INTERRUPTED_TURN";
var RESUME_PROMPT_ENV = "CLAUDE_CODE_RESUME_PROMPT";
var RESUME_NOTE = "Continue from where you left off. This session was resumed after a restart or power cut: commands and agents it had running stopped; check their state and start again what is still needed.";
var BACKGROUND_NOTE = "This session was resumed after a restart or power cut while its background work was running; it stopped. Check what it finished (git, your tasks) and start again what is still needed. If nothing was left, say so in one line and wait.";
function childClaudeFlags(child) {
  return { readFolder: child.addDir, args: ["--model", child.model, "--effort", child.effort] };
}
var RESTORABLE_MODES = ["acceptEdits", "auto", "manual", "dontAsk", "plan"];
function restorableMode(mode) {
  const flag = mode === "default" ? "manual" : mode;
  return RESTORABLE_MODES.find((one) => one === flag) ?? null;
}
var MODEL_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,127}$/;
function modelToken(value) {
  return typeof value === "string" && MODEL_TOKEN.test(value) ? value : null;
}
function resumeArgv(platform, sessionId, child, command, restart) {
  const noted = !command.idle && !command.background && restart === undefined;
  const mode = restorableMode(command.mode);
  const kit = child === null ? null : childClaudeFlags(child);
  const model = command.model === null ? [] : ["--model", command.model];
  return launchArgv(platform, {
    env: {
      ...child === null ? {} : childLaunchVars(child),
      ...noted ? { [RESUME_TURN_ENV]: "1", [RESUME_PROMPT_ENV]: RESUME_NOTE } : {}
    },
    head: ["--resume", sessionId],
    readFolder: kit?.readFolder ?? null,
    args: [
      ...kit?.args ?? model,
      ...restart ? ["--permission-mode", restart.permissionMode, restart.prompt] : [
        ...mode === null ? [] : ["--permission-mode", mode],
        ...command.background ? [BACKGROUND_NOTE] : []
      ]
    ]
  });
}
function recordWorking(record) {
  return record.agents.length > 0 || record.tasks > 0;
}
function resumeCommandOf(state) {
  const idle = state.continued === true;
  return {
    ...idle ? { idle } : {},
    background: !idle && recordWorking(state),
    mode: state.mode ?? state.child?.mode ?? null,
    model: state.child !== null || state.finished ? null : state.model
  };
}
function reportedCommand(command) {
  const kind = command.idle ? "idle" : command.background ? "background" : "plain";
  const mode = restorableMode(command.mode);
  const named = mode === null ? kind : `${kind}:${mode}`;
  return command.model === null ? named : `${named}+model`;
}
var REPORTED_COMMAND = new RegExp(`^(plain|background|idle)(:(${RESTORABLE_MODES.join("|")}))?(\\+model)?$`);
function isReportedCommand(value) {
  return typeof value === "string" && REPORTED_COMMAND.test(value);
}
var RESUME_RECORD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
var RECORD_SUFFIX = ".json";
function coreKey(socket) {
  return createHash2("sha256").update(socket).digest("hex").slice(0, 16);
}
function resumeRecordsFolder(stateDir) {
  return join9(stateDir, "herdr", "resume");
}
function resumeRecordPath(stateDir, socket, address) {
  if (address.includes("/"))
    return null;
  return join9(resumeRecordsFolder(stateDir), `${coreKey(socket)}-${address}${RECORD_SUFFIX}`);
}
function isTextMap(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((one) => typeof one === "string");
}
function resumeRecordOf(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null)
    return null;
  const fields = parsed;
  const sessionId = stringField(fields.sessionId);
  const cwd = stringField(fields.cwd);
  const socket = stringField(fields.socket);
  const address = stringField(fields.address);
  const { at, pid, name, labels, child, agents } = fields;
  const reported = isReportedCommand(fields.reported) ? fields.reported : null;
  const tasks = fields.tasks ?? 0;
  const mode = fields.mode ?? null;
  const model = fields.model ?? null;
  const finished = fields.finished ?? true;
  const { turn = false, continued = false } = fields;
  const launch = child === null ? null : childLaunchOf(child);
  if (sessionId === null || cwd === null || typeof at !== "number" || typeof pid !== "number" || socket === null || address === null || name !== null && typeof name !== "string" || !isTextMap(labels) || child !== null && launch === null || !Array.isArray(agents) || !agents.every((one) => typeof one === "string") || typeof tasks !== "number" || mode !== null && typeof mode !== "string" || model !== null && typeof model !== "string" || typeof finished !== "boolean" || typeof turn !== "boolean" || typeof continued !== "boolean")
    return null;
  return {
    sessionId,
    cwd,
    at,
    pid,
    socket,
    address,
    name,
    labels,
    child: launch,
    agents,
    tasks,
    mode,
    model: modelToken(model),
    finished,
    ...turn ? { turn } : {},
    ...continued ? { continued } : {},
    reported
  };
}
function recordFileOf(stateDir, socket, address) {
  const file = resumeRecordPath(stateDir, socket, address);
  if (file === null)
    throw new Error(`The address ${address} is on another core: no resume record is kept.`);
  return file;
}
async function writeRecordFile(file, record) {
  await writePrivate(file, `${JSON.stringify(record)}
`);
}
var RECORD_LOCK_STALE_MS = 30000;
var RECORD_LOCK_WAIT_MS = 5000;
function resumeLockFolder(stateDir, socket, address) {
  return join9(resumeRecordsFolder(stateDir), `${coreKey(socket)}-${address}.lock`);
}

class RecordNoteError extends Error {
  name = "RecordNoteError";
}
async function updateResumeRecord(stateDir, socket, address, change, options = {}) {
  const file = recordFileOf(stateDir, socket, address);
  mkdirSync6(resumeRecordsFolder(stateDir), { recursive: true, mode: 448 });
  return await withLock(resumeLockFolder(stateDir, socket, address), async () => {
    const { record, afterWrite } = change(readRecordFile(file));
    if (record !== null)
      await writeRecordFile(file, record);
    const after = afterWrite?.();
    if (after?.update) {
      try {
        await writeRecordFile(file, after.update);
      } catch (error) {
        throw new RecordNoteError(messageOf(error), { cause: error });
      }
    }
    return after?.answer ?? null;
  }, { waitMs: options.waitMs ?? RECORD_LOCK_WAIT_MS, fallbackStaleMs: RECORD_LOCK_STALE_MS });
}
function readRecordFile(file) {
  try {
    return resumeRecordOf(readFileSync7(file, "utf8"));
  } catch {
    return null;
  }
}
function readResumeRecord(stateDir, socket, address) {
  const file = resumeRecordPath(stateDir, socket, address);
  return file === null ? null : readRecordFile(file);
}

// src/machine/windows-shutdown.ts
var SM_SHUTTINGDOWN = 8192;
function bindUser32({ dlopen }) {
  return dlopen("user32.dll", { GetSystemMetrics: { args: ["i32"], returns: "i32" } }).symbols;
}
function shuttingDown(platform = process.platform, bind = bindUser32) {
  const user32 = windowsLibrary(platform, bind)();
  return user32 === null ? null : user32.GetSystemMetrics(SM_SHUTTINGDOWN) !== 0;
}

// src/sessions/open-records.ts
import { readdirSync as readdirSync6, readFileSync as readFileSync9, rmSync as rmSync3 } from "fs";
import { uptime as uptime2 } from "os";
import { join as join11 } from "path";

// src/hooks/sessions.ts
import { existsSync as existsSync6, readdirSync as readdirSync5, readFileSync as readFileSync8, statSync as statSync6 } from "fs";
import { uptime } from "os";
import { join as join10 } from "path";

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
  const dir = join10(claudeConfigDir, "sessions");
  const file = join10(dir, `${pid}.json`);
  const bootedAt = Date.now() - uptime() * 1000;
  let text;
  try {
    if (statSync6(file).mtimeMs < bootedAt)
      return null;
    text = readFileSync8(file, "utf8");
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

// src/shell/quote.ts
function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

// src/worktrees/paths.ts
var WORKTREES_FOLDER_SEGMENTS = [".claude", "worktrees"];
var WORKTREES_GITIGNORE_ENTRY = `${WORKTREES_FOLDER_SEGMENTS.join("/")}/`;
function worktreeBranch(name) {
  return `worktree-${name}`;
}
var SUBAGENT_NAME_PREFIX = "agent-";
var SUBAGENT_BRANCH_PREFIX = worktreeBranch(SUBAGENT_NAME_PREFIX);

// src/sessions/saved-sessions.ts
function isSessionId(id) {
  return /^[A-Za-z0-9-]{8,64}$/.test(id);
}

// src/sessions/open-records.ts
var GONE_CONFIRM_MS = 60000;
var OPEN_RECORD_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
var UNKEPT_BASE_URL = "not kept";
function keptBaseUrl(url) {
  if (!url)
    return null;
  try {
    const { username, password, search, hash } = new URL(url);
    return username || password || search || hash ? UNKEPT_BASE_URL : url;
  } catch {
    return UNKEPT_BASE_URL;
  }
}
function recordsFolder(stateDir) {
  return join11(stateDir, "open-sessions");
}
function openRecordPath(stateDir, sessionId) {
  return isSessionId(sessionId) ? join11(recordsFolder(stateDir), `${sessionId}.json`) : null;
}
function openEndOf(value) {
  if (typeof value !== "object" || value === null)
    return null;
  const { at, reason, shutdown } = value;
  const why = stringField(reason);
  if (typeof at !== "number" || why === null)
    return null;
  if (shutdown !== null && typeof shutdown !== "boolean")
    return null;
  return { at, reason: why, shutdown };
}
function isText(value) {
  return value === null || typeof value === "string";
}
function openRecordOf(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null)
    return null;
  const fields = parsed;
  const { sessionId, pid, procStart, at, cwd, mainCheckout, name, mode, model } = fields;
  const { finished, turn, agents, tasks, baseUrl } = fields;
  const used = fields.used ?? (finished === true || turn === true);
  const { continued = false } = fields;
  const end = fields.end === null ? null : openEndOf(fields.end);
  if (typeof sessionId !== "string" || !isSessionId(sessionId) || typeof pid !== "number" || !isText(procStart) || typeof at !== "number" || typeof cwd !== "string" || !isText(mainCheckout) || typeof name !== "string" || !isText(mode) || !isText(model) || typeof finished !== "boolean" || typeof turn !== "boolean" || typeof used !== "boolean" || typeof continued !== "boolean" || !Array.isArray(agents) || !agents.every((one) => typeof one === "string") || typeof tasks !== "number" || !isText(baseUrl) || fields.end !== null && end === null)
    return null;
  return {
    sessionId,
    pid,
    procStart,
    at,
    cwd,
    mainCheckout,
    name,
    mode,
    model,
    finished,
    turn,
    used,
    ...continued ? { continued } : {},
    agents,
    tasks,
    baseUrl,
    end
  };
}
function readRecordFile2(file) {
  let text;
  try {
    text = readFileSync9(file, "utf8");
  } catch (error) {
    return error.code === "ENOENT" ? null : "damaged";
  }
  return openRecordOf(text) ?? "damaged";
}
function readOpenRecord(stateDir, sessionId) {
  const file = openRecordPath(stateDir, sessionId);
  const read = file === null ? null : readRecordFile2(file);
  return read === "damaged" ? null : read;
}
function listOpenRecords(stateDir) {
  const records = [];
  const damaged = [];
  let names;
  try {
    names = readdirSync6(recordsFolder(stateDir));
  } catch (error) {
    if (error.code !== "ENOENT")
      throw error;
    return { records, damaged };
  }
  for (const name of names) {
    if (!name.endsWith(".json"))
      continue;
    const file = join11(recordsFolder(stateDir), name);
    const read = readRecordFile2(file);
    if (read === "damaged")
      damaged.push(file);
    else if (read !== null)
      records.push(read);
  }
  return { records, damaged };
}
async function withOpenRecords(stateDir, change, waitMs = RECORD_LOCK_WAIT_MS) {
  return await withLock(join11(stateDir, "open-sessions.lock"), change, {
    waitMs,
    fallbackStaleMs: RECORD_LOCK_STALE_MS
  });
}
async function writeOpenRecord(stateDir, record) {
  const file = openRecordPath(stateDir, record.sessionId);
  if (file === null)
    return;
  await writePrivate(file, `${JSON.stringify(record)}
`);
}
function removeOpenRecord(stateDir, sessionId) {
  const file = openRecordPath(stateDir, sessionId);
  if (file !== null)
    rmSync3(file, { force: true });
}
function openProcessGone(record, facts) {
  return processGone(record, facts);
}
function sameProcess(record, pid, procStart, bootedAt) {
  return record.pid === pid && record.procStart === procStart && (procStart !== null || record.at >= bootedAt);
}
function openRecordExpired(record, now) {
  return now - (record.end?.at ?? record.at) > OPEN_RECORD_MAX_AGE_MS;
}
function stayedOnSince(records, facts) {
  if (facts.platform !== "win32")
    return facts.now - (facts.uptimeSeconds ?? uptime2()) * 1000;
  const own = facts.ownPid === null ? undefined : processStart(facts.ownPid, facts);
  const others = records.flatMap((record) => record.procStart !== null && processStart(record.pid, facts) === record.procStart ? [record.procStart] : []);
  const starts = [...own === undefined ? [] : [own], ...others].flatMap((start) => filetimeMs(start) ?? []);
  return starts.length === 0 ? null : Math.min(...starts);
}
function sweepChanges(records, facts) {
  const gone = records.filter((record) => openProcessGone(record, facts));
  if (gone.length === 0)
    return [];
  const since = stayedOnSince(records, facts);
  return gone.flatMap((record) => {
    const { sessionId } = record;
    if (openRecordExpired(record, facts.now))
      return [{ sessionId, next: null }];
    if (since === null || record.at <= since)
      return [];
    const { end } = record;
    if (end === null) {
      const seen = { at: facts.now, reason: "gone", shutdown: null };
      return [{ sessionId, next: { ...record, end: seen } }];
    }
    const unanswered = facts.platform === "win32" || end.reason === "gone";
    if (!unanswered || end.shutdown !== null || facts.now - end.at < GONE_CONFIRM_MS)
      return [];
    return [{ sessionId, next: { ...record, end: { ...end, shutdown: false } } }];
  });
}
async function sweepOpenRecords(stateDir, facts, waitMs) {
  const changes = () => sweepChanges(listOpenRecords(stateDir).records, facts);
  if (changes().length === 0)
    return;
  await withOpenRecords(stateDir, async () => {
    for (const { sessionId, next } of changes()) {
      if (next === null)
        removeOpenRecord(stateDir, sessionId);
      else
        await writeOpenRecord(stateDir, next);
    }
  }, waitMs);
}

// src/hooks/attended.ts
function isAttended(env) {
  return env.CLAUDE_CODE_SESSION_ATTENDED !== "0";
}

// src/hooks/budget.ts
var GUARD_BUDGET_MS = 25000;
var BUDGET_MARGIN_MS = 2000;
var GUARD_BUDGET_ENV = "CC_SMART_DEV_KIT_GUARD_BUDGET_MS";
function budgetMs(env, ceilingMs = GUARD_BUDGET_MS) {
  const given = Number(env[GUARD_BUDGET_ENV]);
  return Number.isFinite(given) && given > 0 ? Math.min(given, ceilingMs) : ceilingMs;
}
function startBudget(env, now = Date.now, ceilingMs = GUARD_BUDGET_MS, startedAtMs) {
  const budgetAt = (startedAtMs ?? now()) + budgetMs(env, ceilingMs);
  return { timeFor: (limitMs) => Math.min(limitMs, budgetAt - now() - BUDGET_MARGIN_MS) };
}

// src/herdr/labels.ts
var KIT_LEAD = "kit.lead";
var KIT_REPO = "kit.repo";
var KIT_TASK = "kit.task";
var KIT_PLAN = "kit.plan";
var KIT_FOLLOWUP = "kit.followup";
var KIT_BASE = "kit.base";
var KIT_INDEPENDENT = "kit.independent";
var KIT_STARTED_BY = "kit.started-by";
var KIT_LABELS = {
  lead: KIT_LEAD,
  repo: KIT_REPO,
  task: KIT_TASK,
  plan: KIT_PLAN,
  followup: KIT_FOLLOWUP,
  base: KIT_BASE,
  independent: KIT_INDEPENDENT,
  startedBy: KIT_STARTED_BY
};
var KIT_LABEL_NAMES = new Set(Object.values(KIT_LABELS));
var REPORT_TAG = "kit-report";

// src/hooks/transcript.ts
import { closeSync as closeSync3, fstatSync, openSync as openSync3, readSync } from "fs";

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
var SEPARATORS = new Set([`
`, "\r", "&", "(", ")", ";", "|"]);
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
var CHANGE_DIR = new Set([
  "cd",
  "chdir",
  "popd",
  "pushd",
  "set-location",
  "sl"
]);
var SHELLS = new Set([
  "bash",
  "dash",
  "fish",
  "ksh",
  "mksh",
  "sh",
  "zsh"
]);
var PACKAGE_RUNNERS = new Set(["bunx", "npx", "pnpx"]);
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
var WRITING_REDIRECTIONS = new Set([">", ">>", ">|", "&>", "&>>", "<>"]);
var VALUED_SHELL_LONG_OPTIONS = new Set(["--init-file", "--rcfile"]);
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

// src/hooks/transcript.ts
var TRANSCRIPT_TAIL_BYTES = 512 * 1024;
function isJsonObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
var STOP_FEEDBACK = "Stop hook feedback:";
var LEADING_NULS = /^\0+/;
function splitLines(text) {
  return text.split(`
`).map((line) => line.replace(LEADING_NULS, ""));
}
function tailLines(transcriptPath, bytes = TRANSCRIPT_TAIL_BYTES) {
  let text;
  try {
    const fd = openSync3(transcriptPath, "r");
    try {
      const size = fstatSync(fd).size;
      const length = Math.min(size, bytes);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, size - length);
      text = buffer.toString("utf8");
    } finally {
      closeSync3(fd);
    }
  } catch {
    return null;
  }
  return splitLines(text);
}
var MODEL_COMMAND_SCAN_BYTES = 4 * 1024 * 1024;
var MODEL_COMMAND_OPEN = "<command-name>/model</command-name>";
function modelCommandGiven(transcriptPath) {
  const lines = tailLines(transcriptPath, MODEL_COMMAND_SCAN_BYTES);
  if (lines === null)
    return false;
  return lines.some((line) => {
    if (!line.includes(MODEL_COMMAND_OPEN))
      return false;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return false;
    }
    if (!isJsonObject(entry) || entry.type !== "user" || !isJsonObject(entry.message))
      return false;
    const { content } = entry.message;
    return typeof content === "string" && content.startsWith(MODEL_COMMAND_OPEN);
  });
}
var BRIEF_HEAD_BYTES = 1024 * 1024;
var PROMPT_SCAN_MAX_BYTES = 16 * 1024 * 1024;
var NOTICE_HEAD = "<task-notification>\\n<task-id>[^<]*</task-id>\\n<tool-use-id>([^<]*)</tool-use-id>\\n<output-file>[^<]*</output-file>\\n<status>[^<]*</status>\\n";
var MONITOR_NOTICE_TRAILER = "If this event is something the user would act on now, send a PushNotification\\. Routine or benign output doesn't need one\\.";
var COMMAND_NOTICE = new RegExp(`^${NOTICE_HEAD}<summary>Background command "[^<]*</summary>\\n</task-notification>$`);
var MONITOR_NOTICE = new RegExp(`^${NOTICE_HEAD}<summary>Monitor "[^<]*" stream ended</summary>\\n(?:<event>(?:(?!</event>)[\\s\\S])*</event>\\n)?${MONITOR_NOTICE_TRAILER}\\n</task-notification>$`);

// src/hooks/prompt-source.ts
var NOT_PERSON_PREFIXES = [
  "<cross-session-message",
  "<task-notification",
  "<agent-message",
  "<hc ",
  `<${REPORT_TAG}`,
  STOP_FEEDBACK
];
function hasNotPersonWrapper(prompt) {
  const text = prompt.trimStart();
  return NOT_PERSON_PREFIXES.some((prefix) => text.startsWith(prefix));
}

// src/hooks/session-pid.ts
function sessionPid(env, ppid) {
  const pid = Number(env.CLAUDE_PID ?? ppid);
  return Number.isInteger(pid) && pid > 1 ? pid : null;
}

// src/hooks/herdr-resume.ts
var HERDR_RESUME_HOOK_TIMEOUT_MS = 5000;
var HERDR_RESUME_START_TIMEOUT_MS = 30000;
function herdrResumeTimeoutMs(event) {
  return event === "SessionStart" ? HERDR_RESUME_START_TIMEOUT_MS : HERDR_RESUME_HOOK_TIMEOUT_MS;
}
var LOCK_WAIT_MS = 2000;
var END_LOCK_WAIT_MS = 500;
var ENDED_BY_PERSON = new Set(["prompt_input_exit", "logout", "resume"]);
var NEUTRAL_VALUES = {
  OSC7577_TOKEN: "",
  [RESUME_TURN_ENV]: "0",
  [RESUME_PROMPT_ENV]: "",
  [KIT_HERDR_CHILD]: ""
};
var ENV_FILE_LINES = Object.entries(NEUTRAL_VALUES).map(([name, value]) => `export ${name}=${shellQuote(value)}
`).join("");
function processFacts(facts) {
  return { ...facts.processes, platform: facts.platform };
}
var LINUX_TERMINAL = /^\/dev\/(?:pts\/|tty)/;
var MACOS_TERMINAL = /^tty[a-z0-9]+$/;
function terminalDevice(pid, platform, probe) {
  if (platform === "linux") {
    const link = probe.readLink(`/proc/${String(pid)}/fd/0`);
    return link !== null && LINUX_TERMINAL.test(link) ? link : null;
  }
  const name = probe.psTty(pid)?.trim() ?? "";
  return MACOS_TERMINAL.test(name) ? `/dev/${name}` : null;
}
function withoutResumeVariables(env) {
  const kept = { ...env };
  for (const name of Object.keys(NEUTRAL_VALUES))
    delete kept[name];
  return kept;
}
function terminalProbe(runPs, env) {
  return {
    readLink: (path) => {
      try {
        return readlinkSync3(path);
      } catch {
        return null;
      }
    },
    psTty: (pid) => {
      const run = runPs("ps", ["-o", "tty=", "-p", String(pid)], {
        encoding: "utf8",
        timeout: 2000,
        env: withoutResumeVariables(env)
      });
      return run.status === 0 ? run.stdout : null;
    }
  };
}
var PROBE = terminalProbe(spawnSync, process.env);
function writeToTerminal(device, bytes) {
  const fd = openSync4(device, constants2.O_WRONLY | constants2.O_NONBLOCK | constants2.O_NOCTTY);
  try {
    const frame = Buffer.from(bytes);
    const written = writeSync2(fd, frame);
    if (written !== frame.length) {
      throw new Error(`the terminal took ${String(written)} of ${String(frame.length)} bytes`);
    }
  } finally {
    closeSync4(fd);
  }
}
function machineFacts(platform, toConsole = writeToConsoleOf, askShutdown = () => shuttingDown(platform)) {
  const windows = platform === "win32";
  return {
    platform,
    terminalOf: (pid) => windows ? String(pid) : terminalDevice(pid, platform, PROBE),
    send: windows ? (pid, bytes) => {
      if (!toConsole(Number(pid), bytes))
        throw new Error("the session's console did not take it");
    } : writeToTerminal,
    now: Date.now,
    shuttingDown: askShutdown
  };
}
var MACHINE = machineFacts(process.platform);
function hideFromTools(envFile) {
  let text = "";
  try {
    text = readFileSync10(envFile, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT")
      throw error;
  }
  if (text.endsWith(ENV_FILE_LINES))
    return;
  appendFileSync3(envFile, `${text === "" || text.endsWith(`
`) ? "" : `
`}${ENV_FILE_LINES}`);
}
function agentsAfter(event, before, input) {
  if (event === "SessionStart")
    return stringField(input.source) === "compact" ? [...before] : [];
  const agent = stringField(input.agent_id);
  if (agent === null)
    return [...before];
  const others = before.filter((one) => one !== agent);
  return event === "SubagentStart" ? [...others, agent] : others;
}
function tasksAfter(event, before, input) {
  if (event === "SessionStart")
    return stringField(input.source) === "compact" ? before : 0;
  if (event !== "Stop" && event !== "SubagentStop" || !Array.isArray(input.background_tasks))
    return before;
  const stopping = stringField(input.agent_id);
  let running = 0;
  for (const task of input.background_tasks) {
    if (typeof task !== "object" || task === null || Array.isArray(task))
      continue;
    const { status, id } = task;
    if (status === "running" && (stopping === null || id !== stopping))
      running += 1;
  }
  return running;
}
function liveMode(event, input) {
  const ofAnAgent = event === "SubagentStart" || event === "SubagentStop" || stringField(input.agent_id) !== null;
  return ofAnAgent ? null : stringField(input.permission_mode);
}
function modelAfter(event, input, kept, sameSession) {
  if (event !== "SessionStart")
    return kept;
  const reported = modelToken(stringField(input.model));
  switch (stringField(input.source)) {
    case "compact":
      return kept ?? reported;
    case "resume":
      return sameSession ? kept ?? reported : reported;
    default:
      return reported;
  }
}
function modelSwitchedInFirstTurn(event, input, before) {
  if (event !== "UserPromptSubmit" || stringField(input.agent_id) !== null)
    return false;
  if (before.finished || before.model === null)
    return false;
  const transcript = stringField(input.transcript_path);
  return transcript !== null && modelCommandGiven(transcript);
}
function finishedAfter(event, input, before) {
  if (event === "Stop" && stringField(input.agent_id) === null)
    return true;
  if (event !== "SessionStart")
    return before ?? false;
  const source = stringField(input.source);
  if (source === "resume" || source === "compact")
    return before ?? true;
  return false;
}
function turnAfter(event, input, before) {
  if (stringField(input.agent_id) === null) {
    if (event === "UserPromptSubmit")
      return true;
    if (event === "Stop")
      return false;
  }
  if (event === "SessionStart" && stringField(input.source) !== "compact")
    return false;
  return before;
}
function endsContinued(event, input) {
  if (stringField(input.agent_id) !== null)
    return false;
  if (event === "Stop")
    return true;
  const prompt = event === "UserPromptSubmit" ? stringField(input.prompt) : null;
  return prompt !== null && !hasNotPersonWrapper(prompt) && !prompt.includes(RESUME_NOTE) && !prompt.includes(BACKGROUND_NOTE);
}
function continuedAfter(event, input, known) {
  if (endsContinued(event, input))
    return false;
  const source = event === "SessionStart" ? stringField(input.source) : null;
  if (source === null || source === "compact")
    return known?.continued ?? false;
  if (source !== "resume" || known === null)
    return false;
  return known.continued === true || known.turn === true || recordWorking(known);
}
function eventFolders(input, session, sessionId) {
  return [
    session.sessionId === sessionId ? session.cwd : null,
    stringField(input.new_cwd),
    stringField(input.cwd)
  ].filter((folder) => !!folder);
}
function stateAfter(event, input, prior, sameSession) {
  const known = sameSession ? prior : null;
  return {
    agents: agentsAfter(event, known?.agents ?? [], input),
    tasks: tasksAfter(event, known?.tasks ?? 0, input),
    mode: liveMode(event, input) ?? prior?.mode ?? null,
    model: known !== null && modelSwitchedInFirstTurn(event, input, known) ? null : modelAfter(event, input, prior?.model ?? null, sameSession),
    finished: finishedAfter(event, input, known?.finished ?? null)
  };
}
function afterMissedStart(before) {
  return {
    ...before,
    agents: [],
    tasks: 0,
    turn: false,
    continued: before.continued === true || before.turn === true || recordWorking(before),
    reported: null
  };
}
function sendReport(terminal, device, facts, report, command) {
  const frame = osc7577Report({
    pid: terminal.pid,
    time: Math.floor(facts.now() / 1000),
    argv: resumeArgv(facts.platform, report.sessionId, report.child, command),
    cwd: report.cwd,
    token: terminal.token
  });
  if (frame === null)
    return "hc would refuse the resume report, so none is sent";
  try {
    facts.send(device, frame);
  } catch (error) {
    return `the resume report cannot be sent (${messageOf(error)})`;
  }
  return null;
}
function noFolderToReport(named) {
  return `no folder to report exists (${named}): nothing is reported`;
}
async function recordAndReport(input, event, context, terminal, facts) {
  let device = "";
  const { env, paths, nowMs } = context;
  const { session } = terminal;
  const sessionId = stringField(input.session_id);
  if (event !== "SessionStart" && sessionId !== session.sessionId)
    return null;
  const child = parseChildLaunch(env[KIT_HERDR_CHILD]);
  if (sessionId === null)
    return "the hook input names no session";
  const named = [
    ...child?.worktree ? [child.worktree] : [],
    ...eventFolders(input, session, sessionId)
  ];
  const [first] = named;
  if (first === undefined)
    return noFolderToReport("none named");
  const cwd = named.find((folder) => existsSync7(folder));
  const decide = (kept) => {
    const startsProcess = event === "SessionStart" && stringField(input.source) !== "compact";
    const missedStart = !startsProcess && kept?.sessionId === sessionId && kept.pid !== terminal.pid;
    const before = missedStart ? afterMissedStart(kept) : kept;
    const sameSession = before?.sessionId === sessionId;
    const sameTerminal = sameSession || before?.pid === terminal.pid;
    const state = stateAfter(event, input, sameTerminal ? before : null, sameSession);
    const { agents, tasks, model, finished } = state;
    const mode = state.mode ?? child?.mode ?? null;
    const known = sameSession ? before : null;
    const windows = facts.platform === "win32";
    const turn = windows && turnAfter(event, input, known?.turn ?? false);
    const continued = windows && continuedAfter(event, input, known);
    const command = resumeCommandOf({ agents, tasks, mode, model, finished, child, continued });
    const wanted = reportedCommand(command);
    const report = cwd !== undefined && (event === "SessionStart" || !sameSession || before.reported !== wanted || before.cwd !== cwd);
    if (!report && !missedStart && event !== "SessionStart" && sameSession && agents.length === before.agents.length && tasks === before.tasks && mode === before.mode && model === before.model && finished === before.finished && turn === (before.turn ?? false) && continued === (before.continued ?? false))
      return { record: null };
    const record = {
      sessionId,
      cwd: cwd ?? (sameSession ? before.cwd : first),
      at: facts.now(),
      pid: terminal.pid,
      socket: terminal.socket,
      address: terminal.address,
      name: (sameTerminal ? before?.name : null) ?? child?.name ?? null,
      labels: { ...child?.labels, ...sameTerminal ? before?.labels : {} },
      child,
      agents,
      tasks,
      mode,
      model,
      finished,
      ...turn ? { turn } : {},
      ...continued ? { continued } : {},
      reported: report || !sameSession ? null : before.reported
    };
    if (!report || cwd === undefined)
      return { record };
    return {
      record,
      afterWrite: () => {
        const problem = sendReport(terminal, device, facts, { sessionId, cwd, child }, command);
        return {
          answer: problem,
          ...problem === null ? { update: { ...record, reported: wanted } } : {}
        };
      }
    };
  };
  const noFolder = cwd === undefined ? noFolderToReport(first) : null;
  const unchanged = event !== "SessionStart" && decide(readResumeRecord(paths.stateDir, terminal.socket, terminal.address)).record === null;
  if (unchanged && noFolder === null)
    return null;
  const found = facts.terminalOf(terminal.pid);
  if (found === null)
    return null;
  device = found;
  if (unchanged)
    return noFolder;
  const budget = startBudget(env, Date.now, herdrResumeTimeoutMs(event), nowMs);
  try {
    const answer = await updateResumeRecord(paths.stateDir, terminal.socket, terminal.address, decide, {
      waitMs: Math.max(0, budget.timeFor(LOCK_WAIT_MS))
    });
    return answer ?? noFolder;
  } catch (error) {
    if (error instanceof LockBusyError)
      return "the resume record is held by another run for too long: no report is sent";
    if (error instanceof RecordNoteError)
      return `the report went out, but the record could not note it (${error.message}): the next event sends it again`;
    return `the resume record cannot be written (${messageOf(error)}): no report is sent`;
  }
}
async function keepOpenRecord(input, event, context, facts, plain, waitMs) {
  const { env, paths } = context;
  const { sessionId, pid, session, checkout } = plain;
  const machine = processFacts(facts);
  const procStart = processStart(pid, machine) ?? null;
  await withOpenRecords(paths.stateDir, async () => {
    const now = facts.now();
    const since = now - (machine.uptimeSeconds ?? uptime3()) * 1000;
    const { records } = listOpenRecords(paths.stateDir);
    const before = records.find((one) => one.sessionId === sessionId) ?? null;
    const replaced = records.filter((one) => one.sessionId !== sessionId && sameProcess(one, pid, procStart, since));
    const prior = before ?? replaced.sort((a, b) => b.at - a.at)[0] ?? null;
    const named = eventFolders(input, session, sessionId);
    const cwd = named.find((folder) => existsSync7(folder)) ?? before?.cwd ?? named[0];
    if (cwd === undefined)
      return;
    await writeOpenRecord(paths.stateDir, {
      sessionId,
      pid,
      procStart,
      at: now,
      cwd,
      mainCheckout: checkout === null ? before?.mainCheckout ?? null : checkout.mainCheckout ?? checkout.root,
      name: session.sessionId === sessionId ? session.name : before?.name ?? sessionId.slice(0, 8),
      ...stateAfter(event, input, prior, before !== null),
      turn: turnAfter(event, input, before?.turn ?? false),
      ...before?.continued && !endsContinued(event, input) ? { continued: true } : {},
      used: (before?.used ?? false) || event === "UserPromptSubmit" || event === "SessionStart" && stringField(input.source) === "resume",
      baseUrl: keptBaseUrl(env.ANTHROPIC_BASE_URL),
      end: event === "SessionStart" || before?.pid !== pid ? null : before.end
    });
    for (const one of replaced)
      removeOpenRecord(paths.stateDir, one.sessionId);
  }, waitMs);
}
async function followOpenRecords(input, event, context, facts, checkout, pid) {
  const { env, paths, nowMs } = context;
  const budget = startBudget(env, Date.now, herdrResumeTimeoutMs(event), nowMs);
  const waitMs = Math.max(0, budget.timeFor(LOCK_WAIT_MS));
  const sessionId = stringField(input.session_id);
  const file = sessionId === null ? null : openRecordPath(paths.stateDir, sessionId);
  if (env.HC_TERMINAL_ID || env.CLAUDE_CODE_ENTRYPOINT !== "cli") {
    if (event === "SessionStart" && sessionId !== null && file !== null && existsSync7(file)) {
      await withOpenRecords(paths.stateDir, () => removeOpenRecord(paths.stateDir, sessionId), waitMs);
    }
  } else if (pid !== null && file !== null) {
    const session = sessionRecordOf(paths.claudeConfigDir, pid);
    if (sessionId !== null && session?.kind === "interactive" && (event === "SessionStart" || sessionId === session.sessionId)) {
      const plain = { sessionId, pid, session, checkout };
      await keepOpenRecord(input, event, context, facts, plain, waitMs);
    }
  }
  await sweepOpenRecords(paths.stateDir, { ...processFacts(facts), now: facts.now(), ownPid: pid }, waitMs);
}
async function endOpenRecord(input, context, facts) {
  const { env, paths } = context;
  const sessionId = stringField(input.session_id);
  const reason = stringField("reason" in input ? input.reason : null) ?? "other";
  if (sessionId === null || reason === "clear")
    return;
  const record = readOpenRecord(paths.stateDir, sessionId);
  if (record === null)
    return;
  const own = record.pid === sessionPid(env, process.ppid);
  if (!own && !openProcessGone(record, processFacts(facts)))
    return;
  const change = (next) => withOpenRecords(paths.stateDir, async () => {
    const current = readOpenRecord(paths.stateDir, sessionId);
    if (current === null)
      return;
    const wanted = next(current);
    if (wanted === null)
      removeOpenRecord(paths.stateDir, sessionId);
    else
      await writeOpenRecord(paths.stateDir, wanted);
  }, END_LOCK_WAIT_MS);
  if (ENDED_BY_PERSON.has(reason)) {
    await change(() => null);
    return;
  }
  const at = facts.now();
  await change((current) => ({ ...current, at, end: { at, reason, shutdown: null } }));
  const shutdown = facts.shuttingDown?.() ?? null;
  if (shutdown === null)
    return;
  await change((current) => current.end === null ? current : { ...current, end: { ...current.end, shutdown } });
}
function openRecordProblem(error) {
  return error instanceof LockBusyError ? "the open-session records are held by another run for too long" : `the open-session record cannot be kept (${messageOf(error)})`;
}
function answerWith(problems) {
  return problems.length === 0 ? SILENT : { exitCode: 0, stderr: `cc-smart-dev-kit herdr-resume: ${problems.join("; ")}` };
}
async function followHerdr(input, event, context, facts, pid) {
  const { env, paths } = context;
  const problems = [];
  const token = env.OSC7577_TOKEN;
  const address = env.HC_TERMINAL_ID;
  if (!token || !address)
    return problems;
  if (event === "SessionStart" && env.CLAUDE_ENV_FILE) {
    try {
      hideFromTools(env.CLAUDE_ENV_FILE);
    } catch (error) {
      problems.push(`the token cannot be kept from Claude's tools (${messageOf(error)})`);
    }
  }
  const socket = env.HC_TERMINAL_SOCKET;
  if (!socket) {
    problems.push("Herdr gave this terminal a token but no core socket (HC_TERMINAL_SOCKET)");
    return problems;
  }
  const session = pid === null ? null : sessionRecordOf(paths.claudeConfigDir, pid);
  if (pid !== null && session === null) {
    problems.push(`Claude Code has no session record for process ${String(pid)} yet, so nothing is reported`);
  }
  if (pid !== null && session?.kind === "interactive") {
    const problem = await recordAndReport(input, event, context, { token, address, socket, pid, session }, facts);
    if (problem !== null)
      problems.push(problem);
  }
  return problems;
}
async function resumeReport(input, event, context, facts = MACHINE, checkout = null) {
  const { env } = context;
  if (!isAttended(env))
    return SILENT;
  const problems = [];
  if (event === "SessionEnd") {
    try {
      await endOpenRecord(input, context, facts);
    } catch (error) {
      problems.push(openRecordProblem(error));
    }
    return answerWith(problems);
  }
  const pid = sessionPid(env, process.ppid);
  try {
    problems.push(...await followHerdr(input, event, context, facts, pid));
  } catch (error) {
    problems.push(`nothing is reported to Herdr (${messageOf(error)})`);
  }
  try {
    await followOpenRecords(input, event, context, facts, checkout, pid);
  } catch (error) {
    problems.push(openRecordProblem(error));
  }
  return answerWith(problems);
}

// src/hooks/specs/herdr-resume.ts
function herdrResumeSpec(facts) {
  return {
    name: "herdr-resume",
    events: [
      "SessionStart",
      "UserPromptSubmit",
      "SubagentStart",
      "SubagentStop",
      "Stop",
      "CwdChanged",
      "SessionEnd"
    ],
    beforeProject: (input, event, context) => event === "SessionEnd" ? resumeReport(input, event, context, facts) : null,
    onConfigProblem: (_message, input, event, checkout, context) => resumeReport(input, event, context, facts, checkout),
    outsideGit: (input, event, _why, context) => resumeReport(input, event, context, facts),
    run: ({ input, event, project, ...context }) => resumeReport(input, event, context, facts, project)
  };
}
var herdrResumeHook = herdrResumeSpec();

// src/entries/herdr-resume.ts
await runHookEntry(herdrResumeHook);
