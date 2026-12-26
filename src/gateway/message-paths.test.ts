/**
 * Which kind of path a request is on (`message-paths.ts`). Every expected value is written by
 * hand: the paths are the ones Claude Code 2.1.352 and later send (`threads`,
 * `evaluate_safeguards`) and the ones that only look like them.
 */
import { describe, expect, it } from "bun:test";
import {
  isModelCall,
  type MessagePathKind,
  messagePathKind,
  pathWithoutIds,
} from "./message-paths";

const KINDS: [string, MessagePathKind, boolean][] = [
  // path, kind, is it a model call (a model answers it)
  ["/v1/messages", "messages", true],
  ["/v1/messages?beta=true", "messages", true],
  ["/v1/messages/count_tokens", "count-tokens", false],
  ["/v1/messages/count_tokens?beta=true", "count-tokens", false],
  ["/v1/messages/threads/thread_01/messages", "thread-messages", true],
  ["/v1/messages/threads/thread_01/messages?beta=true", "thread-messages", true],
  ["/v1/messages/evaluate_safeguards", "safeguards", false],
  ["/v1/messages/evaluate_safeguards?beta=true", "safeguards", false],
  // Under /v1/messages/, but none the router knows: seen, and Anthropic's.
  ["/v1/messages/", "other-messages", false],
  ["/v1/messages/count_tokens/", "other-messages", false],
  ["/v1/messages/evaluate_safeguards/", "other-messages", false],
  ["/v1/messages/count_tokens/extra", "other-messages", false],
  ["/v1/messages/threads", "other-messages", false],
  ["/v1/messages/threads/thread_01", "other-messages", false],
  ["/v1/messages/threads//messages", "other-messages", false],
  ["/v1/messages/threads/thread_01/messages/", "other-messages", false],
  ["/v1/messages/threads/thread_01/messages/msg_01", "other-messages", false],
  ["/v1/messages/something_new", "other-messages", false],
  ["/v1/messages/batchesx", "other-messages", false],
  // The batches API keeps going its own way, as before: not a message path.
  ["/v1/messages/batches", "other", false],
  ["/v1/messages/batches/batch_01/results", "other", false],
  // Only whole parts match.
  ["/v1/messagesx", "other", false],
  ["/v1/message", "other", false],
  ["/v1/models", "other", false],
  ["/v2/messages", "other", false],
  ["/api/v1/messages", "other", false],
  ["//v1/messages", "other", false],
  ["/api/hello", "other", false],
  ["/", "other", false],
  ["", "other", false],
];

describe("messagePathKind", () => {
  it.each(KINDS)("%p is %p", (path, kind, modelCall) => {
    expect(messagePathKind(path)).toBe(kind);
    expect(isModelCall(path)).toBe(modelCall);
  });
});

describe("pathWithoutIds", () => {
  it.each([
    ["/v1/messages", "/v1/messages"],
    ["/v1/messages/evaluate_safeguards", "/v1/messages/evaluate_safeguards"],
    ["/v1/messages/threads/thread_01/messages/msg_01Ab", "/v1/messages/threads/{id}/messages/{id}"],
    ["/v1/messages/5f0c9a1e-7b2d-4c3a-9e8f-1a2b3c4d5e6f", "/v1/messages/{id}"],
  ])("%p is %p", (path, named) => {
    expect(pathWithoutIds(path)).toBe(named);
  });
});
