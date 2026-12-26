/**
 * Which kind of path a request is on, under the model API Claude Code talks to. The router
 * asks it everywhere it used to compare two path strings: Claude Code 2.1.352 and later sends
 * some requests to paths under `/v1/messages/` (`threads/{id}/messages`,
 * `evaluate_safeguards`), and one of them must never pass a slot by because of its path.
 *
 * Whole path parts only, the query ignored: `/v1/messagesx` is not `/v1/messages`, and a
 * trailing slash makes another path. The batches API is not a message path here: it goes on
 * as every other path does.
 *
 * Pure, for the router bundle.
 */

export type MessagePathKind =
  /** `/v1/messages`: a model call. */
  | "messages"
  /** `/v1/messages/count_tokens`: it counts, no model answers. */
  | "count-tokens"
  /** `/v1/messages/threads/{id}/messages`: a turn of a message thread, a model call too. */
  | "thread-messages"
  /** `/v1/messages/evaluate_safeguards`: Anthropic's own safety check. */
  | "safeguards"
  /** Any other path under `/v1/messages/`: one this router does not know yet. */
  | "other-messages"
  /** Everything else, `/v1/messages/batches` included. */
  | "other";

export function messagePathKind(path: string): MessagePathKind {
  const [pathname = ""] = path.split("?", 1);
  const [root, version, resource, ...rest] = pathname.split("/");
  if (root !== "" || version !== "v1" || resource !== "messages") return "other";
  const [first, second, third] = rest;
  if (rest.length === 0) return "messages";
  if (first === "batches") return "other";
  if (rest.length === 1 && first === "count_tokens") return "count-tokens";
  if (rest.length === 1 && first === "evaluate_safeguards") return "safeguards";
  if (rest.length === 3 && first === "threads" && second !== "" && third === "messages") {
    return "thread-messages";
  }
  return "other-messages";
}

/**
 * A path under `/v1/messages/` with each id as `{id}`: every id (`thread_01…`, `msg_01…`)
 * holds a digit and no endpoint's name does.
 */
export function pathWithoutIds(path: string): string {
  return path
    .split("/")
    .map((part, at) => (at > 2 && /\d/.test(part) ? "{id}" : part))
    .join("/");
}

/** Is this a path a model answers: `/v1/messages`, or a turn of a message thread? */
export function isModelCall(path: string): boolean {
  const kind = messagePathKind(path);
  return kind === "messages" || kind === "thread-messages";
}
