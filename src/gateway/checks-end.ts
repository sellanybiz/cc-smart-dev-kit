/**
 * Claude Code's own safety check for auto mode ends on 16 February 2027 at 18:00 UTC at the latest
 * (code.claude.com/docs/en/auto-mode-classifier-billing § When the fallback ends;
 * `docs/claude-code-contract.md`). Behind a gateway Anthropic can refuse it sooner (a 400 with
 * `auto_mode_gateway_check_retired`), and with telemetry or feature flags off there may be none
 * already. Without it only the check Anthropic does inside the request decides, so a session on a
 * model that is not Claude has none, and the judge slot, which only Claude Code's own check
 * reaches, judges nothing. The one home of the date and of the words: `doctor`, `gateway status`,
 * `gateway slot judge` and the portal take them from here.
 *
 * Never imported by `checks-down.ts`: the router bundle imports that file.
 */

import { COMMAND } from "../build-info/names";
import { judgeOtherThanClaude, slotName } from "./commands-chains";
import { fallbackOn, type GatewayConfig, profileViews } from "./config";
import { JUDGE_SLOT, parseTarget, targetsInUse } from "./targets";

const CLIENT_CHECK_END_MS = Date.UTC(2027, 1, 16, 18, 0);

/** The date as a person reads it, from the one instant above. */
const END_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
}).format(CLIENT_CHECK_END_MS);

/** The first Claude Code that keeps working on a session without its own check. */
export const SERVER_CHECK_MIN_VERSION = "2.1.345";

/** Set to an off word, it keeps Claude Code's own check until the date, and is ignored from then. */
export const SERVER_CHECK_ENV = "CLAUDE_CODE_AUTO_MODE_SERVER";

export function clientCheckEnded(nowMs: number): boolean {
  return nowMs >= CLIENT_CHECK_END_MS;
}

export function checkEndWords(nowMs: number): string {
  const ends = clientCheckEnded(nowMs)
    ? `ended on ${END_DATE}`
    : `ends on ${END_DATE} at the latest`;
  return `Claude Code's own safety check for auto mode ${ends}`;
}

/** What a session on Claude needs, without a full stop. */
export function claudeSessionWords(nowMs: number): string {
  const needs = `needs Claude Code ${SERVER_CHECK_MIN_VERSION} or newer`;
  const from = clientCheckEnded(nowMs) ? "A" : "From that date a";
  return `${checkEndWords(nowMs)}. ${from} session on Claude ${needs}`;
}

/** What the date does to the judge slot. */
export function judgeEndWords(nowMs: number): string {
  return clientCheckEnded(nowMs)
    ? `${checkEndWords(nowMs)}, and only that check reached the judge slot and its stand-ins: they judge nothing now`
    : `${checkEndWords(nowMs)}, and only that check reaches the judge slot and its stand-ins: without it they judge nothing`;
}

/** Is a judge chain set, or does a worker target stand in as the judge, anywhere? */
export function judgeInUse(config: GatewayConfig): boolean {
  return [config, ...profileViews(config).map(([, view]) => view)].some(judgeOtherThanClaude);
}

/**
 * The slots whose sessions can be on a model that is not Claude: a backend is the first target,
 * or a later one while the slot's fallback is on. The judge is no session's model.
 */
function backendSlots(config: GatewayConfig): string[] {
  return Object.entries(config.slots)
    .filter(([slot, targets]) => {
      if (slot === JUDGE_SLOT) return false;
      return targetsInUse(targets, fallbackOn(config, slot)).some((text) => {
        const parsed = parseTarget(text);
        return "target" in parsed && parsed.target.kind === "backend";
      });
    })
    .map(([slot]) => slotName(slot))
    .sort();
}

/** What the sessions on a backend lose, and the ways out; null when every slot is Claude. */
export function backendCheckWarning(
  config: GatewayConfig,
  nowMs: number,
): null | { fix: string; text: string } {
  const machine = backendSlots(config);
  const inProfiles = profileViews(config).flatMap(([name, view]) => {
    const own = backendSlots(view).filter((slot) => !machine.includes(slot));
    return own.length === 0 ? [] : [`profile ${name}: ${own.join(", ")}`];
  });
  const listed = [...(machine.length === 0 ? [] : [machine.join(", ")]), ...inProfiles];
  if (listed.length === 0) return null;
  const lost = clientCheckEnded(nowMs)
    ? "A session on a model that is not Claude has no check"
    : "Behind a gateway Anthropic can already refuse it for an organization, and with telemetry or feature flags off there may be none now. Without it, a session on a model that is not Claude has no check";
  const forProfile =
    inProfiles.length === 0
      ? ""
      : `; in a profile: ${COMMAND} gateway profile <name> slot <slot> claude`;
  return {
    fix: `use Claude for that slot (${COMMAND} gateway slot <slot> claude${forProfile}), or another permission mode`,
    text: `${checkEndWords(nowMs)}. ${lost}: auto mode asks you before each action it would check, or refuses it where nobody can answer. On a backend: ${listed.join("; ")}`,
  };
}
