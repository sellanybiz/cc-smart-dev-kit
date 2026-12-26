/**
 * What the proofs of the kit's Scheduled Tasks share (`windows-router-proof.ts`,
 * `windows-omniroute-proof.ts` and `windows-signin-proof.ts`): the built CLI, PowerShell, the
 * windows on the screen, and the lines that say what was proved.
 *
 * **A proof changes the machine**: it registers tasks and writes files for the user it runs as.
 * So importing this file fails anywhere but on GitHub's Windows, which is thrown away after the job.
 */
import { join } from "node:path";
import { cliPaths } from "../src/cli/paths";
import { routerHealth } from "../src/gateway/health";
import { readGatewayConfig } from "../src/gateway/project-state";

if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") {
  throw new Error(
    "This script changes this user's tasks and files: it runs on GitHub's Windows only.",
  );
}

const CLI = join(import.meta.dir, "..", "plugin", "dist", "cli.js");
/** The task's trigger comes each minute; its program then needs a moment to answer. */
export const NEXT_MINUTE_MS = 90_000;
export const paths = cliPaths(process.env);

export function run(cmd: string[], stdin?: string): { exitCode: number; output: string } {
  const done = Bun.spawnSync(cmd, {
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    stdout: "pipe",
    windowsHide: true,
  });
  return { exitCode: done.exitCode, output: `${done.stdout.toString()}${done.stderr.toString()}` };
}

export function powershell(script: string): string {
  const done = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
  if (done.exitCode !== 0) throw new Error(`PowerShell failed: ${done.output}`);
  return done.output.trim();
}

/** Runs the kit's command; `exits` is the exit code it must end with (null: any). */
export function kit(args: string[], exits: null | number = 0, stdin?: string): string {
  const done = run([process.execPath, CLI, ...args], stdin);
  console.log(`$ cc-smart-dev-kit ${args.join(" ")}\n${done.output.trimEnd()}`);
  if (exits !== null && done.exitCode !== exits) {
    throw new Error(`${args.join(" ")} ended with ${done.exitCode}, not ${exits}`);
  }
  return done.output;
}

export function check(what: string, holds: boolean, seen: unknown): void {
  if (!holds) throw new Error(`NOT PROVED: ${what}. Seen: ${JSON.stringify(seen)}`);
  console.log(`proved: ${what}`);
}

/** Every window a person can see now, by its handle. */
export function visibleWindows(): string[] {
  const listed = powershell(
    `Add-Type -TypeDefinition 'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Seen { delegate bool Each(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
public static string[] All() { var a = new List<string>(); EnumWindows((h, l) => { if (IsWindowVisible(h)) { var s = new StringBuilder(256); GetClassName(h, s, 256); a.Add(h + " " + s); } return true; }, IntPtr.Zero); return a.ToArray(); } }'; [Seen]::All()`,
  );
  return listed.split(/\r?\n/).filter(Boolean);
}

/** The router's port, from the config `gateway setup` wrote. */
export function routerPort(): number {
  const { config } = readGatewayConfig(paths.gatewayConfigFile);
  if (config === null) throw new Error("no gateway config after setup");
  return config.port;
}

export async function routerAnswers(): Promise<boolean> {
  return "body" in (await routerHealth(routerPort()));
}

export async function waitFor(
  what: string,
  holds: () => Promise<boolean>,
  ms: number,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await holds()) {
      console.log(`proved: ${what} (${Math.round((Date.now() - start) / 1000)} s)`);
      return;
    }
    await Bun.sleep(1_000);
  }
  throw new Error(`NOT PROVED in ${ms / 1000} s: ${what}`);
}
