import { existsSync } from "node:fs";
import { COMMAND } from "../build-info/names";
import type { Check } from "../cli/check";
import { messageOf } from "../error-message";
import type { Env } from "../hooks/run";
import {
  coreId,
  coreStatus,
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
import { notRunningCounts, paneLives } from "./pane-life";
import { hcVersionAtLeast } from "./resume";

/**
 * Whether this terminal, the one the session runs in, comes back after a restart: its core keeps
 * it (`hc keep`) and is new enough to resume a session. Both come from hc, never from this
 * process's environment: the resume hook hides the terminal's token from Claude's commands, so
 * a doctor Claude runs never sees it. A core that is down is not asked: `hc` would start it.
 */
function resumeCheck(r: HcRunner, env: Env, target: string): Check {
  const socket = env.HC_TERMINAL_SOCKET;
  if (socket && !existsSync(socket))
    return {
      ok: true,
      warn: true,
      text: `Herdr: the core of this terminal (${target}) is not running, so it was not checked.`,
      fix: "Start Herdr, then run doctor again.",
    };
  let terminal: Terminal;
  let coreVersion: string;
  try {
    terminal = hcGet(r, target);
    coreVersion = coreStatus(r).version;
  } catch (error) {
    return {
      ok: true,
      warn: true,
      text: `Herdr: this terminal (${target}) could not be read: ${messageOf(error)}`,
      fix: "Check that Herdr's core runs, then run doctor again.",
    };
  }
  const resumes = hcVersionAtLeast(coreVersion, RESUME_HC_VERSION);
  if (terminal.keep !== true)
    return {
      ok: true,
      warn: true,
      text: `Herdr: this terminal (${terminal.address}) is not kept, so Herdr does not bring it back after a restart.`,
      fix: resumes
        ? `hc keep ${terminal.address}`
        : `hc update (its core, hc ${coreVersion}, is older than ${RESUME_HC_VERSION}), then hc keep ${terminal.address}`,
    };
  if (!resumes)
    return {
      ok: true,
      warn: true,
      text: `Herdr: this terminal is kept, but its core (hc ${coreVersion}) is older than ${RESUME_HC_VERSION}, so it cannot bring a Claude session back.`,
      fix: `Update hc to ${RESUME_HC_VERSION} or newer (hc update).`,
    };
  return { ok: true, text: "Herdr: this terminal comes back after a restart." };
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
  if (env.HC_TERMINAL_ID) result.push(resumeCheck(r, env, env.HC_TERMINAL_ID));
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
            text: `Herdr: skipped ${t.address}: ${messageOf(error)}`,
            fix: `Read its pane: hc attach ${t.address}`,
          });
          return [];
        }
      })
      .filter((t) => t.state === "live" && (t.labels[KIT_LEAD] || t.labels[KIT_INDEPENDENT]));
    const found = paneLives(rows);
    const running = found.claude;
    const children = running.filter((t) => !t.labels[KIT_INDEPENDENT]),
      independent = running.filter((t) => t.labels[KIT_INDEPENDENT]);
    const notRunning = notRunningCounts(found);
    result.push({
      ok: true,
      info: true,
      text: `Herdr: ${children.length} live kit children, ${independent.length} independent sessions; ${running.filter((t) => t.status?.state === "blocked").length} blocked${notRunning.length ? `; ${notRunning.join(", ")}` : ""}${found.shell.length ? ` (${COMMAND} herdr resume <terminal>)` : ""}.`,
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
      text: `Herdr: ${messageOf(error)}`,
      fix: "Start Herdr, then run doctor again.",
    });
  }
  return result;
}
