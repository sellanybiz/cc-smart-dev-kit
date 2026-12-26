/**
 * Lists saved sessions and reopens stopped sessions in a supported terminal. Which were open comes
 * from the open-session records first (`open-records.ts`), and from the session files' times for
 * the sessions that have none.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CliPaths } from "../cli/paths";
import { createOut } from "../cli/ui/out";
import { terminalPrompts } from "../cli/ui/prompt";
import { currentTerminal } from "../cli/ui/terminal";
import { messageOf } from "../error-message";
import {
  type ProjectGatewayState,
  projectGatewayState,
  urlMeaning,
} from "../gateway/project-state";
import { normalizedBaseUrl } from "../gateway/settings";
import {
  coreStopped,
  HcError,
  type HcRunner,
  hcGet,
  hcRunnerWith,
  type Terminal,
  terminalEnded,
} from "../herdr/hc";
import { KIT_INDEPENDENT, KIT_LEAD } from "../herdr/labels";
import { holdsClaudeSession } from "../herdr/pane-life";
import {
  listResumeRecords,
  modelToken,
  type ResumeRecord,
  resumeArgv,
  resumeCommandOf,
} from "../herdr/resume";
import { type ListedWorktree, listWorktrees, realPath } from "../hooks/git";
import { liveSessions, sessionRecordOf } from "../hooks/sessions";
import { callClaude, findClaude } from "../machine/claude";
import { locateCheckout } from "../project/resolve";
import { atomicWrite } from "../setup/write";
import {
  FINISHED_SESSION_AGE_MS,
  readFinishedSessions,
  readSessionAgents,
  type SessionAgentRow,
  sessionsClaudeDeps,
} from "./finished";
import {
  listOpenRecords,
  type OpenProcessFacts,
  type OpenRecord,
  openProcessGone,
  openRecordExpired,
  readOpenRecord,
  returnOf,
} from "./open-records";
import {
  belongsToRepo,
  closedWithWindow,
  damagedRecordLine,
  describeSession,
  desktopLaunch,
  HERDR_HOLD_WORDS,
  type HerdrHold,
  isSessionId,
  pickReopenTerminal,
  projectFolderName,
  ROUTE_LOST,
  type SavedSession,
  sessionLabel,
  sessionsToReopen,
  stoppedByRestart,
  windowsTerminalCommand,
  withoutSessionVariables,
  worktreeProjectFolders,
  xfceTerminalCommand,
} from "./saved-sessions";

/** A session used in the last two days keeps its saved tab. */
const PIN_HOURS = 48;
/** `--open` brings back sessions that were in use this long before the machine started. */
const RESTORE_HOURS = 12;
/** Claude Code repeats a session's name and folder all through its file. */
const TAIL_BYTES = 512 * 1024;

function readTail(path: string, size: number): string {
  const start = Math.max(0, size - TAIL_BYTES);
  const buffer = Buffer.alloc(size - start);
  const file = openSync(path, "r");
  try {
    readSync(file, buffer, 0, buffer.length, start);
  } finally {
    closeSync(file);
  }
  return buffer.toString("utf8");
}

/** One session file under `projects/<folder>/`: `<id>.jsonl`. */
interface SessionFile {
  id: string;
  path: string;
  /** When it was last written, in milliseconds. */
  lastWrite: number;
  size: number;
}

/** One project folder's session files, newest first; none when the folder cannot be read. */
function sessionFiles(projectsDir: string, folder: string): SessionFile[] {
  let names: string[];
  try {
    names = readdirSync(join(projectsDir, folder));
  } catch {
    // Not a folder, or gone since the listing.
    return [];
  }
  const files: SessionFile[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const path = join(projectsDir, folder, name);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile()) continue;
    files.push({
      id: name.slice(0, -".jsonl".length),
      lastWrite: stat.mtimeMs,
      path,
      size: stat.size,
    });
  }
  return files.sort((a, b) => b.lastWrite - a.lastWrite);
}

/** What one session file's end says (`describeSession`). */
function readSession(file: SessionFile): SavedSession {
  return describeSession(readTail(file.path, file.size), {
    id: file.id,
    lastWrite: file.lastWrite,
  });
}

/**
 * Every folder Claude Code's saved sessions name, once each, with the newest time one of its
 * session records was written: the folder the newest session of each project folder last
 * worked in. One tail per project folder, so a machine with thousands of sessions reads one
 * file per folder. A project folder whose newest session names no folder is left out, and a
 * folder two project folders name once keeps the newer time.
 *
 * `setup` and `update` read the folders (`sessionWorkFolders`) to find the repos the person
 * works in (`src/update/retired-repos.ts`); the portal's Projects page reads the times too.
 */
export function sessionWorkFolderTimes(
  projectsDir: string,
): { folder: string; lastWrite: number }[] {
  if (!existsSync(projectsDir)) return [];
  const folders = new Map<string, number>();
  for (const folder of readdirSync(projectsDir)) {
    const newest = sessionFiles(projectsDir, folder)[0];
    if (newest === undefined) continue;
    const worked = readSession(newest).folder;
    if (worked === null) continue;
    folders.set(worked, Math.max(folders.get(worked) ?? 0, newest.lastWrite));
  }
  return [...folders].map(([folder, lastWrite]) => ({ folder, lastWrite }));
}

/**
 * Every folder Claude Code's saved sessions name, once each (the folders of
 * `sessionWorkFolderTimes`, without their times).
 */
export function sessionWorkFolders(projectsDir: string): string[] {
  return sessionWorkFolderTimes(projectsDir).map((worked) => worked.folder);
}

/**
 * This project's sessions written since `since`, newest first. `listed` is git's worktree list
 * for the project: the caller reads it (the command with `listWorktrees`, the portal without
 * blocking), so a worktree a project's own WorktreeCreate hook put outside `.claude/worktrees`
 * still counts, by its exact folder, also when it is reached through a link. Null when git could
 * not say: then only the main checkout and the default folder count. `recorded` names sessions
 * (by id, with the name their open-session record holds) listed whatever their age or title.
 */
export function savedSessions(
  projectsDir: string,
  mainCheckout: string,
  since: number,
  listed: readonly ListedWorktree[] | null = null,
  recorded: ReadonlyMap<string, string> = new Map(),
): SavedSession[] {
  if (!existsSync(projectsDir)) return [];
  const sessions: SavedSession[] = [];
  const worktrees = worktreeFolders(listed);
  for (const folder of readdirSync(projectsDir)) {
    if (!belongsToRepo(folder, mainCheckout, worktrees)) continue;
    for (const file of sessionFiles(projectsDir, folder)) {
      const known = recorded.get(file.id);
      if (known === undefined && file.lastWrite < since) continue;
      const session = readSession(file);
      const name = session.name ?? known ?? null;
      // A session Claude never titled is a one-shot run (`claude -p`), not one to come back to.
      // The id must be a session id (letters, digits and dashes): it goes into a shell command
      // (`xfceTerminalCommand`) and names `--open`'s marker file, and a file
      // name on disk is not a promise about its content.
      if (name !== null && isSessionId(session.id)) sessions.push({ ...session, name });
    }
  }
  return sessions.sort((a, b) => b.lastWrite - a.lastWrite);
}

/** The project folder names of git's listed worktrees, each also by its real path. */
function worktreeFolders(listed: readonly ListedWorktree[] | null): Set<string> {
  return worktreeProjectFolders((listed ?? []).flatMap((one) => [one.path, realPath(one.path)]));
}

/**
 * The open-session records of this project's sessions, by session id. A record too old to matter
 * whose process is gone is left out.
 */
function projectRecords(
  records: readonly OpenRecord[],
  mainCheckout: string,
  listed: readonly ListedWorktree[] | null,
  facts: OpenProcessFacts,
  now: number,
): Map<string, OpenRecord> {
  // The main checkout among them, so a drive letter or a slash spelled another way still counts.
  const folders = new Set([
    ...worktreeFolders(listed),
    ...worktreeProjectFolders([mainCheckout, realPath(mainCheckout)]),
  ]);
  return new Map(
    records
      .filter(
        (record) =>
          belongsToRepo(
            projectFolderName(record.mainCheckout ?? record.cwd),
            mainCheckout,
            folders,
          ) && !(openRecordExpired(record, now) && openProcessGone(record, facts)),
      )
      .map((record) => [record.sessionId, record]),
  );
}

/**
 * The `launch` options that give a resumed session the route it had (`had`), where a plain
 * `claude` would take `plain`; none when both agree. Null when no option can: another address.
 */
export function launchRoute(
  had: string | null,
  plain: string | null,
  routerUrl: string,
): string[] | null {
  const was = urlMeaning(had, routerUrl);
  const is = urlMeaning(plain, routerUrl);
  const anthropic = (state: string) => state === "default" || state === "off";
  if (anthropic(was.state)) return anthropic(is.state) ? [] : ["--no-gateway"];
  if (was.state === "on") {
    if (is.state === "on" && is.profile === was.profile) return [];
    return was.profile === null ? ["--gateway"] : ["--profile", was.profile];
  }
  return had !== null && plain !== null && normalizedBaseUrl(had) === normalizedBaseUrl(plain)
    ? []
    : null;
}

/**
 * A recorded session's resume, taken from Herdr's own contract (`resumeArgv`): the words after
 * `claude`, and the variables its resume sets. Without `continueIt` it comes back idle, with no
 * variable and no turn on the background note.
 */
export function resumeParts(
  id: string,
  record: OpenRecord | undefined,
  continueIt: boolean,
): { args: string[]; env: Record<string, string> } {
  const idle = !continueIt;
  const command =
    record === undefined
      ? { background: false, idle, mode: null, model: null }
      : resumeCommandOf({
          ...record,
          model: modelToken(record.model),
          child: null,
          continued: idle,
        });
  const words = resumeArgv("win32", id, null, command).slice(1);
  // Windows carries the variables in `--settings`: each caller sets them its own way.
  const at = words.indexOf("--settings");
  if (at === -1) return { args: words, env: {} };
  return {
    args: [...words.slice(0, at), ...words.slice(at + 2)],
    env: { ...JSON.parse(words[at + 1] ?? "{}").env },
  };
}

/**
 * What reopens a session: Claude's own resume, through `launch` when `route` names one. A record
 * gives the permission mode back, and the model of a session cut before its first turn finished.
 * Every word is a plain token: they go into a command line.
 */
function resumeWords(
  id: string,
  record: OpenRecord | undefined,
  route: readonly string[],
  command: string,
): string[] {
  const claude = resumeParts(id, record, false).args;
  return route.length === 0
    ? ["claude", ...claude]
    : [command, "launch", ...route, "--", ...claude];
}

/**
 * The folder to resume a recorded session in: the one whose project folder holds its
 * conversation. The record's own folder first, then the main checkout.
 */
export function resumePlace(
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

/** Time allowed for the terminal to hand a window to an existing process. */
const HANDOVER_MS = 3000;

/**
 * How long after `--open` opened a session another run leaves it alone. A resumed session
 * takes a moment to write to its own file — and to appear in Claude Code's running-session
 * records — so a second `--open` right after the first would open a second copy of it.
 */
export const OPENED_AGAIN_MINUTES = 5;

/** Where `--open` records what it opened: `<stateDir>/sessions-opened/<session id>`. */
export function openedMarkerFile(stateDir: string, id: string): string {
  return join(stateDir, "sessions-opened", id);
}

/**
 * Did `--open` open this session in the last `minutes`? The marker holds the time it was
 * opened; one that does not read, or is older than the window, does not count.
 */
export function openedRecently(
  stateDir: string,
  id: string,
  now: number,
  minutes = OPENED_AGAIN_MINUTES,
): boolean {
  const file = openedMarkerFile(stateDir, id);
  if (!existsSync(file)) return false;
  let text: string;
  try {
    text = readFileSync(file, "utf8").trim();
  } catch {
    // A marker that cannot be read is no proof of anything: open the session.
    return false;
  }
  const at = Date.parse(text);
  return !Number.isNaN(at) && now - at < minutes * 60_000;
}

/** Record that `--open` opened this session, so a quick second run skips it. */
export function markOpened(stateDir: string, id: string, now: number): void {
  atomicWrite(openedMarkerFile(stateDir, id), `${new Date(now).toISOString()}\n`, 0o600);
  // The markers are short-lived: this session's old one was just replaced, and another
  // session's is past its window by now. Removing them keeps one small file per session
  // opened in the last few minutes, and nothing for good.
  const dir = dirname(openedMarkerFile(stateDir, id));
  for (const name of readdirSync(dir)) {
    if (name === id || openedRecently(stateDir, name, now)) continue;
    rmSync(join(dir, name), { force: true });
  }
}

/** Takes a session's marker back: its window did not open, so it can be opened again. */
export function unmarkOpened(stateDir: string, id: string): void {
  rmSync(openedMarkerFile(stateDir, id), { force: true });
}

/**
 * Whether the marker of `--open` or of the sign-in run still holds a session back. One from before
 * `since` (this sign-in, or the machine's start) is of a window that went with it, and one older
 * than the record's last word is of a session that did start.
 */
function heldByMarker(
  stateDir: string,
  id: string,
  now: number,
  recordAt: number | undefined,
  since: number | null,
): boolean {
  const ages = [recordAt, since].flatMap((at) => (at == null ? [] : [(now - at) / 60_000]));
  return openedRecently(stateDir, id, now, Math.min(OPENED_AGAIN_MINUTES, ...ages));
}

/** Whether the record's process runs. With no start time, a pid alone says it only on Windows. */
function recordHeld(record: OpenRecord, facts: OpenProcessFacts): boolean {
  return (
    (record.procStart !== null || facts.platform === "win32") && !openProcessGone(record, facts)
  );
}

/**
 * Why a session must not be opened now, in the words that say it, or null. `sessions --open` and
 * the sign-in run ask it again right before each window: the other one may be opening the same
 * sessions. `since`: a marker from before it does not count (`heldByMarker`). Throws when a
 * running session's record does not read.
 */
export function openElsewhere(
  paths: CliPaths,
  sessionId: string,
  facts: OpenProcessFacts,
  now: number,
  since: number | null,
): string | null {
  const record = readOpenRecord(paths.stateDir, sessionId);
  if (
    (record !== null && recordHeld(record, facts)) ||
    liveSessions(paths.claudeConfigDir, facts).some((one) => one.sessionId === sessionId)
  )
    return "it is open now";
  return heldByMarker(paths.stateDir, sessionId, now, record?.at, since)
    ? "it was opened a moment ago"
    : null;
}

/** How often a record that does not read is read, and the pause between. */
const RECORD_READS = 4;
const RECORD_READ_PAUSE_MS = 500;

/**
 * `read`, tried again after a pause while it throws: a running session's record that Claude Code
 * is writing reads well a moment later. The last error is thrown.
 *
 * Similar to `src/setup/write.ts:renameOver`; not shared yet: that one is synchronous and tries
 * again only while Windows holds its target (code-structure § 5).
 */
export async function readSettled<T>(
  read: () => T,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  for (let tries = 1; tries < RECORD_READS; tries += 1) {
    try {
      return read();
    } catch {
      await sleep(RECORD_READ_PAUSE_MS);
    }
  }
  return read();
}

/**
 * hc, asked about the core that holds a terminal: the socket a resume record names (`HC_SOCKET`
 * is the variable hc's client reads). A socket that is gone is a core that is down, and hc is not
 * run: it starts a stopped core, and a read of the sessions must not.
 */
export function hcOnSocket(
  socket: string,
  env: Record<string, string | undefined> = process.env,
  runnerWith: typeof hcRunnerWith = hcRunnerWith,
  platform: NodeJS.Platform = process.platform,
): HcRunner {
  const on = runnerWith({ ...env, HC_SOCKET: socket });
  return (args, opts) => {
    if (coreStopped(socket, platform, on))
      throw new HcError("unreachable", `The core at ${socket} is not running.`);
    return on(args, opts);
  };
}

/** What the Herdr resume records say of the sessions that could be opened again. */
interface HerdrView {
  /** The sessions Herdr brings back by itself, and why `--open` leaves them. */
  holds: Map<string, HerdrHold>;
  /** The newest terminal of a linked child, by session id: `herdr resume` brings it back. */
  linked: Map<string, string>;
}

/**
 * Whether the Claude process of a terminal that runs Claude runs another session than the one
 * the record names. Claude Code's own record of that process (`<config>/sessions/<pid>.json`)
 * says which session it runs. The processes hc names come first, then the one the resume record
 * was made for: after a resume on Windows hc shows only its own helper in front, never Claude.
 * A process with no record there and one whose record cannot be read are no proof of another
 * session.
 */
function runsOtherSession(
  record: ResumeRecord,
  terminal: Terminal,
  claudeConfigDir: string,
): boolean {
  const pids = new Set(
    [terminal.foreground?.pid, terminal.pid, record.pid].filter((pid) => pid != null),
  );
  for (const pid of pids) {
    try {
      const running = sessionRecordOf(claudeConfigDir, pid);
      if (running !== null) return running.sessionId !== record.sessionId;
    } catch {
      // A record that cannot be read says nothing: Herdr keeps the session.
    }
  }
  return false;
}

/**
 * Whether Herdr brings this record's session back. A terminal that holds a Claude session
 * (`holdsClaudeSession`: Claude runs in it, or it is kept and on its way back) is `pane`; without
 * `keep` Herdr brings nothing back, so a shell prompt or an exited Claude there holds nothing. A core
 * that is down or does not answer is `core`, and so is a core whose socket is there while hc
 * cannot run here: a core may run and bring the session back, and a second copy beside it would
 * fight the first. A terminal the core does not list, a finished one, a shell and one that runs
 * another session are no one's to bring back. `answered` takes the labels hc gives for the terminal.
 */
function holdOf(
  record: ResumeRecord,
  hcOn: (socket: string) => HcRunner,
  downCores: Set<string>,
  claudeConfigDir: string,
  answered: Record<string, string>,
): HerdrHold | null {
  if (downCores.has(record.socket)) return "core";
  try {
    const terminal = hcGet(hcOn(record.socket), record.address);
    Object.assign(answered, terminal.labels);
    if (!holdsClaudeSession(terminal)) return null;
    return runsOtherSession(record, terminal, claudeConfigDir) ? null : "pane";
  } catch (error) {
    if (!(error instanceof HcError)) throw error;
    if (terminalEnded(error)) return null;
    downCores.add(record.socket);
    return "core";
  }
}

/**
 * Whether a record is a lead's child, the one rule `herdr resume` owns a record by: a lead label,
 * and not independent. The record's labels and the ones hc gave for the terminal both count. The
 * launch facts do not: an independent session has them too.
 */
function isLinkedChild(record: ResumeRecord, answered: Record<string, string>): boolean {
  const labels = { ...record.labels, ...answered };
  return !!labels[KIT_LEAD] && !labels[KIT_INDEPENDENT];
}

/**
 * Asks each record's core about its terminal, for the records that name one of `candidates`
 * (sessions used in the last `PIN_HOURS`). A core that fails to answer is asked once: its
 * sessions come back when it starts. That promise ends with the candidate list: a session the
 * core has not brought back for `PIN_HOURS` is no longer listed. The record's own age is no
 * measure: a lead's record is written only when its session starts or its agents change.
 */
export function readHerdr(
  records: readonly ResumeRecord[],
  candidates: ReadonlySet<string>,
  hcOn: (socket: string) => HcRunner,
  claudeConfigDir: string,
): HerdrView {
  const view: HerdrView = { holds: new Map(), linked: new Map() };
  const downCores = new Set<string>();
  const newestFirst = records
    .filter((record) => candidates.has(record.sessionId))
    .sort((a, b) => b.at - a.at);
  for (const record of newestFirst) {
    const answered: Record<string, string> = {};
    const hold = holdOf(record, hcOn, downCores, claudeConfigDir, answered);
    // A terminal that has it beats a core that is down.
    if (hold !== null && (hold === "pane" || !view.holds.has(record.sessionId)))
      view.holds.set(record.sessionId, hold);
    if (isLinkedChild(record, answered) && !view.linked.has(record.sessionId))
      view.linked.set(record.sessionId, record.address);
  }
  return view;
}

export interface SessionsDeps {
  agents?: () => null | SessionAgentRow[];
  confirm?: (question: string) => boolean;
  /** hc on the core behind a socket (`hcOnSocket`); tests give a fake. */
  hcOnSocket?: (socket: string) => HcRunner;
  runClaude?: (args: string[]) => number;
  /** Runs a command and says whether it worked; the opener never reads a terminal. */
  spawnDetached: (
    argv: string[],
    env: Record<string, string | undefined>,
  ) => { exited: Promise<number> };
  which: (command: string) => null | string;
  sleep: (ms: number) => Promise<void>;
  /** The command a person runs (the launcher), for the "run this again" lines. */
  command: string;
  now: number;
  platform: NodeJS.Platform;
  uptimeSeconds: number;
  /** The shell's own variables; left out, this process's. */
  env?: Record<string, string | undefined>;
  /** What judges a recorded session's process; left out, the machine is asked. */
  processes?: Omit<OpenProcessFacts, "platform">;
}

/** Opens a terminal window and waits for its launch or handover result. */
async function openOnDesktop(
  command: string[],
  env: Record<string, string | undefined>,
  options: { outlivesCommand: boolean },
  deps: SessionsDeps,
): Promise<boolean> {
  const launch = desktopLaunch(command, {
    outlivesCommand: options.outlivesCommand,
    systemdRun: deps.which("systemd-run") !== null,
  });
  const child = deps.spawnDetached(launch, env);
  const outcome = await Promise.race([child.exited, deps.sleep(HANDOVER_MS).then(() => "showing")]);
  return outcome === "showing" || outcome === 0;
}

function clock(time: number): string {
  return new Date(time).toLocaleString("en-GB", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
}

export interface SessionsOptions {
  /** `--open`: reopen sessions stopped by restart/window close. */
  open: boolean;
  /** `--dry-run`: with `--open`, says what it would open and opens nothing. */
  dryRun: boolean;
  finished?: boolean;
  /** Limit --finished --remove to these exact short ids. */
  ids?: string[];
  remove?: boolean;
  yes?: boolean;
}

/** The finished background sessions: listed, and with `--remove` removed by `claude rm`. The exit code. */
function finishedPart(
  paths: CliPaths,
  options: SessionsOptions,
  deps: SessionsDeps,
  cwd: string,
  out: ReturnType<typeof createOut>,
  term: ReturnType<typeof currentTerminal>,
): number {
  const context = sessionsClaudeDeps(paths, deps.platform, deps.which);
  const agents = deps.agents ?? (() => readSessionAgents(context, cwd));
  const read = () => readFinishedSessions(paths, { agents, now: deps.now });
  const initial = read();
  if (initial.error !== null) {
    out.line("fail", initial.error);
    return 1;
  }
  const requested = new Set(options.ids ?? []);
  if ([...requested].some((id) => !initial.sessions.some((row) => row.id === id))) {
    out.line(
      "fail",
      "A named session is not an eligible finished session. Read sessions --finished again; nothing removed.",
    );
    return 1;
  }
  const sessions =
    requested.size === 0
      ? initial.sessions
      : initial.sessions.filter((row) => requested.has(row.id));
  if (sessions.length === 0) {
    out.line("info", "No finished background sessions older than one day.");
    return 0;
  }
  out.heading("Finished background sessions older than one day");
  for (const row of sessions)
    out.line("info", `${row.name} — ${row.folder} — ${finishedAge(row.ageMs)}`);
  if (!options.remove) return 0;
  if (!options.yes) {
    const confirm =
      deps.confirm ?? ((question: string) => terminalPrompts(term)?.confirm(question) ?? false);
    if (
      !confirm(
        `Remove these ${sessions.length} finished sessions with claude rm? A registered or locked worktree must be cleared first.`,
      )
    ) {
      out.line(
        "info",
        `Nothing removed. Use ${deps.command} sessions --finished --remove --yes to confirm without a terminal.`,
      );
      return 0;
    }
  }
  let removed = 0;
  let failed = false;
  for (const row of sessions) {
    // The person may resume a session while the question is open.
    // Re-read agent view, role records and the terminal timestamp immediately before each rm.
    const current = read();
    if (current.error !== null) {
      out.line("fail", current.error);
      return 1;
    }
    if (!current.sessions.some((one) => one.id === row.id && one.sessionId === row.sessionId)) {
      out.line("info", `Kept ${row.name}: it is no longer an eligible finished session.`);
      continue;
    }
    const result =
      deps.runClaude === undefined
        ? (() => {
            const binary = findClaude(context);
            if (binary === null) return { code: 1, detail: "claude is not on PATH" };
            const called = callClaude(context, binary, ["rm", row.id], cwd);
            if (!called.ok) return { code: 1, detail: called.why };
            const output = [called.run.stderr.trim(), called.run.stdout.trim()]
              .filter((line) => line !== "")
              .join("\n");
            return {
              code: called.run.timedOut ? 1 : (called.run.exitCode ?? 1),
              detail: [called.run.timedOut ? "claude rm timed out" : "", output]
                .filter((line) => line !== "")
                .join("\n"),
            };
          })()
        : { code: deps.runClaude(["rm", row.id]), detail: "" };
    if (result.code !== 0) {
      out.line(
        "fail",
        `Could not remove ${row.name} (${row.id}, exit ${result.code})${result.detail === "" ? "." : `: ${result.detail}`}`,
        {
          fix: `Check claude agents --json --all. Clear a registered or locked worktree with ${deps.command} worktrees --clean from its repository's main checkout, or ExitWorktree, then retry ${deps.command} sessions --finished --remove.`,
        },
      );
      failed = true;
      continue;
    }
    removed++;
  }
  out.line("info", `Removed ${removed} finished session(s).`);
  return failed ? 1 : 0;
}

function finishedAge(ms: number): string {
  const days = Math.floor(ms / FINISHED_SESSION_AGE_MS);
  const hours = Math.floor((ms % FINISHED_SESSION_AGE_MS) / 3_600_000);
  return `${days}d ${hours}h ago`;
}

/**
 * The sessions command. `cwd` is the folder it runs in; the project (its worktrees included)
 * comes from there.
 */
export async function runSessions(
  paths: CliPaths,
  options: SessionsOptions,
  deps: SessionsDeps,
  cwd: string = process.cwd(),
): Promise<number> {
  if (
    ((options.ids?.length ?? 0) > 0 && (!options.finished || !options.remove)) ||
    (options.ids?.some((id) => !/^[0-9a-f]{8}$/.test(id)) ?? false) ||
    (options.remove && !options.finished) ||
    (options.yes && !options.remove) ||
    (options.finished && (options.open || options.dryRun))
  ) {
    console.error(
      "Use sessions --finished [--remove [--yes]] separately from --open and --dry-run.",
    );
    return 2;
  }
  if (options.finished) {
    const term = currentTerminal(process.env);
    return finishedPart(paths, options, deps, resolve(cwd), createOut(term), term);
  }
  // The main checkout, so a run inside a worktree still lists every session of the project.
  let mainCheckout = resolve(cwd);
  try {
    const checkout = locateCheckout(cwd, { env: process.env });
    if (checkout !== null) mainCheckout = checkout.mainCheckout ?? checkout.root;
  } catch {
    // Outside git, or a main checkout git cannot find: the folder itself is the project.
  }

  const projectsDir = paths.projectsDir;
  const machineStartedAt = deps.now - deps.uptimeSeconds * 1000;
  let listed: ListedWorktree[] | null = null;
  try {
    listed = listWorktrees(mainCheckout, process.env);
  } catch {
    // Outside git, or git cannot list: the main checkout and the default folder still count.
  }
  const facts: OpenProcessFacts = { ...deps.processes, platform: deps.platform };
  const open = listOpenRecords(paths.stateDir);
  for (const file of open.damaged) console.log(damagedRecordLine(file));
  const recorded = projectRecords(open.records, mainCheckout, listed, facts, deps.now);
  // The ones a record says to bring back are listed however long ago they were used.
  const owed = [...recorded.values()].filter(
    (record) => returnOf(record, deps.platform) === "back",
  );
  const since = deps.now - PIN_HOURS * 3_600_000;
  const sessions = savedSessions(
    projectsDir,
    mainCheckout,
    since,
    listed,
    new Map(owed.map((record) => [record.sessionId, record.name])),
  );
  // A session started in a subfolder keeps its conversation outside the project's own folders.
  const elsewhere = new Map<string, string>();
  const notPlaced = new Map<string, string>();
  const inProject = new Set(sessions.map((session) => session.id));
  for (const record of owed) {
    if (inProject.has(record.sessionId)) continue;
    const place = resumePlace(projectsDir, record);
    if ("why" in place) {
      notPlaced.set(record.sessionId, place.why);
      continue;
    }
    const stat = statSync(place.file);
    const session = readSession({
      id: record.sessionId,
      path: place.file,
      lastWrite: stat.mtimeMs,
      size: stat.size,
    });
    sessions.push({ ...session, name: session.name ?? record.name });
    elsewhere.set(record.sessionId, place.folder);
  }
  sessions.sort((a, b) => b.lastWrite - a.lastWrite);
  const folderOf = (id: string): string => elsewhere.get(id) ?? mainCheckout;

  /**
   * The sessions running right now, from Claude Code's own records. A resumed session may not
   * have written to its file yet, and opening it would start a second copy. Null when a
   * running session's record does not read: then nothing is opened.
   */
  function openNow(): null | Set<string> {
    try {
      const live = liveSessions(paths.claudeConfigDir, facts).map((session) => session.sessionId);
      const held = [...recorded.values()].filter((record) => recordHeld(record, facts));
      return new Set([...live, ...held.map((record) => record.sessionId)]);
    } catch {
      return null;
    }
  }
  const running = openNow();
  const herdr = readHerdr(
    listResumeRecords(paths.stateDir),
    new Set(
      sessions.map((session) => session.id).filter((sessionId) => running?.has(sessionId) !== true),
    ),
    deps.hcOnSocket ?? hcOnSocket,
    paths.claudeConfigDir,
  );
  /** What the session's record says; undefined with no record, or for a session open now. */
  function recordSays(id: string): ReturnType<typeof returnOf> | undefined {
    const record = recorded.get(id);
    if (record === undefined || running === null || running.has(id)) return undefined;
    return returnOf(record, deps.platform);
  }

  const withWindow = new Set(
    running === null
      ? []
      : closedWithWindow(
          sessions.filter((session) => !running.has(session.id)),
          machineStartedAt,
        ),
  );
  /**
   * A session closed together with others since the machine started: its window went. The sign-in
   * run leaves a window closed with the X alone; `--open` is the person asking for it back.
   */
  const closedWithItsWindow = (session: SavedSession) =>
    withWindow.has(session) && recorded.get(session.id)?.end?.reason !== "gone";

  // The record decides first, the guess for the rest. A session this command opened a moment ago
  // is left out: it is running now, or starting, and opening it again starts a second copy of it.
  const held = new Set(herdr.holds.keys());
  const stoppedToOpen =
    running === null
      ? []
      : [
          ...sessions.filter((one) => recordSays(one.id) === "back" && !held.has(one.id)),
          ...sessionsToReopen(sessions, running, held, machineStartedAt, RESTORE_HOURS).filter(
            (one) => {
              const says = recordSays(one.id) ?? "guess";
              return says === "guess" || (says === "closed" && closedWithItsWindow(one));
            },
          ),
        ].filter(
          (session) =>
            !heldByMarker(
              paths.stateDir,
              session.id,
              deps.now,
              recorded.get(session.id)?.at,
              machineStartedAt,
            ),
        );

  // What a new window inherits: nothing of the session this command may run in.
  const windowEnv = withoutSessionVariables(deps.env ?? process.env);
  const gateways = new Map<string, ProjectGatewayState>();
  /** What reopens a session; `blocked` when it ran on a base URL nothing here can set again. */
  function reopening(id: string): { words: string[]; blocked: boolean } {
    const record = recorded.get(id);
    if (record === undefined)
      return { words: resumeWords(id, record, [], deps.command), blocked: false };
    // The settings of the folder it resumes in are the ones Claude Code reads.
    const folder = folderOf(id);
    let gateway = gateways.get(folder);
    if (gateway === undefined) {
      gateway = projectGatewayState(folder, {
        configPath: paths.gatewayConfigFile,
        settingsFile: paths.settingsFile,
      });
      gateways.set(folder, gateway);
    }
    const shell = windowEnv.ANTHROPIC_BASE_URL || null;
    const route = launchRoute(record.baseUrl, gateway.effective.url ?? shell, gateway.routerUrl);
    return { words: resumeWords(id, record, route ?? [], deps.command), blocked: route === null };
  }

  // A lead's child comes back with `herdr resume`, which keeps its link; a plain window loses it.
  const plain = stoppedToOpen.filter((session) => !herdr.linked.has(session.id));
  const toOpen = plain.filter((session) => !reopening(session.id).blocked);
  const blocked = plain.length - toOpen.length;
  const toResume = stoppedToOpen.filter((session) => herdr.linked.has(session.id));
  // A session that was used and open, with no conversation to resume: said, never dropped in
  // silence.
  const listedIds = new Set(sessions.map((session) => session.id));
  const unfound = owed.filter(
    (record) =>
      !listedIds.has(record.sessionId) && running?.has(record.sessionId) === false && record.used,
  );
  const stopped = new Set(
    running === null
      ? []
      : stoppedByRestart(
          sessions.filter((session) => !running.has(session.id)),
          machineStartedAt,
          RESTORE_HOURS,
        ),
  );

  for (const record of unfound) {
    console.log(
      `Not opened: ${record.name} (${record.cwd}): ${notPlaced.get(record.sessionId) ?? ""}.`,
    );
  }
  if (sessions.length === 0) {
    console.log(
      `No Claude session of this project was used in the last ${String(PIN_HOURS)} hours.`,
    );
    return 0;
  }

  function stateOf(session: SavedSession): string {
    if (running?.has(session.id) === true) return "open now";
    const hold = herdr.holds.get(session.id);
    if (hold !== undefined) return HERDR_HOLD_WORDS[hold];
    const says = recordSays(session.id);
    if (says === "closed" && !closedWithItsWindow(session)) return "closed";
    if (says === "back") {
      return recorded.get(session.id)?.end?.shutdown === true
        ? "CLOSED by the shutdown — not resumed yet"
        : "STOPPED while open — not resumed yet";
    }
    if (withWindow.has(session)) return "CLOSED with its window — not resumed yet";
    if (session.lastWrite >= machineStartedAt) return "used since this machine started";
    if (stopped.has(session)) {
      return session.endedCleanly
        ? "CLOSED by the shutdown — not resumed yet"
        : "STOPPED by the restart — not resumed yet";
    }
    return session.endedCleanly ? "closed" : "not closed cleanly, a while ago";
  }

  const older = sessions.some((session) => session.lastWrite < since);
  console.log(
    `Claude sessions of this project, used in the last ${String(PIN_HOURS)} hours${older ? ", and older ones left open" : ""}\n`,
  );
  for (const session of sessions) {
    console.log(`  ${sessionLabel(session)}`);
    console.log(`      last used ${clock(session.lastWrite)} · ${stateOf(session)}`);
    // A session Herdr brings back prints no command: a copy run while its core is down is the
    // second one the hold prevents. A lead's child keeps its link only through `herdr resume`,
    // which its own lead runs; a plain `claude --resume` loses it. Said here once, for the list
    // and for `--open`.
    if (!herdr.holds.has(session.id)) {
      const child = herdr.linked.get(session.id);
      if (child !== undefined) {
        console.log(
          `      ${deps.command} herdr resume ${child}     (a lead's child: run it in its lead's own session, where it keeps its link; anywhere else it is refused. --open leaves it alone)`,
        );
      } else {
        const again = reopening(session.id);
        console.log(`      ${again.words.join(" ")}     (run it in ${folderOf(session.id)})`);
        if (again.blocked) {
          console.log(`      --open leaves it alone: ${ROUTE_LOST}.`);
        }
      }
    }
    console.log("");
  }

  const reopenIn = pickReopenTerminal({
    hasProgram: (name) => deps.which(name) !== null,
    platform: deps.platform,
  });
  if (reopenIn === "xfce-terminal") {
    console.log("--open reopens the stopped ones, each in an XFCE Terminal window of its own.\n");
  } else if (reopenIn === "windows-terminal") {
    console.log("--open reopens the stopped ones, each in a Windows Terminal window of its own.\n");
  } else {
    console.log("No supported terminal is installed here — use the commands above.\n");
  }

  if (!options.open) {
    if (toOpen.length > 0) {
      console.log(
        `${String(toOpen.length)} session(s) were open when the machine went down or their window closed. Bring them back: ${deps.command} sessions --open`,
      );
    }
    return 0;
  }
  if (running === null) {
    console.log(
      "Opened nothing: a running Claude session's record could not be read, so it is unknown which sessions are open now.",
    );
    return 0;
  }
  if (toOpen.length === 0) {
    if (toResume.length === 0 && blocked === 0 && unfound.length === 0)
      console.log(
        "Nothing to bring back: no session was open when the machine last went down or when a window closed, or each one is open again.",
      );
    return 0;
  }
  if (reopenIn === "nowhere" || options.dryRun) {
    console.log(`Would open ${String(toOpen.length)} session(s):`);
    for (const session of toOpen) console.log(`  ${sessionLabel(session)}`);
    return 0;
  }

  let failed = false;
  // Why it can no longer be told which sessions run: then no more are opened, and each is named.
  let unknown: string | null = null;
  for (const session of toOpen) {
    let already: string | null = null;
    if (unknown === null) {
      try {
        already = await readSettled(
          () => openElsewhere(paths, session.id, facts, deps.now, machineStartedAt),
          deps.sleep,
        );
      } catch (error) {
        unknown = messageOf(error);
      }
    }
    if (unknown !== null) {
      console.log(`Not opened: ${sessionLabel(session)}: ${unknown}.`);
      failed = true;
      continue;
    }
    if (already !== null) {
      console.log(`Left alone: ${sessionLabel(session)}: ${already}.`);
      continue;
    }
    const { words } = reopening(session.id);
    const folder = folderOf(session.id);
    const argv =
      reopenIn === "windows-terminal"
        ? windowsTerminalCommand(session, folder, words)
        : xfceTerminalCommand(session, folder, words);
    // Marked before the window, so a sign-in run that checks while it opens leaves it alone.
    markOpened(paths.stateDir, session.id, deps.now);
    const opened =
      argv !== null && (await openOnDesktop(argv, windowEnv, { outlivesCommand: false }, deps));
    failed ||= !opened;
    // A window that did not open has to be openable again right away.
    if (!opened) unmarkOpened(paths.stateDir, session.id);
    console.log(`${opened ? "Opened" : "Could NOT open"}: ${sessionLabel(session)}`);
  }
  if (failed) {
    console.log(
      "Run this in a terminal on the desktop, or start each one with its resume line above.",
    );
  }
  // A window that did not open is this command's failure, so a script around it can tell
  // that a session did not come back.
  return failed ? 1 : 0;
}
