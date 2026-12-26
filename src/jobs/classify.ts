/**
 * Which heavy-job kind does a Bash command run, if any, and how heavy is the run?
 * `classifyHeavyCommand` reads the command with the one shell reader the guards use too
 * (`src/shell/command.ts`), so a tool named inside quotes, a quoted here-doc, a comment or an
 * `echo` is text, not a run, and a tool a substitution, a here-doc fed to `sh` or a pipe into
 * `sh` runs is a run.
 *
 * It finds the tool behind the usual runners (the one tool reader, `src/shell/tool.ts`): `bunx`, `bun x`, `bun run`, `bun test`, `bun
 * <name>`, `npx`, `npm exec`, `npm run`, `pnpm`, `yarn`, a `node_modules/.bin/` path, `node
 * <script path>`, the wrappers the shell reader steps over (`time -p`, `timeout`, `nice`, `env
 * -i`, `cross-env`, `sudo -u x`, `xargs`, …, with their options), and `bash -c "…"`.
 *
 * A `package.json` script is matched by a kind's `{ "script": … }` rule first. A script no rule
 * names is read by its **body**: the commands in it are classified as if the line ran them, in
 * the folder of the `package.json`, with the `pre<name>` and `post<name>` scripts the runner
 * runs beside it. When the name is a script of the folder the line runs in, a tool rule never
 * matches it (the script is read, not the tool of the same name). A line or a script body that
 * already runs `cc-smart-dev-kit job run` (under any spelling of the kit's command, `isJobRun`,
 * which is the guards' recogniser and leans toward yes: another tool's `dist/cli.js job run`
 * counts too, a missed queue at worst) is queued already: that command is never routed or
 * weighed again, so a project whose `tsc` script wraps the queue is not queued twice. The mark
 * is the command's, not the line's: another heavy run beside it is weighed as if it stood
 * alone (`Found.queued`). The classifier
 * learns the scripts and the files through injected readers (`ScriptSource`, `WeightSource`,
 * `package-scripts.ts`); it reads no file itself.
 *
 * Six questions, one walk of the line (`scan`):
 * - `classifyHeavyCommand`: the first heavy kind the line runs (any command of it), also inside
 *   a `job run` it already holds.
 * - `classifyUnqueuedHeavy`: the same, but none for a line that already runs `job run`: what
 *   the git hook's question reads.
 * - `routableLine`: the line the route may queue, when **every** command in it is heavy, a
 *   `cd`, an assignment or harmless glue (`isGlueCommand`), at least one is heavy and none of
 *   them is `job run`.
 * - `runWeight`: whether a run is light (it names only existing files, or only prints), heavy
 *   (with its kind) or none (nothing heavy, a watch run that never ends, or already queued).
 * - `mixedHeavyLine`: heavy work that takes a slot beside a command that is not glue: the line
 *   the route cannot queue and refuses.
 * - `wrappedHeavyLine`: heavy work handed to a script file: the line the route cannot queue
 *   either, and refuses with the queued line to send.
 *
 * A script file given words (`bash peak.sh bun run lint:typed`, `./wrap.sh tsc`) whose own text
 * runs them unchanged as a command (`"$@"`) runs the command they form (`readWrapper`): each word
 * one word, weighed as `job run` weighs them. A script whose own text runs `job run` on them is
 * queued already; one that runs `job run` on a command of its own holds a queue, so a git hook or
 * a package script that calls it is not queued either (`ScriptFacts`). One that does not run its
 * words that way, or cannot be read, hands them to nothing.
 *
 * Pure: no file, no environment — the readers are the caller's, and the script reader is asked
 * at most once per folder in a run.
 */

import { isAbsolute, join, normalize } from "node:path";
import { shellTargetPath } from "../shell/change-dir";
import {
  anyFill,
  CHANGE_DIR,
  type Dialect,
  type Invocation,
  invocationOf,
  isAssignmentOnly,
  isRunnerProgram,
  joinEscapedLines,
  KEYWORDS,
  MAX_NESTING,
  nestedCommand,
  nestedDialect,
  queuedWords,
  redirectionTargets,
  runsAsAnotherUser,
  type ShellStep,
  type ShellWord,
  shellSteps,
  withoutRedirections,
  wordsOf,
  wordsWithFill,
} from "../shell/command";
import { programName } from "../shell/program-name";
import { shellQuote } from "../shell/quote";
import { ruleMatches, type ToolCall, toolOf } from "../shell/tool";
import { isPrintOnly, isWatchRun, namesOnlyFiles } from "./kind-defaults";
import type { Kinds } from "./kinds";
import { firstArgumentAt, runsItsArguments, scriptRunOf } from "./script-file";

/**
 * The scripts of a folder's `package.json`: each name with its body. `folder` is the folder of
 * the `package.json` itself — where a script runs — when it is not the folder that was asked
 * (the reader walks up to the nearest file, as the package managers do).
 */
export type ScriptBodies = ReadonlyMap<string, string> & {
  readonly folder?: string;
  /** The project uses Yarn 2 or newer (berry), which runs no `pre` or `post` script of a script. */
  readonly yarnBerry?: boolean;
};

/**
 * The `scripts` of a folder's `package.json`, or null when there is none to read (no file, or
 * one the reader cannot use). Injected, so the classifier stays pure; the real one is
 * `packageScripts` (`package-scripts.ts`).
 */
export type ScriptsOf = (folder: string) => ScriptBodies | null;

/** Where a line runs, and how a package manager's script name is looked up there. */
export interface ScriptSource {
  /** The folder the line starts in: the Bash tool's own folder (after a `cd`, the one it moves to). */
  folder: string;
  /** Reads a folder's `scripts`. Called at most once per folder in a run. */
  scriptsIn: ScriptsOf;
  /**
   * The text of the script file a line hands words to (`bash wrap.sh tsc`), `path` as the line
   * wrote it, read from `folder`; null when it is missing or no text. Without it no file is
   * known to queue itself.
   */
  scriptText?: (folder: string, path: string) => string | null;
}

/** A `ScriptSource` that can also say whether a word names a file: what `runWeight` needs. */
export interface WeightSource extends ScriptSource {
  /** True when `word` names an existing file, read from `folder` (`fileExistsIn`). */
  isFile: (folder: string, word: string) => boolean;
}

/** What one classification run knows: the folder each command runs in, and one read per folder. */
interface Run {
  /** Undefined: no reader was handed in, and every name is the tool, as before. */
  source: ScriptSource | undefined;
  /** The folder the command being read runs in; null when the line moves somewhere unknown. */
  folder: string | null;
  /** Per folder: its `scripts`, or null when it has no `package.json` to read. */
  cache: Map<string, ScriptBodies | null>;
  /** Per script file a line hands words to, where and how deep: what its text says. */
  scripts: Map<string, ScriptFacts | null>;
  /** Inside a script's body: the package manager that ran it, which `$npm_execpath` names. */
  runner: string | undefined;
  /** Inside a one-command script body: the words after the script's name, given to that command. */
  extra: readonly string[] | undefined;
  /** Inside a script's body of several commands: no run in it is a run on named files. */
  compound: boolean;
  /** The (folder, script) pairs being read, so a script that calls itself ends. */
  reading: readonly string[];
  /**
   * With `all`: a run that only prints counts as understood. The route's own walk refuses it (a
   * print-only run is not heavy, so it is never queued); the weight's walk accepts it, since
   * such a run is light and so is a line made of it.
   */
  printOk: boolean;
  /**
   * The text of the command of the line (not of a script's body) being read: what a refusal
   * quotes. Null inside a shell fed by a pipe: its script is the reader's guess at what the
   * command before it writes, not text of the line.
   */
  step: string | null;
  /** Inside a shell that takes its script from a pipe (`printf … | sh`). */
  pipeFed: boolean;
  /**
   * With `all`: a script file given a heavy command (`bash peak.sh tsc`) is heavy too, when the
   * command passes the same rule. Off, such a step is a command of its own that is not glue, so
   * the line is never queued whole by a rewrite (`wrappedHeavyLine` asks with it on).
   */
  wrapperOk: boolean;
  /**
   * Inside the text of a script file a line hands words to, read to learn whether it queues
   * itself: only a `job run` that may hold the script's own words (`mayHoldOwnWords`) counts, any
   * other makes it hold a queue (`Scan.holdsQueue`), and a computed program followed by `job run`
   * (`"$KIT" job run …`) is the queue.
   */
  inScriptText: boolean;
  /** Inside the command a `job run` queues: every heavy run found here is queued already. */
  queued: boolean;
}

/** The state a top-level classification starts with. */
function runOf(source: ScriptSource | undefined): Run {
  return {
    source,
    folder: source?.folder ?? null,
    cache: new Map(),
    scripts: new Map(),
    runner: undefined,
    extra: undefined,
    compound: false,
    reading: [],
    printOk: false,
    step: "",
    pipeFed: false,
    wrapperOk: false,
    inScriptText: false,
    queued: false,
  };
}

/**
 * The scripts of `folder`, or null when nothing can say: no reader, no folder (the line moved
 * somewhere unknown), or no `package.json` there. Null keeps the classifier's old answer — the
 * word is the tool — which is also the safe one for a project whose file is broken: it is
 * treated as one with no file, never as one with no scripts.
 */
function scriptsAt(run: Run, folder: string | null): ScriptBodies | null {
  if (run.source === undefined || folder === null) return null;
  if (!run.cache.has(folder)) {
    let found: ScriptBodies | null = null;
    try {
      found = run.source.scriptsIn(folder);
    } catch {
      found = null; // A reader that throws is no package.json: the tool, as before.
    }
    run.cache.set(folder, found);
  }
  return run.cache.get(folder) ?? null;
}

/** `cd`'s own options, which name no folder: `-L`, `-P`, `-e`, `-@` and the end of options. */
const CD_OPTIONS = new Set(["-L", "-P", "-e", "-@", "--"]);

/** A word the shell works out when it runs (`$DIR`, `~/x`, a glob): it names no folder here. */
const COMPUTED_FOLDER = /[$`*?[\]{}~]/;

/** The first word of `cd` that is no option: the folder it moves to, when it is written out. */
function folderWord(args: readonly string[]): string | undefined {
  let index = 0;
  while (CD_OPTIONS.has(args[index] ?? "")) index++;
  return args[index];
}

/**
 * The folder `target` names from `folder`; null when the target is not written out (a variable,
 * a glob, `-`) or `folder` is not known and the target is relative. A Bash line on Windows names
 * a drive as Git Bash does (`/c/app`), and is read as `C:/app`.
 */
function resolveFolder(
  folder: string | null,
  target: string | undefined,
  dialect: Dialect,
): string | null {
  if (target === undefined || target === "-" || COMPUTED_FOLDER.test(target)) return null;
  const path = shellTargetPath(target, process.platform, dialect);
  if (isAbsolute(path)) return normalize(path);
  return folder === null ? null : normalize(join(folder, path));
}

/**
 * The folder a change-dir command moves the rest of the line to; null when the line does not
 * name it: `cd` alone (`$HOME`), `cd -`, a folder a variable or a glob gives, or a folder stack
 * (`popd`, and `pushd` with no word). A `cd` is tracked; the other dialects' spellings are
 * not, because the queue route reads Bash lines only.
 */
function folderAfter(
  program: string,
  args: readonly string[],
  folder: string | null,
  dialect: Dialect,
): string | null {
  if (folder === null) return null;
  if (program !== "cd" && program !== "chdir" && program !== "pushd") return null;
  return resolveFolder(folder, folderWord(args), dialect);
}

/** The kind a call matched, and how: by a tool rule (`tool`: its name) or by a script rule. */
interface Hit {
  kind: string;
  /** The tool a tool rule matched, whose own options are read; undefined for a script rule. */
  tool: string | undefined;
  /** The run only prints and stops (`tsc --version`): any one print-only option of its kind. */
  printOnly: boolean;
}

/**
 * The kind `call` runs, or null. When several match (`vitest --coverage` is a test run and a
 * coverage run), the first one listed wins: the kinds are listed with the specific one first
 * (`DEFAULT_KINDS`), and a project's own kinds come after the defaults. A run that only prints
 * is a match too, flagged: a kind of its own that matches it without printing wins over it, and
 * a script is a script, never print-only.
 */
function matchOfCall(call: ToolCall, kinds: Kinds, scriptOnly: boolean): Hit | null {
  let printing: Hit | null = null;
  for (const [name, kind] of Object.entries(kinds)) {
    const rules = (kind.match ?? []).filter((rule) => ruleMatches(rule, call, scriptOnly));
    if (rules.length === 0) continue;
    if (rules.some((rule) => "script" in rule)) {
      return { kind: name, tool: undefined, printOnly: false };
    }
    const hit = { kind: name, tool: call.name, printOnly: isPrintOnly(kind, call.args) };
    if (!hit.printOnly) return hit;
    printing ??= hit;
  }
  return printing;
}

/** One heavy command a line runs, with what the weight of it depends on. */
interface Found extends Hit {
  call: ToolCall;
  /** The folder the command runs in; null when the line moves somewhere unknown. */
  folder: string | null;
  /** The command is one of several in a script's body: its arguments are not all it is given. */
  compound: boolean;
  /** The command of the line that runs it, as the line wrote it (`Run.step`). */
  text: string | null;
  /** The command is the queue's own job (or a script that queues itself): queued already. */
  queued: boolean;
}

/** What one walk of a line finds: its heavy commands, and what else the weight depends on. */
interface Scan {
  found: Found[];
  /** The line sends a command to the background. */
  background: boolean;
  /**
   * How many commands of the line (or of a script it runs) run `job run`. Such a command is
   * queued, and must not nest; the heavy runs it holds say so (`Found.queued`), so one queued
   * command never hides another command's heavy run.
   */
  queues: number;
  /**
   * A script file the line hands words to, or a command of the script's text being read, runs
   * `job run` on a command of its own (`ScriptFacts.holdsQueue`): a queue around the whole text
   * would nest, while a run beside that command waits for a slot of its own.
   */
  holdsQueue: boolean;
  /** With `all`: the first command of the line itself that is queued, as the line wrote it. */
  queuedStep: string | null;
  /** With `all` and `wrapperOk`: how many commands of the line itself are a script file given a heavy command. */
  wrappers: number;
  /**
   * With `all`: the text of the first command of the line itself that the route's rule refused
   * (not heavy, not glue), or null. A person can split such a command off the line.
   */
  stray: string | null;
  /**
   * With `all`: the walk failed inside the body of a script that also runs heavy work, or too
   * deep in shells, where the line's own text cannot be split: no command of the line is to
   * blame. A script whose body runs no heavy work is no such case: its call is the `stray`. A
   * body that takes a slot and fails only at commands that are no heavy work is no such case
   * either: the call is heavy work (`unread`).
   */
  opaque: boolean;
  /**
   * Why a script's body could not be read whole (`Unread`), the first cause of the walk: a body
   * the rule refused at a command that is no heavy work, or one that is too deep, loops, or
   * runs work as another user. Set by a plain walk too, where a loop is only skipped.
   */
  unread: Unread | null;
  /**
   * With `all` and `wrapperOk`: the first command of the line itself that is a script file given
   * a heavy command, or null: its text as written, the words it is given, and how many heavy runs
   * it holds.
   */
  wrapper: { text: string; args: readonly string[]; runs: number } | null;
}

/**
 * Why a walk could not read a script's body whole. `not-heavy`: the rule refused a command of
 * the body that is no heavy work (`next typegen`, `rm`), so the body may still take a slot.
 * `unreadable`: nesting too deep, or a script that calls itself. `other-user`: work run as
 * another user, which is never queued. `runner`: a runner program (`watch`, `find`) that may
 * never end.
 */
type Unread = "not-heavy" | "unreadable" | "other-user" | "runner";

const newScan = (): Scan => ({
  found: [],
  background: false,
  queues: 0,
  holdsQueue: false,
  queuedStep: null,
  wrappers: 0,
  stray: null,
  opaque: false,
  unread: null,
  wrapper: null,
});

/** A lone `&` (a command sent to the background): not `&&`, `2>&1`, `&>file` or `|&`. */
const LONE_AMPERSAND = /(?<![&|>])&(?![&>])/;

/**
 * True when a line sends a command to the background (`a & b`). The reader gives the commands
 * of the line, not the separators between them, so the text between each two is read here. A
 * command the line does not hold as written (a substitution, a here-doc) cannot be placed, and
 * the answer is then yes: the safe one for the caller, which only asks about several heavy runs.
 */
function sendsToBackground(command: string, steps: readonly ShellStep[]): boolean {
  let at = 0;
  for (const step of steps) {
    // The reader leaves an empty step where an operator (`&&`, `;`) sits.
    if (step.text === "") continue;
    const start = command.indexOf(step.text, at);
    if (start === -1 || LONE_AMPERSAND.test(command.slice(at, start))) return true;
    at = start + step.text.length;
  }
  return LONE_AMPERSAND.test(command.slice(at));
}

/** `$npm_execpath`, `${npm_execpath}`: the package manager that runs a script, as the program. */
const NPM_EXECPATH = /^\$\{?npm_execpath\}?$/;

/** True when the body is one plain command (an assignment alone is no command). */
function isOneCommand(body: string): boolean {
  const steps = shellSteps(body, { blindWhenOpen: true, dialect: "bash", joinLines: true });
  return (
    steps
      .map((step) => wordsOf(step.text))
      .filter((words) => words.length > 0 && !isAssignmentOnly(words)).length === 1
  );
}

/**
 * Reads a script's body (and its `pre` and `post` scripts, which bun, npm, pnpm and yarn classic
 * run beside it; yarn berry does not, and the reader says so: `ScriptBodies.yarnBerry`).
 * `all`: every command in them must be heavy, as on a line. Returns false when that fails, or
 * when the script cannot be read (too deep, or it calls itself).
 */
function expandScript(
  call: ToolCall,
  runner: string,
  bodies: ScriptBodies,
  lookedUpIn: string | null,
  kinds: Kinds,
  depth: number,
  run: Run,
  all: boolean,
  out: Scan,
): boolean {
  if (depth >= MAX_NESTING) return opaque(out, "unreadable");
  const name = call.script ?? "";
  const folder = bodies.folder ?? lookedUpIn;
  const hooks = !(runner === "yarn" && bodies.yarnBerry === true);
  const parts = [hooks ? `pre${name}` : "", name, hooks ? `post${name}` : ""].filter((part) =>
    bodies.has(part),
  );
  const main = bodies.get(name) ?? "";
  // The runners hand a call's words to the body's last command. Every command of the main body
  // is read with them, so a watch flag is never hidden behind an earlier command. A body of
  // several commands is never light.
  const one = parts.length === 1 && isOneCommand(main);
  for (const part of parts) {
    const key = JSON.stringify([folder, part]);
    if (run.reading.includes(key)) {
      if (all) return opaque(out, "unreadable");
      // A plain walk goes on past a loop, but the body is no longer read whole.
      out.unread ??= "unreadable";
      continue;
    }
    const inside: Run = {
      ...run,
      folder,
      runner,
      extra: part === name ? call.args : undefined,
      compound: run.compound || !one,
      reading: [...run.reading, key],
    };
    if (!scan(bodies.get(part) ?? "", kinds, "bash", depth + 1, inside, all, out) && all) {
      return opaque(out, "unreadable");
    }
  }
  return true;
}

/**
 * The walk failed where the line's own text cannot be split (`Scan.opaque`); always false. The
 * first cause stays: the walk of a body that failed deeper has set its own, which the callers
 * above it do not replace.
 */
function opaque(out: Scan, why: Unread): false {
  out.opaque = true;
  out.unread ??= why;
  return false;
}

/**
 * The walk failed at a command of the line itself: remembers the first one (`Scan.stray`).
 * Inside a script's body the person cannot split the command off, so nothing is blamed there.
 */
function refuse(run: Run, out: Scan, step: ShellStep): false {
  if (run.reading.length > 0) return opaque(out, "not-heavy");
  out.stray ??= step.text.trim();
  return false;
}

/**
 * The arguments a package runner hands to the script, from those written after its name. A
 * runner takes a `--` for itself and drops it, so what follows is the script's own words and
 * the watch rule must see them (`bun run e2e -- --ui` runs `playwright test --ui`):
 * - npm: the first `--`, wherever it stands (`npm run <command> [-- <args>]`, its docs: not
 *   run here). A flag written before it is npm's own, and goes (see below);
 * - Bun: a `--` that comes first (run on Bun 1.4.4: `s -- --ui` gives `--ui`, `s a -- --ui` gives
 *   `a -- --ui`);
 * - Yarn 1 (classic): the first `--`, wherever it stands (run on 1.22.22: `run p a -- --ui` gives
 *   `a --ui`, with the warning "scripts don't require `--`");
 * - Yarn 2+ (berry): a `--` that comes first (run on 3.8.7 and 4.9.2, same as Bun).
 * pnpm passes the `--` on to the script (run on 7, 8, 9 and 10: `run p -- --ui` gives
 * `-- --ui`), so it stays.
 */
function scriptArgs(args: string[], runner: string, bodies: ScriptBodies): string[] {
  const at = args.indexOf("--");
  if (runner === "npm") {
    // npm keeps a flag written before the `--` for itself (`npm run e2e --ui` runs the plain
    // script: "Use `--` to pass `-`-prefixed flags and options which would otherwise be parsed
    // by npm"). Its valued options are not guessed: a value left in is a plain word, and a
    // plain word only makes a run light when it names a file that exists.
    const own = at === -1 ? args : args.slice(0, at);
    const after = at === -1 ? [] : args.slice(at + 1);
    return [...own.filter((word) => word === "-" || !word.startsWith("-")), ...after];
  }
  if (at === -1) return args;
  const anywhere = runner === "yarn" && bodies.yarnBerry !== true;
  const leading = runner === "bun" || (runner === "yarn" && bodies.yarnBerry === true);
  const drops = anywhere || (leading && at === 0);
  return drops ? [...args.slice(0, at), ...args.slice(at + 1)] : args;
}

/**
 * Reads one command's tool call: records the heavy command it is, or reads the script it runs.
 * Returns whether it is heavy (a script: whether its body is, when `all`).
 */
function matchCall(
  asked: ToolCall,
  runner: string,
  kinds: Kinds,
  dialect: Dialect,
  depth: number,
  run: Run,
  all: boolean,
  out: Scan,
): boolean {
  const lookedUpIn =
    asked.dir === undefined ? run.folder : resolveFolder(run.folder, asked.dir, dialect);
  const bodies = asked.script === undefined ? null : scriptsAt(run, lookedUpIn);
  const isScript = asked.script !== undefined && bodies?.has(asked.script) === true;
  // A script gets its arguments from the runner, which drops its own `--`.
  const call =
    isScript && bodies !== null
      ? { ...asked, args: scriptArgs(asked.args, runner, bodies) }
      : asked;
  // A name the project defines as a script is never a tool: only a script rule can match it.
  const hit = matchOfCall(call, kinds, isScript);
  if (hit !== null) {
    // A run that only prints is not heavy (the weight's walk still understands it: `printOk`).
    if (all && hit.printOnly && !run.printOk) return false;
    // The command runs in the folder the runner was told to use (`pnpm -C app vitest …`); a
    // script rule's arguments go to a script that runs in its package.json's folder.
    const folder = hit.tool === undefined ? (bodies?.folder ?? lookedUpIn) : lookedUpIn;
    out.found.push({
      ...hit,
      call,
      folder,
      compound: run.compound,
      queued: run.queued,
      text: run.step,
    });
    return true;
  }
  if (!isScript || bodies === null) return false;
  return expandScript(call, runner, bodies, lookedUpIn, kinds, depth, run, all, out);
}

/** What `readWrapper` made of a step: not a wrapper, read as one, or one whose words fail the rule. */
type WrapperRead = "none" | "read" | "failed";

/** What the text of a script file a line hands words to says about it. */
interface ScriptFacts {
  /** It runs `job run` on its own words (itself, or through a script it forwards them to). */
  queues: boolean;
  /** It runs `job run` on another command (`job run -- bun run build`, then `"$@"`). */
  holdsQueue: boolean;
  /** It runs the words it is given as a command, unchanged (`runsItsArguments`). */
  runsWords: boolean;
}

/**
 * What the text of `file` says, or null when there is no text to read: no folder, no reader, a
 * file that is missing, binary or too large. Read once for each folder and depth in a run, so a
 * line that names the same script many times costs one read of it.
 */
function factsOfScript(file: string, kinds: Kinds, depth: number, run: Run): ScriptFacts | null {
  if (run.folder === null) return null;
  const key = JSON.stringify([depth, run.folder, file]);
  if (!run.scripts.has(key)) {
    const text = run.source?.scriptText?.(run.folder, file) ?? null;
    let facts: ScriptFacts | null = null;
    if (text !== null) {
      const body = newScan();
      scan(
        text,
        kinds,
        "bash",
        depth + 1,
        { ...run, extra: undefined, inScriptText: true },
        false,
        body,
      );
      facts = {
        queues: body.queues > 0,
        holdsQueue: body.holdsQueue,
        runsWords: runsItsArguments(text),
      };
    }
    run.scripts.set(key, facts);
  }
  return run.scripts.get(key) ?? null;
}

/**
 * True when words of a script's own text may be the words it was given: the shell fills one in
 * (`"$@"`, `"${args[@]}"`, `"${@:2}"`, `$cmd`), and the reader does not follow a variable. A
 * redirection (`>"$log"`) is no word of the command.
 */
function mayHoldOwnWords(words: readonly string[]): boolean {
  return withoutRedirections(words).some(anyFill);
}

/**
 * Reads a step that hands words to a script file (`bash scripts/ci/peak.sh bun run lint:typed`,
 * `./wrap.sh tsc`) as the command those words form, each word one word, as the script's `"$@"`
 * runs it: `bash x.sh "npx tsc"` runs no tsc. The words are weighed as `job run` weighs them
 * alone, since the line the route names hands it only them: a run that only prints, or names
 * existing files, is light. Records what it finds in `out`.
 *
 * - The script's own text is read first (`ScriptSource.scriptText`). A script that is missing,
 *   binary, too large, or in a folder the line moved somewhere unknown is no wrapper: its
 *   words are not a command, as before.
 * - A script whose text runs `job run` on its own words (itself, or through a script it forwards
 *   them to) queues itself: the step is a queued command in every walk, as a literal `job run`
 *   is, and the job is not queued around it.
 * - A script whose text runs `job run` on another command holds a queue: a package script that
 *   calls it is queued already, as with a literal `job run` in its body, and so is a git hook
 *   (`readHeavy`). On the line itself its words are read: the two jobs run one after the other.
 * - A script that does not run its words unchanged as a command (`runsItsArguments`) takes them
 *   as modes or data: they are not read. Nor is a first word no `"$@"` can run (a reserved word,
 *   an assignment).
 * - With `all`, only when `wrapperOk` is on, and the words pass the same rule as a line. When
 *   they do not, the verdict goes up (`failed`): the command of a shell string they hold that
 *   stops them, or that they cannot be split. The step itself is never blamed for it.
 * - Never deeper than `MAX_NESTING`: the step is then a command like any other.
 */
function readWrapper(
  step: ShellStep,
  invocation: Invocation,
  kinds: Kinds,
  depth: number,
  run: Run,
  all: boolean,
  out: Scan,
): WrapperRead {
  if ((all && !run.wrapperOk) || depth >= MAX_NESTING) return "none";
  const script = scriptRunOf(invocation);
  const first = script?.args[0];
  if (script === undefined || first === undefined) return "none";
  const facts = factsOfScript(script.file, kinds, depth, run);
  if (facts === null) return "none";
  if (facts.queues) {
    // In a script's text, it queues that script too only when it gets that script's own words.
    if (run.inScriptText && !mayHoldOwnWords(script.args)) {
      out.holdsQueue = true;
      return "none";
    }
    markQueued(run, out, step);
    return "read";
  }
  if (facts.holdsQueue) {
    // A package script's call cannot be split: its body is queued by any `job run` in it.
    if (run.reading.length > 0 && !run.inScriptText) out.queues++;
    else out.holdsQueue = true;
  }
  // `"$@"` runs no reserved word (`./w.sh if tsc`) and no assignment (`./w.sh CI=1 tsc`).
  if (!facts.runsWords || KEYWORDS.has(first) || isAssignmentOnly([first])) return "none";
  const words = script.args.map(shellQuote).join(" ");
  const inside: Run = { ...run, extra: undefined, printOk: true };
  const given = newScan();
  const passes = scan(words, kinds, "bash", depth + 1, inside, all, given);
  if (all && !passes) {
    // Only words that hold heavy work have a verdict to carry: `./deploy.sh build prod` is a
    // command of its own.
    const plain = newScan();
    scan(words, kinds, "bash", depth + 1, { ...inside, wrapperOk: false }, false, plain);
    if (plain.found.length === 0) return "none";
    // A stray that is the words as a whole (`./w.sh watch tsc`) is no command of the line that a
    // person could split off.
    if (given.opaque || given.stray === words) opaque(out, given.unread ?? "not-heavy");
    else out.stray ??= given.stray;
    return "failed";
  }
  out.holdsQueue ||= given.holdsQueue;
  // The words may be a script that queues itself (`peak.sh bash q.sh tsc`), with no heavy run
  // to find: the step is a queued command all the same.
  out.queues += given.queues;
  if (given.queues > 0) noteQueuedStep(run, out, null);
  if (given.found.length === 0) return given.queues > 0 ? "read" : "none";
  out.found.push(...given.found.map((one) => ({ ...one, text: run.step })));
  out.background ||= given.background;
  out.unread ??= given.unread;
  if (run.reading.length === 0 && run.step !== null) {
    out.wrappers++;
    out.wrapper ??= { args: script.args, runs: given.found.length, text: run.step };
  }
  return "read";
}

/** Remembers the line's own command that is queued, where the line's text holds one. */
function noteQueuedStep(run: Run, out: Scan, fallback: string | null): void {
  if (run.reading.length === 0) out.queuedStep ??= run.step ?? fallback;
}

/** A command of the walk runs `job run`, or a script that does: counts it, and remembers it. */
function markQueued(run: Run, out: Scan, step: ShellStep): void {
  out.queues++;
  noteQueuedStep(run, out, step.text.trim());
}

/**
 * Walks a line, and everything it runs: each command, the line a shell or wrapper runs, and the
 * body of a package script, three levels deep (`MAX_NESTING`). Records the heavy commands it
 * finds in `out`, in order.
 *
 * `all` is the route's rule: **every** command must be heavy, a `cd`, an assignment or glue
 * (`isGlueStep`: an `echo`, a read-only reader, the empty and redirection-only steps of a
 * `{ … }` group), and the walk returns false at the first that is not (a print-only run is not
 * heavy, and neither is a runner such as `find` or `watch`: it does work of its own beside the
 * command it runs, and the person's `Bash(find:*)` rules only see the words of the line). Without
 * `all`, anything else is skipped: the walk finds the heavy commands wherever they are. A `cd`
 * moves the rest of the line; a shell of its own starts in this folder and its own `cd` stays
 * inside it.
 */
function scan(
  command: string,
  kinds: Kinds,
  dialect: Dialect,
  depth: number,
  run: Run,
  all: boolean,
  out: Scan,
): boolean {
  // A quote left open is read blind: more pieces, so nothing hides inside it.
  const steps = shellSteps(command, { blindWhenOpen: true, dialect, joinLines: true });
  if (sendsToBackground(command, steps)) out.background = true;
  for (const step of steps) {
    const words = wordsOf(step.text, dialect);
    if (all && (words.length === 0 || isAssignmentOnly(words))) continue;
    // Where the line's own text is read, this is what a refusal quotes (not a script's body).
    if (run.reading.length === 0 && !run.pipeFed) run.step = step.text.trim();
    const invocation = invocationOf(words);
    if (invocation === undefined) {
      if (!all) continue;
      // `} > out.log 2>&1`: the redirections of a group, which holds the commands. Never one that
      // reads a file: `$(< .env)` prints it, and inside the queue's shell string Claude Code's
      // Read rules no longer see the `<` target.
      if (dialect === "bash" && withoutRedirections(words).length === 0 && !readsAFile(words)) {
        continue;
      }
      return refuse(run, out, step);
    }
    const { args } = invocation;
    // In a script's body, `$npm_execpath` is the package manager that ran the script.
    const program =
      run.runner !== undefined && NPM_EXECPATH.test(invocation.program)
        ? run.runner
        : invocation.program;
    // A redirection (`> out.txt`) is the shell's, never the tool's argument.
    const plain = withoutRedirections(args);
    // A `cd` moves the rest of the line: the script lookup reads the folder it moves to.
    if (CHANGE_DIR.has(program)) {
      run.folder = folderAfter(program, plain, run.folder, dialect);
      continue;
    }
    // Heavy work as another user (`sudo bun test`, `su -c 'bun test'`) is never queued: the
    // rewrite would start with the queue's command, out of sight of the person's `sudo` rules.
    // It is not refused either, since no split would help: the line runs raw, as written.
    if (all && runsAsAnotherUser(invocation)) {
      const asked = newScan();
      scan(step.text, kinds, dialect, depth + 1, { ...run }, false, asked);
      return takesSlot(asked, kinds, run.source)
        ? opaque(out, "other-user")
        : refuse(run, out, step);
    }
    if (all && isRunnerProgram(program)) return refuse(run, out, step);
    // A plain walk goes on through these, but a script body that holds one is not read whole:
    // a runner (`watch tsc`) may never end, and work as another user is never queued.
    if (!all && runsAsAnotherUser(invocation)) out.unread ??= "other-user";
    if (!all && isRunnerProgram(program)) out.unread ??= "runner";
    // The queue's own command: whatever it runs is queued already, and must not nest. The mark
    // is this command's: the heavy runs it holds are queued (`Found.queued`), the rest of the
    // line is not. In a script's text, a `job run` of another command does not queue the script's
    // words, but the script holds a queue. With no `--`, the words it is given may bring one.
    const queued = queuedWords(program, args, run.inScriptText && invocation.computed);
    const queues = queued !== null;
    if (queued !== null) {
      if (!run.inScriptText || mayHoldOwnWords(queued.length > 0 ? queued : args)) {
        markQueued(run, out, step);
      } else out.holdsQueue = true;
    }
    const inner = nestedCommand(program, args, step.pipedFrom);
    // A shell whose script comes only from the pipe: the reader's text of what the command
    // before it writes is no promise (`printf 'tsc\nrm x' | sh`: `\n` is a line break the reader
    // reads as a space), so the script is not known.
    const pipeFed =
      inner !== undefined && step.pipedFrom !== null && nestedCommand(program, args) === undefined;
    // The line a shell runs starts in this folder, and gets none of a script's extra arguments.
    const readInner = (line: string) =>
      depth < MAX_NESTING
        ? scan(
            line,
            kinds,
            nestedDialect(program),
            depth + 1,
            {
              ...run,
              extra: undefined,
              pipeFed: run.pipeFed || pipeFed,
              queued: run.queued || queues,
              step: pipeFed ? null : run.step,
            },
            all,
            out,
          )
        : opaque(out, "unreadable");
    if (all && inner !== undefined) {
      // Such a shell is never pure.
      if (pipeFed) return refuse(run, out, step);
      // A shell or wrapper that runs a line: that line must be pure too.
      if (!readInner(inner)) return false;
      continue;
    }
    const call = toolOf(program, run.extra === undefined ? plain : [...plain, ...run.extra]);
    const before = out.found.length;
    const queuesBefore = out.queues;
    const heavy =
      call !== undefined && matchCall(call, program, kinds, dialect, depth, run, all, out);
    // A package script whose body queues anything is queued as a whole: its call is one command,
    // which cannot be split. So every heavy run its body holds counts as queued, the ones beside
    // a literal `job run` too (`job run -- tsc && bun test` in a body: `bun test` then waits for
    // no slot, a limit older than the wrapper reading).
    if (out.queues > queuesBefore) {
      for (const one of out.found.slice(before)) one.queued = true;
      noteQueuedStep(run, out, step.text.trim());
    }
    const wrapper =
      heavy || inner !== undefined
        ? "none"
        : readWrapper(step, invocation, kinds, depth, run, all, out);
    if (wrapper === "failed") return false;
    if (wrapper === "read") continue;
    if (all && !heavy && !(dialect === "bash" && isGlueCommand(step))) {
      // A script whose body fails the rule has marked itself opaque. When the body runs no
      // heavy work (`lint: biome check .`), the script call is a command of its own that can be
      // split off. The rule's walk stops at the body's first failing command, so it may never
      // reach the heavy one after it (`biome check . && tsc --noEmit`): ask the call's whole
      // body instead.
      if (out.opaque && run.reading.length === 0) {
        const body = newScan();
        if (call !== undefined) {
          matchCall(call, program, kinds, dialect, depth, { ...run }, false, body);
        }
        if (!takesSlot(body, kinds, run.source)) {
          if (out.found.length === before) out.opaque = false;
        } else if (out.unread === "not-heavy" && body.unread === null && !body.background) {
          // The call is the line's own command and its body takes a slot, but the rule refused
          // a command of the body that is no heavy work (`SKIP_ENV_VALIDATION=1 next typegen &&
          // tsc --noEmit`). The person's rules see only the call, never the body, so nothing
          // hides in it: the call is heavy work, of the kinds the plain walk finds. A body that
          // is too deep, loops, runs a runner or work as another user (`unread`), or sends work
          // to the background, stays raw: it may never end, and would hold the slot.
          // The run that takes the slot comes first, so the kind is its, not a print-only run's.
          const taking = canWeigh(run.source) ? slotRun(body, kinds, run.source) : undefined;
          const heavyRuns = body.found.filter((one) => !one.printOnly);
          out.found.length = before;
          out.found.push(
            ...(typeof taking === "object"
              ? [taking, ...heavyRuns.filter((one) => one !== taking)]
              : heavyRuns),
          );
          out.queues += body.queues;
          if (body.queues > 0) for (const one of out.found.slice(before)) one.queued = true;
          out.opaque = false;
          out.unread = null;
          continue;
        }
      }
      return out.opaque ? false : refuse(run, out, step);
    }
    if (inner !== undefined) readInner(inner);
  }
  return true;
}

/**
 * The heavy-job kind a shell command runs, or null. When it runs several (`tsc && next
 * build`), the first kind the line runs. A run that only prints (`tsc --version`) is no heavy
 * run; a package script is read by its body.
 */
export function classifyHeavyCommand(
  command: string,
  kinds: Kinds,
  source?: ScriptSource,
  dialect: Dialect = "bash",
): string | null {
  return readHeavy(command, kinds, source, dialect).kind;
}

/**
 * One any-heavy read of a line: its first heavy kind, and whether it already runs `job run`, itself
 * or in a script it calls (`Scan.holdsQueue`).
 */
function readHeavy(
  command: string,
  kinds: Kinds,
  source: ScriptSource | undefined,
  dialect: Dialect,
): { kind: string | null; queued: boolean } {
  const out = newScan();
  scan(command, kinds, dialect, 0, runOf(source), false, out);
  return {
    kind: out.found.find((one) => !one.printOnly)?.kind ?? null,
    queued: out.queues > 0 || out.holdsQueue,
  };
}

/**
 * `classifyHeavyCommand`, except that a line which already runs `job run` (itself, or through a
 * script's body or file) gives null: a second queue around the whole of it would nest, so the
 * inner job would wait for its own parent's slot. The kind a git hook, which holds its whole text,
 * may be queued under. `runWeight` and `routableLine` read the same scan; a script file that holds
 * a queue but not its own words is the one difference (`readWrapper`).
 */
export function classifyUnqueuedHeavy(
  command: string,
  kinds: Kinds,
  source?: ScriptSource,
  dialect: Dialect = "bash",
): string | null {
  const { kind, queued } = readHeavy(command, kinds, source, dialect);
  return queued ? null : kind;
}

/** How heavy one run is: light (starts at once), heavy (waits for a slot, of this kind), or none. */
export type Weight = { weight: "light" } | { weight: "heavy"; kind: string } | { weight: "none" };

/** True when this run takes no slot: it only prints, or names only existing files. */
function isLight(one: Found, kinds: Kinds, source: WeightSource): boolean {
  if (one.printOnly) return true;
  const spec = kinds[one.kind];
  const { folder } = one;
  if (spec === undefined || folder === null || one.compound) return false;
  return namesOnlyFiles(spec, one.call.args, (word) => source.isFile(folder, word), one.tool);
}

/**
 * How heavy the heavy commands of a line are, read the way the shell would run them: through a
 * shell's `-c` string, a wrapper and a package script, with each command's files read in the
 * folder it runs in (after a `cd`).
 *
 * - **light**: every heavy command only prints (`isPrintOnly`), or names only existing files
 *   under its kind's `noSlotForFiles`. A positive finding only: a command the reader cannot
 *   place is not light. Several heavy runs sent to the background (`a & b &`) are not light.
 * - **heavy**: the first heavy command that is not light, with its kind.
 * - **none**: no heavy command in the line, a watch run (`--watch`, `vitest watch`) that
 *   never ends and so must never wait for a slot, or heavy runs that are all queued already
 *   (`job run`, or a script whose body queues itself): queued once, never again. A queued run
 *   hides no other run of the line: `job run -- tsc && bun test` is heavy, by `bun test`.
 *   `classifyHeavyCommand` still reports the kind of such a line: job-route's `heavyRunKind`
 *   reads it, then drops a line that queues itself through `runWeight`.
 *
 * It does not say whether the line may be queued: `routableLine` does (every command heavy).
 */
export function runWeight(line: string, kinds: Kinds, source: WeightSource): Weight {
  const out = newScan();
  const run = runOf(source);
  scan(line, kinds, "bash", 0, run, false, out);
  const found = out.found.filter((one) => !one.queued);
  const first = found[0];
  const slot = slotRun(out, kinds, source);
  if (first === undefined || slot === "none") return { weight: "none" };
  if (slot !== "light") return { weight: "heavy", kind: slot.kind };
  // Every heavy run is light, but a line is light only when it is nothing else: a command the
  // reader does not know (`make all`, `./build.sh`) may be the heavy work.
  if (!everyCommandUnderstood(line, kinds, source, run.cache)) {
    return { weight: "heavy", kind: first.kind };
  }
  return found.length > 1 && out.background
    ? { weight: "heavy", kind: first.kind }
    : { weight: "light" };
}

/** True when a reader can also say whether a word names a file (`WeightSource`). */
function canWeigh(source: ScriptSource | undefined): source is WeightSource {
  return source !== undefined && "isFile" in source;
}

/**
 * True when a walk found heavy work that takes a slot, as `slotRun` weighs it: a run that only
 * prints, a watch run, or (when the reader can tell) a run on named files does not count.
 */
function takesSlot(out: Scan, kinds: Kinds, source: ScriptSource | undefined): boolean {
  if (canWeigh(source)) return typeof slotRun(out, kinds, source) === "object";
  return out.found.some((one) => !one.printOnly && !one.queued);
}

/**
 * What the heavy runs a walk found ask of the queue, before the other commands of the line are
 * asked about: `none` (no heavy run, a watch run that never ends, or a line that queues itself),
 * `light` (every run is light), or the first run that takes a slot.
 */
function slotRun(out: Scan, kinds: Kinds, source: WeightSource): Found | "light" | "none" {
  // A run the line queues already (`job run`, itself or through a script's body) asks nothing: a
  // second queue around it would nest, and the inner job would wait for its own parent's slot.
  // Only that run is left out: another heavy run of the line is still asked about.
  const found = out.found.filter((one) => !one.queued);
  if (found[0] === undefined) return "none";
  if (found.some((one) => one.tool !== undefined && isWatchRun(one.tool, one.call.args))) {
    return "none";
  }
  return found.find((one) => !isLight(one, kinds, source)) ?? "light";
}

/**
 * True when every command of the line is one the reader understands: a `cd`, an assignment, a
 * heavy-kind command (a run that only prints too), a script followed into its body, or, at the
 * end, the read-only filters a routed line may pipe into. The same every-command walk the route
 * uses (`routableKinds`), in its mode that accepts print-only runs.
 */
function everyCommandUnderstood(
  line: string,
  kinds: Kinds,
  source: WeightSource,
  cache: Run["cache"],
): boolean {
  const run: Run = { ...runOf(source), cache, printOk: true, wrapperOk: true };
  return scan(cutAtFilters(line).heavy, kinds, "bash", 0, run, true, newScan());
}

/** Reads a filter's own arguments: true when that run of it only reads and prints. */
type FilterCheck = (args: readonly string[]) => boolean;

/** One entry of `READ_ONLY_FILTERS`: the check of a reader's arguments, and the shape of its words. */
interface FilterReader {
  check: FilterCheck;
  /** Null: the reader is never glue (see `READ_ONLY_FILTERS`). */
  shape: StdinShape | null;
}

/** A filter with no form that writes a file or runs a program. */
const READS_ONLY: FilterCheck = () => true;

/** A word that is an option, not `-` alone (which names standard input or output). */
const isOption = (arg: string) => arg.startsWith("-") && arg !== "-";

/** A cluster of short options (`-uo`), not a long one (`--output`). */
const isShortCluster = (arg: string) => /^-[^-]/.test(arg);

/**
 * What a reader's words may be for it to read the pipe and nothing else: how many words that are
 * no option it takes (a file, or its pattern, script or character set), which options take a
 * value, and which options make it read a file. The one home of that knowledge: the checks of
 * `uniq`, `sed` and `awk` read their value-taking options from the shape beside them.
 */
interface StdinShape {
  /** The most words that are no option: its pattern, its script, or a character set. */
  operands: number;
  /** Short options that take a value, attached or as the next word. */
  valued: string;
  /** Long options that take the next word as their value (`--lines 5`; `--lines=5` always). */
  longValued?: readonly string[];
  /** The short and long option that gives the pattern or script itself, leaving no operand for it. */
  script?: { short: string; long: string };
  /** Short options that make it read a file (a pattern file, a recursive search). */
  readsShort?: string;
  /**
   * Long options that make it read a file (a pattern file, a recursive search, a list of files).
   * GNU takes a long option by any start (`--rec`), so every start of one counts.
   */
  readsLong?: readonly string[];
}

/** True when `arg` (an option) is a long option that makes the reader read a file, abbreviated or not. */
function readsFileByOption(shape: StdinShape, arg: string): boolean {
  if (arg.startsWith("--")) {
    const name = arg.split("=")[0] ?? arg;
    return name.length >= 3 && shape.readsLong?.some((long) => long.startsWith(name)) === true;
  }
  return [...arg.slice(1)].some((letter) => shape.readsShort?.includes(letter) === true);
}

/**
 * How many words of a reader are no option, not counting the values of the options that take
 * one, and whether an option gave its script; null when an option makes it read a file. A value
 * counted as a word only refuses more; a word skipped as a value would be a file, so `valued`
 * lists only options that take a value.
 */
function readerWords(
  shape: StdinShape,
  args: readonly string[],
): { words: number; scripted: boolean } | null {
  let words = 0;
  let scripted = false;
  let optionsEnded = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "-") continue; // standard input itself
    if (optionsEnded || !isOption(arg)) {
      words++;
      continue;
    }
    if (arg === "--") {
      optionsEnded = true;
      continue;
    }
    if (readsFileByOption(shape, arg)) return null;
    if (arg.startsWith("--")) {
      const name = arg.split("=")[0] ?? arg;
      if (name === shape.script?.long) scripted = true;
      if (!arg.includes("=") && shape.longValued?.includes(name) === true) index++;
      continue;
    }
    // A cluster of short options: the first one that takes a value ends it.
    for (let at = 1; at < arg.length; at++) {
      const letter = arg.charAt(at);
      if (letter === shape.script?.short) scripted = true;
      if (!shape.valued.includes(letter)) continue;
      if (at === arg.length - 1) index++; // its value is the next word
      break;
    }
  }
  return { scripted, words };
}

/** True when a reader's words name no file: nothing but the pattern or script it is given. */
function readsStdinOnly(shape: StdinShape, args: readonly string[]): boolean {
  const found = readerWords(shape, args);
  return found !== null && found.words <= (found.scripted ? 0 : shape.operands);
}

const NO_WORDS: StdinShape = { operands: 0, valued: "" };
const HEAD_TAIL_SHAPE: StdinShape = {
  operands: 0,
  valued: "nc",
  longValued: ["--lines", "--bytes"],
};
const CUT_SHAPE: StdinShape = {
  operands: 0,
  valued: "bcdf",
  longValued: ["--bytes", "--characters", "--delimiter", "--fields", "--output-delimiter"],
};
const FILES0_LIST = ["--files0-from"];
const SORT_SHAPE: StdinShape = {
  operands: 0,
  valued: "kStT",
  longValued: ["--key", "--field-separator", "--buffer-size", "--temporary-directory"],
  readsLong: FILES0_LIST,
};
const UNIQ_SHAPE: StdinShape = {
  operands: 0,
  valued: "fsw",
  longValued: ["--skip-fields", "--skip-chars", "--check-chars"],
};
const GREP_SHAPE: StdinShape = {
  operands: 1,
  valued: "emABCD",
  longValued: ["--regexp", "--max-count", "--after-context", "--before-context", "--context"],
  script: { short: "e", long: "--regexp" },
  readsShort: "rRfd",
  readsLong: [
    "--recursive",
    "--dereference-recursive",
    "--file",
    "--exclude-from",
    "--directories",
  ],
};
const AWK_SHAPE: StdinShape = { operands: 1, valued: "Fv" };
const SED_SCRIPT = { short: "e", long: "--expression" };
const SED_LENGTH = { short: "l", long: "--line-length" };
const SED_SHAPE: StdinShape = {
  operands: 1,
  valued: SED_SCRIPT.short + SED_LENGTH.short,
  longValued: [SED_SCRIPT.long, SED_LENGTH.long],
  script: SED_SCRIPT,
};

/** `cat` with no file: it only passes the pipe on. */
function catReadsStdin(args: readonly string[]): boolean {
  return args.every((arg) => arg === "-" || isOption(arg));
}

/** `tee` with no file, or only `/dev/null`: it writes nothing a person keeps. */
function teeWritesNoFile(args: readonly string[]): boolean {
  return args.every((arg) => isOption(arg) || arg === "/dev/null");
}

/** `sort` without `-o`/`--output` (it writes a file) or `--compress-program` (it runs one). */
function sortReadsOnly(args: readonly string[]): boolean {
  // GNU takes a long option by any unique start, so the shortest unique starts are what is
  // refused: `--o` is `--output` (`--ou`, `--out=x`), and `--co` is `--compress-program` (no
  // other option of sort starts with it).
  return !args.some(
    (arg) =>
      arg.startsWith("--o") || arg.startsWith("--co") || (isShortCluster(arg) && arg.includes("o")),
  );
}

/** `uniq` with one input file at most: a second file is where it writes. */
function uniqReadsOnly(args: readonly string[]): boolean {
  // `-f`, `-s` and `-w` take a number: the words that are left are files. A `-` is an operand
  // too (standard input as the input), so `uniq - out.txt` names a second one, which it writes.
  const read = readerWords(UNIQ_SHAPE, args);
  if (read === null) return false;
  return read.words + args.filter((arg) => arg === "-").length <= 1;
}

/**
 * `rg` without `--pre` (it runs a program on each file), `-z` (it runs decompressors) or
 * `--hostname-bin` (it runs a program for its links' host name).
 */
function rgReadsOnly(args: readonly string[]): boolean {
  return !args.some(
    (arg) =>
      arg.startsWith("--pre") ||
      arg.startsWith("--hostname-bin") ||
      arg === "--search-zip" ||
      (isShortCluster(arg) && arg.includes("z")),
  );
}

/** `sed`'s options that only change how it reads and prints: `-n`, `-E`, `-r`, `-s`, `-u`, `-z`. */
const SED_SHORT = /^-[nErsuz]+$/;
const SED_LONG = new Set([
  "--debug",
  "--null-data",
  "--posix",
  "--quiet",
  "--regexp-extended",
  "--sandbox",
  "--separate",
  "--silent",
  "--unbuffered",
]);
/** The commands of a sed script that only read, print, move between lines or stop. */
const SED_PLAIN_COMMANDS = "=DdGgHhNnPpQqxz}";

/**
 * The end of a regular expression or a replacement that starts at `from` and ends at the
 * delimiter `delimiter` (a backslash escapes it), or -1 when it never ends.
 */
function sedPartEnd(script: string, from: number, delimiter: string): number {
  let at = from;
  while (at < script.length) {
    const char = script.charAt(at);
    if (char === "\\") at += 2;
    else if (char === delimiter) return at;
    else if (char === "\n") return -1;
    else at++;
  }
  return -1;
}

/**
 * True when every bracket expression in a regular expression `part` is plain: `[`, an optional
 * `^`, then one or more characters up to the first `]`, none of them `[`, `\`, a line end or
 * the delimiter. GNU sed ends a regular expression at the first delimiter, and BSD (macOS) sed
 * reads a delimiter inside `[...]` as a plain character, so `s/[/]/;/w x/p` has a `w` flag on
 * BSD only. With plain brackets both read the same script. An escaped `\[` is no bracket.
 */
function sedBracketsPlain(part: string, delimiter: string): boolean {
  let at = 0;
  while (at < part.length) {
    const char = part.charAt(at);
    if (char === "\\") {
      at += 2;
      continue;
    }
    if (char !== "[") {
      at++;
      continue;
    }
    let inside = at + 1;
    if (part.charAt(inside) === "^") inside++;
    const first = inside;
    while (inside < part.length && part.charAt(inside) !== "]") {
      const one = part.charAt(inside);
      if (one === "[" || one === "\\" || one === "\n" || one === delimiter) return false;
      inside++;
    }
    if (inside === first || inside >= part.length) return false; // `[]…]`, `[^]…]`, or never closed
    at = inside + 1;
  }
  return true;
}

/** One sed address (`12`, `$`, `/re/`, `1~2`, `+3`), read from `at`: where it ends, or -1. */
function sedAddressEnd(script: string, at: number): number {
  const number = /^(?:\d+(?:~\d+)?|\$|[+~]\d+)/.exec(script.slice(at));
  if (number !== null) return at + number[0].length;
  if (script.charAt(at) !== "/") return at;
  const end = sedPartEnd(script, at + 1, "/");
  if (end === -1 || !sedBracketsPlain(script.slice(at + 1, end), "/")) return -1;
  return end + 1;
}

/**
 * True when a sed script only reads and prints: each command is an address or two and one of
 * `SED_PLAIN_COMMANDS`, `s/…/…/` with no `w` or `e` flag, or `y/…/…/`. Anything it cannot read
 * this way — `w` (writes a file), `e` (runs a program), `r`, `a`, a label, a branch, a bracket
 * expression two seds read differently (`sedBracketsPlain`) — is not a filter: a script that
 * cannot be read safely is never called read-only.
 */
export function sedScriptReadsOnly(script: string): boolean {
  let at = 0;
  const skip = (chars: RegExp) => {
    while (at < script.length && chars.test(script.charAt(at))) at++;
  };
  while (true) {
    skip(/[\s;]/);
    if (at >= script.length) return true;
    at = sedAddressEnd(script, at);
    if (at === -1) return false;
    if (script.charAt(at) === ",") {
      const end = sedAddressEnd(script, at + 1);
      if (end === -1 || end === at + 1) return false; // `1,p`: the second address is missing
      at = end;
    }
    skip(/[ \t]/);
    if (script.charAt(at) === "!") at++;
    skip(/[ \t]/);
    const command = script.charAt(at);
    at++;
    if (command === "s" || command === "y") {
      const delimiter = script.charAt(at);
      if (delimiter === "" || /[\s\\]/.test(delimiter)) return false;
      const middle = sedPartEnd(script, at + 1, delimiter);
      if (middle === -1) return false;
      if (!sedBracketsPlain(script.slice(at + 1, middle), delimiter)) return false;
      const end = sedPartEnd(script, middle + 1, delimiter);
      if (end === -1) return false;
      at = end + 1;
      if (command === "s") {
        const flags = /^[gpiImM0-9]*/.exec(script.slice(at))?.[0] ?? "";
        at += flags.length;
      }
    } else if (command === "{") {
      continue; // a group: its first command may follow at once (`/x/{p;q}`)
    } else if (command !== "" && SED_PLAIN_COMMANDS.includes(command)) {
      // `q5` / `Q5`: an exit code.
      if (command === "q" || command === "Q") skip(/\d/);
    } else {
      return false;
    }
    skip(/[ \t]/);
    const next = script.charAt(at);
    if (next !== "" && next !== ";" && next !== "\n" && next !== "}") return false;
  }
}

/**
 * `sed` with no `-i` (it edits the file in place) and no `-f` (a script in a file), whose
 * scripts `sedScriptReadsOnly` can read. The words after the script are files it reads.
 */
function sedReadsOnly(args: readonly string[]): boolean {
  const scripts: string[] = [];
  const operands: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    const expression = new RegExp(`^-[nErsuz]*${SED_SCRIPT.short}(.*)$`, "s").exec(arg);
    if (expression !== null) {
      const value = expression[1] === "" ? args[++index] : expression[1];
      if (value === undefined) return false;
      scripts.push(value);
    } else if (arg === SED_SCRIPT.long) {
      const value = args[++index];
      if (value === undefined) return false;
      scripts.push(value);
    } else if (arg.startsWith(`${SED_SCRIPT.long}=`)) {
      scripts.push(arg.slice(SED_SCRIPT.long.length + 1));
    } else if (
      arg.startsWith(`${SED_LENGTH.long}=`) &&
      /^\d+$/.test(arg.slice(SED_LENGTH.long.length + 1))
    ) {
      // How long an `l` line may be: it changes no file.
    } else if (arg === `-${SED_LENGTH.short}` && /^\d+$/.test(args[index + 1] ?? "")) {
      index++;
    } else if (SED_SHORT.test(arg) || SED_LONG.has(arg)) {
      // An option that only changes how it reads and prints.
    } else if (isOption(arg)) {
      return false; // `-i`, `--in-place`, `-f`, and every option this reader does not know
    } else {
      operands.push(arg);
    }
  }
  if (scripts.length === 0) {
    const script = operands.shift();
    if (script === undefined) return false;
    scripts.push(script);
  }
  return scripts.every(sedScriptReadsOnly);
}

/**
 * What a program may not hold to read no file of its own: `getline` (`getline l < ".env"` reads
 * a file the line never names) and `ARGV` or `ARGC` (an assignment makes awk open a file as one
 * of its operands). Any mention counts: a program that only prints them is no filter worth the
 * doubt.
 */
const AWK_OPENS_FILES = /getline|ARG[CV]/;

/**
 * `awk` whose program has no `>` (a file it writes, or a comparison: both refused), no `|` (a
 * program it runs), no `system` and no `@` (gawk's includes and indirect calls), and no
 * `AWK_OPENS_FILES`; with no `-f` (a program in a file) and no option but `-F` and `-v`.
 */
function awkReadsOnly(args: readonly string[]): boolean {
  let program: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      program = args[index + 1];
      break;
    }
    const takesValue =
      isOption(arg) && !arg.startsWith("--") && AWK_SHAPE.valued.includes(arg.charAt(1));
    if (takesValue && arg.length === 2) index++;
    else if (takesValue && arg.length > 2) continue;
    else if (isOption(arg)) return false;
    else {
      program = arg;
      break;
    }
  }
  return program !== undefined && !/[>|@]|system/.test(program) && !AWK_OPENS_FILES.test(program);
}

/**
 * The read-only filters a routed line may pipe its heavy command into, by program name, each
 * with the reader of its own arguments. **The one list**: a line `tsc --noEmit 2>&1 | tail -20`
 * is queued with the filter kept outside the queue's command, so the person's own Bash rules
 * still see it. Short on purpose — each one prints what it reads and changes nothing:
 *
 * - `less` and `more` are not here: they wait for a person at the keyboard.
 * - `tee` is here only with no file (or `/dev/null`): with one, it writes it, and a person's
 *   `Bash(tee:*)` rule must see that line as written.
 * - `sed` and `awk` are here only when their script can be read and does not write or run
 *   anything (`sedScriptReadsOnly`, `awkReadsOnly`); `sort` without `-o` or
 *   `--compress-program`; `uniq` with no output file; `rg` without `--pre`, `-z` or
 *   `--hostname-bin`; `cat` with no file.
 *
 * Each entry holds both the check of its arguments (`check`) and the shape of its words
 * (`shape`), which says whether it reads the pipe only: a reader with a shape may be glue in a
 * queued line (`isGlueReader`), one with none (`rg`: it searches the folder when nothing is
 * piped, and its value-taking options are not listed) never is.
 */
export const READ_ONLY_FILTERS: Readonly<Record<string, FilterReader>> = {
  awk: { check: awkReadsOnly, shape: AWK_SHAPE },
  cat: { check: catReadsStdin, shape: NO_WORDS },
  cut: { check: READS_ONLY, shape: CUT_SHAPE },
  egrep: { check: READS_ONLY, shape: GREP_SHAPE },
  fgrep: { check: READS_ONLY, shape: GREP_SHAPE },
  gawk: { check: awkReadsOnly, shape: AWK_SHAPE },
  grep: { check: READS_ONLY, shape: GREP_SHAPE },
  head: { check: READS_ONLY, shape: HEAD_TAIL_SHAPE },
  mawk: { check: awkReadsOnly, shape: AWK_SHAPE },
  nawk: { check: awkReadsOnly, shape: AWK_SHAPE },
  rg: { check: rgReadsOnly, shape: null },
  sed: { check: sedReadsOnly, shape: SED_SHAPE },
  sort: { check: sortReadsOnly, shape: SORT_SHAPE },
  tail: { check: READS_ONLY, shape: HEAD_TAIL_SHAPE },
  tee: { check: teeWritesNoFile, shape: NO_WORDS },
  tr: { check: READS_ONLY, shape: { operands: 2, valued: "" } },
  uniq: { check: uniqReadsOnly, shape: UNIQ_SHAPE },
  wc: { check: READS_ONLY, shape: { operands: 0, valued: "", readsLong: FILES0_LIST } },
};

/**
 * True when one step of a line is a read-only filter fed by the pipe: piped from the step
 * before it (`a | b`, never `a || b`), the program first (no wrapper, no assignment, no `!`),
 * nothing the shell fills in, no file its output is sent to, and arguments its reader in
 * `READ_ONLY_FILTERS` accepts.
 */
function isReadOnlyFilter(step: ShellStep): boolean {
  if (step.pipedFrom === null || step.pipedFrom.trim() === "" || step.expanded) return false;
  const filled = wordsWithFill(step.text, "bash");
  if (filled.length === 0 || filled.some((word) => word.filled)) return false;
  const words = filled.map((word) => word.text);
  const program = programName(words[0] ?? "");
  const check = READ_ONLY_FILTERS[program]?.check;
  if (check === undefined) return false;
  const invocation = invocationOf(words);
  if (
    invocation === undefined ||
    invocation.computed ||
    invocation.prefix.length > 0 ||
    invocation.program !== program
  ) {
    return false;
  }
  if (redirectionTargets(filled).some((target) => target !== "/dev/null")) return false;
  return check(withoutRedirections(invocation.args));
}

/**
 * The commands a queued line may hold beside its heavy ones, because nobody writes a permission
 * rule against them and none can write a file or run another program. Their words may hold
 * expansions (`echo "exit $?"`): a substitution's inner command is its own step, and is judged
 * on its own. The readers of `READ_ONLY_FILTERS` that read a pipe only are glue too
 * (`isGlueReader`). Each entry says why it is safe, and under which arguments (`glueArguments`):
 *
 * - `echo`: prints its words.
 * - `printf`: prints its words, when its first word is the format and not an option: `-v` sets
 *   a variable, and bash runs a command inside the subscript of its name (`-v 'a[$(rm x)]'`).
 * - `true`, `false`, `:`: do nothing, and give an exit code.
 * - `pwd`: prints the folder.
 * - `test`, `[`: read file and string facts, and give an exit code, when no word is filled in
 *   by the shell and none is `-v` or `-R`, which run the subscript of a variable name.
 * - `set`: only option words (`-e`, `-o pipefail`, `-euo pipefail`, `+e`), never `--` and never a
 *   word the shell fills in, so no positional parameter and no variable listing. An option does
 *   not carry over to another Bash call, so the advice "run the rest in a separate call" cannot
 *   work for it.
 * - `exit`, `return`: no word, a number or `$?`; they end the shell and give an exit code.
 * - `export`: only `NAME=value` words, as an assignment on the line is. The value holds no
 *   substitution (`$(`, a backtick): that inner command would be its own step to judge, and a
 *   value with one is never glue.
 *
 * No glue word may hold an arithmetic expansion (`$(( … ))`, `$[ … ]`, a `${x[ … ]}` subscript,
 * a `${x:offset}`): bash reads a variable's value there as an expression, and an expression can
 * run a command (`X='a[$(rm x)]'; echo $((X))`).
 */
export const GLUE_COMMANDS: ReadonlySet<string> = new Set([
  ":",
  "[",
  "echo",
  "exit",
  "export",
  "false",
  "printf",
  "pwd",
  "return",
  "set",
  "test",
  "true",
]);

/** A word an input redirection starts: `< file`, `<file`, `0<file`, `<>file` (a here-doc is not). */
const INPUT_REDIRECTION = /^\d*<(?![<(])/;

/**
 * True when the words redirect input from a file other than `/dev/null` (`< .env`, `0<.env`,
 * `<> .env`): reading `/dev/null` shows nothing, as writing to it keeps nothing.
 */
function readsAFile(words: readonly string[]): boolean {
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? "";
    if (!INPUT_REDIRECTION.test(word)) continue;
    // The target is the rest of the word, or the next word when the operator stands alone.
    const attached = word.replace(/^\d*<>?/, "");
    const target = attached === "" ? (words[++index] ?? "") : attached;
    if (target !== "/dev/null") return true;
  }
  return false;
}

/**
 * True when one step is a reader that reads the pipe only: a read-only filter by the pipe's
 * own rule (`isReadOnlyFilter`: piped from the command before it, nothing the shell fills in,
 * `READ_ONLY_FILTERS`' check of its words, no file it writes to), written bare (no path), with
 * no file word (`readsStdinOnly`) and no input redirection (`cat < .env`).
 */
function isGlueReader(step: ShellStep): boolean {
  if (!isReadOnlyFilter(step)) return false;
  const words = wordsOf(step.text, "bash");
  const invocation = invocationOf(words);
  const shape = invocation === undefined ? null : READ_ONLY_FILTERS[invocation.program]?.shape;
  if (invocation === undefined || !shape || invocation.program !== words[0]) return false;
  if (words.some((word) => INPUT_REDIRECTION.test(word))) return false;
  return readsStdinOnly(shape, withoutRedirections(invocation.args));
}

/**
 * A word that holds an expansion bash reads a variable's value in as code: an arithmetic
 * expansion (`$(( … ))`, `$[ … ]`), a subscript or an offset (`${x[ … ]}`, `${x:offset}`), an
 * indirect expansion (`${!x}`), or any `${x@…}` operator (`@P` expands the value as a prompt,
 * which runs a substitution in it).
 */
const ARITHMETIC_WORD = /\$\(\(|\$\[|\$\{(?:!|[^}]*(?:\[|:[^-=?+]|@))/;

/**
 * A whole expansion with a literal subscript: `${PIPESTATUS[0]}`, `${arr[@]}`, `${#arr[*]}`. The
 * subscript is a number, `@` or `*`: it reads no variable, so no code runs. Anything else in a
 * subscript (`${a[X]}`, `${a[1+1]}`) is arithmetic, and `${a[0]:X}` still has an offset.
 */
const LITERAL_SUBSCRIPT = /\$\{#?[A-Za-z_]\w*\[(?:\d+|@|\*)\]\}/g;

/**
 * True when a word holds an expansion bash reads as code (`ARITHMETIC_WORD`), after the literal
 * subscripts are taken out (`LITERAL_SUBSCRIPT`). Each one is replaced by a plain letter, so the
 * text around it cannot join into an expansion that was not there.
 */
function runsAsArithmetic(word: string): boolean {
  return ARITHMETIC_WORD.test(word.replace(LITERAL_SUBSCRIPT, "V"));
}

/** A word made only of option letters: `-e`, `+e`, `-euo`. Never `--`, and never a filled word. */
const SET_OPTIONS = /^[-+][A-Za-z]+$/;

/** An option's name, the word after a letter cluster ending in `o`: `pipefail`, `errexit`. */
const SET_OPTION_NAME = /^[A-Za-z][A-Za-z-]*$/;

/**
 * A number, `$?` or a literal-subscript read (`${PIPESTATUS[0]}`, which keeps a piped run's
 * code): the one word `exit` and `return` may take.
 */
const EXIT_CODE = new RegExp(`^(?:\\d+|\\$\\?|${LITERAL_SUBSCRIPT.source})$`);

/**
 * The options `set` may turn on as glue: they only make the shell stop sooner (`-e`, `-u`,
 * `pipefail`). Any other may change what the line runs out of the readers' sight: `-x` expands
 * `PS4` before each command, `-H` expands `!!` history into new commands, `-k` makes a word after
 * the program an environment variable. Turning an option off is always glue.
 */
const SAFE_SET_LETTERS = /^-[euo]+$/;
const SAFE_SET_NAMES: ReadonlySet<string> = new Set(["errexit", "nounset", "pipefail"]);

/**
 * `set` with option words only; an option letter `o` takes the word after it as its name. A word
 * the shell fills in holds a `$` or a backtick, so it matches neither pattern and is refused. An
 * option turned on must be one of the safe ones (`SAFE_SET_LETTERS`, `SAFE_SET_NAMES`).
 */
function setsOptionsOnly(args: readonly string[]): boolean {
  let wantsName = false;
  let turnsOn = false;
  for (const arg of args) {
    if (wantsName) {
      if (!SET_OPTION_NAME.test(arg)) return false;
      if (turnsOn && !SAFE_SET_NAMES.has(arg)) return false;
      wantsName = false;
    } else if (SET_OPTIONS.test(arg)) {
      turnsOn = arg.startsWith("-");
      if (turnsOn && !SAFE_SET_LETTERS.test(arg)) return false;
      wantsName = arg.endsWith("o");
    } else {
      return false;
    }
  }
  // A bare `set` lists every variable: that is no option change.
  return args.length > 0 && !wantsName;
}

/**
 * The arguments each `GLUE_COMMANDS` entry is glue under, beyond the checks of every glue word.
 * `words` are the program's words with their fill, after the program; `plain` are the same
 * words without redirections.
 */
function glueArguments(
  program: string,
  words: readonly ShellWord[],
  plain: readonly string[],
): boolean {
  if (program === "printf") {
    const format = plain[0];
    if (format === undefined) return true;
    return !format.startsWith("-") && words.every((word) => word.text !== format || !word.filled);
  }
  if (program === "test" || program === "[") {
    return !words.some((word) => word.filled) && !plain.some((arg) => arg === "-v" || arg === "-R");
  }
  if (program === "set") return setsOptionsOnly(plain);
  if (program === "exit" || program === "return") {
    return plain.length === 0 || (plain.length === 1 && EXIT_CODE.test(plain[0] ?? ""));
  }
  if (program === "export") {
    // A value holding a substitution is never glue (the text check also covers single quotes).
    return isAssignmentOnly(plain) && !plain.some((word) => /\$\(|`/.test(word));
  }
  return true;
}

/**
 * True when one step of a line is glue: a command of `GLUE_COMMANDS` under its argument rule, or
 * a reader that reads the pipe only (`isGlueReader`). Both are the program first (no wrapper, no
 * assignment, no path, no `!`), not computed, with no file it writes to (a redirection to
 * `/dev/null` is fine), and no arithmetic expansion in a word (`ARITHMETIC_WORD`).
 */
function isGlueCommand(step: ShellStep): boolean {
  if (step.expanded) return false;
  const filled = wordsWithFill(step.text, "bash");
  const words = filled.map((word) => word.text);
  const invocation = invocationOf(words);
  if (
    invocation === undefined ||
    invocation.computed ||
    invocation.prefix.length > 0 ||
    invocation.program !== words[0]
  ) {
    return false;
  }
  if (redirectionTargets(filled).some((target) => target !== "/dev/null")) return false;
  if (words.some(runsAsArithmetic)) return false;
  const { program } = invocation;
  if (GLUE_COMMANDS.has(program)) {
    return glueArguments(program, filled.slice(1), withoutRedirections(invocation.args));
  }
  return isGlueReader(step);
}

/**
 * `text` without the blanks and line breaks at its end, but with the one a backslash escapes: that
 * one is part of the last word (`tsc \ `), or joins the next line, and a lone backslash is neither.
 */
function trimLineEnd(text: string): string {
  const trimmed = text.trimEnd();
  let slashes = 0;
  while (trimmed.at(-1 - slashes) === "\\") slashes++;
  return slashes % 2 === 1 ? text.slice(0, trimmed.length + 1) : trimmed;
}

/**
 * The line cut where its trailing read-only filters start: `tsc 2>&1 | tail -20` gives
 * `tsc 2>&1` and `| tail -20`. Null when the line ends in no filter, or when the cut cannot be
 * found in the text exactly as the reader split it (a comment, a joined line, a substitution):
 * then nothing is cut.
 */
function splitAtFilters(line: string): { heavy: string; filters: string } | null {
  const steps = shellSteps(line, { blindWhenOpen: true, dialect: "bash", joinLines: true });
  let end = line.length;
  let found = 0;
  for (let index = steps.length - 1; index > 0; index--) {
    const step = steps[index];
    if (step === undefined || !isReadOnlyFilter(step)) break;
    const start = end - step.text.length;
    if (start < 1 || line.slice(start, end) !== step.text) return null;
    const before = line.charAt(start - 2);
    if (line.charAt(start - 1) !== "|" || before === "|" || before === ">") return null;
    end = start - 1;
    found++;
  }
  return found === 0 ? null : { heavy: trimLineEnd(line.slice(0, end)), filters: line.slice(end) };
}

/**
 * True when the part before the filters runs one command whose output they read, after
 * nothing but `cd`s and assignments: so `cd app && tsc | tail` cuts to `cd app && tsc` and
 * `| tail`, and the filter still reads exactly what it read before. `tsc && vitest | tail` is
 * not one (the filter read only the test run's output), nor is `! tsc | tail` (the `!` turned
 * the whole pipeline's exit code around).
 */
function feedsFiltersAlone(heavy: string): boolean {
  const commands = shellSteps(heavy, { blindWhenOpen: true, dialect: "bash", joinLines: true })
    .map((step) => wordsOf(step.text))
    .filter((words) => words.length > 0 && !isAssignmentOnly(words));
  const last = commands.at(-1);
  if (last === undefined || last[0] === "!") return false;
  const changesDir = (words: readonly string[]) => {
    const invocation = invocationOf(words);
    return invocation !== undefined && CHANGE_DIR.has(invocation.program);
  };
  return !changesDir(last) && commands.slice(0, -1).every(changesDir);
}

/**
 * The line cut before its trailing read-only filters (`tsc 2>&1 | tail -20` gives `tsc 2>&1`
 * and `| tail -20`), or the whole line with no filters when it has none to cut. The route queues
 * the first part; the weight understands it, and the filters are read-only by their own list.
 */
function cutAtFilters(line: string): { heavy: string; filters: string } {
  const split = splitAtFilters(trimLineEnd(line.trimStart()));
  return split !== null && feedsFiltersAlone(split.heavy) ? split : { heavy: line, filters: "" };
}

/**
 * The kinds a line runs, when every command in it is heavy, a `cd`, an assignment or glue: null
 * as soon as one is anything else. The inner command of a shell (`bash -c "…"`) is read the
 * same way, so `bash -c "tsc && rm x"` is no pure line.
 */
function routableKinds(command: string, kinds: Kinds, source?: ScriptSource): string[] | null {
  const out = newScan();
  // A line that runs `job run` (itself, or through a script's body) is queued already.
  if (!scan(command, kinds, "bash", 0, runOf(source), true, out) || out.queues > 0) return null;
  return out.found.map((one) => one.kind);
}

/** A Bash line the queue can take: its kind, the part that is queued, and the filters after it. */
export interface RoutableLine {
  kind: string;
  /** What goes into the queue: the whole line, or the part before its filters. */
  heavy: string;
  /** The read-only filters the heavy part's output is piped into, from the first `|`; "" when none. */
  filters: string;
}

/**
 * The Bash line to queue, cut where it must be, or null when the line must run raw. A line
 * is queued only when every command in it is heavy, a `cd`, an assignment or glue
 * (`GLUE_COMMANDS`, the readers of a pipe that name no file, the structure of a `{ … }` group), and at least one
 * is heavy: Claude Code matches a person's own Bash rules (`deny`, `ask`) against the words of
 * the command it runs and does not look inside `bash -c '…'`, so wrapping a line that also runs
 * `rm` would hide that `rm` from a `Bash(rm:*)` deny rule (proved on 2.1.308,
 * `docs/claude-code-contract.md`). Glue is what no such rule is written against.
 *
 * The one exception is a pipe into read-only filters at the end (`READ_ONLY_FILTERS`):
 * `tsc --noEmit 2>&1 | tail -20` is queued as `tsc --noEmit 2>&1`, and `| tail -20` stays
 * outside the queue's command, where the person's rules still see it. A filter before the heavy
 * command (`cat x | tsc`) is no exception, and neither is a filter inside a shell string.
 *
 * Several heavy commands give the first one the line runs, like `classifyHeavyCommand`.
 * `source` says where the line runs, so a package manager's script name is read as a script
 * (§ `classifyHeavyCommand`).
 */
export function routableLine(
  bashCommand: string,
  kinds: Kinds,
  source?: ScriptSource,
): RoutableLine | null {
  const { heavy, filters } = cutAtFilters(bashCommand);
  const kind = routableKinds(heavy, kinds, source)?.[0];
  return kind === undefined ? null : { filters, heavy, kind };
}

/** A heavy run beside a command the queue cannot take with it: what the route refuses. */
export interface MixedLine {
  /** The kind of the run that takes a slot. */
  kind: string;
  /**
   * The command of the line that runs it, as the line wrote it; null when it sits in a shell
   * fed by a pipe (`printf … | sh`), whose script is only the reader's guess.
   */
  run: string | null;
  /**
   * The command of the line that stops the queue taking it whole: the first that is not heavy, a
   * `cd`, an assignment or glue; else a command that runs `job run` already, or a script file
   * given heavy work beside another heavy run (`tsc --noEmit && ./b.sh vitest run`).
   */
  other: string;
  /** `other` runs `job run` already: the queue inside the queue would wait for its own slot. */
  queued: boolean;
}

/**
 * The mix the route refuses, or null: a line that runs heavy work that takes a slot (`kind`,
 * weighed as `runWeight` does, so a light run, a watch run and a line that queues itself have
 * none), is no `routableLine`, and holds a command of its own that is not glue (`other`), which
 * the person can split off: a command that runs `job run` already is one, beside a heavy run
 * that is not queued, and so is a script file given heavy work beside another heavy run (the
 * line's only wrapper is refused with its line, `wrappedHeavyLine`, and only when it holds all
 * the heavy work). Null when there is nothing to split: a line the queue takes whole,
 * and a line whose failing command sits in the body of a package script that also runs the
 * heavy work, or in shells nested too deep, where the person's own line is not to blame.
 */
export function mixedHeavyLine(line: string, kinds: Kinds, source: WeightSource): MixedLine | null {
  if (routableLine(line, kinds, source) !== null) return null;
  const heavy = newScan();
  scan(line, kinds, "bash", 0, runOf(source), false, heavy);
  const slot = slotRun(heavy, kinds, source);
  if (slot === "none" || slot === "light") return null;
  const rule = newScan();
  // A script file given a heavy command is the heavy run here, so the other command is the real one.
  scan(line, kinds, "bash", 0, { ...runOf(source), wrapperOk: true }, true, rule);
  const { kind, text: run } = slot;
  if (rule.stray !== null) return { kind, other: rule.stray, queued: false, run };
  if (rule.queuedStep !== null) return { kind, other: rule.queuedStep, queued: true, run };
  const { wrapper } = rule;
  if (wrapper === null || holdsEveryHeavyRun(rule)) return null;
  const beside = rule.found.find((one) => one.text !== run && one.text !== null);
  return { kind, other: beside?.text ?? wrapper.text, queued: beside?.queued ?? false, run };
}

/** True when the one script file the line hands heavy words to holds every heavy run of it. */
function holdsEveryHeavyRun(out: Scan): boolean {
  return out.wrappers === 1 && out.found.length === out.wrapper?.runs;
}

/**
 * A heavy run handed to a script file (`bash scripts/ci/peak.sh bun run lint:typed`): the line the
 * route refuses, and where the queue's own words go to make the line to send instead.
 */
export interface WrappedLine extends RoutableLine {
  /** The first command of the line that is a script file given a heavy command, as written. */
  wrapper: string;
  /**
   * The offset in `heavy` of the script's first argument, where the queue's `job run --kind
   * <kind> --` words go so the script stays the line's own program; null when the line does not
   * show it (the command sits in a shell string, or its words were rewritten).
   */
  insertAt: number | null;
  /**
   * The line had escaped line breaks, and `heavy` and `filters` are cut from its one-line form
   * (`joinEscapedLines`).
   */
  joined: boolean;
}

/**
 * Where in `line` the first of a wrapper's `args` starts: the wrapper is the first command of
 * the line whose text is `wrapper`, standing in the line itself (not in a shell string).
 *
 * Similar to `src/hooks/job-route.ts:gitHookSteps`; not shared yet: that places a git command's
 * first word to put assignments in front of it, this a script's first argument by the command's
 * text, and each leaves a line it cannot place in its own way (code-structure § 5).
 */
function wrapperArgumentAt(line: string, wrapper: string, args: readonly string[]): number | null {
  const step = shellSteps(line, { blindWhenOpen: true, dialect: "bash" }).find(
    (one) => one.start !== undefined && one.text.trim() === wrapper,
  );
  if (step?.start === undefined) return null;
  const at = firstArgumentAt(step.text, args);
  // The offset is the step's own text only where the line holds that text at the step.
  return at !== null && line.startsWith(step.text.slice(0, at), step.start)
    ? step.start + at
    : null;
}

/**
 * The wrapped line the route refuses, or null. A line is one when every command in it is heavy, a
 * `cd`, an assignment or glue (as `routableLine` asks), one of them is a script file given a
 * heavy command (`readWrapper`), it takes a slot (`runWeight`), and it is not queued already.
 * `routableLine` is null for it by its own rule: a rewrite would put the script inside the
 * queue's shell string, so the route names the line to send instead (`insertAt`), with the
 * script still the line's own program. A line over several lines is read and named as one.
 *
 * Similar to `src/jobs/classify.ts:mixedHeavyLine`; not shared yet: each asks the one walk a
 * different question (which command to split off, which wrapper to name) and answers in its own
 * shape; what both ask of the walk is `holdsEveryHeavyRun` (code-structure § 5).
 */
export function wrappedHeavyLine(
  line: string,
  kinds: Kinds,
  source: WeightSource,
): WrappedLine | null {
  const oneLine = joinEscapedLines(line);
  const { heavy, filters } = cutAtFilters(oneLine);
  const out = newScan();
  const run: Run = { ...runOf(source), wrapperOk: true };
  if (!scan(heavy, kinds, "bash", 0, run, true, out) || out.queues > 0 || out.wrapper === null) {
    return null;
  }
  // Only when the one wrapper holds every heavy run of the line: beside another heavy run
  // (`tsc --noEmit && ./b.sh vitest run`) the named line would leave that run raw. The mix
  // refusal names the parts instead (`mixedHeavyLine`).
  if (!holdsEveryHeavyRun(out)) return null;
  const weight = runWeight(heavy, kinds, source);
  if (weight.weight !== "heavy") return null;
  const { args, text } = out.wrapper;
  return {
    filters,
    heavy,
    insertAt: wrapperArgumentAt(heavy, text, args),
    joined: oneLine !== line,
    kind: weight.kind,
    wrapper: text,
  };
}

/** `routableLine`'s kind alone: the heavy-job kind to queue a Bash line under, or null. */
export function classifyRoutableLine(
  bashCommand: string,
  kinds: Kinds,
  source?: ScriptSource,
): string | null {
  return routableLine(bashCommand, kinds, source)?.kind ?? null;
}
