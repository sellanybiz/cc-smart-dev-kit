import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { MARKETPLACE_SOURCE, VERSION } from "../build-info";
import { COMMAND } from "../build-info/names";
import { isOlder } from "../build-info/semver";
import { parseOptions } from "../cli/args";
import { cliPaths } from "../cli/paths";
import { messageOf } from "../error-message";
import { CLAUDE_FAMILIES } from "../gateway/targets";
import { commitArgs, commitIn, type ListedWorktree, parseWorktreeList, runGit } from "../hooks/git";
import { liveSessions } from "../hooks/sessions";
import { hostPlatform } from "../machine/host";
import { ALLOWED_EFFORTS } from "../models/launch-policy";
import { locateCheckout } from "../project/resolve";
import { LockBusyError } from "../setup/lock";
import { type ProjectConfigRead, taskContext, taskWriteRefusal } from "../tasks/context";
import { createTaskOps } from "../tasks/ops";
import { branchTip } from "../tasks/stack-proof";
import { TASK_TOOL } from "../tasks/words";
import { openWorkDb, workDbFile } from "../tasks/work/db";
import { CLAIM_PROCESS, callerOf } from "../tasks/work/identity";
import { getTask, heldPlans, isOpen, planByRef } from "../tasks/work/queries";
import { adoptLeadPlans, releasePlan, swapPlanAgent } from "../tasks/work/store";
import type { Who } from "../tasks/work/types";
import { baseBranch } from "../worktrees/command";
import {
  inDefaultFolder,
  listedNamed,
  WORKTREES_FOLDER_SEGMENTS,
  worktreeBranch,
  worktreePath,
} from "../worktrees/paths";
import { pullRequestState } from "../worktrees/scan";
import {
  briefPath,
  type FollowupTrailer,
  reportPath,
  type StartBase,
  writeBrief,
  writePrivate,
} from "./brief";
import {
  coreId,
  coreStatus,
  defaultHcRunner,
  HcError,
  type HcRunner,
  hcGet,
  hcKill,
  hcLabel,
  hcList,
  hcNewEnough,
  hcRead,
  hcRm,
  hcRun,
  hcSend,
  hcVersion,
  invoke,
  MIN_HC_VERSION,
  parseCoreStatus,
  type Terminal,
  TerminalSchema,
  terminalEnded,
} from "./hc";
import { checkedIdentity, type Identity } from "./identity";
import {
  CLAUDE_CODE_APP,
  childNameOf,
  childTerminalName,
  childWorktreeName,
  escapeReport,
  HERDR_SPACE,
  HERDR_TAB,
  herdrAgent,
  herdrAgentOf,
  KIT_BASE,
  KIT_FOLLOWUP,
  KIT_INDEPENDENT,
  KIT_LABEL_NAMES,
  KIT_LEAD,
  KIT_PLAN,
  KIT_REPO,
  KIT_STARTED_BY,
  KIT_TASK,
  newHerdrSpace,
  parseLeadId,
  pickLabels,
  validChildName,
} from "./labels";
import { launchArgv, loginShellArgv, terminalArgv } from "./launch-argv";
import { writeLaunchRecord } from "./launch-record";
import { MachinesFileError, machineRule, readMachines, writeMachines } from "./machines";
import {
  holdsClaudeSession,
  isLiveClaude,
  leftShell,
  maybeRecovering,
  notRunningCounts,
  paneLife,
  paneLives,
  paneNotRunning,
  paneStateWord,
  RECOVERY_LOOK_MS,
  resumeFix,
} from "./pane-life";
import {
  confirmClaim,
  openPlansWorld,
  type PlanStart,
  type PlansEnv,
  type PlansWorld,
  prepareStart,
  runPlans,
  UNKNOWN_BASE,
} from "./plans";
import {
  childClaudeFlags,
  childLaunchVars,
  type HerdrChildLaunch,
  pruneResumeRecords,
  RESUME_RECORD_MAX_AGE_MS,
  type ResumeRecord,
  readResumeRecord,
  readResumeRecordNamed,
  removeResumeRecord,
  resumeArgv,
  resumeCommandOf,
  resumeSupported,
  updateResumeRecord,
} from "./resume";
import { planStartCommand } from "./start-words";
import { onlyWaiter, type WaiterDetails } from "./waiter";
import {
  cliModeFlag,
  FOLLOWUP_EXCLUSION,
  type HerdrArgs,
  PLAN_EXCLUSION,
  parseHerdrArgs,
  START_FLAGS,
  START_OPTIONS,
  START_REPEATABLE,
} from "./words";

export const WAIT_TIMEOUT_MS = 180_000;
export const LAUNCH_CHECK_MS = 20_000;
export const LAUNCH_POLL_MS = 250;
export const LAUNCH_POLL_LIMIT = Math.ceil(LAUNCH_CHECK_MS / LAUNCH_POLL_MS) + 1;
/**
 * How long a start that must record its child's worktree waits, after hc reports Claude Code, for
 * git to list a worktree that launch made: a project's own WorktreeCreate hook, or a slow
 * `git worktree add`, may finish after the app is up. The wait is bounded, and a start that finds
 * nothing records nothing.
 */
export const WORKTREE_BIND_WAIT_MS = 10_000;
/** Like `LAUNCH_POLL_LIMIT`: a finite number of looks, so a stationary clock cannot spin forever. */
const WORKTREE_BIND_POLL_LIMIT = Math.ceil(WORKTREE_BIND_WAIT_MS / LAUNCH_POLL_MS) + 1;
export const LAUNCH_SCREEN_LINES = 12;
export const SCREEN_LINES = 120;
export interface WaitFact {
  terminal: string;
  state: string;
  status_ms: number | null;
  turn: number | null;
}
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function snapshot(value: unknown): unknown[] | null {
  const v = object(value);
  if (!v) return null;
  if (Array.isArray(v.terminals)) return v.terminals;
  if (v.method === "missed" || v.method === "snapshot") {
    const p = object(v.params);
    if (Array.isArray(p?.terminals)) return p.terminals;
    const d = object(p?.data);
    if (Array.isArray(d?.terminals)) return d.terminals;
  }
  return null;
}
export function encodeCursorAddress(address: string): string {
  return encodeURIComponent(address).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
export type Seen = Record<string, { turn: number | null; state: "error" | "done" | "end" }>;
/** News for the lead. A blocked child is not: the person answers it in its pane (4.10.1). */
function settled(state: string): boolean {
  return ["error", "done", "finished"].includes(state);
}
function unseen(fact: WaitFact, seen: Seen): boolean {
  const old = seen[fact.terminal];
  if (!old) return true;
  const state = fact.state === "finished" ? "end" : fact.state;
  return state !== old.state || (state !== "end" && fact.turn !== old.turn);
}
/**
 * The events that follow a kept child through a recovery: its loss, the restart, and (once hc
 * reads what runs in it) each change of its foreground. The wait reads the terminal again at each.
 */
const RECOVERY_EVENTS = ["lost", "restarted", "foreground"];
/** Whether this read terminal, kept and live, is a shell Herdr left behind (the wait's own rule: `leftShell`). */
function leftShellRead(data: unknown): boolean {
  const terminal = TerminalSchema.safeParse(data);
  return terminal.success && leftShell(terminal.data);
}
/**
 * What a recovery event settles, once its terminal was read again (the event's data is then that
 * terminal). A kept terminal that Herdr is bringing back, or that came back running Claude,
 * settles nothing; one that came back as a shell is news (`shell`). A terminal that cannot be
 * read, or that Herdr does not keep, is finished when it was lost, and says nothing otherwise.
 */
function recoveryState(type: unknown, data: unknown): "finished" | "shell" | "" {
  const terminal = TerminalSchema.safeParse(data);
  if (!terminal.success || terminal.data.state !== "live" || terminal.data.keep !== true)
    return type === "lost" ? "finished" : "";
  return leftShell(terminal.data) ? "shell" : "";
}
/** Whether this terminal is a kept one that Herdr is still bringing back: not yet Claude, not yet a shell it left. */
function comingBack(data: unknown): boolean {
  const terminal = TerminalSchema.safeParse(data);
  return (
    terminal.success &&
    terminal.data.state === "live" &&
    terminal.data.keep === true &&
    !isLiveClaude(terminal.data) &&
    !leftShell(terminal.data)
  );
}
export function waitFacts(value: unknown, seen: Seen = {}): WaitFact[] {
  const rows = snapshot(value);
  if (rows)
    return rows.flatMap((row) => {
      const t = object(row);
      if (!t || typeof t.address !== "string") return [];
      const st = object(t.status);
      const fact = {
        terminal: t.address,
        state: t.state === "finished" ? "finished" : String(st?.state ?? ""),
        status_ms: typeof t.status_ms === "number" ? t.status_ms : null,
        turn: typeof t.turn === "number" ? t.turn : null,
      };
      return settled(fact.state) && unseen(fact, seen) ? [fact] : [];
    });
  const v = object(value),
    p = object(v?.params),
    d = object(p?.data);
  if (
    v?.method !== "event" ||
    !p ||
    !["status", "finished", "removed", ...RECOVERY_EVENTS].includes(String(p.type)) ||
    typeof p.terminal !== "string"
  )
    return [];
  const st = object(d?.status);
  const fact = {
    terminal: p.terminal,
    state:
      typeof p.type === "string" && RECOVERY_EVENTS.includes(p.type)
        ? recoveryState(p.type, d)
        : ["finished", "removed"].includes(String(p.type))
          ? "finished"
          : p.type === "status" && leftShellRead(d)
            ? "shell"
            : String(st?.state ?? d?.state ?? ""),
    status_ms: typeof d?.status_ms === "number" ? d.status_ms : null,
    turn: typeof d?.turn === "number" ? d.turn : typeof p.turn === "number" ? p.turn : null,
  };
  return (settled(fact.state) || fact.state === "shell") && unseen(fact, seen) ? [fact] : [];
}
export class WaitBarrier {
  news: WaitFact[] = [];
  private initial: Set<string> | null = null;
  private recovering = new Set<string>();
  addresses: string[] | null = null;
  constructor(
    private mode: "any" | "all",
    private seen: Seen = {},
    private lead?: string,
    /** Terminals the `--all` barrier leaves out: a follow-up child never settles. */
    private skip: ReadonlySet<string> = new Set(),
  ) {}
  consume(value: unknown): boolean {
    const rows = snapshot(value);
    if (rows) {
      if (this.addresses === null)
        this.addresses = rows.flatMap((row) => {
          const t = object(row);
          return typeof t?.address === "string" ? [t.address] : [];
        });
      const live = new Set<string>();
      for (const row of rows) {
        const t = object(row);
        if (!t || typeof t.address !== "string" || t.state !== "live") continue;
        live.add(t.address);
      }
      if (this.initial === null)
        this.initial = new Set(
          rows.flatMap((row) => {
            const t = object(row);
            if (!t || typeof t.address !== "string" || t.state !== "live") return [];
            if (this.skip.has(t.address)) return [];
            const state = String(object(t.status)?.state ?? "");
            const fact = {
              terminal: t.address,
              state,
              status_ms: null,
              turn: typeof t.turn === "number" ? t.turn : null,
            };
            return settled(state) && !unseen(fact, this.seen) ? [] : [t.address];
          }),
        );
      else for (const addr of this.initial) if (!live.has(addr)) this.initial.delete(addr);
      this.recovering = new Set(
        rows.flatMap((row) => {
          const t = object(row);
          return typeof t?.address === "string" && comingBack(row) ? [t.address] : [];
        }),
      );
    }
    const v = object(value),
      p = object(v?.params),
      d = object(p?.data);
    if (typeof p?.terminal === "string") {
      const labels = object(d?.labels) ?? d;
      const recovery = RECOVERY_EVENTS.includes(String(p.type));
      // A resumed Claude that exits to hc's shell is told by a status event, read again like a recovery event.
      const shell = p.type === "status" && leftShellRead(d);
      if (recovery) {
        if (comingBack(d)) this.recovering.add(p.terminal);
        else this.recovering.delete(p.terminal);
      }
      if (
        ["removed", "finished"].includes(String(p.type)) ||
        (recovery && recoveryState(p.type, d) !== "") ||
        shell ||
        (p.type === "labels" && this.lead && labels?.[KIT_LEAD] !== this.lead)
      )
        this.initial?.delete(p.terminal);
    }
    for (const fact of waitFacts(value, this.seen))
      if (
        !this.news.some(
          (n) => n.terminal === fact.terminal && n.turn === fact.turn && n.state === fact.state,
        )
      )
        this.news.push(fact);
    return this.mode === "any"
      ? this.news.length > 0
      : this.initial !== null && this.pending().length === 0;
  }
  pending(): string[] {
    return [...(this.initial ?? [])].filter((t) => !this.news.some((n) => n.terminal === t));
  }
  /** Whether Herdr is still bringing this kept child back: its next foreground change is read, to see a shell it left. */
  recovers(address: string): boolean {
    return this.recovering.has(address);
  }
}
export interface WaitResult {
  news: WaitFact[];
  pending: string[];
  timeout: boolean;
  nothing?: boolean;
  addresses?: string[];
}
export async function followEvents(
  labels: Record<string, string>,
  timeoutMs: number,
  options: { mode: "any" | "all"; seen?: Seen; skip?: ReadonlySet<string> } = { mode: "any" },
): Promise<WaitResult | "ended"> {
  const args = ["hc", "events", "--json"];
  for (const [k, v] of Object.entries(labels)) args.push("--label", `${k}=${v}`);
  const child = Bun.spawn(args, { env: process.env, stdout: "pipe", stderr: "pipe" });
  const stderr = new Response(child.stderr).text();
  const reader = child.stdout.getReader();
  const barrier = new WaitBarrier(options.mode, options.seen, labels[KIT_LEAD], options.skip);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  const stream = (async () => {
    let pending = "";
    const decoder = new TextDecoder();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return "ended" as const;
      pending += decoder.decode(chunk.value, { stream: true });
      let complete = false;
      let end = pending.indexOf("\n");
      while (end >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        if (line.trim()) {
          let value: unknown;
          try {
            value = JSON.parse(line);
          } catch {
            throw new HcError("invalid_response", "hc events returned invalid JSON.");
          }
          const rows = snapshot(value);
          if (rows) {
            const hydrated = rows.map((row) => {
              const t = object(row);
              if (
                !t ||
                typeof t.address !== "string" ||
                typeof t.turn === "number" ||
                !settled(String(object(t.status)?.state ?? t.state))
              )
                return row;
              try {
                return hcGet(defaultHcRunner, t.address);
              } catch (error) {
                if (!terminalEnded(error)) throw error;
                return { ...t, state: "finished", status: { state: "finished" } };
              }
            });
            value = { terminals: hydrated };
          }
          const p = object(object(value)?.params),
            d = object(p?.data);
          const status = p?.type === "status";
          if (
            typeof p?.terminal === "string" &&
            // hc sends a foreground event on every change; only a child still coming back is read.
            ((typeof p.type === "string" &&
              RECOVERY_EVENTS.includes(p.type) &&
              (p.type !== "foreground" || barrier.recovers(p.terminal))) ||
              (status && typeof d?.turn !== "number" && typeof p.turn !== "number"))
          ) {
            try {
              const terminal = hcGet(defaultHcRunner, p.terminal);
              value = { method: "event", params: { ...p, data: terminal } };
            } catch (error) {
              if (!terminalEnded(error)) throw error;
              // A terminal that is gone leaves a lost event as it was: finished.
              if (status)
                value = {
                  method: "event",
                  params: { ...p, data: { state: "finished", status: { state: "finished" } } },
                };
            }
          }
          if (barrier.consume(value)) complete = true;
        }
        end = pending.indexOf("\n");
      }
      if (complete) return "news" as const;
    }
  })();
  let result: "timeout" | "ended" | "news";
  try {
    result = await Promise.race([stream, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    await reader.cancel();
    child.kill();
    await child.exited;
  }
  const error = await stderr;
  if (result === "ended") {
    if (error.trim()) invoke(() => ({ exitCode: 1, stdout: "", stderr: error }), args);
    return "ended";
  }
  return {
    addresses: barrier.addresses ?? [],
    news: barrier.news,
    pending: barrier.pending(),
    timeout: result === "timeout",
    ...(options.mode === "all" &&
    barrier.news.length === 0 &&
    barrier.pending().length === 0 &&
    result === "news"
      ? { nothing: true }
      : {}),
  };
}
export interface HerdrContext extends PlansEnv {
  nowMs: number;
  runner?: HcRunner;
  identity?: () => Identity | { why: string };
  /** Stream adapter is injected in tests; no shell ever reads the event command. */
  events?: (
    labels: Record<string, string>,
    timeoutMs: number,
    options?: { mode: "any" | "all"; seen?: Seen; skip?: ReadonlySet<string> },
  ) => Promise<"timeout" | "ended" | Record<string, unknown> | WaitResult>;
}
type Start = Extract<HerdrArgs, { verb: "start" }>;
function refuse(ctx: HerdrContext, why: string, fix?: string): number {
  ctx.out.line("fail", why, fix ? { fix } : undefined);
  return 1;
}
function identity(ctx: HerdrContext, r: HcRunner): Identity {
  const me = ctx.identity?.() ?? checkedIdentity(ctx.env, r);
  if ("why" in me) throw new Error(me.why);
  return me;
}
/**
 * A plan child builds its one plan, and a follow-up child works its lead's findings: neither
 * coordinates (D1). A refusal, or null when this terminal is neither.
 */
function refusePlanChild(
  ctx: HerdrContext,
  r: HcRunner,
  me: Identity,
  doing: string,
): number | null {
  const labels = hcGet(r, me.address).labels;
  const fix = `Report to your lead with ${COMMAND} herdr report; the lead hands plans out.`;
  if (labels[KIT_PLAN] !== undefined) {
    return refuse(
      ctx,
      `A plan child never coordinates: it builds its own plan only, so it cannot ${doing}.`,
      fix,
    );
  }
  if (labels[KIT_FOLLOWUP] !== undefined) {
    return refuse(
      ctx,
      `A follow-up child never coordinates: it works its lead's findings only, so it cannot ${doing}.`,
      fix,
    );
  }
  return null;
}
/** A child of any kind (it carries `kit.lead`) never starts a follow-up child: it reports a finding to its lead. */
function refuseLinkedChild(ctx: HerdrContext, r: HcRunner, me: Identity): number | null {
  if (hcGet(r, me.address).labels[KIT_LEAD] === undefined) return null;
  return refuse(
    ctx,
    "A child never starts a follow-up child: only a lead does.",
    `Put the finding in ${COMMAND} herdr report; your lead decides what to do with it.`,
  );
}
/** Why a start of the lead's follow-up child is refused, or null when it may go on. */
type FollowupRefusal = { why: string; fix?: string } | null;
/** Whether the lead a terminal names holds no session any more (its pane ended, or is gone). */
function leadEnded(r: HcRunner, leadLabel: string | undefined): boolean {
  const lead = parseLeadId(leadLabel ?? "");
  if (lead === null) return true;
  try {
    return !holdsClaudeSession(hcGet(r, lead.address));
  } catch (error) {
    if (terminalEnded(error)) return true;
    throw error;
  }
}
/**
 * The branch and commit a gone follow-up child left in its worktree. The child moves to new
 * branches (the trailer's step 2), so a worktree that still exists says what is checked out; only
 * a worktree that is gone falls back to the branch a start of this name made (`worktree-<name>`).
 */
function leftBehind(
  ctx: HerdrContext,
  repo: string,
  worktree: string,
  name: string,
): { branch: string; tip: string } | null {
  let branch = worktreeBranch(name);
  let tip: string | undefined;
  if (existsSync(worktree)) {
    const head = runGit(worktree, ["symbolic-ref", "--short", "HEAD"], ctx.env);
    if (head.ok && head.out !== "") branch = head.out;
    tip = commitIn(runGit(worktree, commitArgs("HEAD"), ctx.env)) ?? undefined;
  }
  tip ??= branchTip((args) => runGit(repo, args, ctx.env), branch) ?? undefined;
  return tip === undefined ? null : { branch, tip };
}
/**
 * The one follow-up child per lead and repository: a live one is the place to send the finding
 * (`herdr send`), and a gone one that left commits with no merged pull request blocks a new one,
 * so that work is not lost. A known limit: the gate sees only the terminals `hc ls --all` still
 * lists. `herdr stop` removes the terminal (`hcRm`), so the unmerged branch of a stopped child
 * leaves no record here; it stays in its worktree for `worktrees --clean` to report.
 */
function followupGate(
  ctx: HerdrContext,
  r: HcRunner,
  me: Identity,
  repo: string,
  base: string,
  all: readonly Terminal[],
): FollowupRefusal {
  const inRepo = all.filter(
    (t) =>
      t.labels[KIT_FOLLOWUP] === "1" &&
      t.labels[KIT_REPO] === repo &&
      parseLeadId(t.labels[KIT_LEAD] ?? "")?.core === me.core,
  );
  // A live child of another lead on this core is that lead's, unless its lead has ended.
  const orphaned = inRepo.find(
    (t) =>
      t.state === "live" && t.labels[KIT_LEAD] !== me.leadId && leadEnded(r, t.labels[KIT_LEAD]),
  );
  const live = inRepo.find((t) => t.state === "live" && t.labels[KIT_LEAD] === me.leadId);
  if (!live && orphaned)
    return {
      why: `A follow-up child of a lead that has ended is still live in this repository: ${orphaned.address}.`,
      fix: `Take it over with ${COMMAND} herdr adopt, then send the finding to it.`,
    };
  if (live) {
    const why = `This lead already has a follow-up child for this repository: ${live.address}.`;
    const idle = paneNotRunning(paneLife(live), live.address);
    if (idle !== null) return { why, fix: idle.fix };
    const state = live.status?.state;
    if (acceptsSend(state))
      return {
        why,
        fix: `Send the finding to it: ${COMMAND} herdr send ${live.address} "<finding>"`,
      };
    if (state === undefined || state === "blocked")
      return {
        why,
        fix: `It waits for the person in its pane: hc attach ${live.address}. Send the finding once it is free.`,
      };
    return { why, fix: `It is in the ${state} state: look at its pane: hc attach ${live.address}` };
  }
  // An ended child of any lead of this core: its work is not lost when its lead is another.
  const ended = inRepo.filter((t) => t.state !== "live");
  // A project's own WorktreeCreate hook may have put its worktree outside the default folder.
  const listing = ended.length > 0 ? (listedWorktrees(ctx, r, undefined, repo) ?? []) : [];
  for (const gone of ended) {
    if (!gone.name) continue;
    const worktree = listedNamed(listing, gone.name)[0]?.path ?? worktreePath(repo, gone.name);
    const left = leftBehind(ctx, repo, worktree, gone.name);
    if (left === null) continue;
    const { branch, tip } = left;
    const ahead = runGit(repo, ["rev-list", "--count", `origin/${base}..${tip}`], ctx.env);
    // A count that cannot be read is no proof that the work is on the base.
    if (ahead.ok && ahead.out === "0") continue;
    if ((ctx.pr ?? pullRequestState)(repo, branch, tip, ctx.env) === "merged") continue;
    return {
      why: `A follow-up child in this repository ended (${gone.address}) and left commits on ${branch} that are not on origin/${base}, with no merged pull request. Its worktree is ${worktree}.`,
      fix: `Push and merge that work, or remove the worktree and branch once you have checked them (${COMMAND} worktrees --clean), then start again.`,
    };
  }
  return null;
}
/** The plans held now, with their files: what a follow-up child must never edit (a snapshot). */
function heldPlanFiles(ctx: HerdrContext, project: string): FollowupTrailer["held"] {
  if (!existsSync(workDbFile(ctx.paths))) return [];
  const who = (ctx.caller ? ctx.caller() : callerOf({ env: ctx.env })) ?? {
    sessionId: null,
    pid: null,
    procStart: null,
  };
  const db = openWorkDb(workDbFile(ctx.paths), { mode: "hook" });
  try {
    return heldPlans(db, project, who).map(({ plan, files }) => ({
      slug: plan.plan ?? plan.subject,
      files,
    }));
  } finally {
    db.close();
  }
}
/** Whether these labels are a linked child of this lead's (`kit.lead` is its id, and it is not independent). */
function linkedTo(labels: Record<string, string>, me: Identity): boolean {
  return !!labels[KIT_LEAD] && labels[KIT_LEAD] === me.leadId && !labels[KIT_INDEPENDENT];
}
const NOT_YOUR_CHILD = "This terminal is not your linked child.";
function own(r: HcRunner, target: string, me: Identity): Terminal {
  const child = hcGet(r, target);
  if (!linkedTo(child.labels, me)) throw new Error(NOT_YOUR_CHILD);
  return child;
}
function terminals(r: HcRunner, labels: Record<string, string> = {}, all = false): Terminal[] {
  return hcList(r, { labels, all }).terminals.map((t) => hcGet(r, t.address));
}
function kit(t: Terminal): boolean {
  return !!(t.labels[KIT_LEAD] || t.labels[KIT_INDEPENDENT]);
}
function count(ctx: HerdrContext, rows: Terminal[]): void {
  const found = paneLives(rows);
  const extra = notRunningCounts(found);
  ctx.out.say(
    `live kit sessions: ${found.claude.length} (${found.claude.filter((t) => t.status?.state === "blocked").length} blocked)${extra.length ? `; ${extra.join(", ")}` : ""}`,
  );
}
/** The state column of `herdr list`: the status Claude reports, or what Herdr made of a pane without it. */
function stateWords(t: Terminal): string {
  return paneStateWord(paneLife(t)) ?? t.status?.state ?? t.state;
}
function show(ctx: HerdrContext, rows: Terminal[]): void {
  count(ctx, rows);
  ctx.out.say(
    "address | name | kind | repo | machine | model | task, plan or follow-up | state | blocked kind | message | base | worktree",
  );
  for (const t of rows) {
    const argv = t.foreground?.argv ?? t.argv ?? [];
    const modelIndex = argv.indexOf("--model");
    const machine = t.address.includes("/") ? t.address.split("/")[0] : "local";
    ctx.out.say(
      `${t.address} | ${t.name ?? "-"} | ${t.labels[KIT_INDEPENDENT] ? "independent" : "linked child"} | ${t.labels[KIT_REPO] ?? "-"} | ${machine} | ${modelIndex >= 0 ? (argv[modelIndex + 1] ?? "-") : "-"} | ${t.labels[KIT_TASK] ?? (t.labels[KIT_PLAN] ? `plan ${t.labels[KIT_PLAN]}` : t.labels[KIT_FOLLOWUP] ? "follow-up" : "-")} | ${stateWords(t)} | ${t.status?.kind ?? "-"} | ${t.status?.msg ?? "-"} | ${t.labels[KIT_BASE] ?? "-"} | ${t.cwd ?? "-"}`,
    );
  }
}
/** The states of a Claude terminal that `send` accepts; a blocked or errored one is the person's. */
export const SEND_STATES = ["idle", "working", "done"] as const;
function acceptsSend(state: string | undefined): boolean {
  return SEND_STATES.some((accepted) => accepted === state);
}
function send(r: HcRunner, target: string, text: string): void {
  const t = hcGet(r, target);
  const state = t.status?.state;
  if (!isLiveClaude(t) || !state || !acceptsSend(state))
    throw new HcError(
      "blocked",
      `This terminal cannot receive a message; the person answers it in its pane: hc attach ${target}`,
    );
  // hc refuses blocked programs unless --force is set. For done, --if has no matching value;
  // a plain send keeps that built-in blocked check even if a prompt appears after our read.
  hcSend(
    r,
    target,
    text,
    state === "done" ? {} : { ifStatus: state === "idle" ? "idle" : "working" },
  );
}
/** Remote exec's byte streams are base64, unlike hc's ordinary CLI stdout. */
function remoteResult(
  r: HcRunner,
  machine: string,
  args: string[],
  cwd?: string,
): { code: number | null; stdout: string; stderr: string } {
  const answer: unknown = JSON.parse(
    invoke(r, ["exec", "--on", machine, "--json", ...(cwd ? ["--cwd", cwd] : []), "--", ...args]),
  );
  if (
    !answer ||
    typeof answer !== "object" ||
    !("code" in answer) ||
    (typeof answer.code !== "number" && answer.code !== null) ||
    !("stdout" in answer) ||
    typeof answer.stdout !== "string" ||
    !("stderr" in answer) ||
    typeof answer.stderr !== "string"
  )
    throw new Error("The remote command returned an unknown result.");
  return {
    code: answer.code,
    stdout: Buffer.from(answer.stdout, "base64").toString("utf8"),
    stderr: Buffer.from(answer.stderr, "base64").toString("utf8"),
  };
}
function execRemote(r: HcRunner, machine: string, args: string[], cwd?: string): string {
  const result = remoteResult(r, machine, args, cwd);
  if (result.code !== 0)
    throw new Error(`The remote command failed: ${result.stderr.split("\n")[0]}`);
  return result.stdout;
}
function remoteRepo(r: HcRunner, machine: string, cwd: string): string | null {
  const result = remoteResult(r, machine, ["git", "rev-parse", "--show-toplevel"], cwd);
  if (result.code === 0 && result.stdout.trim().startsWith("/")) return result.stdout.trim();
  if (result.code === 128 && result.stderr.includes("not a git repository")) return null;
  throw new Error("The remote project could not be checked; no session was started.");
}
function remoteCollision(
  r: HcRunner,
  machine: string,
  cwd: string,
  worktree: string,
  branch: string,
): boolean {
  const file = remoteResult(r, machine, ["test", "-e", worktree], cwd);
  if (file.code === 0) return true;
  if (file.code !== 1) throw new Error("The remote worktree could not be checked.");
  const ref = remoteResult(
    r,
    machine,
    ["git", "show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
    cwd,
  );
  if (ref.code === 0) return true;
  if (ref.code !== 1) throw new Error("The remote branch could not be checked.");
  return false;
}
/**
 * The worktrees git lists for the repo at `at`, here or on the machine `on`; null when git cannot
 * say. Where worktrees are is git's to tell: a project's own WorktreeCreate hook may put them
 * anywhere, so no path is guessed from a name.
 */
function listedWorktrees(
  ctx: HerdrContext,
  r: HcRunner,
  on: string | undefined,
  at: string,
): ListedWorktree[] | null {
  const args = ["git", "worktree", "list", "--porcelain"];
  if (on) {
    const listed = remoteResult(r, on, args, at);
    return listed.code === 0 ? parseWorktreeList(listed.stdout) : null;
  }
  const listed = runGit(at, args.slice(1), ctx.env);
  if (!listed.ok) return null;
  // Git on Windows prints `/`: what is recorded and compared here takes the system's separator.
  return parseWorktreeList(listed.out).map((one) => ({ ...one, path: resolve(one.path) }));
}
/**
 * The one worktree on a branch that `listedNamed` finds for the launch's `name`, waiting up to
 * `waitMs` and listing again every `LAUNCH_POLL_MS`. Null when nothing matches in time, when two
 * match (which is the child's is not known), or when git cannot list. A count of one new
 * worktree is never enough: a builder's `agent-<id>` worktree may appear while the launch waits.
 */
async function boundWorktree(
  ctx: HerdrContext,
  r: HcRunner,
  on: string | undefined,
  at: string,
  name: string,
  waitMs: number,
): Promise<{ branch: string; path: string } | null> {
  const deadline = ctx.now() + waitMs;
  for (let look = 0; look < WORKTREE_BIND_POLL_LIMIT; look++) {
    const found = listedNamed(listedWorktrees(ctx, r, on, at) ?? [], name);
    const only = found[0];
    if (found.length === 1 && only?.branch) return { branch: only.branch, path: only.path };
    if (ctx.now() >= deadline) return null;
    await ctx.sleep(Math.min(LAUNCH_POLL_MS, Math.max(0, deadline - ctx.now())));
  }
  return null;
}
/**
 * The commit a `--base` ref names in the repo at `at`, here or on the machine `on`; null when it
 * names none. The commit, not the name, goes to the child: a branch that moves later changes nothing.
 */
function resolveBase(
  ctx: HerdrContext,
  r: HcRunner,
  on: string | undefined,
  at: string,
  ref: string,
): string | null {
  if (on) {
    const found = remoteResult(r, on, ["git", ...commitArgs(ref)], at);
    // git exits 1 for a name it does not know; any other failure is not an answer.
    if (found.code === 1) return null;
    if (found.code !== 0) throw new Error("The remote base could not be checked.");
    return found.stdout.trim() || null;
  }
  return commitIn(runGit(at, commitArgs(ref), ctx.env));
}
/** The briefs folder under a remote machine's home: Linux or macOS, so its path takes `/`. */
function remoteReportFolder(ctx: HerdrContext): string {
  // Ask cliPaths for the default layout, independent of this machine's config override.
  const defaults = cliPaths({ HOME: ctx.paths.home });
  const state = relative(defaults.home, defaults.stateDir).split(sep);
  return posix.join(...state, "herdr", "briefs");
}
function remoteReportHint(ctx: HerdrContext, machine: string): void {
  const folder = remoteReportFolder(ctx);
  ctx.out.say(`Remote reports stay in ${machine}:${folder}`);
  ctx.out.say(`hc exec --on ${machine} find ${folder} -type f`);
  ctx.out.say(`hc file read --on ${machine} ${folder}/<child>/<file>`);
}
async function remoteBrief(
  r: HcRunner,
  ctx: HerdrContext,
  machine: string,
  file: string,
): Promise<string> {
  // `file` is this machine's; everything from here on is the remote one's.
  const rel = posix.join(remoteReportFolder(ctx), basename(dirname(file)), basename(file));
  execRemote(r, machine, ["mkdir", "-p", "-m", "700", posix.dirname(rel)]);
  execRemote(r, machine, ["chmod", "700", posix.dirname(posix.dirname(rel))]);
  execRemote(r, machine, ["chmod", "700", posix.dirname(rel)]);
  const answer: unknown = JSON.parse(
    invoke(r, ["file", "write", "--on", machine, "--json", rel], {
      stdin: readFileSync(file, "utf8"),
    }),
  );
  if (
    !answer ||
    typeof answer !== "object" ||
    !("path" in answer) ||
    typeof answer.path !== "string" ||
    !posix.isAbsolute(answer.path)
  )
    throw new Error("The remote brief write returned no absolute path; no session was started.");
  // file.write preserves an existing mode: explicitly keep a reused brief private too.
  execRemote(r, machine, ["chmod", "600", answer.path]);
  // The real path, as `writeBrief` returns it here. Not `realpath`: an old macOS has none.
  const folder = execRemote(r, machine, ["pwd", "-P"], posix.dirname(answer.path));
  return posix.join(folder.replace(/\n$/, ""), posix.basename(answer.path));
}
/**
 * What a start tells its wrapper: the plan it reserved (to give back when the launch fails), and
 * whether the child has started. A failed launch must release the reservation (D6).
 */
interface StartState {
  /** Gives the reservation back; set once this start has reserved a plan. */
  giveBack: (() => void) | null;
  /** Closes the store a plan start opened. */
  close: (() => void) | null;
  launched: boolean;
}
async function start(
  a: Start,
  ctx: HerdrContext,
  r: HcRunner,
  resumable: boolean,
  forced: ResumeRecord | null = null,
): Promise<number> {
  const run: StartState = { giveBack: null, close: null, launched: false };
  try {
    return await startChild(a, ctx, r, run, resumable, forced);
  } finally {
    if (run.giveBack !== null && !run.launched) run.giveBack();
    run.close?.();
  }
}
/**
 * The plans a dead lead left reserved move to this session: its children's takes keep working,
 * since only the lead's identity moves (`adoptLeadPlans`). "Dead" is `ended`, a whole session
 * over, never a dead pid alone (a reopened session keeps its id in a new process).
 */
function adoptPlans(ctx: HerdrContext, project: string, projectConfig: ProjectConfigRead): void {
  if (!existsSync(workDbFile(ctx.paths))) return;
  const gate = taskWriteRefusal(projectConfig, ctx.env);
  if (gate !== null) {
    ctx.out.line("warn", `Plans were not adopted: ${gate.why}`, { fix: gate.fix });
    return;
  }
  const who = ctx.caller ? ctx.caller() : callerOf({ env: ctx.env });
  if (who === null || !who.sessionId) {
    ctx.out.line("warn", "Plans were not adopted: this session cannot be resolved.");
    return;
  }
  const db = openWorkDb(workDbFile(ctx.paths), { mode: "write" });
  try {
    const liveness = ctx.process ?? CLAIM_PROCESS;
    const moved = adoptLeadPlans(db, {
      project,
      who,
      isDead: (claim) => liveness.ended(claim),
      now: ctx.now(),
    });
    if (!moved.ok) {
      ctx.out.line("warn", `Plans were not adopted: ${moved.why}`);
      return;
    }
    for (const plan of moved.value)
      ctx.out.line(
        "changed",
        `Adopted plan #${plan.number} ${plan.plan ?? plan.subject}: its lead had ended, so ${plan.lead?.holder === "child" ? "its child's" : "its"} reservation is yours now${plan.lead?.holder === "self" ? `; take it first (${TASK_TOOL.take} ${plan.plan ?? plan.subject}) before you start its next phase` : ""}`,
      );
  } finally {
    db.close();
  }
}
/** Releases a plan this start reserved: its launch failed, so no child holds it. */
function releaseAfterFailedStart(
  ctx: HerdrContext,
  project: string,
  plan: string,
  who: Who,
  handoutId: string,
): () => void {
  return () => {
    const db = openWorkDb(workDbFile(ctx.paths), { mode: "write" });
    try {
      const released = releasePlan(db, {
        project,
        plan,
        who,
        now: ctx.now(),
        reason: "launch failed",
        handoutId,
      });
      if (!released.ok)
        ctx.out.line("warn", `Plan ${plan} stays reserved: ${released.why}`, {
          fix: `${COMMAND} herdr plans releases a hand-out that never started`,
        });
    } finally {
      db.close();
    }
  };
}
/** Gives a resume's claim back: the launch failed, so the plan's agent is what it was. */
function restoreAfterFailedStart(
  ctx: HerdrContext,
  project: string,
  plan: string,
  who: Who,
  claim: { marker: string; previous: string | null },
): () => void {
  return () => {
    const db = openWorkDb(workDbFile(ctx.paths), { mode: "write" });
    try {
      const restored = swapPlanAgent(db, {
        project,
        plan,
        who,
        from: claim.marker,
        to: claim.previous,
        now: ctx.now(),
        reason: "launch failed",
      });
      if (!restored.ok)
        ctx.out.line("warn", `Plan ${plan}'s launch claim stays: ${restored.why}`, {
          fix: `it reads as a dead start after a few minutes: ${COMMAND} herdr plans shows it`,
        });
    } finally {
      db.close();
    }
  };
}
/** Why a start with `--task` refuses a task of another project or machine. */
const TASK_STAYS_HERE =
  "A task cannot cross projects or machines. Put its text in the brief instead.";
/** The fix of a refusal that has no way back to the old conversation. */
const START_AGAIN = `start it again with ${COMMAND} herdr start`;
/** What a failed resume says to do: its record stays, and a retry needs no old terminal. */
const RETRY_RESUME =
  "Resolve the screen error above, then try again: the resume record is kept, and the retry works without the old terminal.";
/** What a start that continues a plan's old conversation tells it before the brief line: the conversation is old, the brief is new. */
const RESUMED_BRIEF_NOTICE =
  "Your conversation was resumed after its pane ended. The brief below is your lead's current one and replaces any earlier brief.";
/** The `hc run` flags every launch shares, the labels last. */
function runArgs(o: {
  keep: boolean;
  independent: boolean;
  name: string;
  cwd: string;
  on?: string;
  labels: Record<string, string>;
}): string[] {
  const args = [
    "--bg",
    ...(o.keep ? ["--keep"] : []),
    o.independent ? "--no-parent" : "--outlive-parent",
    "--no-notify",
    "--name",
    o.name,
    "--cwd",
    o.cwd,
    ...(o.on ? ["--on", o.on] : []),
  ];
  for (const [k, v] of Object.entries(o.labels)) args.push("--label", `${k}=${v}`);
  return args;
}
/** `uname -s` of a machine that can resume, as Node names its platform: any other answer cannot. */
const UNAME_PLATFORMS = new Map<string, NodeJS.Platform>([
  ["Linux", "linux"],
  ["Darwin", "darwin"],
]);
/**
 * The last non-empty line of a remote answer that `read` accepts. A login shell may print before
 * its command runs (a banner, an rc file's echo), so the answer is the last line that reads, as
 * the kit's version check reads the last version in its output.
 */
function lastLineRead<T>(text: string, read: (line: string) => T | null): T | null {
  for (const line of text.split(/\r?\n/).reverse()) {
    const found = line.trim() === "" ? null : read(line.trim());
    if (found !== null) return found;
  }
  return null;
}
/**
 * Whether the core on `machine` resumes a kept child, from that machine's own facts: the version
 * its core reports (`hc server status`, read by its login shell) and its platform (`uname -s`).
 * An hc or a uname the login shell cannot run, or an answer that is not one a core resumes on
 * (another system, or noise), is no refusal: the child gets no `--keep`, and the start says so.
 */
function remoteResumable(ctx: HerdrContext, r: HcRunner, machine: string): boolean {
  const unread = (what: string, command: string): false => {
    ctx.out.line(
      "warn",
      `The ${what} of ${machine} could not be read, so its child is started without --keep and does not come back after a restart.`,
      { fix: `run it on ${machine} and look at its answer: ${command}` },
    );
    return false;
  };
  const status = remoteResult(r, machine, loginShellArgv("hc", "server", "status", "--json"));
  const core = status.code === 0 ? lastLineRead(status.stdout, parseCoreStatus) : null;
  if (core === null) return unread("Herdr core", "hc server status --json");
  const uname = remoteResult(r, machine, loginShellArgv("uname", "-s"));
  const answered = uname.code === 0 ? uname.stdout : "";
  const platform = lastLineRead(answered, (line) => UNAME_PLATFORMS.get(line) ?? null);
  if (platform === null) {
    // `uname -s` answers one word: a system Herdr does not resume on was read, not missed.
    const system = lastLineRead(answered, (line) => (/^[\w.-]+$/.test(line) ? line : null));
    if (system === null) return unread("platform", "uname -s");
    ctx.out.line(
      "warn",
      `${machine} runs ${system}, where Herdr does not bring a child back after a restart, so its child is started without --keep.`,
    );
    return false;
  }
  return resumeSupported(core.version);
}
/**
 * The command a resume runs, as hc would (`resumeArgv`), started like every launch
 * (`terminalArgv`). `restart`: a start that continues a plan's conversation with the lead's
 * current facts.
 */
function resumeLaunchArgv(
  platform: NodeJS.Platform,
  record: ResumeRecord,
  restart?: { child: HerdrChildLaunch; permissionMode: string; prompt: string },
): string[] {
  // A lead asked for this resume, so it is no restart loop: the child goes on, marked or not.
  const command = resumeCommandOf({ ...record, continued: false });
  return terminalArgv(
    platform,
    restart
      ? resumeArgv(platform, record.sessionId, restart.child, command, restart)
      : resumeArgv(platform, record.sessionId, record.child, command),
  );
}
/**
 * A record's child facts for a relaunch, with the new terminal's name and the kit labels it has
 * now (the facts it was first launched with name the lead it had then, and `herdr adopt` gives it
 * another) and the permission mode the record last saw, which the relaunched session's own record
 * starts from.
 */
function relaunchFacts(
  record: ResumeRecord,
  name: string,
  labels: Record<string, string>,
): HerdrChildLaunch | null {
  const { child } = record;
  if (child === null) return null;
  const mode = record.mode ?? child.mode;
  return {
    ...child,
    ...(mode === undefined ? {} : { mode }),
    name,
    labels: pickLabels(labels, KIT_LABEL_NAMES),
  };
}
/** Removes a terminal Herdr left behind: a shell (`running`) is killed first, a finished one only removed. */
function clearPane(r: HcRunner, address: string, running: boolean): void {
  for (const step of running ? [hcKill, hcRm] : [hcRm]) {
    try {
      step(r, address);
    } catch (error) {
      if (!terminalEnded(error)) throw error;
      // Already finished or removed: there is nothing left to clear.
    }
  }
}
/** Why a recorded conversation cannot be resumed now, or null. Every check reads, none touches. */
function resumeRefusal(
  ctx: HerdrContext,
  record: ResumeRecord,
): { why: string; fix: string } | null {
  if (!existsSync(record.cwd))
    return {
      why: `Its folder ${record.cwd} is gone, so the conversation cannot continue there.`,
      fix: `restore the folder (git worktree list shows what exists), then run ${COMMAND} herdr resume ${record.address} again`,
    };
  if (liveSessions(ctx.paths.claudeConfigDir).some((s) => s.sessionId === record.sessionId))
    return {
      why: "Its conversation already runs in another terminal.",
      fix: `find it with ${COMMAND} sessions, and stop that one first if you want it here`,
    };
  return null;
}
/**
 * The resume record of a plan's last child (`agent`, as the store wrote it), when it lived on this
 * core and its labels name this plan: a reused address holds another conversation.
 */
function lastRecord(
  ctx: HerdrContext,
  agent: string | null,
  core: string,
  slug: string | null,
): ResumeRecord | null {
  const socket = ctx.env.HC_TERMINAL_SOCKET;
  const named = agent === null ? null : herdrAgentOf(agent);
  if (!socket || named === null || named.core !== core) return null;
  const record = readResumeRecord(ctx.paths.stateDir, socket, named.address);
  return record !== null && slug !== null && record.labels[KIT_PLAN] === slug ? record : null;
}
/**
 * The labels a resume record keeps: the ones the kit writes and reads. hc's own labels change
 * all the time (`herdr.seen`, a terminal's `where`), and a record that held them would be
 * rewritten at every `herdr list`, racing the hook that owns the rest of it.
 */
const RECORD_LABELS = new Set<string>([...KIT_LABEL_NAMES, HERDR_SPACE, HERDR_TAB]);
function recordLabelsOf(labels: Record<string, string>): Record<string, string> {
  return pickLabels(labels, RECORD_LABELS);
}
/**
 * Keeps a child's name and labels in its resume record. The hook that writes the record makes no
 * hc call, so it cannot know them; `herdr resume` needs them to find and own a child hc no longer
 * lists. A terminal with no record yet is left alone: `herdr list` fills it in later. The change
 * is made under the record's lock, so it never overwrites what the hook wrote meanwhile.
 */
async function rememberChild(
  ctx: HerdrContext,
  address: string,
  name: string | null,
  labels: Record<string, string>,
): Promise<void> {
  const socket = ctx.env.HC_TERMINAL_SOCKET;
  if (!socket) return;
  const kept = recordLabelsOf(labels);
  const needsChange = (record: ResumeRecord | null): record is ResumeRecord =>
    record !== null && !(record.name === name && Bun.deepEquals(record.labels, kept));
  // A record that is current, or none, needs no lock: `herdr list` runs this for every child.
  if (!needsChange(readResumeRecord(ctx.paths.stateDir, socket, address))) return;
  try {
    await updateResumeRecord(ctx.paths.stateDir, socket, address, (record) => ({
      record: needsChange(record) ? { ...record, name, labels: kept } : null,
    }));
  } catch (error) {
    ctx.out.line(
      "warn",
      `The resume record of ${address} could not be updated: ${messageOf(error)}`,
    );
  }
}
/** `herdr list`: fills in each listed child's record, and drops the old records of terminals the core no longer lists. */
async function syncRecords(
  ctx: HerdrContext,
  r: HcRunner,
  rows: readonly Terminal[],
): Promise<void> {
  const socket = ctx.env.HC_TERMINAL_SOCKET;
  if (!socket) return;
  for (const t of rows) await rememberChild(ctx, t.address, t.name ?? null, t.labels);
  const listed = new Set(hcList(r, { all: true }).terminals.map((t) => t.address));
  await pruneResumeRecords(ctx.paths.stateDir, socket, listed, ctx.nowMs, RESUME_RECORD_MAX_AGE_MS);
}
/** `reported`: Claude Code reported before the check ended, so the child runs Claude. */
type Launched = { ok: true; child: Terminal; reported: boolean } | { ok: false; code: number };
/**
 * `hc run`, then watches the child until Claude Code reports, the poll's deadline passes or the
 * terminal ends. The one launch check of a start and a resume. `exited` says what a launch that
 * ended before it reported means for its caller; it runs after the terminal is removed.
 */
async function launchChild(
  ctx: HerdrContext,
  r: HcRunner,
  run: StartState,
  args: string[],
  exited: (child: Terminal) => number,
): Promise<Launched> {
  const child = hcRun(r, args);
  // From here a child exists: a throw below must not give its reservation back. Only a launch
  // proved finished (below) does.
  run.launched = true;
  const deadline = ctx.now() + LAUNCH_CHECK_MS;
  for (let poll = 0; poll < LAUNCH_POLL_LIMIT; poll++) {
    let state: Terminal;
    try {
      state = hcGet(r, child.address);
    } catch (error) {
      if (!terminalEnded(error)) {
        // The child started; a failed read must not hide it or skip its task binding.
        ctx.out.line(
          "warn",
          `The child ${child.address} started, but its state could not be read (${messageOf(error)}); check it in its pane: hc attach ${child.address}`,
        );
        break;
      }
      state = { address: child.address, state: "finished", status: null, labels: {} };
    }
    if (state.status?.app === CLAUDE_CODE_APP && state.state !== "finished")
      return { ok: true, child, reported: true };
    if (state.state === "finished" || ctx.now() >= deadline || poll === LAUNCH_POLL_LIMIT - 1) {
      if (state.state === "finished") run.launched = false;
      try {
        const screen = hcRead(r, child.address, SCREEN_LINES);
        ctx.out.say(`The child's screen (${child.address}):`);
        for (const line of screen.text
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .slice(-LAUNCH_SCREEN_LINES))
          ctx.out.say(line, 2);
      } catch (error) {
        if (!terminalEnded(error)) throw error;
        ctx.out.say("The child's screen is no longer readable.");
        state = { ...state, state: "finished" };
      }
      if (state.state === "finished") {
        // Proved ended, whether hc said so first or on the screen read above: nothing runs.
        run.launched = false;
        try {
          hcRm(r, child.address);
        } catch (error) {
          if (!terminalEnded(error)) throw error;
          // The terminal already ended or was removed; continue with the launch failure.
        }
        return { ok: false, code: exited(child) };
      }
      ctx.out.line(
        "warn",
        `The child ${child.address} has not reported yet; the person answers it in its pane: hc attach ${child.address}`,
      );
      break;
    }
    await ctx.sleep(Math.min(LAUNCH_POLL_MS, Math.max(0, deadline - ctx.now())));
  }
  return { ok: true, child, reported: false };
}
function refuseRemoteResume(ctx: HerdrContext, address: string): number {
  return refuse(
    ctx,
    `${address} is on another machine: ${COMMAND} herdr resume works on this machine's core only.`,
    resumeFix(address),
  );
}
/** What a resumed launch that ended before it reported means: its record stays for the retry. */
function resumedChildExited(ctx: HerdrContext, gone: Terminal): number {
  return refuse(ctx, `The resumed child ${gone.address} exited during launch.`, RETRY_RESUME);
}
/**
 * Removes the record a relaunch continued from, once the new child runs Claude. A child that has
 * not reported yet may still fail, and then the old record is the way back to the conversation.
 */
async function dropOldRecord(
  ctx: HerdrContext,
  old: ResumeRecord,
  launched: { child: Terminal; reported: boolean },
): Promise<void> {
  if (launched.reported) {
    await removeRecordOrWarn(
      ctx,
      old,
      `${launched.child.address} runs its conversation now, and the seven-day prune takes it`,
    );
    return;
  }
  ctx.out.line(
    "warn",
    `The resume record of ${old.address} stays: ${launched.child.address} has not reported yet, and if it fails the conversation can still be resumed.`,
  );
}
/**
 * Removes a terminal's resume record. A record whose lock another run keeps stays, with a warning
 * that says what that means (`consequence`): the verb that asked has done its work by now and goes on.
 */
async function removeRecordOrWarn(
  ctx: HerdrContext,
  record: { socket: string; address: string },
  consequence: string,
): Promise<void> {
  try {
    await removeResumeRecord(ctx.paths.stateDir, record.socket, record.address);
  } catch (error) {
    if (!(error instanceof LockBusyError)) throw error;
    ctx.out.line(
      "warn",
      `The resume record of ${record.address} could not be removed, since another run holds its lock: ${consequence}.`,
    );
  }
}

/** The task store's operations in this herdr context: the one place a verb opens them. */
function taskOpsOf(ctx: HerdrContext) {
  return createTaskOps({
    stateDir: ctx.paths.stateDir,
    env: ctx.env,
    cwd: () => ctx.cwd,
    now: () => ctx.nowMs,
  });
}
/**
 * `herdr resume <terminal>`: brings a child's conversation back in a new terminal, when Herdr
 * left a shell where its Claude was, or no longer lists it at all. The child is found by hc's
 * terminal or, when hc has dropped it, by its resume record; the record's labels say whose it is.
 * Every refusal comes before anything is touched.
 */
async function resumeChild(
  target: string,
  ctx: HerdrContext,
  r: HcRunner,
  me: Identity,
): Promise<number> {
  if (target.includes("/")) return refuseRemoteResume(ctx, target);
  /** The terminal as hc lists it now, or null when it ended. */
  const look = (name: string): Terminal | null => {
    try {
      return hcGet(r, name);
    } catch (error) {
      if (!terminalEnded(error)) throw error;
      return null;
    }
  };
  let listed = look(target);
  const socket = ctx.env.HC_TERMINAL_SOCKET;
  // `target` may be a name. While hc lists the terminal it resolves the name; once it does not,
  // only the records know it, and they are kept under the terminal's address.
  const named =
    listed === null && socket ? readResumeRecordNamed(ctx.paths.stateDir, socket, target) : null;
  const address = listed?.address ?? named?.address ?? target;
  if (address.includes("/")) return refuseRemoteResume(ctx, address);
  const record = named ?? (socket ? readResumeRecord(ctx.paths.stateDir, socket, address) : null);
  if (listed === null && record === null)
    return refuse(
      ctx,
      `Herdr no longer lists ${target}, and no resume record exists for it.`,
      `${COMMAND} herdr list shows your children; start a new one with ${COMMAND} herdr start`,
    );
  const labels = listed?.labels ?? record?.labels ?? {};
  if (!linkedTo(labels, me))
    return refuse(
      ctx,
      labels[KIT_LEAD] === undefined && listed === null
        ? `${address} is not listed, and its record does not say whose child it was.`
        : NOT_YOUR_CHILD,
      labels[KIT_LEAD] === undefined && listed === null ? START_AGAIN : undefined,
    );
  // A look later, a recovery that read as a shell runs Claude.
  if (maybeRecovering(listed)) {
    await ctx.sleep(RECOVERY_LOOK_MS);
    listed = look(address);
  }
  const life = paneLife(listed);
  if (life === "claude")
    return refuse(
      ctx,
      `${address} is running: there is nothing to resume.`,
      `Send it a message with ${COMMAND} herdr send ${address} "<text>", or look at its pane: hc attach ${address}`,
    );
  // A shell is what this verb replaces; a pane Herdr is bringing back is Herdr's to finish.
  const stalled = paneNotRunning(life, address);
  if (stalled !== null && life !== "shell") return refuse(ctx, stalled.why, stalled.fix);
  const slug = labels[KIT_PLAN];
  if (record === null)
    return refuse(
      ctx,
      `${address} has no resume record: it started before ${COMMAND} kept one, or it never reached Claude.`,
      slug === undefined ? START_AGAIN : `start its plan again: ${planStartCommand(slug)}`,
    );
  const blocked = resumeRefusal(ctx, record);
  if (blocked !== null) return refuse(ctx, blocked.why, blocked.fix);
  const name = listed?.name ?? record.name;
  // A plan child resumes through the plan's own start: one path, with its claim and its checks.
  if (slug !== undefined) {
    const model = CLAUDE_FAMILIES.find((one) => one === record.child?.model);
    const effort = ALLOWED_EFFORTS.find((one) => one === record.child?.effort);
    if (!model || !effort)
      return refuse(
        ctx,
        `The record of ${address} does not say which model it ran on.`,
        `start its plan again: ${planStartCommand(slug)}`,
      );
    const childName = name === null ? null : childNameOf(name);
    return await start(
      {
        verb: "start",
        model,
        effort,
        mode: "default",
        plan: slug,
        ...(childName !== null ? { name: childName } : {}),
        independent: false,
        asked: true,
        brief: "",
      },
      ctx,
      r,
      true,
      record,
    );
  }
  if (name === null)
    return refuse(
      ctx,
      `The record of ${address} does not say what its terminal was called.`,
      START_AGAIN,
    );
  if (listed !== null) {
    // The terminal goes next: its name and labels stay in the record, so a retry needs no terminal.
    await rememberChild(ctx, address, name, labels);
    clearPane(r, address, life === "shell");
  }
  const run: StartState = { giveBack: null, close: null, launched: false };
  // hc's own labels (`herdr.seen`, `where`) belong to the old terminal: the new one gets its own.
  const args = runArgs({
    keep: true,
    independent: false,
    name,
    cwd: record.cwd,
    labels: recordLabelsOf(labels),
  });
  args.push(
    "--",
    ...resumeLaunchArgv(hostPlatform(ctx.env), {
      ...record,
      child: relaunchFacts(record, name, labels),
    }),
  );
  const launched = await launchChild(ctx, r, run, args, (gone) => resumedChildExited(ctx, gone));
  if (!launched.ok) return launched.code;
  const child = launched.child;
  await dropOldRecord(ctx, record, launched);
  await rememberChild(ctx, child.address, name, labels);
  const task = labels[KIT_TASK];
  if (task !== undefined) {
    const ops = taskOpsOf(ctx);
    try {
      const answer = ops.call("update", { task, agent: herdrAgent(me.core, child.address) });
      if (!answer.ok)
        ctx.out.line("warn", `The child resumed, but its task binding failed: ${answer.why}`);
    } finally {
      ops.close();
    }
  }
  ctx.out.line(
    "created",
    `resumed ${address} as ${child.address}; name ${name}; folder ${record.cwd}`,
  );
  count(ctx, terminals(r).filter(kit));
  return 0;
}
/**
 * `resumable`: the local core brings a kept child back after a restart (`resumeSupported`); a
 * remote start reads its own machine's core. `forced`: `herdr resume` of a plan child, which
 * continues this record's conversation and never starts a new one.
 */
async function startChild(
  a: Start,
  ctx: HerdrContext,
  r: HcRunner,
  run: StartState,
  localResumable: boolean,
  forced: ResumeRecord | null,
): Promise<number> {
  let resumable = a.on ? false : localResumable;
  // A remote machine is Linux or macOS: a Windows one is not supported.
  const platform = a.on ? "linux" : hostPlatform(ctx.env);
  const me = a.independent ? (ctx.env.HC_TERMINAL_ID ? identity(ctx, r) : null) : identity(ctx, r);
  if (!a.asked && (a.model === "fable" || (a.model === "opus" && a.effort === "max")))
    return refuse(ctx, "This model and effort need the person's approval (--asked).");
  if (a.on && !a.cwd) return refuse(ctx, "A remote start needs --cwd on that machine.");
  const cwd = a.on ? (a.cwd ?? ctx.cwd) : resolve(ctx.cwd, a.cwd ?? ".");
  if (a.task && a.on) return refuse(ctx, TASK_STAYS_HERE);
  const project = taskContext(a.on ? ctx.cwd : cwd, ctx.env),
    caller = taskContext(ctx.cwd, ctx.env);
  if (!project.ok) return refuse(ctx, project.why);
  if (a.task && (a.on || !caller.ok || project.project !== caller.project))
    return refuse(ctx, TASK_STAYS_HERE);
  // A start that binds its child to a task writes that task after the launch: a project file the
  // task tools refuse to write with stops it here, before anything launches.
  if ((a.task || a.plan) && caller.ok) {
    const gate = taskWriteRefusal(caller.projectConfig, ctx.env);
    if (gate !== null) return refuse(ctx, gate.why, gate.fix);
  }
  if (a.task) {
    const notOpen = `Task ${a.task} must exist and be open in this project before launch.`;
    if (!existsSync(workDbFile(ctx.paths))) return refuse(ctx, notOpen);
    const db = openWorkDb(workDbFile(ctx.paths), { mode: "hook" });
    try {
      const task = getTask(db, project.project, a.task);
      if (!task || !isOpen(task)) return refuse(ctx, notOpen);
    } finally {
      db.close();
    }
  }
  // A plan child builds one plan and never coordinates (D1): its own terminal carries `kit.plan`.
  let planWorld: PlansWorld | null = null;
  let slug: string | null = null;
  /** Where a stacked plan starts when the lead gives no --base: its parent's branch. */
  let stackBase: StartBase | null = null;
  if (a.plan) {
    if (!me || !caller.ok || project.project !== caller.project || project.repo === null)
      return refuse(
        ctx,
        "A plan hand-out needs a git project, and the plan must be this session's own.",
      );
    const child = refusePlanChild(ctx, r, me, "hand out plans");
    if (child !== null) return child;
    const opened = openPlansWorld(ctx, r, me.core, cwd);
    if (!opened.ok) return refuse(ctx, opened.why, opened.fix);
    run.close = opened.close;
    planWorld = opened.world;
    const row = planByRef(opened.world.db, opened.world.project, a.plan);
    if (row === null) return refuse(ctx, `Plan "${a.plan}" was not found in this project.`);
    slug = row.plan ?? a.plan;
    // A stacked plan's first start builds on its parent: with no --base, the child starts on the
    // parent's recorded branch, never on the default branch (a reserved plan resumes or relaunches).
    if (
      a.base === undefined &&
      row.kind === "plan" &&
      row.stackedOn !== null &&
      row.lead === null
    ) {
      const parent = planByRef(opened.world.db, opened.world.project, row.stackedOn);
      const branch = parent?.kind === "plan" ? parent.branch : null;
      if (branch === null)
        return refuse(
          ctx,
          `Plan "${slug}" is stacked on "${row.stackedOn}", which has no branch recorded, so its start cannot be found.`,
          `give --base <${row.stackedOn}'s branch>`,
        );
      const commit = branchTip((args) => runGit(cwd, args, ctx.env), branch);
      if (commit === null)
        return refuse(
          ctx,
          `Plan "${slug}" is stacked on "${row.stackedOn}", whose branch ${branch} is not in this repository.`,
          `fetch it, or give --base <${row.stackedOn}'s branch>`,
        );
      stackBase = { ref: branch, commit };
    }
  }
  if (a.on) {
    if (!a.asked && machineRule(readMachines(ctx.paths.machinesFile), a.on) !== "free")
      return refuse(ctx, "This remote machine needs the person's approval (--asked).");
    let version = "";
    for (const program of ["claude", COMMAND]) {
      const result = remoteResult(r, a.on, loginShellArgv(program, "--version"));
      const found = [...result.stdout.matchAll(/\d+\.\d+\.\d+/g)].at(-1)?.[0];
      if (result.code === 127 || !found)
        return refuse(
          ctx,
          `${program} is not installed on ${a.on} (not found by its login shell)`,
          program === COMMAND
            ? `On ${a.on}, run: gh api repos/${MARKETPLACE_SOURCE}/contents/install.sh -H "Accept: application/vnd.github.raw" | bash -s -- ${MARKETPLACE_SOURCE}`
            : `Install Claude Code on ${a.on}, then retry.`,
        );
      if (result.code !== 0)
        return refuse(
          ctx,
          `${program} --version failed on ${a.on}.`,
          result.stderr.trim() || "Check its login shell, then retry.",
        );
      if (program === COMMAND) version = found;
    }
    if (isOlder(version, VERSION))
      return refuse(
        ctx,
        `The remote kit is older than ${VERSION}.`,
        `Update ${COMMAND} on that machine.`,
      );
    resumable = remoteResumable(ctx, r, a.on);
  }
  const core = me?.core ?? coreId(r);
  const all = terminals(r, {}, true);
  let followup: Omit<FollowupTrailer, "name"> | null = null;
  if (a.followup) {
    if (!me || project.repo === null)
      return refuse(
        ctx,
        "A follow-up child needs a git project and the lead's own terminal.",
        "Run it in the project's folder, or give --cwd, from the lead's terminal.",
      );
    const child = refuseLinkedChild(ctx, r, me);
    if (child !== null) return child;
    // The child resets to the default branch: a guess would build it on the wrong branch.
    const chosen = baseBranch(locateCheckout(cwd, { env: ctx.env }), ctx.env, project.repo);
    if (chosen.from === "default") return refuse(ctx, UNKNOWN_BASE.why, UNKNOWN_BASE.fix);
    const blocked = followupGate(ctx, r, me, project.repo, chosen.base, all);
    if (blocked !== null) return refuse(ctx, blocked.why, blocked.fix);
    followup = {
      base: chosen.base,
      issues: a.issues ?? [],
      held: heldPlanFiles(ctx, project.project),
    };
  }
  const name = a.name ?? slug ?? String(ctx.nowMs);
  const terminalName = childTerminalName(name);
  if (!validChildName(terminalName))
    return refuse(
      ctx,
      slug !== null && a.name === undefined
        ? `The plan name ${slug} does not fit a terminal name: kit-<name> takes 1 to 32 lower-case letters, digits, - or _.`
        : "The full kit-prefixed terminal name must fit 32 characters.",
      slug !== null && a.name === undefined ? "Give a shorter --name." : undefined,
    );
  const gitRoot = a.on ? remoteRepo(r, a.on, cwd) : project.repo;
  // `--base` names a commit now, before anything is reserved: a wrong ref costs nothing. It reads
  // in the lead's own folder, never the main checkout (`gitRoot`): HEAD, HEAD~2 and @{-1} are the
  // lead's, and a linked worktree's HEAD is not the main checkout's.
  let base: StartBase | null = stackBase;
  if (a.base !== undefined) {
    if (gitRoot === null) return refuse(ctx, "--base needs a git project.");
    const commit = resolveBase(ctx, r, a.on, cwd, a.base);
    if (commit === null)
      return refuse(
        ctx,
        `--base ${a.base} names no commit in this project.`,
        `git rev-parse --verify ${a.base}^{commit} shows what git finds; fetch first when it is a remote branch.`,
      );
    base = { ref: a.base, commit };
  }
  // The gates, the diffs and the reservation (D6): after every cheap refusal above, before the launch.
  let handout: Extract<PlanStart, { ok: true }> | null = null;
  if (planWorld !== null && slug !== null) {
    // A stacked plan's stack counts only when the commit it starts on holds its parent's work.
    const prepared = prepareStart(planWorld, slug, base?.commit);
    if (!prepared.ok) return refuse(ctx, prepared.why, prepared.fix);
    for (const warning of prepared.warnings) ctx.out.line("warn", warning);
    handout = prepared;
    if (prepared.reserved)
      run.giveBack = releaseAfterFailedStart(
        ctx,
        planWorld.project,
        slug,
        planWorld.who,
        prepared.handoutId,
      );
    else if (prepared.claim)
      run.giveBack = restoreAfterFailedStart(
        ctx,
        planWorld.project,
        slug,
        planWorld.who,
        prepared.claim,
      );
  }
  // A resume or a relaunch continues the recorded worktree and branch: it is the one reuse allowed.
  const reuse = handout?.recorded ?? null;
  if (reuse && base)
    return refuse(
      ctx,
      "--base cannot start a plan that resumes: it continues its own worktree.",
      "Start it again without --base.",
    );
  const worktreeName = reuse ? basename(reuse.worktree) : childWorktreeName(name);
  const repo = gitRoot ?? cwd;
  // A remote machine is Linux or macOS: its path takes `/`.
  const newWorktree = a.on
    ? posix.join(repo, ...WORKTREES_FOLDER_SEGMENTS, worktreeName)
    : worktreePath(repo, worktreeName);
  const worktree = reuse ? reuse.worktree : gitRoot ? newWorktree : cwd;
  const branch = reuse ? reuse.branch : worktreeBranch(worktreeName);
  if (reuse && !existsSync(worktree))
    return refuse(
      ctx,
      `The recorded worktree ${worktree} is gone.`,
      `Restore it, or record where the work is: ${TASK_TOOL.update} #${handout?.plan.number} with worktree and branch.`,
    );
  const branchExists =
    gitRoot && !reuse
      ? a.on
        ? remoteCollision(r, a.on, cwd, worktree, branch)
        : runGit(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], ctx.env).ok
      : false;
  // A project's own WorktreeCreate hook may have put a worktree of this name outside the default
  // folder. A remote list that cannot be read refuses, as every other remote check does.
  const listedBefore = gitRoot && !reuse ? listedWorktrees(ctx, r, a.on, a.on ? cwd : repo) : null;
  if (a.on && gitRoot && !reuse && listedBefore === null)
    throw new Error("The remote worktrees could not be listed.");
  const listedCollision =
    listedBefore !== null && listedNamed(listedBefore, worktreeName).length > 0;
  if (
    all.some(
      (t) =>
        t.name === terminalName &&
        (!reuse || t.state === "live") &&
        t.address !== handout?.replaces,
    ) ||
    (!reuse && !a.on && gitRoot && existsSync(worktree)) ||
    listedCollision ||
    branchExists
  )
    return refuse(
      ctx,
      `The name ${name} already has a terminal, worktree or branch. Try --name ${name}-2.`,
    );
  if (forced !== null && reuse === null)
    return refuse(
      ctx,
      `Plan "${slug}" has no recorded worktree to resume in.`,
      `find its worktree (git worktree list), then ${TASK_TOOL.update} #${handout?.plan.number} with worktree and branch`,
    );
  // A plan whose last child left a conversation continues it, with this call's brief.
  const continuing =
    forced ??
    (reuse === null ? null : lastRecord(ctx, handout?.claim?.previous ?? null, core, slug));
  if (continuing !== null) {
    const blocked = resumeRefusal(ctx, continuing);
    if (blocked !== null) return refuse(ctx, blocked.why, blocked.fix);
  } else if (reuse !== null)
    ctx.out.line(
      "warn",
      `Plan "${slug}" starts a new conversation: its last child left no resume record (it started before ${COMMAND} kept one, or it never reached Claude).`,
    );
  // A resume of a worktree outside the default folder starts Claude Code in that folder with no
  // `-w`: the project's own WorktreeCreate hook must never run again for a folder that exists.
  const resumeInFolder = reuse !== null && !inDefaultFolder(repo, reuse.worktree);
  const labels: Record<string, string> = { [KIT_REPO]: repo };
  if (a.independent) {
    labels[KIT_INDEPENDENT] = "1";
    if (me) labels[KIT_STARTED_BY] = me.leadId;
  } else if (me) labels[KIT_LEAD] = me.leadId;
  if (a.task) labels[KIT_TASK] = a.task;
  if (slug !== null) labels[KIT_PLAN] = slug;
  if (followup !== null) labels[KIT_FOLLOWUP] = "1";
  if (base) labels[KIT_BASE] = base.ref;
  // Only an independent session gets its own space: a linked child, local or remote, nests
  // under its lead through hc's parent (proved live for a remote child in 4.3.1).
  if (a.independent) {
    const { space, tab } = newHerdrSpace();
    labels[HERDR_SPACE] = space;
    labels[HERDR_TAB] = tab;
  }
  let first: string | null = null;
  let launching: string[];
  // `herdr resume` brings the recorded conversation back as it was. A start that finds a plan's
  // old conversation hands it this call's brief, model, effort and mode: a child that died idle
  // would otherwise come back with nothing to do.
  if (forced !== null)
    launching = resumeLaunchArgv(platform, {
      ...forced,
      child: relaunchFacts(forced, terminalName, labels),
    });
  else {
    const file = await writeBrief(
      ctx.paths.stateDir,
      core,
      terminalName,
      a.on && !a.independent
        ? `${a.brief}\nYour lead is on another core. Reports stay on this machine in ${remoteReportFolder(ctx)}. Run ${COMMAND} herdr report to save each report there.`
        : a.brief,
      !a.independent,
      a.task,
      handout && planWorld && slug !== null
        ? { slug, handoutId: handout.handoutId, base: planWorld.base, resume: handout.resume }
        : undefined,
      followup ? { ...followup, name: terminalName } : undefined,
      base ?? undefined,
    );
    const path = a.on ? await remoteBrief(r, ctx, a.on, file) : file;
    const readBrief = `Read your brief at ${path} and do it.`;
    first = escapeReport(
      continuing === null ? readBrief : `${RESUMED_BRIEF_NOTICE} ${readBrief}`,
      "lead",
    );
    // The worktree is told to the resume hook only when the start knows where it will be. The
    // terminal's name and the kit labels go with it: the hook's first record then says what the
    // child is called and whose it is, before any `herdr list` has run.
    const facts: HerdrChildLaunch = {
      v: 1,
      addDir: dirname(path),
      model: a.model,
      effort: a.effort,
      mode: cliModeFlag(a.mode),
      // A remote start reuses nothing, so its worktree is the default one by construction.
      ...(gitRoot && (a.on ? reuse === null : inDefaultFolder(repo, worktree)) ? { worktree } : {}),
      name: terminalName,
      labels: pickLabels(labels, KIT_LABEL_NAMES),
    };
    if (continuing !== null)
      launching = resumeLaunchArgv(platform, continuing, {
        child: facts,
        permissionMode: cliModeFlag(a.mode),
        prompt: first,
      });
    else {
      const flags = childClaudeFlags(facts);
      const programArgs = [...flags.args, "--permission-mode", cliModeFlag(a.mode), "-n", name];
      if (gitRoot && !resumeInFolder) programArgs.push("-w", worktreeName);
      programArgs.push(first);
      launching = terminalArgv(
        platform,
        launchArgv(platform, {
          env: resumable ? childLaunchVars(facts) : null,
          head: [],
          readFolder: flags.readFolder,
          args: programArgs,
        }),
      );
    }
  }
  const args = runArgs({
    keep: a.independent || resumable || continuing !== null,
    independent: a.independent,
    name: terminalName,
    cwd:
      continuing !== null
        ? continuing.cwd
        : a.on
          ? (a.cwd ?? ctx.cwd)
          : resumeInFolder
            ? worktree
            : cwd,
    ...(a.on ? { on: a.on } : {}),
    labels,
  });
  args.push("--", ...launching);
  // A start that stalled past the grace may have lost its claim to another start: check once more.
  if (handout?.claim && planWorld !== null && slug !== null) {
    const kept = confirmClaim(planWorld, slug, handout.claim);
    if (!kept.ok) return refuse(ctx, kept.why, kept.fix);
  }
  if (handout?.replaces) clearPane(r, handout.replaces, true);
  const launched = await launchChild(ctx, r, run, args, (gone) => {
    if (continuing !== null) return resumedChildExited(ctx, gone);
    if (!gitRoot)
      return refuse(
        ctx,
        `The child ${gone.address} exited during launch.`,
        "Resolve the screen error above, then retry.",
      );
    const after = listedWorktrees(ctx, r, a.on, a.on ? cwd : repo);
    if (after === null)
      return refuse(
        ctx,
        "The child exited; its worktree folder could not be checked.",
        "Check git worktree list before retrying.",
      );
    const made = listedNamed(after, worktreeName)[0];
    ctx.out.say(
      made
        ? `Worktree folder exists: ${made.path}`
        : `Worktree folder does not exist: git lists no worktree named ${worktreeName} or on ${worktreeBranch(worktreeName)}.`,
    );
    return refuse(
      ctx,
      `The child ${gone.address} exited during launch.`,
      "Resolve the screen error above, then retry with the same name if its worktree and branch are absent.",
    );
  });
  if (!launched.ok) return launched.code;
  const child = launched.child;
  if (continuing !== null) await dropOldRecord(ctx, continuing, launched);
  await rememberChild(ctx, child.address, terminalName, labels);
  // Only a start that records the worktree waits for it; any other looks once, to print it.
  const recording = a.task !== undefined || handout !== null;
  const bound: { branch: string; path: string } | null = !gitRoot
    ? { branch, path: worktree }
    : reuse
      ? { branch: reuse.branch, path: reuse.worktree }
      : await boundWorktree(
          ctx,
          r,
          a.on,
          a.on ? cwd : repo,
          worktreeName,
          recording ? WORKTREE_BIND_WAIT_MS : 0,
        );
  if (bound !== null && gitRoot && !reuse && !a.on)
    await writeLaunchRecord(ctx.paths.stateDir, {
      at: ctx.nowMs,
      branch: bound.branch,
      repo,
      worktree: bound.path,
      ...(base ? { base } : {}),
    });
  if (recording) {
    const ops = taskOpsOf(ctx);
    try {
      // A plan's branch and worktree are written once: a resume or a relaunch binds the new pane
      // only, and a plan that already records them keeps them.
      const taskRef = handout ? `#${handout.plan.number}` : (a.task ?? "");
      const answer = ops.call("update", {
        task: taskRef,
        agent: herdrAgent(core, child.address),
        ...(bound === null || (handout && (handout.plan.worktree !== null || reuse))
          ? {}
          : { worktree: bound.path }),
        ...(bound === null || (handout && (handout.plan.branch !== null || reuse))
          ? {}
          : { branch: bound.branch }),
      });
      if (!answer.ok) {
        ctx.out.line(
          "warn",
          `The child started, but its ${handout ? "plan" : "task"} binding failed: ${answer.why}`,
        );
        return 1;
      }
      if (bound === null) {
        ctx.out.line(
          "warn",
          `The child started, but its ${handout ? "plan" : "task"} binding failed: git lists no worktree named ${worktreeName} or on ${worktreeBranch(worktreeName)} within ${WORKTREE_BIND_WAIT_MS / 1000} seconds.`,
          {
            fix: `find its worktree (git worktree list), then ${TASK_TOOL.update} ${taskRef} with worktree and branch`,
          },
        );
        return 1;
      }
    } finally {
      ops.close();
    }
  }
  ctx.out.line(
    "created",
    `${a.independent ? "independent session" : "linked child"}${continuing !== null ? " (its conversation resumed)" : ""}: ${child.address}; name ${terminalName}; worktree ${bound?.path ?? worktree}`,
  );
  if (first !== null && child.first_message == null) {
    const screen = hcRead(r, child.address, SCREEN_LINES);
    ctx.out.line(
      "info",
      screen.text.includes(first)
        ? "The brief line appears on the screen."
        : "The brief line is not visible yet; read the child's pane.",
    );
  }
  if (a.on && !a.independent) remoteReportHint(ctx, a.on);
  count(ctx, terminals(r).filter(kit));
  return 0;
}
async function report(text: string, ctx: HerdrContext, r: HcRunner): Promise<number> {
  const me = identity(ctx, r),
    self = hcGet(r, me.address),
    lead = parseLeadId(self.labels[KIT_LEAD] ?? "");
  let destination: Terminal | undefined;
  if (lead?.core === me.core) {
    const found = hcList(r, { all: true }).terminals.find((t) => t.address === lead.address);
    if (found) {
      try {
        destination = hcGet(r, found.address);
      } catch (error) {
        if (!terminalEnded(error)) throw error;
      }
    }
  }
  if (destination != null && isLiveClaude(destination) && acceptsSend(destination.status?.state)) {
    try {
      send(r, destination.address, escapeReport(text, me.leadId));
      ctx.out.line("ok", "Report sent to the lead.");
      return 0;
    } catch (error) {
      if (
        !(error instanceof HcError) ||
        !["status_mismatch", "blocked", "finished", "not_found"].includes(error.kind)
      )
        throw error;
    }
  }
  const file = reportPath(ctx.paths.stateDir, me.core, self.name ?? self.address);
  await writePrivate(file, `${text}\n`);
  ctx.out.line("warn", `The lead cannot receive a report. Saved it at ${file}`);
  return 0;
}
/** What `wait` says of a child Herdr brought back as a shell, before it starts or while it runs. */
function cameBackWithoutClaude(address: string): string {
  return `${address}: came back without Claude; ${resumeFix(address)}`;
}
/** What the second `herdr wait` of a lead says: the first one is live, so this one did not start. */
function anotherWaitWords(running: WaiterDetails | null): string {
  const who = running
    ? ` (process ${running.pid}, --${running.mode}, ${running.timeoutMs / 1000} seconds, started ${new Date(running.startedAt).toISOString()})`
    : "";
  return `A herdr wait is already running for your children${who}; it ends when a child settles or its time is up, and its news reaches you then. This wait did not start.`;
}
/**
 * The lines a timed-out wait prints for the children still lacking news, split by what each does
 * now: a working or idle child settles by itself, a blocked one waits for the person, who
 * answers it in its pane, and one Herdr is bringing back or left as a shell says so in its own words.
 */
function pendingLines(r: HcRunner, pending: readonly string[]): string[] {
  const working: string[] = [];
  const blocked: string[] = [];
  const gone: string[] = [];
  const notRunning: string[] = [];
  for (const address of pending) {
    let child: Terminal;
    try {
      child = hcGet(r, address);
    } catch (error) {
      if (!terminalEnded(error)) throw error;
      gone.push(address);
      continue;
    }
    const stalled = child.state === "live" ? paneNotRunning(paneLife(child), address) : null;
    if (child.state !== "live") gone.push(address);
    else if (stalled !== null) notRunning.push(`${stalled.why.replace(/\.$/, "")}; ${stalled.fix}`);
    else if (!child.status || child.status.state === "blocked") blocked.push(address);
    else working.push(`${address} (${child.status.state})`);
  }
  const lines = [
    working.length ? `Not settled yet; still working: ${working.join(", ")}` : "",
    ...notRunning.map((words) => `Not settled yet; ${words}`),
    blocked.length
      ? `Not settled yet; blocked, waiting for the person (hc attach <terminal> to answer): ${blocked.join(", ")}`
      : "",
    gone.length ? `Not settled yet; gone since the wait began: ${gone.join(", ")}` : "",
  ].filter(Boolean);
  return lines.length ? lines : ["Not settled yet."];
}
/**
 * A start or a send whose text lives in a file (`--brief-file`): the file is read here, so quotes,
 * `$` and newlines never pass through a shell. Any other command is returned as it is.
 */
function withFileText(ctx: HerdrContext, args: HerdrArgs): HerdrArgs | { why: string } {
  if ((args.verb !== "start" && args.verb !== "send") || args.briefFile === undefined) return args;
  const file = resolve(ctx.cwd, args.briefFile);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const missing = "code" in error && error.code === "ENOENT";
    return {
      why: `The brief file ${file} ${missing ? "does not exist" : `cannot be read (${error.message})`}.`,
    };
  }
  if (!text.trim()) return { why: `The brief file ${file} is empty.` };
  return args.verb === "start"
    ? { ...args, brief: text.trimEnd() }
    : { ...args, text: text.trimEnd() };
}
export async function runHerdr(args: string[], ctx: HerdrContext): Promise<number> {
  if (args[0] === "start") {
    const split = args.indexOf("--");
    const options = parseOptions(
      args.slice(1, split < 0 ? args.length : split),
      START_OPTIONS,
      START_FLAGS,
      START_REPEATABLE,
    );
    if (!("error" in options)) {
      if (["--model", "--effort", "--mode"].some((key) => !options.options.has(key)))
        return refuse(ctx, "A start needs --model, --effort and --mode.");
      if (options.options.get("--mode") === "bypassPermissions")
        return refuse(ctx, "bypassPermissions is never allowed.");
      if (options.flags.has("--independent") && options.options.has("--task"))
        return refuse(ctx, "An independent session cannot have a task.");
      if (
        options.options.has("--plan") &&
        (options.flags.has("--independent") ||
          options.options.has("--task") ||
          options.options.has("--on"))
      )
        return refuse(ctx, PLAN_EXCLUSION);
      if (
        options.flags.has("--followup") &&
        (options.flags.has("--independent") ||
          options.options.has("--task") ||
          options.options.has("--plan") ||
          options.options.has("--on"))
      )
        return refuse(ctx, FOLLOWUP_EXCLUSION);
    }
  }
  const read = parseHerdrArgs(args);
  if ("error" in read) {
    ctx.out.line("fail", read.error);
    return 2;
  }
  const parsed = withFileText(ctx, read);
  if ("why" in parsed) return refuse(ctx, parsed.why);
  const r = ctx.runner ?? defaultHcRunner;
  try {
    const version = hcVersion(r);
    if (!hcNewEnough(version))
      return refuse(
        ctx,
        `hc ${version} is too old; ${MIN_HC_VERSION} or newer is needed.`,
        `Update Herdr and hc.`,
      );
    if (parsed.verb === "machines") {
      const list =
        parsed.action === "list"
          ? readMachines(ctx.paths.machinesFile)
          : await writeMachines(
              ctx.paths.machinesFile,
              { verb: parsed.action, name: parsed.name },
              ctx.paths.stateDir,
            );
      for (const name of Object.keys(list.machines))
        ctx.out.say(`${name}: ${machineRule(list, name)}`);
      return 0;
    }
    // Every verb checks that the core answers, even independent starts. Its own version, not the
    // `hc` command line's, says whether it brings a kept child back.
    const core = coreStatus(r);
    if (parsed.verb === "start") return await start(parsed, ctx, r, resumeSupported(core.version));
    if (parsed.verb === "report") return await report(parsed.text, ctx, r);
    if (parsed.verb === "list" && parsed.all) {
      const rows = terminals(r, {}, true).filter(kit);
      await syncRecords(ctx, r, rows);
      if (parsed.json) ctx.out.json(rows);
      else show(ctx, rows);
      return 0;
    }
    const me = identity(ctx, r);
    switch (parsed.verb) {
      case "list": {
        const rows = terminals(r, { [KIT_LEAD]: me.leadId });
        await syncRecords(ctx, r, rows);
        if (parsed.json) ctx.out.json(rows);
        else show(ctx, rows);
        return 0;
      }
      case "send": {
        const child = own(r, parsed.target, me);
        const idle = paneNotRunning(paneLife(child), child.address);
        if (idle !== null) return refuse(ctx, idle.why, idle.fix);
        if (child.status?.state === "blocked" || !child.status)
          return refuse(
            ctx,
            `This child waits for the person, who answers it in its pane: hc attach ${parsed.target}`,
          );
        send(r, child.address, escapeReport(parsed.text, "lead"));
        ctx.out.line("ok", "Message sent.");
        return 0;
      }
      case "stop": {
        const child = own(r, parsed.target, me);
        hcKill(r, child.address);
        hcRm(r, child.address);
        // Stop is final: a record left behind would let a later resume undo it.
        if (ctx.env.HC_TERMINAL_SOCKET)
          await removeRecordOrWarn(
            ctx,
            { socket: ctx.env.HC_TERMINAL_SOCKET, address: child.address },
            `${COMMAND} herdr resume ${child.address} would bring the stopped child back until the seven-day prune takes it`,
          );
        ctx.out.line(
          "removed",
          `Stopped ${parsed.target}; its worktree stays for ${COMMAND} worktrees --clean.`,
        );
        return 0;
      }
      case "resume":
        return await resumeChild(parsed.target, ctx, r, me);
      case "adopt": {
        const child = refusePlanChild(ctx, r, me, "adopt another lead's plans");
        if (child !== null) return child;
        const project = taskContext(ctx.cwd, ctx.env);
        if (!project.ok) return refuse(ctx, project.why);
        const rows = terminals(r, { [KIT_REPO]: project.repo ?? ctx.cwd }, true);
        const adopted: Terminal[] = [];
        for (const child of rows) {
          if (
            child.state !== "live" ||
            child.labels[KIT_INDEPENDENT] ||
            child.address.includes("/")
          )
            continue;
          const old = parseLeadId(child.labels[KIT_LEAD] ?? "");
          if (!old || old.core !== me.core || old.address === me.address) continue;
          let live = false;
          try {
            live = holdsClaudeSession(hcGet(r, old.address));
          } catch (error) {
            if (!terminalEnded(error)) throw error;
          }
          if (live) continue;
          try {
            hcLabel(r, child.address, { [KIT_LEAD]: me.leadId });
            adopted.push(child);
          } catch (error) {
            ctx.out.line("warn", `Could not adopt ${child.address}: ${messageOf(error)}`);
            continue;
          }
          // The record says whose child it is for `herdr resume`, once hc no longer lists it.
          await rememberChild(ctx, child.address, child.name ?? null, {
            ...child.labels,
            [KIT_LEAD]: me.leadId,
          });
          const folder = dirname(
            briefPath(ctx.paths.stateDir, me.core, child.name ?? child.address),
          );
          try {
            if (existsSync(folder))
              for (const file of readdirSync(folder)
                .filter((f) => /^report-.*\.md$/.test(f))
                .sort())
                ctx.out.say(`Saved report for ${child.address}: ${join(folder, file)}`);
          } catch (error) {
            ctx.out.line(
              "warn",
              `Could not list saved reports for ${child.address}: ${messageOf(error)}`,
            );
          }
        }
        show(ctx, adopted);
        adoptPlans(ctx, project.project, project.projectConfig);
        return 0;
      }
      case "plans": {
        // A plan child builds its one plan and never reserves another (D1).
        if (parsed.reserve !== undefined) {
          const child = refusePlanChild(ctx, r, me, "reserve plans");
          if (child !== null) return child;
        }
        return await runPlans(parsed, ctx, r, me.core, WAIT_TIMEOUT_MS);
      }
      case "wait": {
        const before = terminals(r, { [KIT_LEAD]: me.leadId }, true);
        // A child Herdr brought back without Claude never settles: it is news to act on, now, but
        // it holds nothing up: the wait goes on for the children that can settle.
        const shells = before.filter((t) => leftShell(t));
        for (const t of shells) ctx.out.say(cameBackWithoutClaude(t.address));
        // A follow-up child never settles either, so `--all` must not wait for it.
        const skip = new Set([
          ...shells.map((t) => t.address),
          ...(parsed.mode === "all"
            ? before.filter((t) => t.labels[KIT_FOLLOWUP] === "1").map((t) => t.address)
            : []),
        ]);
        if (!before.some((t) => t.state === "live" && !skip.has(t.address))) {
          ctx.out.say(
            shells.length > 0
              ? "Nothing left to wait for: the children above came back without Claude."
              : before.some((t) => t.state === "live")
                ? "No live kit children to wait for (a follow-up child never settles)."
                : "No live kit children.",
          );
          return 0;
        }
        const timeoutMs = parsed.timeoutMs ?? WAIT_TIMEOUT_MS;
        // A wait covers every child of its lead: a second one would only repeat the first.
        const waiting = await onlyWaiter(
          ctx.paths.stateDir,
          me.leadId,
          { mode: parsed.mode, timeoutMs },
          () =>
            (ctx.events ?? followEvents)({ [KIT_LEAD]: me.leadId }, timeoutMs, {
              mode: parsed.mode,
              ...(parsed.seen ? { seen: parsed.seen } : {}),
              ...(skip.size ? { skip } : {}),
            }),
        );
        if (!waiting.ran) {
          ctx.out.line("info", anotherWaitWords(waiting.running));
          return 0;
        }
        const news = waiting.value;
        if (news === "ended")
          return refuse(ctx, "The event stream ended; nothing is known about the children.");
        if (typeof news !== "string" && news.nothing === true) {
          ctx.out.say("Nothing to wait for: every child has settled and was reported.");
          return 0;
        }
        if (news === "timeout") ctx.out.line("info", "Not settled yet.");
        else if ("news" in news && Array.isArray(news.news)) {
          for (const fact of news.news) {
            ctx.out.say(
              fact.state === "shell"
                ? cameBackWithoutClaude(fact.terminal)
                : `${fact.terminal}: ${fact.state}; status_ms=${fact.status_ms ?? "unknown"}`,
            );
            if (fact.terminal.includes("/"))
              remoteReportHint(ctx, fact.terminal.split("/")[0] ?? "");
          }
          if (news.timeout)
            for (const line of pendingLines(
              r,
              Array.isArray(news.pending) ? news.pending.map(String) : [],
            ))
              ctx.out.line("info", line);
        } else ctx.out.json(news);
        const cursor: Seen = Object.fromEntries(
          Object.entries(parsed.seen ?? {}).filter(
            ([address]) =>
              typeof news === "string" ||
              !Array.isArray(news.addresses) ||
              news.addresses.includes(address),
          ),
        );
        if (typeof news !== "string" && "news" in news && Array.isArray(news.news))
          for (const fact of news.news) {
            const state = fact.state === "finished" ? "end" : fact.state;
            if (state === "error" || state === "done" || state === "end")
              cursor[fact.terminal] = { turn: fact.turn ?? null, state };
          }
        const seen = Object.entries(cursor).map(
          ([address, c]) => `${encodeCursorAddress(address)}:${c.turn ?? "?"}:${c.state}`,
        );
        const mode = args.includes("--all") ? " --all" : args.includes("--any") ? " --any" : "";
        ctx.out.say(
          `${COMMAND} herdr wait${mode}${parsed.timeoutMs === undefined ? "" : ` --timeout ${parsed.timeoutMs / 1000}`}${seen.length ? ` --seen ${seen.join(",")}` : ""}`,
        );
        return 0;
      }
    }
  } catch (error) {
    if (error instanceof HcError) return refuse(ctx, error.message, error.hint ?? undefined);
    if (error instanceof MachinesFileError || error instanceof Error)
      return refuse(ctx, error.message);
    throw error;
  }
}
