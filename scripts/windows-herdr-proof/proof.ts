/**
 * Proves on native Windows that Herdr brings the kit's Claude sessions back.
 *
 *   bun scripts/windows-herdr-proof/proof.ts <plugin folder> <folder for the stand-in>
 *
 * It uses a real Herdr core, the kit's built `herdr start` and its built `herdr-resume` hook. Only
 * `claude` is a stand-in (`claude.ts`): no login, no model. It starts one session a person opened and
 * one the kit started, in a folder whose name holds characters a command line may act on, and stops
 * the core and starts it again, twice. Each time it checks that the same two sessions came back in
 * the same terminals and folders: after the first restart with the note that makes a cut turn go on,
 * after the second, with that turn still unfinished, without it. For the kit's child it also checks
 * what arrived on `claude`'s command line.
 *
 * **It touches nothing of the person's.** It runs a private core of its own (`HC_SESSION`), a Claude
 * config folder of its own and a folder in the home folder that it removes, and it stops only that
 * core.
 *
 * **CI runs it through `run.ps1`**, as a new plain user, for two reasons. Herdr drops saved commands
 * when its core runs as administrator, as GitHub's Windows machine does. And a new terminal takes
 * PATH from the user's Windows settings, not from the shell that started the core, so the stand-in's
 * folder must be in those settings, before any real `claude`: where it is not, the script refuses.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { launchArgv } from "../../src/herdr/launch-argv";
import { KIT_HERDR_CHILD, RESUME_PROMPT_ENV, RESUME_TURN_ENV } from "../../src/herdr/resume";
import { type StandInStart, valueAfter } from "./claude";

const CORE = `kitproof${String(process.pid)}`;
const ROUNDS = 2;
const WAIT_MS = 60_000;
/** hc forgets the saved command of a program it resumed and lost within 10 s (`resume.rs`). */
const RESUME_SETTLE_MS = 12_000;

const [plugin = "", bin = ""] = process.argv.slice(2).map((folder) => resolve(folder));
const localData = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
const root = mkdtempSync(join(homedir(), ".kit-herdr-proof-"));
const log = join(root, "starts.log");
// Spaces, a letter outside ASCII, and characters `cmd` and PowerShell act on: all are in people's folders.
const project = join(root, "my app & 50% é!");
/** What the kit's child is told in its brief. */
const BRIEF_TEXT = "50% done & more; go on";

function proofEnv(): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && !/^(CLAUDE|HC_|OSC7577|KIT_|PATH$)/i.test(entry[0]),
  );
  return {
    ...Object.fromEntries(inherited),
    Path: [bin, join(localData, "Programs", "herdr-core"), process.env.PATH ?? ""].join(delimiter),
    HC_SESSION: CORE,
    CLAUDE_CONFIG_DIR: join(root, "claude"),
    PROOF_BUN: process.execPath,
    PROOF_HOOK: join(plugin, "dist", "herdr-resume.js"),
    PROOF_LOG: log,
  };
}
const env = proofEnv();

function run(argv: string[]): string {
  const [program = "", ...args] = argv;
  const path = Bun.which(program, { PATH: env.Path ?? "" }) ?? program;
  const done = Bun.spawnSync([path, ...args], { cwd: project, env, windowsHide: true });
  const said = `${done.stdout.toString()}${done.stderr.toString()}`.trim();
  if (done.exitCode !== 0) {
    throw new Error(`${argv.slice(0, 4).join(" ")} ended with ${String(done.exitCode)}: ${said}`);
  }
  return said;
}

function starts(): StandInStart[] {
  if (!existsSync(log)) return [];
  const lines = readFileSync(log, "utf8").split("\n");
  return lines.filter(Boolean).map((line) => JSON.parse(line) as StandInStart);
}

/** Waits until the log holds `count` starts, then gives the newest `last` of them. */
async function startsAfter(count: number, last: number): Promise<StandInStart[]> {
  const until = Date.now() + WAIT_MS;
  while (starts().length < count) {
    if (Date.now() > until) {
      throw new Error(
        `waited for ${String(count)} starts, saw ${String(starts().length)}. Terminals: ${run(["hc", "ls", "--json"])}`,
      );
    }
    await Bun.sleep(250);
  }
  return starts().slice(-last);
}

function check(what: string, ok: boolean, seen: unknown): void {
  if (!ok) throw new Error(`not so: ${what}. Seen: ${JSON.stringify(seen)}`);
  console.log(`+ ${what}`);
}

function quiet(one: StandInStart): boolean {
  return one.hooks.every((hook) => hook.code === 0 && hook.said === "");
}

/** The permissions `--settings` gives on a command line, as JSON; null with none. */
function permissionsOf(argv: readonly string[]): string {
  const settings = JSON.parse(valueAfter("--settings", argv) ?? "{}") as { permissions?: unknown };
  return JSON.stringify(settings.permissions ?? null);
}

/** What the kit's child must have been started with, at its first start and at each resume. */
function checkChild(title: string, one: StandInStart, briefFolder: string): void {
  const facts = JSON.parse(one.settingsEnv[KIT_HERDR_CHILD] ?? "{}") as Record<string, unknown>;
  const wanted = { addDir: briefFolder, model: "sonnet", effort: "high", mode: "auto" };
  const same = Object.entries(wanted).every(([key, value]) => facts[key] === value);
  check(`${title}: the child's launch facts arrived whole`, same, facts);
  const rule = launchArgv("win32", { env: null, head: [], readFolder: briefFolder, args: [] });
  check(
    `${title}: with the read rule of its brief`,
    permissionsOf(one.argv) === permissionsOf(rule),
    one.argv,
  );
  const flags = valueAfter("--model", one.argv) === "sonnet";
  check(
    `${title}: with its model and mode`,
    flags && valueAfter("--permission-mode", one.argv) === "auto",
    one.argv,
  );
}

/** The `claude` a new Herdr terminal finds: by the machine's and the user's PATH settings. */
function claudeOfTerminals(): string | null {
  const ask = ["Machine", "User"]
    .map((scope) => `[Environment]::GetEnvironmentVariable('Path','${scope}')`)
    .join(" + ';' + ");
  return Bun.which("claude", { PATH: run(["powershell.exe", "-NoProfile", "-Command", ask]) });
}

async function prove(): Promise<void> {
  mkdirSync(project, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const standIn = join(bin, "claude.exe");
  const source = join(import.meta.dir, "claude.ts");
  run([process.execPath, "build", "--compile", source, "--outfile", standIn]);
  const found = claudeOfTerminals();
  if (found === null || resolve(found).toLowerCase() !== standIn.toLowerCase()) {
    throw new Error(
      `a new terminal would run ${found ?? "no claude"}, not the stand-in: put ${bin} first in the user's PATH settings (run.ps1 does it for a new user).`,
    );
  }
  run(["git", "init", "--quiet"]);
  console.log(run(["hc", "--version"]));
  run(["hc", "server", "start"]);

  run(["hc", "run", "--bg", "--keep", "--name", "lead", "--cwd", project, "claude", "first"]);
  const kit = [process.execPath, "--no-env-file", join(plugin, "dist", "cli.js"), "herdr", "start"];
  const launch = ["--model", "sonnet", "--effort", "high", "--mode", "auto", "--name", "child"];
  run([...kit, ...launch, "--independent", "--cwd", project, "--", BRIEF_TEXT]);

  const first = await startsAfter(2, 2);
  for (const one of first) {
    check(`the hook ran quietly in ${one.terminal}`, quiet(one), one.hooks);
    check(
      `${one.terminal}: in the project's folder`,
      basename(one.cwd) === basename(project),
      one.cwd,
    );
  }
  const child = first.find((one) => one.settingsEnv[KIT_HERDR_CHILD] !== undefined);
  if (child === undefined)
    throw new Error(`no start was the kit's child: ${JSON.stringify(first)}`);
  const prompt = child.argv.at(-1) ?? "";
  const brief = /Read your brief at (.+?) and do it\./.exec(prompt)?.[1] ?? "";
  const text = existsSync(brief) ? readFileSync(brief, "utf8") : "";
  check(
    "the child's prompt names a brief that holds what it was told",
    text.includes(BRIEF_TEXT),
    prompt,
  );
  checkChild("the first start", child, dirname(brief));

  /** When the last resumed starts were logged; a first start is no resume and needs no wait. */
  let resumedAt = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    await Bun.sleep(Math.max(0, resumedAt + RESUME_SETTLE_MS - Date.now()));
    run(["hc", "server", "stop"]);
    run(["hc", "server", "start"]);
    const back = await startsAfter((round + 1) * 2, 2);
    resumedAt = Date.now();
    for (const was of first) {
      const now = back.find((one) => one.terminal === was.terminal);
      const title = `restart ${String(round)}, ${was.terminal}`;
      check(`${title}: the same session came back`, now?.sessionId === was.sessionId, back);
      if (now === undefined) continue;
      check(`${title}: in its own folder`, now.cwd === was.cwd, now.cwd);
      check(`${title}: with a quiet hook`, quiet(now), now.hooks);
      const sent = now.settingsEnv;
      // The stand-in never finishes its turn: it is continued after the first restart only.
      if (round === 1) {
        const goesOn = sent[RESUME_TURN_ENV] === "1" && Boolean(sent[RESUME_PROMPT_ENV]);
        check(`${title}: with the note that makes a cut turn go on`, goesOn, sent);
      } else {
        const waits = sent[RESUME_TURN_ENV] === undefined && sent[RESUME_PROMPT_ENV] === undefined;
        check(`${title}: and waits, its turn continued once already`, waits, sent);
      }
      if (was.terminal === child.terminal) checkChild(title, now, dirname(brief));
    }
  }
}

if (process.platform !== "win32" || process.argv.length !== 4) {
  console.error("On native Windows: bun proof.ts <plugin folder> <folder for the stand-in>");
  process.exit(1);
}
try {
  await prove();
  console.log("Proved: Herdr brings the kit's sessions back on Windows.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  // Only this proof's own core: HC_SESSION names it.
  Bun.spawnSync([join(localData, "Programs", "herdr-core", "hc.exe"), "server", "stop"], { env });
  await Bun.sleep(1_000);
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  rmSync(join(localData, "herdr-core", CORE), { recursive: true, force: true, maxRetries: 20 });
}
