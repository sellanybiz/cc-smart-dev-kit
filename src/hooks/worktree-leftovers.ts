/**
 * SessionStart (startup, resume): tells a starting session which worktrees of its repo are
 * finished and can go, for a project that works in worktrees (`worktrees` in cc-smart-dev-kit.json).
 *
 * The after-merge note covers a merge made in a session. It cannot cover a pull request
 * merged somewhere else, or a session that ended or crashed first, so finished worktrees
 * pile up with nobody left to remove them.
 *
 * A worktree is FINISHED when removing it loses nothing and disturbs no one: it is not
 * locked; no running Claude session works in it; every commit on it is on `origin/<base>`;
 * git has not touched it for an hour (a worktree made a minute ago is not finished, its
 * session has not moved in yet); nothing in it is changed or untracked, and it holds no ignored
 * file that cannot come back (`local-files.ts`). A worktree whose
 * folder is gone is named too (`git worktree prune` forgets it). Nothing is removed in this
 * hook: the note names them, and the person or the session removes them — or the background
 * clean this hook starts (D48, below).
 *
 * THE BACKGROUND CLEAN (D48)
 *   At the attended session start that looks (below), at most once an hour per repo, the hook
 *   also STARTS the same safe clean as `worktrees --clean` in a detached process
 *   (`src/worktrees/auto-start.ts`), and returns at once. It starts nothing in `claude -p`, or with `worktrees.autoClean: false`.
 *   The next attended start says once what that clean removed (one `systemMessage`), and the
 *   note below names the worktrees the clean looked at and kept, with its reason.
 *
 * WHY NOT `verdict()` (`src/worktrees/verdict.ts`)
 *   The command's verdict also checks the MACHINE's facts — the Docker containers mounting the
 *   worktree, and the programs running from it (`machine-facts.ts`) — and this one does not: a
 *   SessionStart hook must stay quick (the rules: no fetch, no probe that can wait seconds),
 *   and listing containers and processes can take 5 s and 15 s when Docker is starting or `ps`
 *   is slow. It does not replay a branch onto the base either (three more git calls per
 *   worktree, at every session start): a squash-merged worktree is named by the command and
 *   not here. The two agree on everything else. The difference is safe because the note removes
 *   NOTHING: it sends the person to `cc-smart-dev-kit worktrees --clean`, whose own judgment
 *   (`scan.ts` → `verdict.ts`) asks the machine's facts again before anything goes. Keep them
 *   in step: a new reason to keep a worktree belongs in `verdict.ts`, and in `quickVerdict` or `judgeWorktree`
 *   only when it can be worked out without a probe. A bisect, rebase, merge, cherry-pick or
 *   revert in progress is one: git's own files, read with one git call from the one list
 *   (`worktrees/in-progress.ts`).
 *
 * No fetch: a session start must stay quick, so `origin/<base>` is read as it is.
 *
 * A CROWDED START
 *   After a restart many sessions start in one moment, and Claude Code holds each of them until
 *   its start hooks end. So one start per repo looks for finished worktrees and the others leave
 *   it to that one (`claimLook`), nobody looks in `claude -p` (there is no user to tell), and all
 *   the git calls of a run share one budget (`LEFTOVERS_BUDGET_MS`). A worktree the time did not
 *   reach is not named as finished, and a note that names others says that there may be more.
 *
 * THE MAIN-CHECKOUT NUDGE
 *   A project that guards its main checkout (`worktrees.guardMainFolder`) also gets one line at an
 *   attended start in that checkout: the first change belongs in a worktree (`mainCheckoutNudge`).
 *   It names the way in (`ENTER_WORKTREE_PHRASE`).
 */
import { closeSync, existsSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { COMMAND } from "../build-info/names";
import type { CliPaths } from "../cli/paths";
import { messageOf } from "../error-message";
import { CONFIG_PATH } from "../project/config-facts";
import type { Project } from "../project/resolve";
import { startAutoClean, takeToldLine } from "../worktrees/auto-start";
import { autoCleanFiles, claimLook, readRepoRecord } from "../worktrees/auto-state";
import { inProgressWhy } from "../worktrees/in-progress";
import { isAttended } from "./attended";
import { type Budget, startBudget } from "./budget";
import { cappedHookList } from "./capped-list";
import { loadCheckedFile } from "./checked-config";
import {
  GUARD_GIT_TIMEOUT_MS,
  hasChanges,
  isInside,
  type ListedWorktree,
  listWorktrees,
  longPathsEnv,
  reflogEntryTime,
  runGit,
  worktreeAdminDir,
} from "./git";
import { addContext, addContextAndMessage, type HookResult, SILENT, systemMessage } from "./io";
import { localFiles, rebuildableGlobs } from "./local-files";
import type { Env, HookContext } from "./run";
import { liveSessions, type SessionRecord } from "./sessions";

/** The way into a worktree, said once. */
const ENTER_WORKTREE_PHRASE =
  "`EnterWorktree` with the task's name as its `name` (dashes, not `/`)";

/**
 * What all the git calls of one run may take together, the margin for the answer included
 * (`BUDGET_MARGIN_MS`): far less than the hook's own timeout, since the session waits for it.
 */
export const LEFTOVERS_BUDGET_MS = 10_000;

/** How long git must have left a worktree alone before it counts as finished. */
export const IDLE_MINUTES = 60;

/** Bound each worktree's reflog read, even when the log has years of entries. */
const REFLOG_TAIL_BYTES = 8 * 1024;

/**
 * The final complete entry's time, not the log's file time: `git reflog expire --all`
 * rewrites even unchanged logs. GIT_COMMITTER_DATE can change an entry's time; accept that
 * rare case. A missing, malformed or future entry leaves index and HEAD as the evidence.
 */
function lastReflogTime(file: string, now: number): number | null {
  try {
    const fd = openSync(file, "r");
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - REFLOG_TAIL_BYTES);
      const buffer = Buffer.alloc(Math.min(size, REFLOG_TAIL_BYTES));
      const length = readSync(fd, buffer, 0, buffer.length, start);
      const tail = buffer.toString("utf8", 0, length);
      // Drop an unfinished trailing write and, when truncated, the first partial line.
      const end = tail.lastIndexOf("\n");
      if (end < 0) return null;
      const previous = tail.lastIndexOf("\n", end - 1);
      if (start > 0 && previous < 0) return null;
      const time = reflogEntryTime(tail.slice(previous + 1, end));
      return time !== null && time <= now ? time : null;
    } finally {
      closeSync(fd);
    }
  } catch {
    // A log git is replacing, or one we cannot read, supplies no activity time.
    return null;
  }
}

/**
 * Minutes since the newest index/HEAD file time or final HEAD reflog entry's epoch in
 * `.git/worktrees/<name>/`, or **null when none can be read** — a folder that is gone, or
 * one that is not a worktree any more. One reader for both callers: `idleMinutes` counts
 * unknown as just now (`0`), which keeps the worktree, and the worktrees page says null.
 */
export function idleMinutesOrNull(worktree: string, now: number): null | number {
  const admin = worktreeAdminDir(worktree);
  if (admin === null) return null;
  let last = lastReflogTime(join(admin, "logs", "HEAD"), now) ?? 0;
  for (const file of ["index", "HEAD"]) {
    try {
      last = Math.max(last, statSync(join(admin, file)).mtimeMs);
    } catch {
      // Not every worktree has every file.
    }
  }
  return last === 0 ? null : (now - last) / 60_000;
}

/**
 * Minutes since git last wrote to the worktree's own files; unknown counts as just now, which
 * keeps the worktree. The note's own rule: it removes nothing, so "not known" must not read as
 * "idle for hours".
 */
export function idleMinutes(worktree: string, now: number): number {
  return idleMinutesOrNull(worktree, now) ?? 0;
}

/** `unknown`: the time ran out before the answer. */
export type Verdict = "finished" | "kept" | "unknown";

/**
 * What can be said of a linked worktree without a git call: its folder is gone, or it stays
 * because it is locked or a session works in it. Null: git has to be asked (`judgeWorktree`).
 */
function quickVerdict(listed: ListedWorktree, sessions: SessionRecord[]): "gone" | "kept" | null {
  if (listed.locked) return "kept";
  if (listed.prunable) return "gone";
  try {
    statSync(listed.path);
  } catch {
    return "gone";
  }
  return hasSession(listed, sessions) ? "kept" : null;
}

function hasSession(listed: ListedWorktree, sessions: SessionRecord[]): boolean {
  return sessions.some((session) => isInside(session.cwd, listed.path));
}

/** The running sessions, or null when nobody can say who works where: then none is finished. */
function sessionsNow(paths: CliPaths): SessionRecord[] | null {
  try {
    return liveSessions(paths.claudeConfigDir);
  } catch {
    return null;
  }
}

/**
 * Whether one linked worktree that `quickVerdict` leaves open can go. The slow `git status` is
 * asked last.
 *
 * The command's own judgment is `verdict()` (`src/worktrees/verdict.ts`), which also weighs
 * the machine's facts (Docker containers, running programs). This one deliberately does not:
 * a SessionStart hook must stay quick, and the note it builds removes nothing (the header
 * above has the whole reason, and `verdict.ts` names this file back). For the same reason it
 * counts any uncommitted file, where the command also accepts one whose exact bytes the base's
 * history holds (`hasUnsavedChanges`): this side is only stricter, so it never names one the
 * command would keep.
 */
export function judgeWorktree(
  repo: string,
  listed: ListedWorktree,
  base: string,
  env: Env,
  now: number,
  patterns: readonly Bun.Glob[],
  budget: Budget,
): Verdict {
  // Each call gets all the time that is left, so a call cut off means that the time is over.
  // It answers like a failed one, and a failed one keeps the worktree.
  const left = () => budget.timeFor(LEFTOVERS_BUDGET_MS);
  const kept = (): Verdict => (left() > 0 ? "kept" : "unknown");
  let time = left();
  if (time <= 0) return "unknown";
  const ahead = runGit(
    repo,
    ["rev-list", "--count", `refs/remotes/origin/${base}..${listed.head}`],
    env,
    time,
  );
  if (!ahead.ok) return kept();
  if (ahead.out !== "0") return "kept";
  // The command's own keep (`verdict()`, before the idle hour): a bisect, rebase, merge,
  // cherry-pick or revert is unfinished. One git call, from the one list (`in-progress.ts`).
  time = left();
  if (time <= 0) return "unknown";
  if (inProgressWhy(listed.path, env, time) !== null) return kept();
  if (idleMinutes(listed.path, now) < IDLE_MINUTES) return "kept";
  // Past 260 characters a plain git leaves a file out, and the folder would read as clean.
  const seeing = longPathsEnv(env);
  time = left();
  if (time <= 0) return "unknown";
  if (hasChanges(listed.path, seeing, time)) return kept();
  // An ignored file that cannot come back (an edited `.env.local`): removing it loses work.
  time = left();
  if (time <= 0) return "unknown";
  const local = localFiles(listed.path, repo, seeing, patterns, time);
  return local?.length === 0 ? "finished" : kept();
}

export function leftoversNote(
  base: string,
  finished: ListedWorktree[],
  gone: ListedWorktree[],
  keptBy: ReadonlyMap<string, string> = new Map(),
  cutShort = false,
): string | null {
  const parts: string[] = [];
  if (finished.length > 0) {
    // A worktree the last background clean looked at and kept (a program runs from it, say)
    // is named with its reason, so the person is not told it can go when it cannot yet.
    const names = cappedHookList(
      finished,
      (worktree) => {
        const why = keptBy.get(worktree.path);
        return why === undefined
          ? basename(worktree.path)
          : `${basename(worktree.path)} (kept by the last clean: ${why})`;
      },
      "git worktree list --porcelain",
    );
    const count =
      finished.length === 1
        ? "1 finished worktree is"
        : `${finished.length} finished worktrees are`;
    parts.push(
      `${count} left in this repo: ${names}. Each has every commit on origin/${base}, nothing uncommitted, no running session, and no git use for an hour. ` +
        "Tell the user, and when they agree, clear them in the main checkout with `cc-smart-dev-kit worktrees --clean` — it judges each one again, Docker containers and running programs included, before it removes anything.",
    );
  }
  if (gone.length > 0) {
    parts.push(
      `${gone.length === 1 ? "1 worktree is still listed, but its folder is gone" : `${gone.length} worktrees are still listed, but their folders are gone`}: ${cappedHookList(gone, (worktree) => worktree.path, "git worktree list --porcelain")}. \`git worktree prune\` in the main checkout forgets ${gone.length === 1 ? "it" : "them"}.`,
    );
  }
  if (parts.length > 0 && cutShort) {
    parts.push(
      "The time for this check ran out before every worktree was judged: there may be more.",
    );
  }
  return parts.length === 0 ? null : parts.join("\n");
}

/** The operation the main checkout is in the middle of, or null: git's own state files. */
function operationInProgress(
  repo: string,
  env: Env,
  timeoutMs: number,
): "merge" | "rebase" | "cherry-pick" | null {
  // One call for all four: `git rev-parse --git-path` prints each path, relative to the repo
  // (or absolute), as git itself spells it.
  const paths = runGit(
    repo,
    [
      "rev-parse",
      "--git-path",
      "MERGE_HEAD",
      "--git-path",
      "rebase-merge",
      "--git-path",
      "rebase-apply",
      "--git-path",
      "CHERRY_PICK_HEAD",
    ],
    env,
    timeoutMs,
  );
  if (!paths.ok) return null;
  const [merge, rebaseMerge, rebaseApply, cherryPick] = paths.out.split(/\r?\n/);
  const held = (path: string | undefined) =>
    path !== undefined && path !== "" && existsSync(resolve(repo, path));
  if (held(merge)) return "merge";
  if (held(rebaseMerge) || held(rebaseApply)) return "rebase";
  if (held(cherryPick)) return "cherry-pick";
  return null;
}

/**
 * What a starting session should know about the MAIN checkout, one short line each, and
 * nothing when it is fine: it is on another branch than `base` (a new worktree starts from its
 * HEAD, so it would start from the wrong branch), it is behind `origin/<base>` as git already
 * knows it (no fetch), or it is stuck in a merge, a rebase or a cherry-pick.
 *
 * Read-only: nothing here changes the checkout, and every git call is capped
 * like a guard's (`GUARD_GIT_TIMEOUT_MS`) and by what is left of the run's budget, so a session
 * start stays quick.
 *
 * `guarded` (`worktrees.guardMainFolder`): the main checkout is the person's, and a session
 * does not change it, so each line names the command for the person to run there instead of
 * a step for the session. The fast-forward is `--ff-only` either way: a merge commit in the
 * main checkout would be work of its own on the base.
 */
export function mainFolderNotes(
  repo: string,
  main: ListedWorktree,
  base: string,
  env: Env,
  guarded: boolean,
  budget: Budget,
): string[] {
  const left = () => budget.timeFor(GUARD_GIT_TIMEOUT_MS);
  const notes: string[] = [];
  /** The session's own step, or, in a guarded main checkout, the person's command for it. */
  const fix = (own: string, command: string, when: string): string =>
    guarded
      ? `ask the person to run \`${command}\` in the main checkout ${when}`
      : `${own} ${when}`;
  // A merge, a rebase or a cherry-pick in progress comes first: git refuses a switch until it
  // is finished or aborted.
  let time = left();
  const operation = time > 0 ? operationInProgress(repo, env, time) : null;
  if (operation !== null) {
    notes.push(
      guarded
        ? `The main checkout is in the middle of a ${operation}: ask the person to finish it or abort it before starting a new worktree.`
        : `The main checkout is in the middle of a ${operation}: finish it or abort it before starting a new worktree.`,
    );
  }
  const onBase = main.branch === base;
  if (!onBase) {
    const where = main.branch === null ? "a detached HEAD" : `\`${main.branch}\``;
    notes.push(
      `The main checkout is on ${where}, not \`${base}\`: a new worktree starts from its HEAD, so ${fix(`switch it to \`${base}\``, `git switch ${base}`, "first.")}`,
    );
  }
  // How far the base branch itself is behind, whatever the checkout is on: the fast-forward
  // the line names is for that branch, never for another one the checkout happens to be on.
  time = left();
  if (time <= 0) return notes;
  const behind = runGit(
    repo,
    ["rev-list", "--count", `refs/heads/${base}..refs/remotes/origin/${base}`],
    env,
    time,
  );
  const count = behind.ok && /^\d+$/.test(behind.out) ? Number(behind.out) : 0;
  if (count > 0) {
    const commits = `${count} ${count === 1 ? "commit" : "commits"} behind origin/${base}`;
    const step = fix(
      `fast-forward it there (\`git merge --ff-only origin/${base}\`)`,
      `git merge --ff-only origin/${base}`,
      "before starting a new worktree.",
    );
    notes.push(
      onBase
        ? `The main checkout is ${commits}: ${step}`
        : `The main checkout's \`${base}\` is ${commits}: after the switch, ${step}`,
    );
  }
  return notes;
}

/**
 * The one line for a session that starts in a guarded main checkout (`worktrees.guardMainFolder`):
 * its first change belongs in a worktree. It is about the session's own place, so it shows
 * whatever branch the checkout is on. `project.isWorktree` is the frame's own answer for the
 * session's cwd (true in a linked worktree, even one nested inside the main folder), and a
 * bare repo (`mainCheckout` null) has no main checkout.
 */
export function mainCheckoutNudge(project: Project): string | null {
  if (project.config?.worktrees?.guardMainFolder !== true) return null;
  if (project.isWorktree || project.mainCheckout === null) return null;
  return `This session is in the main checkout. Make the first change in a worktree: ${ENTER_WORKTREE_PHRASE}, or \`claude -w <name>\` from a terminal.`;
}

/**
 * The project's own rebuildable patterns, from the main checkout's file (not the worktree's)
 * through the checked cache. A file that is invalid, too new or unreadable grants no extra
 * pattern: it proves nothing safe to lose.
 */
async function projectPatterns(repo: string, paths: CliPaths): Promise<Bun.Glob[]> {
  try {
    const checked = await loadCheckedFile(join(repo, CONFIG_PATH), "project", { paths });
    return checked.ok ? rebuildableGlobs(checked.value) : [];
  } catch {
    return [];
  }
}

/** The repo's worktrees, the main checkout first; none when git cannot list them in time. */
function listInTime(repo: string, env: Env, budget: Budget): ListedWorktree[] {
  const time = budget.timeFor(LEFTOVERS_BUDGET_MS);
  if (time <= 0) return [];
  try {
    return listWorktrees(repo, env, time);
  } catch (error) {
    // The other lines of this start need no list, and the told line is said only once.
    console.error(`${COMMAND} worktree-leftovers: ${messageOf(error)}`);
    return [];
  }
}

export async function worktreeLeftovers(context: HookContext): Promise<HookResult> {
  const { project, env, paths, event, nowMs } = context;
  const budget = startBudget(env, Date.now, LEFTOVERS_BUDGET_MS, nowMs);
  const base = project.config?.worktrees?.base;
  // Every line here is for a person, and `claude -p` has none.
  if (base === undefined || !isAttended(env)) return SILENT;
  const repo = project.mainCheckout ?? project.root;
  // What a background clean removed since this repo's last session start (D48): one line to
  // the person, once. It comes first because the clean may have removed every worktree.
  const told = takeToldLine(context, repo);
  const [main, ...linked] = listInTime(repo, env, budget);
  // The main checkout's own notes, before the finished-worktree ones: they are about the
  // folder the person starts in. Read without a fetch.
  const guarded = project.config?.worktrees?.guardMainFolder === true;
  const nudge = mainCheckoutNudge(project);
  const mainNotes = [
    ...(main === undefined ? [] : mainFolderNotes(repo, main, base, env, guarded, budget)),
    ...(nudge === null ? [] : [nudge]),
  ];
  const answer = (note: string | null): HookResult => {
    const lines = [...mainNotes, ...(note === null ? [] : [note])];
    if (lines.length === 0) return told === null ? SILENT : systemMessage(told);
    const text = lines.join("\n");
    return told === null ? addContext(event, text) : addContextAndMessage(event, text, told);
  };
  if (linked.length === 0) return answer(null);
  // In a bare repo `repo` is this session's own worktree, so the claim goes by git's first entry,
  // the same from every worktree.
  const claimed = autoCleanFiles(paths.stateDir, project.mainCheckout ?? main?.path ?? repo);
  if (!(await claimLook(claimed, Date.now()))) return answer(null);
  // Finished worktrees clean themselves: the clean starts detached and judges for itself.
  startAutoClean(context, repo, "session");
  // Without origin/<base> nothing can be judged: no note rather than a wrong one.
  const time = budget.timeFor(LEFTOVERS_BUDGET_MS);
  if (time <= 0) return answer(null);
  const ref = `refs/remotes/origin/${base}`;
  if (!runGit(repo, ["rev-parse", "--verify", "--quiet", ref], env, time).ok) return answer(null);
  const sessions = sessionsNow(paths);
  if (sessions === null) return answer(null);
  const patterns = await projectPatterns(repo, paths);
  const now = Date.now();
  const finished: ListedWorktree[] = [];
  const gone: ListedWorktree[] = [];
  const open: ListedWorktree[] = [];
  // The quick questions first, for every worktree: a missing folder is named even when the time
  // runs out while git judges the others.
  for (const listed of linked) {
    const verdict = quickVerdict(listed, sessions);
    if (verdict === "gone") gone.push(listed);
    if (verdict === null) open.push(listed);
  }
  let cutShort = false;
  for (const listed of open) {
    const verdict = judgeWorktree(repo, listed, base, env, now, patterns, budget);
    if (verdict === "unknown") {
      cutShort = true;
      break;
    }
    if (verdict === "finished") finished.push(listed);
  }
  // In a crowded start other sessions start while git judges: ask again who works where.
  const later = finished.length === 0 ? [] : sessionsNow(paths);
  const unused = later === null ? [] : finished.filter((listed) => !hasSession(listed, later));
  const kept = readRepoRecord(autoCleanFiles(paths.stateDir, repo))?.kept ?? [];
  return answer(
    leftoversNote(base, unused, gone, new Map(kept.map((one) => [one.path, one.why])), cutShort),
  );
}
