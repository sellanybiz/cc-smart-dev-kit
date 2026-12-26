/**
 * The status line's context segment (SL1): how much of the session's context window is used,
 * measured against the point that matters, and the reasoning effort beside it.
 *
 *   `ctx 312k · 62% of 500k · xhigh`
 *
 * **The use** is `context_window.total_input_tokens` (the tokens of the last answer's input,
 * cache included). Claude Code shows its own gauge only near auto-compact and has no setting to
 * show it always (`docs/claude-code-contract.md`).
 *
 * **The share** is Claude Code's own `context_window.used_percentage` from 2.1.336, the input's
 * `version`: from there it counts against the auto-compact window, a default only Claude Code
 * knows. A window is named beside it only when one is known: the auto-compact window the person
 * set (the `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable, else the `autoCompactWindow` keys), or
 * the model's full window with auto-compact off (`compactWindowsOf` in
 * `src/machine/claude-settings.ts`, which the caller reads). It is never worked out from the
 * share, which is rounded.
 *
 * **With no share** (before the first answer, or 0 beside tokens above 0, as right after a
 * compaction), the share is worked out here against the window that would be named; with none, the
 * tokens stand alone. **Before 2.1.336** it is always worked out here: the tokens against
 * `context_window_size` (the model's full window), held down to the window the person set.
 *
 * **The warning** is the one the 5h and 7d segments use: from `alerts.usagePercent` the segment
 * starts with `⚠`.
 *
 * **The effort** is `effort.level` of the input, the live session value (it follows `/effort` at
 * the next refresh; Claude Code leaves it out for a model without the parameter, and then nothing
 * is shown, never a guess). On the gateway, when the slot that answers sends the request to a
 * backend target with a pinned effort (D64, `gateway effort`), the pinned one is shown: the one
 * that really answers.
 */
import { isOlder } from "../build-info/semver";
import { effortPin, fallbackOn, type GatewayConfig } from "../gateway/config";
import { currentFallbacks, type LimitState, scopeOfStateKey } from "../gateway/limit-state";
import {
  familySlotFor,
  resolveAlias,
  resolveRoute,
  targetsInUse,
  withoutContextSuffix,
} from "../gateway/targets";
import { hcVersionAtLeast } from "../herdr/resume";

/** From this Claude Code, `used_percentage` counts against the auto-compact window. */
const WINDOW_SHARE_SINCE = "2.1.336";

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The tokens used and the model's window; `size` is null when the input names none. */
export interface ContextUse {
  /** Claude Code gives its own share (from 2.1.336), though not always yet: see `percent`. */
  ownShare: boolean;
  /** Claude Code's own share of the auto-compact window; null when the input has none. */
  percent: null | number;
  size: null | number;
  tokens: number;
}

/** A tokens count the way the line says it: `950`, `312k`, `1M`, `1.3M`. */
export function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 999_500) return `${Math.round(tokens / 1000)}k`;
  const millions = Math.round(tokens / 100_000) / 10;
  return `${millions}M`;
}

/** The use a status line input reports; null when it carries no context data. */
export function contextUseOf(input: unknown): ContextUse | null {
  if (!isJsonObject(input) || !isJsonObject(input.context_window)) return null;
  const { context_window_size, total_input_tokens, used_percentage } = input.context_window;
  if (
    typeof total_input_tokens !== "number" ||
    !Number.isFinite(total_input_tokens) ||
    total_input_tokens < 0
  ) {
    return null;
  }
  const tokens = Math.round(total_input_tokens);
  const size =
    typeof context_window_size === "number" &&
    Number.isInteger(context_window_size) &&
    context_window_size > 0
      ? context_window_size
      : null;
  const percent =
    typeof input.version === "string" &&
    !isOlder(input.version, WINDOW_SHARE_SINCE) &&
    typeof used_percentage === "number" &&
    Number.isFinite(used_percentage) &&
    used_percentage >= 0 &&
    // 0 beside tokens above 0 is no share yet, as right after a compaction.
    !(used_percentage === 0 && tokens > 0)
      ? used_percentage
      : null;
  // `isOlder` takes a version it cannot read for a new one: without a share, only a plain one is.
  const ownShare =
    percent !== null ||
    (typeof input.version === "string" && hcVersionAtLeast(input.version, WINDOW_SHARE_SINCE));
  return { ownShare, percent, size, tokens };
}

/** The session's own reasoning effort, as the input reports it; null when it reports none. */
export function effortOf(input: unknown): null | string {
  if (!isJsonObject(input) || !isJsonObject(input.effort)) return null;
  const level = input.effort.level;
  return typeof level === "string" && level !== "" ? level : null;
}

/**
 * The segment: the use, its share and the window, the effort beside them. `compactWindow` is the
 * window known from outside the input (null for none): the one the variable or the keys give, or
 * the model's full one with auto-compact off; it is held to the model's window. Only that window
 * is named beside Claude Code's own share, and measured against while Claude Code has none yet.
 * Before 2.1.336 the model's window stands in for it. Without context data there is no segment,
 * the effort included.
 */
export function contextSegment(
  use: ContextUse | null,
  compactWindow: null | number,
  effort: null | string,
  warnPercent: number,
): null | string {
  if (use === null) return null;
  const known =
    compactWindow === null || use.size === null ? compactWindow : Math.min(use.size, compactWindow);
  // From 2.1.336 Claude Code compacts at a default only it knows: the model's window is not it.
  const window = known ?? (use.ownShare ? null : use.size);
  const share = use.percent ?? (window === null ? null : (use.tokens / window) * 100);
  const parts = [`ctx ${formatTokens(use.tokens)}`];
  let warn = false;
  if (share !== null) {
    const percent = Math.round(share);
    warn = percent >= warnPercent;
    parts.push(window === null ? `${percent}%` : `${percent}% of ${formatTokens(window)}`);
  }
  if (effort !== null) parts.push(effort);
  return `${warn ? "⚠ " : ""}${parts.join(" · ")}`;
}

/**
 * The slot a request for `model` is answered from, the way the router routes it: an alias of the
 * config first (and then the name it points to), else a Claude id of a family whose slot has a
 * chain, else a slot key. Null for a name no slot answers (Claude itself, or a backend target).
 */
function slotOf(model: string, config: GatewayConfig): null | string {
  const alias = resolveAlias(model, config.aliases);
  const family = alias === null ? familySlotFor(model) : null;
  const named = family === null ? (alias?.to ?? withoutContextSuffix(model)) : family.slot;
  const route = resolveRoute(named, config);
  return route.kind === "slot" && route.targets.length > 0 ? route.slot : null;
}

/**
 * The pinned effort of the backend target that answers `model` on this session's chain, or null
 * when there is none (no gateway config, the slot is off, its answering target is Claude or has
 * no pin). The answering target is the slot's first target, or, while a fallback record of this
 * chain says the slot is answering from a later one, that one (`profile`: null for the machine's
 * chain). `config` is the session's view (`sessionGatewayOf`), so a profile's chains apply.
 */
export function pinnedEffortOf(
  config: GatewayConfig | null,
  model: null | string,
  state: LimitState | null,
  profile: null | string,
  nowMs: number,
): null | string {
  if (config === null || model === null) return null;
  const slot = slotOf(model, config);
  if (slot === null) return null;
  let target = targetsInUse(config.slots[slot] ?? [], fallbackOn(config, slot))[0];
  if (state !== null) {
    for (const [key, record] of currentFallbacks(state, nowMs)) {
      const scope = scopeOfStateKey(key);
      if (scope.slot === slot && scope.profile === profile) target = record.target;
    }
  }
  return target === undefined ? null : (effortPin(config, slot, target) ?? null);
}
