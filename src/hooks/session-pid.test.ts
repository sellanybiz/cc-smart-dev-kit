import { expect, test } from "bun:test";
import { sessionPid } from "./session-pid";

test("CLAUDE_PID names the session's process, whatever the parent is", () => {
  expect(sessionPid({ CLAUDE_PID: "4242" }, 7)).toBe(4242);
});

test("without CLAUDE_PID the parent is the session's process", () => {
  expect(sessionPid({}, 7)).toBe(7);
});

test.each(["", "abc", "1", "0", "-5", "12.5"])("%p is no session process", (value) => {
  expect(sessionPid({ CLAUDE_PID: value }, 7)).toBeNull();
});

test("a parent of 1 or less is no session process", () => {
  expect(sessionPid({}, 1)).toBeNull();
  expect(sessionPid({}, 0)).toBeNull();
});
