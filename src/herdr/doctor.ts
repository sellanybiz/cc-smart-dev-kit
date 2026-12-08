import { COMMAND } from "../build-info/names";
import { isOlder } from "../build-info/semver";
import type { Check } from "../cli/check";
import type { Env } from "../hooks/run";
import {
  coreId,
  defaultHcRunner,
  type HcRunner,
  hcGet,
  hcList,
  hcNewEnough,
  hcVersion,
  MIN_HC_VERSION,
  RESUME_HC_VERSION,
  type Terminal,
} from "./hc";
import { KIT_INDEPENDENT, KIT_LEAD } from "./labels";
import { paneLife } from "./pane-life";

/**
 * Whether this terminal, the one the session runs in, comes back after a restart: the core keeps
 * it (`hc keep`), and it holds the token Claude reports its resume command with.
 */
function resumeCheck(r: HcRunner, env: Env, target: string, version: string): Check {
  let terminal: Terminal;
  try {
    terminal = hcGet(r, target);
  } catch (error) {
    return {
      ok: true,
      warn: true,
      text: `Herdr: this terminal (${target}) could not be read: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Check that Herdr's core runs, then run doctor again.",
    };
  }
  if (terminal.keep !== true)
    return {
      ok: true,
      warn: true,
      text: `Herdr: this terminal (${terminal.address}) is not kept, so Herdr does not bring it back after a restart.`,
      fix: `hc keep ${terminal.address}`,
    };
  if (env.OSC7577_TOKEN)
    return { ok: true, text: "Herdr: this terminal comes back after a restart." };
  return {
    ok: true,
    warn: true,
    text: "Herdr: this terminal is kept, but it has no OSC7577_TOKEN, so Claude cannot tell Herdr how to resume it.",
    fix: isOlder(version, RESUME_HC_VERSION)
      ? `Update hc to ${RESUME_HC_VERSION} or newer (hc update), then open a new Herdr pane.`
      : "Open a new Herdr pane: a pane made before hc brought the token has none.",
  };
}
export function herdrChecks(r: HcRunner = defaultHcRunner, env: Env = process.env): Check[] {
  let version: string;
  try {
    version = hcVersion(r);
  } catch {
    return [
      {
        ok: true,
        info: true,
        text: "Herdr: hc is not installed; session orchestration is optional.",
      },
    ];
  }
  if (!hcNewEnough(version))
    return [
      {
        ok: true,
        warn: true,
        text: `Herdr: hc ${version} is too old (needs ${MIN_HC_VERSION}).`,
        fix: "Update Herdr and hc.",
      },
    ];
  const result: Check[] = [{ ok: true, text: `Herdr: hc ${version} is new enough.` }];
  if (env.HC_TERMINAL_ID) result.push(resumeCheck(r, env, env.HC_TERMINAL_ID, version));
  // Owed live proof: with Herdr closed, verify whether hc server status starts a core.
  if (r === defaultHcRunner) {
    result.push({
      ok: true,
      info: true,
      text: "Herdr: core not checked (hc does not document a no-start status read).",
    });
    return result;
  }
  try {
    // server.status is an identity read (no start parameter or lifecycle action in its schema).
    const core = coreId(r);
    result.push({ ok: true, text: `Herdr: core ${core} answers.` });
    const rows = hcList(r)
      .terminals.flatMap((t): Terminal[] => {
        try {
          return [hcGet(r, t.address)];
        } catch (error) {
          result.push({
            ok: true,
            warn: true,
            text: `Herdr: skipped ${t.address}: ${error instanceof Error ? error.message : String(error)}`,
            fix: `Read its pane: hc attach ${t.address}`,
          });
          return [];
        }
      })
      .filter((t) => t.state === "live" && (t.labels[KIT_LEAD] || t.labels[KIT_INDEPENDENT]));
    const running = rows.filter((t) => paneLife(t) === "claude");
    const children = running.filter((t) => !t.labels[KIT_INDEPENDENT]),
      independent = running.filter((t) => t.labels[KIT_INDEPENDENT]);
    const comingBack = rows.filter((t) => paneLife(t) === "coming-back").length,
      shells = rows.filter((t) => paneLife(t) === "shell").length;
    result.push({
      ok: true,
      info: true,
      text: `Herdr: ${children.length} live kit children, ${independent.length} independent sessions; ${running.filter((t) => t.status?.state === "blocked").length} blocked${comingBack ? `; ${comingBack} coming back after a restart` : ""}${shells ? `; ${shells} without Claude (${COMMAND} herdr resume <terminal>)` : ""}.`,
    });
    for (const t of independent.filter((t) => t.status?.state === "blocked"))
      result.push({
        ok: true,
        warn: true,
        text: `Herdr: independent session ${t.name ?? t.address} (${t.address}) is blocked; nobody may be watching.`,
        fix: `Open its pane: hc attach ${t.address}`,
      });
  } catch (error) {
    result.push({
      ok: true,
      warn: true,
      text: `Herdr: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Start Herdr, then run doctor again.",
    });
  }
  return result;
}
