/**
 * `signin run`: what the sign-in task does. Herdr's core first, so it brings its own terminals
 * back. Then the plain Claude sessions of every project that were open when the PC went down,
 * each in its own tab. It asks nothing and types into no terminal. Every step is bounded, and
 * every session it leaves is named with why.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join, win32 } from "node:path";
import { COMMAND } from "../build-info/names";
import type { CliPaths } from "../cli/paths";
import { messageOf } from "../error-message";
import { DEFAULT_ANTHROPIC_BASE_URL, profileNames } from "../gateway/config";
import { type HealthFetch, waitForRouter } from "../gateway/health";
import {
  profileUrlOf,
  projectGatewayState,
  readGatewayConfig,
  urlMeaning,
} from "../gateway/project-state";
import { herdrChecks, type WindowsResumeFacts } from "../herdr/doctor";
import {
  coreStatus,
  HcError,
  type HcRunner,
  hcGet,
  type hcRunnerWith,
  type Terminal,
  terminalEnded,
} from "../herdr/hc";
import { leftShell, paneLife } from "../herdr/pane-life";
import {
  listResumeRecords,
  modelToken,
  RESUME_PROMPT_ENV,
  RESUME_TURN_ENV,
  type ResumeRecord,
  recordWorking,
  resumeArgv,
  resumeCommandOf,
} from "../herdr/resume";
import { liveSessions } from "../hooks/sessions";
import { tailLines } from "../hooks/transcript";
import { findClaude } from "../machine/claude";
import {
  hcOnSocket,
  launchRoute,
  markOpened,
  OPENED_AGAIN_MINUTES,
  openedRecently,
  readHerdr,
} from "../sessions/command";
import {
  listOpenRecords,
  type OpenProcessFacts,
  type OpenRecord,
  openProcessGone,
  openRecordExpired,
  readOpenRecord,
  returnOf,
} from "../sessions/open-records";
import { withoutSessionVariables, worktreeProjectFolders } from "../sessions/saved-sessions";
import { LockBusyError, withLock } from "../setup/lock";
import { atomicWrite } from "../setup/write";
import {
  appendLog,
  clearSkip,
  type RunLine,
  readAnswer,
  readContinued,
  signinFiles,
  skipAsked,
  writeContinued,
  writeLastRun,
} from "./state";
import { systemRootOf } from "./task";

/** How long Herdr's core gets to answer and to bring its terminals back. */
const CORE_WAIT_MS = 60_000;
/** How long the router gets to answer before the sessions that use it are opened. */
const ROUTER_WAIT_MS = 60_000;
/** Sessions are opened a few at a time: each one is a whole Claude Code starting. */
const TABS_AT_ONCE = 4;
const BATCH_PAUSE_MS = 10_000;
/** Between two tabs: the first one has to make the window the next one joins. */
const TAB_PAUSE_MS = 1_000;
/** How much of a conversation's end is read to tell whether a continued turn finished. */
const TURN_TAIL_BYTES = 2 * 1024 * 1024;

type Env = Record<string, string>;

export interface RunDeps {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The full path of a program on PATH, or null. */
  which: (name: string) => string | null;
  /** Starts a program that outlives this run; why it could not, or null. */
  start: (argv: string[], options: { cwd: string; env: Env }) => string | null;
  /** hc with this environment. */
  hc: typeof hcRunnerWith;
  /** Asks the router's health page. */
  fetch: HealthFetch;
  /** What judges a recorded process; left out, the machine is asked. */
  processes?: Omit<OpenProcessFacts, "platform">;
  /** What doctor's check reads of this Windows account; left out, the machine is asked. */
  windowsFacts?: WindowsResumeFacts;
}

export interface RunOptions {
  /** Says what a run would do; starts and writes nothing. */
  dryRun: boolean;
  say: (line: RunLine) => void;
}

/**
 * The environment of everything the run starts: nothing of a session or a Herdr terminal the run
 * may be typed in. A core started with a session's variables hands them to every terminal, and
 * a plain shell there then counts as that session. At sign-in there is none, and a person's own
 * `CLAUDE_CODE_*` variables stay.
 */
export function signinEnv(env: Record<string, string | undefined>): Env {
  const inSession = !!(env.CLAUDECODE || env.CLAUDE_PID);
  const kept = Object.entries(withoutSessionVariables(env)).filter(
    (entry): entry is [string, string] => {
      const [name, value] = entry;
      if (value === undefined || name.startsWith("HC_TERMINAL_")) return false;
      return !(inSession && name.startsWith("CLAUDE") && name !== "CLAUDE_CONFIG_DIR");
    },
  );
  return Object.fromEntries(
    // Windows reads names in any case; a copy does not, and doctor's check asks for `SystemRoot`.
    kept.map(([name, value]) => [name.toUpperCase() === "SYSTEMROOT" ? "SystemRoot" : name, value]),
  );
}

/** Whether the conversation's end holds a turn that finished after `since`. */
function turnEndedSince(file: string, since: number): boolean {
  return (tailLines(file, TURN_TAIL_BYTES) ?? []).some((line) => {
    try {
      const entry = JSON.parse(line);
      return (
        entry?.type === "assistant" &&
        entry.isSidechain !== true &&
        entry.message?.stop_reason === "end_turn" &&
        Date.parse(entry.timestamp) > since
      );
    } catch {
      return false; // a line cut by the tail, or half written
    }
  });
}

/**
 * The folder to resume a session in: the one whose project folder holds its conversation. The
 * record's own folder first, then the main checkout.
 */
function resumePlace(
  projectsDir: string,
  record: OpenRecord,
): { folder: string; file: string } | { why: string } {
  const folders = [record.cwd, record.mainCheckout].filter((one): one is string => one !== null);
  let gone: string | null = null;
  for (const folder of folders) {
    const file = [...worktreeProjectFolders([folder])]
      .map((name) => join(projectsDir, name, `${record.sessionId}.jsonl`))
      .find((path) => existsSync(path));
    if (file === undefined) continue;
    if (existsSync(folder)) return { folder, file };
    gone ??= folder;
  }
  if (gone === null && !folders.some((folder) => existsSync(folder))) gone = record.cwd;
  return {
    why:
      gone === null
        ? `no conversation of it is saved for ${record.cwd}`
        : `its folder ${gone} is gone`,
  };
}

/** The address a `launch` option would set, for the settings file that replaces `launch` here. */
function routeAddress(route: readonly string[], routerUrl: string): string | null {
  const [option, profile] = route;
  if (option === "--no-gateway") return DEFAULT_ANTHROPIC_BASE_URL;
  if (option === "--gateway") return routerUrl;
  if (option === "--profile" && profile !== undefined) return profileUrlOf(routerUrl, profile);
  return null;
}

/** What one session's tab needs from the gateway: the address to set, and the one it ends up on. */
interface Route {
  /** `ANTHROPIC_BASE_URL` for the settings file; null when the settings already give it. */
  set: string | null;
  /** Whether the session's requests go through the router. */
  router: boolean;
}

/** The gateway as each project's settings give it, each project read once. */
function gatewayReader(paths: CliPaths, env: Env) {
  const read = new Map<string, ReturnType<typeof projectGatewayState>>();
  const stateOf = (folder: string) => {
    let state = read.get(folder);
    if (state === undefined) {
      state = projectGatewayState(folder, {
        configPath: paths.gatewayConfigFile,
        settingsFile: paths.settingsFile,
      });
      read.set(folder, state);
    }
    return state;
  };
  const plainUrl = (folder: string) =>
    stateOf(folder).effective.url ?? env.ANTHROPIC_BASE_URL ?? null;
  const throughRouter = (url: string | null, folder: string) =>
    urlMeaning(url, stateOf(folder).routerUrl).state === "on";
  return {
    usesRouter: (folder: string) => throughRouter(plainUrl(folder), folder),
    routerUrl: (folder: string) => stateOf(folder).routerUrl,
    /** The route a session had (`had`), or why it cannot be set again. */
    route(folder: string, had: string | null): Route | { why: string } {
      const { routerUrl } = stateOf(folder);
      const plain = plainUrl(folder);
      const options = launchRoute(had, plain, routerUrl);
      if (options === null) return { why: "it ran on another address, which cannot be set again" };
      const [option, profile] = options;
      if (option === "--profile" && profile !== undefined) {
        const { config } = readGatewayConfig(paths.gatewayConfigFile);
        if (config === null || !profileNames(config).includes(profile))
          return { why: `it ran on the gateway profile "${profile}", which is not there now` };
      }
      const set = routeAddress(options, routerUrl);
      return { set, router: throughRouter(set ?? plain, folder) };
    },
  };
}

/** The core's terminal, null when it is finished or no longer listed, or `down` for no answer. */
function terminalOf(hcOn: (socket: string) => HcRunner, record: ResumeRecord) {
  try {
    return hcGet(hcOn(record.socket), record.address);
  } catch (error) {
    if (!(error instanceof HcError)) throw error;
    return terminalEnded(error) ? null : "down";
  }
}

/**
 * Starts Herdr's core and waits until it answers and no terminal of the records is still coming
 * back, for at most `CORE_WAIT_MS`.
 */
async function bringHerdrBack(
  records: readonly ResumeRecord[],
  runner: HcRunner,
  hcOn: (socket: string) => HcRunner,
  deps: RunDeps,
  { dryRun, say }: RunOptions,
): Promise<void> {
  if (dryRun) {
    say({ mark: "info", text: "Would start Herdr's core and wait for its terminals." });
    return;
  }
  const deadline = deps.now() + CORE_WAIT_MS;
  let startProblem = "";
  try {
    const started = runner(["server", "start"], { timeoutMs: CORE_WAIT_MS });
    if (started.exitCode !== 0) startProblem = started.stderr.trim().split("\n")[0] ?? "";
  } catch (error) {
    if (!(error instanceof HcError)) throw error;
    startProblem = error.message;
  }
  for (;;) {
    try {
      coreStatus(runner);
      break;
    } catch (error) {
      if (!(error instanceof HcError)) throw error;
      if (deps.now() >= deadline) {
        const why = startProblem === "" ? "" : ` (${startProblem})`;
        say({
          mark: "warn",
          text: `Herdr's core did not answer in ${CORE_WAIT_MS / 1000} seconds${why}: its sessions are left as they are.`,
        });
        return;
      }
      await deps.sleep(1_000);
    }
  }
  for (;;) {
    const coming = records.filter((record) => {
      const terminal = terminalOf(hcOn, record);
      return terminal !== "down" && paneLife(terminal) === "coming-back";
    });
    if (coming.length === 0) break;
    if (deps.now() >= deadline) {
      say({
        mark: "warn",
        text: `Herdr is still bringing back ${coming.map((one) => one.address).join(", ")}.`,
      });
      return;
    }
    await deps.sleep(2_000);
  }
  say({ mark: "ok", text: "Herdr's core is up and its terminals are back." });
}

/**
 * Names the terminals where a Claude session ran and does not run now. It may be one whose saved
 * command Herdr dropped (its core ran as administrator once), or one the person left with
 * `/exit`: nothing tells them apart, so nothing is typed there.
 */
function reportShells(
  records: readonly ResumeRecord[],
  skip: ReadonlySet<string>,
  linked: ReadonlyMap<string, string>,
  hcOn: (socket: string) => HcRunner,
  env: Env,
  deps: RunDeps,
  say: RunOptions["say"],
): void {
  const seen = new Set<string>();
  const shells: string[] = [];
  let answered: ResumeRecord | null = null;
  for (const record of [...records].sort((a, b) => b.at - a.at)) {
    const terminal: Terminal | "down" | null = terminalOf(hcOn, record);
    if (terminal === "down" || terminal === null) continue;
    answered ??= record;
    if (skip.has(record.sessionId) || seen.has(record.sessionId) || !leftShell(terminal)) continue;
    seen.add(record.sessionId);
    const name = terminal.name ?? record.name ?? "no name";
    const child = linked.get(record.sessionId);
    const how =
      child === undefined
        ? `run there: claude --resume ${record.sessionId}`
        : `run in its lead's session: ${COMMAND} herdr resume ${child}`;
    shells.push(
      `${record.address} (${name}): a Claude session ran here before and is not running now. To bring it back, ${how}`,
    );
  }
  if (answered === null) return;
  // Doctor's own check, asked as from inside that terminal.
  const admin = herdrChecks(
    hcOn(answered.socket),
    { ...env, HC_TERMINAL_ID: answered.address, HC_TERMINAL_SOCKET: answered.socket },
    undefined,
    deps.windowsFacts,
  ).find((check) => check.text.includes("runs as administrator"));
  if (admin !== undefined) say({ mark: "warn", text: `${admin.text} ${admin.fix ?? ""}`.trim() });
  for (const text of shells) say({ mark: "info", text });
}

/** A session owed a tab: where it resumes and over which route, or why it cannot. */
type Owed = { record: OpenRecord } & (
  | { folder: string; file: string; route: Route }
  | { why: string }
);

function owedOf(
  projectsDir: string,
  gateway: ReturnType<typeof gatewayReader>,
  record: OpenRecord,
): Owed {
  const place = resumePlace(projectsDir, record);
  if ("why" in place) return { record, why: place.why };
  // The settings of the folder it resumes in are the ones Claude Code reads.
  const route = gateway.route(place.folder, record.baseUrl);
  return "why" in route ? { record, why: route.why } : { record, ...place, route };
}

/** Removes the settings file of every session that has no open record any more. */
function dropOldSettings(stateDir: string): void {
  const folder = signinFiles(stateDir).settings;
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) {
    if (readOpenRecord(stateDir, name.replace(/\.json$/, "")) === null) {
      rmSync(join(folder, name), { force: true });
    }
  }
}

/** The words of one tab's `claude`, with its settings written to a file of the session's own. */
function claudeWords(
  paths: CliPaths,
  record: OpenRecord,
  continueIt: boolean,
  address: string | null,
): string[] {
  const command = resumeCommandOf({ ...record, model: modelToken(record.model), child: null });
  const words = resumeArgv("win32", record.sessionId, null, {
    ...command,
    background: continueIt && command.background,
  }).slice(1);
  const at = words.indexOf("--settings");
  const env: Env = at === -1 ? {} : { ...JSON.parse(words[at + 1] ?? "{}").env };
  if (!continueIt) {
    delete env[RESUME_TURN_ENV];
    delete env[RESUME_PROMPT_ENV];
  }
  if (address !== null) env.ANTHROPIC_BASE_URL = address;
  const rest = at === -1 ? words : [...words.slice(0, at), ...words.slice(at + 2)];
  if (Object.keys(env).length === 0) return rest;
  // A file, not the JSON: Windows Terminal does not keep a double quote in an argument.
  const file = join(signinFiles(paths.stateDir).settings, `${record.sessionId}.json`);
  atomicWrite(file, `${JSON.stringify({ env })}\n`, 0o600);
  return ["--resume", record.sessionId, "--settings", file, ...rest.slice(2)];
}

/**
 * The program that opens one tab: Windows Terminal, in one window for them all, or a console
 * window of its own. Windows Terminal splits its line at `;`, so each one is escaped.
 */
export function tabArgv(
  claude: string,
  words: readonly string[],
  folder: string,
  terminal: { wt: string | null; systemRoot: string },
): string[] {
  // npm's `claude.cmd` is no program: `cmd` runs it, and `call` keeps its quotes.
  const program = /\.(cmd|bat)$/i.test(claude) ? ["cmd.exe", "/d", "/c", "call", claude] : [claude];
  if (terminal.wt === null) {
    return [win32.join(terminal.systemRoot, "System32", "conhost.exe"), ...program, ...words];
  }
  const line = ["-w", COMMAND, "new-tab", "-d", folder, ...program, ...words];
  return [terminal.wt, ...line.map((one) => one.replaceAll(";", "\\;"))];
}

/**
 * Opens the plain sessions that were open when the PC went down; false when one could not be
 * started.
 */
async function openPlainSessions(
  paths: CliPaths,
  owed: readonly Owed[],
  holds: ReadonlyMap<string, "core" | "pane">,
  env: Env,
  deps: RunDeps,
  { dryRun, say }: RunOptions,
): Promise<boolean> {
  if (owed.length === 0) {
    say({ mark: "info", text: "No plain Claude session to bring back." });
    return true;
  }
  const claude = findClaude({ home: paths.home, platform: deps.platform, which: deps.which });
  if (claude === null) {
    say({
      mark: "warn",
      text: `claude was not found, so no tab was opened: ${String(owed.length)} session(s) wait. Install Claude Code, then run: ${COMMAND} signin run`,
    });
    return false;
  }
  const terminal = { wt: deps.which("wt.exe"), systemRoot: systemRootOf(env) };
  if (terminal.wt === null) {
    say({ mark: "info", text: "Windows Terminal is not installed: each session gets a window." });
  }
  const facts = { ...deps.processes, platform: deps.platform };
  // A mark is kept only while its session still has a record.
  const continued = new Map(
    [...readContinued(paths.stateDir)].filter(
      ([id]) => readOpenRecord(paths.stateDir, id) !== null,
    ),
  );
  let opened = 0;
  let started = true;
  for (const one of owed) {
    const { record } = one;
    const id = record.sessionId;
    const name = `${record.name} (${record.cwd})`;
    const leave = (why: string) => say({ mark: "warn", text: `Not opened: ${name}: ${why}.` });
    const hold = holds.get(id);
    if (hold !== undefined) {
      say({
        mark: "info",
        text:
          hold === "pane"
            ? `${name}: Herdr brings it back.`
            : `Not opened: ${name}: Herdr did not answer, and it may bring the session back.`,
      });
      continue;
    }
    if ("why" in one) {
      leave(one.why);
      continue;
    }
    if (opened > 0 && !dryRun) {
      await deps.sleep(opened % TABS_AT_ONCE === 0 ? BATCH_PAUSE_MS : TAB_PAUSE_MS);
    }
    // Looked at right before the tab: never two copies of one session.
    let live: Set<string>;
    try {
      live = new Set(liveSessions(paths.claudeConfigDir, facts).map((one) => one.sessionId));
    } catch (error) {
      say({ mark: "warn", text: `No more sessions opened: ${messageOf(error)}.` });
      break;
    }
    const current = readOpenRecord(paths.stateDir, id);
    if (live.has(id) || (current !== null && !openProcessGone(current, facts))) {
      say({ mark: "info", text: `${name}: it is open now.` });
      continue;
    }
    // A marker older than the record's last word is of a session that did start.
    const sinceRecord = (deps.now() - record.at) / 60_000;
    if (
      openedRecently(paths.stateDir, id, deps.now(), Math.min(OPENED_AGAIN_MINUTES, sinceRecord))
    ) {
      say({ mark: "info", text: `${name}: it was opened a moment ago.` });
      continue;
    }
    const cutOff = record.turn || recordWorking(record);
    const mark = continued.get(id);
    const stuck = cutOff && mark !== undefined && !turnEndedSince(one.file, mark);
    if (dryRun) {
      say({ mark: "info", text: `Would open ${name}${stuck ? ", idle" : ""}.` });
      opened += 1;
      continue;
    }
    const words = claudeWords(paths, record, cutOff && !stuck, one.route.set);
    const problem = deps.start(tabArgv(claude, words, one.folder, terminal), {
      cwd: one.folder,
      env,
    });
    if (problem !== null) {
      say({ mark: "warn", text: `Could not open ${name}: ${problem}` });
      started = false;
      continue;
    }
    opened += 1;
    markOpened(paths.stateDir, id, deps.now());
    say({ mark: "ok", text: `Opened ${name}.` });
    if (!cutOff) continued.delete(id);
    else if (!stuck) continued.set(id, deps.now());
    else {
      say({
        mark: "warn",
        text: `${name} waits for you: its turn was continued at the last sign-in and never finished.`,
      });
    }
    // Kept after each tab: the PC may go down again before the run ends.
    writeContinued(paths.stateDir, continued);
  }
  return started;
}

/** The whole run, once the lock is held; false when a session could not be opened. */
async function run(paths: CliPaths, deps: RunDeps, options: RunOptions): Promise<boolean> {
  const { say, dryRun } = options;
  const env = signinEnv(deps.env);
  if (!dryRun) dropOldSettings(paths.stateDir);
  const facts = { ...deps.processes, platform: deps.platform };
  const { records, damaged } = listOpenRecords(paths.stateDir);
  for (const file of damaged) {
    say({ mark: "warn", text: `Skipped a damaged open-session record: ${file}` });
  }
  const waiting = records
    .filter(
      (record) =>
        returnOf(record, deps.platform) === "back" &&
        openProcessGone(record, facts) &&
        !openRecordExpired(record, deps.now()) &&
        // A session with no turn yet has no conversation to resume.
        (record.finished || record.turn || recordWorking(record)),
    )
    .sort((a, b) => b.at - a.at);
  const herdrHere = deps.which("hc") !== null;
  const resumable = listResumeRecords(paths.stateDir);

  const gateway = gatewayReader(paths, env);
  const owed = waiting.map((record) => owedOf(paths.projectsDir, gateway, record));
  const usesRouter =
    owed.some((one) => "route" in one && one.route.router) ||
    (herdrHere && resumable.some((record) => gateway.usesRouter(record.cwd)));
  if (usesRouter && !dryRun) {
    const port = Number(new URL(gateway.routerUrl(paths.home)).port);
    const up = await waitForRouter(
      port,
      { fetch: deps.fetch, now: deps.now, sleep: deps.sleep },
      ROUTER_WAIT_MS,
    );
    if (!up) {
      say({
        mark: "warn",
        text: `The gateway's router did not answer in ${ROUTER_WAIT_MS / 1000} seconds. Sessions that use it will retry. Check it with: ${COMMAND} gateway status`,
      });
    }
  }

  let holds: ReadonlyMap<string, "core" | "pane"> = new Map();
  if (!herdrHere) {
    say({ mark: "info", text: "Herdr is not installed: only plain sessions come back." });
  } else {
    const hcOn = (socket: string) => hcOnSocket(socket, env, deps.hc, deps.platform);
    await bringHerdrBack(resumable, deps.hc(env), hcOn, deps, options);
    const herdr = readHerdr(
      resumable,
      new Set(resumable.map((record) => record.sessionId)),
      hcOn,
      paths.claudeConfigDir,
    );
    holds = herdr.holds;
    let live: string[] = [];
    try {
      live = liveSessions(paths.claudeConfigDir, facts).map((one) => one.sessionId);
      const skip = new Set([...holds.keys(), ...live, ...waiting.map((one) => one.sessionId)]);
      reportShells(resumable, skip, herdr.linked, hcOn, env, deps, say);
    } catch (error) {
      say({ mark: "warn", text: `Herdr's shell terminals were not checked: ${messageOf(error)}` });
    }
  }

  return await openPlainSessions(paths, owed, holds, env, deps, options);
}

const OFF = `Signin is off, so nothing is brought back. Turn it on with: ${COMMAND} signin on`;

/**
 * One run of `signin run`: passed over when `signin skip` asked, never two at once, and every
 * line kept in the log and for `signin status`. False when something failed.
 */
export async function signinRun(
  paths: CliPaths,
  deps: RunDeps,
  options: RunOptions,
): Promise<boolean> {
  if (options.dryRun) {
    if (readAnswer(paths.stateDir) === "no") options.say({ mark: "info", text: OFF });
    if (skipAsked(paths.stateDir)) {
      options.say({ mark: "info", text: "The next run is passed over (signin skip)." });
    }
    return await run(paths, deps, options);
  }
  const lines: RunLine[] = [];
  const say = (line: RunLine) => {
    lines.push(line);
    options.say(line);
  };
  const keep = () => {
    writeLastRun(paths.stateDir, { at: deps.now(), lines });
    appendLog(paths.stateDir, deps.now(), lines);
  };
  try {
    return await withLock(
      signinFiles(paths.stateDir).folder,
      async () => {
        try {
          if (skipAsked(paths.stateDir)) {
            clearSkip(paths.stateDir);
            say({ mark: "info", text: "Passed over this run, as signin skip asked." });
            return true;
          }
          if (readAnswer(paths.stateDir) === "no") {
            say({ mark: "info", text: OFF });
            return true;
          }
          return await run(paths, deps, { ...options, say });
        } catch (error) {
          // At sign-in nobody watches: the line is what `signin status` shows.
          say({ mark: "warn", text: `The run stopped: ${messageOf(error)}` });
          return false;
        } finally {
          keep();
        }
      },
      { waitMs: 0 },
    );
  } catch (error) {
    if (!(error instanceof LockBusyError)) throw error;
    const line: RunLine = {
      mark: "info",
      text: "Another signin run is at work, so this one did nothing.",
    };
    options.say(line);
    appendLog(paths.stateDir, deps.now(), [line]);
    return true;
  }
}
