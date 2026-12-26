/**
 * Message threads (Claude Code 2.1.310, beta header `message-threads-2026-08-12`; the shapes
 * and how they were proved are in `docs/claude-code-contract.md` § The gateway).
 *
 * With threads on, a normal turn is a "continue": the body holds
 * `thread: { type: "continue", previous_message_id: "msg_…" }`, only the messages after the
 * last assistant message, only the per-turn `system` blocks, and no `tools` when they did not
 * change. Anthropic keeps the rest on its side, for the model that made the thread alone.
 *
 * So a turn never goes to a target that does not keep its thread. A backend keeps none: it
 * would answer 200 as if the conversation had just begun (no history, no tools, no system
 * prompt). Anthropic refuses another Claude model than the thread's with a 400
 * `thread_fingerprint_mismatch`, which moves no chain on. The router answers such a turn
 * itself, with the 400 Claude Code's own recovery reads (`error.details.error_code`), and
 * Claude Code resends the turn whole, with no `thread`, once for the model and the session.
 *
 * Which model made a thread: the router remembers the target that answered each `create`
 * (`threadModels`), a backend too: Anthropic does not have that thread. It sees none for a thread made with the gateway off (Claude
 * Code decides once, at a session's first main request, whether to use threads) or before a
 * restart; what it assumes then is the router's to say (`threadTurnRefusal`, `router.ts`).
 *
 * A `create` body is a whole request: it goes on as it is.
 *
 * Pure.
 */

import { messagePathKind } from "./message-paths";

/** The `error.details.error_code` that makes Claude Code resend a turn without a thread. */
export const THREAD_UNSUPPORTED_CODE = "thread_unsupported_request";

/** What the 400 says, for a person reading a log; Claude Code reads the code above. */
const THREAD_REFUSAL_MESSAGE =
  "cc-smart-dev-kit-router: this gateway target keeps no thread: resend the whole conversation";

/** The 400 that says a target keeps no thread, a fresh one each time. */
export function threadUnsupportedRefusal(): Response {
  return Response.json(
    {
      error: {
        details: { error_code: THREAD_UNSUPPORTED_CODE },
        message: THREAD_REFUSAL_MESSAGE,
        type: "invalid_request_error",
      },
      type: "error",
    },
    { status: 400 },
  );
}

/** The body's `thread.type` (`create`, `continue`), or undefined when it has no thread object. */
function threadType(body: Record<string, unknown>): unknown {
  const thread = body.thread;
  if (typeof thread !== "object" || thread === null || Array.isArray(thread)) return undefined;
  return (thread as { type?: unknown }).type;
}

/** Does this request make a thread? */
export function isThreadCreate(body: Record<string, unknown>): boolean {
  return threadType(body) === "create";
}

/**
 * Is this a turn of a thread Anthropic already keeps: on a thread's own path
 * (`message-paths.ts`), whatever its body holds, or a body that continues one?
 */
export function isThreadTurn(path: string, body: Record<string, unknown>): boolean {
  return messagePathKind(path) === "thread-messages" || threadType(body) === "continue";
}

/** How many threads' makers are remembered: the one made longest ago is forgotten first. */
const THREAD_MODELS_MAX = 1000;

/**
 * The target that made each thread, by the caller's key for the thread. In memory only.
 *
 * Similar to `src/user-away/state.ts:recordOnce`; not shared yet: that one trims a saved record
 * under a lock, this one a Map in memory (code-structure § 5).
 */
export function threadModels(max: number = THREAD_MODELS_MAX): {
  madeOn(thread: string): string | undefined;
  record(thread: string, model: string): void;
} {
  const made = new Map<string, string>();
  return {
    madeOn: (thread) => made.get(thread),
    record(thread, model) {
      // Set again at the end: a map lists its keys oldest first.
      made.delete(thread);
      made.set(thread, model);
      const [oldest] = made.keys();
      if (made.size > max && oldest !== undefined) made.delete(oldest);
    },
  };
}
