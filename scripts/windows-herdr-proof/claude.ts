/**
 * Stands in for `claude.exe` in the Herdr proof (`proof.ts` compiles it to that name). It does the
 * three things Herdr and the kit see of Claude Code: it writes the session record, runs the kit's
 * `herdr-resume` hook as a child with `CLAUDE_PID` set, and stays open. Each start is one JSON line
 * in the log the proof reads.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RESUME_PROMPT_ENV } from "../../src/herdr/resume";
import { startTicks } from "../../src/machine/windows-process";

/** One start of the stand-in, as the proof reads it. */
export interface StandInStart {
  terminal: string;
  sessionId: string;
  resumed: boolean;
  pid: number;
  cwd: string;
  /** Every argument the stand-in was started with. */
  argv: string[];
  /** The variables `--settings` gave, as Claude Code would set them. */
  settingsEnv: Record<string, string>;
  /** Each hook event's exit code and what it wrote to stderr. */
  hooks: { event: string; code: number; said: string }[];
}

export function valueAfter(flag: string, argv: readonly string[]): string | null {
  const at = argv.indexOf(flag);
  return at === -1 ? null : (argv[at + 1] ?? null);
}

function needed(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: proof.ts sets it`);
  return value;
}

async function runHook(
  event: string,
  sessionId: string,
  source: "startup" | "resume",
  env: Record<string, string>,
  prompt?: string,
) {
  const at = { session_id: sessionId, cwd: process.cwd(), hook_event_name: event };
  const input = { ...at, source, prompt };
  const child = Bun.spawn([needed("PROOF_BUN"), "--no-env-file", needed("PROOF_HOOK")], {
    env: { ...process.env, ...env, CLAUDE_PID: String(process.pid) },
    stdin: new Blob([JSON.stringify({ ...input, permission_mode: "auto" })]),
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  const said = await new Response(child.stderr).text();
  return { event, code: await child.exited, said: said.trim() };
}

async function main(argv: readonly string[]): Promise<void> {
  if (argv.includes("--version")) {
    console.log("2.1.358 (Claude Code)");
    return;
  }
  const resumed = valueAfter("--resume", argv);
  const sessionId = resumed ?? crypto.randomUUID();
  const settings = JSON.parse(valueAfter("--settings", argv) ?? "{}") as {
    env?: Record<string, string>;
  };
  const settingsEnv = settings.env ?? {};
  const sessions = join(needed("CLAUDE_CONFIG_DIR"), "sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(
    join(sessions, `${String(process.pid)}.json`),
    JSON.stringify({
      pid: process.pid,
      sessionId,
      cwd: process.cwd(),
      name: "stand-in",
      kind: "interactive",
      entrypoint: "cli",
      procStart: startTicks(process.pid),
    }),
  );
  // The kit's start waits for its first line on the screen.
  console.log(argv.at(-1) ?? "ready");
  const source = resumed === null ? "startup" : "resume";
  const hooks = [await runHook("SessionStart", sessionId, source, settingsEnv)];
  // A turn starts as Claude Code starts one: on the person's words, or on the note when a resume
  // continues a cut turn. A resume with no note waits at its prompt.
  const prompt = resumed === null ? argv.at(-1) : settingsEnv[RESUME_PROMPT_ENV];
  if (prompt !== undefined) {
    hooks.push(await runHook("UserPromptSubmit", sessionId, source, settingsEnv, prompt));
  }
  const start: StandInStart = {
    terminal: process.env.HC_TERMINAL_ID ?? "",
    sessionId,
    resumed: resumed !== null,
    pid: process.pid,
    cwd: process.cwd(),
    argv: [...argv],
    settingsEnv,
    hooks,
  };
  appendFileSync(needed("PROOF_LOG"), `${JSON.stringify(start)}\n`);
  setInterval(() => {}, 1_000);
}

if (import.meta.main) await main(process.argv.slice(2));
