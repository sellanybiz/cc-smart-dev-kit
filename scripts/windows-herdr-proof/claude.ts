/**
 * Stands in for `claude.exe` in the Herdr proof (`proof.ts` compiles it to that name). It does the
 * three things Herdr and the kit see of Claude Code: it writes the session record, runs the kit's
 * `herdr-resume` hook as a child with `CLAUDE_PID` set, and stays open. Each start is one JSON line
 * in the log the proof reads.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startTicks } from "../../src/machine/windows-process";

/** One start of the stand-in, as the proof reads it. */
export interface StandInStart {
  terminal: string;
  sessionId: string;
  resumed: boolean;
  pid: number;
  cwd: string;
  /** The variables `--settings` gave, as Claude Code would set them. */
  settingsEnv: Record<string, string>;
  /** The hook's exit code and what it wrote to stderr. */
  hook: string;
}

function valueAfter(flag: string, argv: readonly string[]): string | null {
  const at = argv.indexOf(flag);
  return at === -1 ? null : (argv[at + 1] ?? null);
}

function needed(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: proof.ts sets it`);
  return value;
}

async function runHook(event: string, sessionId: string, env: Record<string, string>) {
  const input = { session_id: sessionId, cwd: process.cwd(), hook_event_name: event };
  const child = Bun.spawn([needed("PROOF_BUN"), "--no-env-file", needed("PROOF_HOOK")], {
    env: { ...process.env, ...env, CLAUDE_PID: String(process.pid) },
    stdin: new Blob([JSON.stringify({ ...input, source: "startup", permission_mode: "auto" })]),
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  const said = await new Response(child.stderr).text();
  return `${event} ${String(await child.exited)} ${said.trim()}`.trim();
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
  const hooks = [
    await runHook("SessionStart", sessionId, settingsEnv),
    await runHook("UserPromptSubmit", sessionId, settingsEnv),
  ];
  const start: StandInStart = {
    terminal: process.env.HC_TERMINAL_ID ?? "",
    sessionId,
    resumed: resumed !== null,
    pid: process.pid,
    cwd: process.cwd(),
    settingsEnv,
    hook: hooks.join("; "),
  };
  appendFileSync(needed("PROOF_LOG"), `${JSON.stringify(start)}\n`);
  setInterval(() => {}, 1_000);
}

await main(process.argv.slice(2));
