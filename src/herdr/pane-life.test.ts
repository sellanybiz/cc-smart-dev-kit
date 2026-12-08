import { expect, test } from "bun:test";
import { COMMAND } from "../build-info/names";
import { TerminalSchema } from "./hc";
import { paneLife, paneNotRunning } from "./pane-life";

function terminal(over: Record<string, unknown>) {
  return TerminalSchema.parse({ address: "t2", state: "live", labels: {}, ...over });
}

test("paneLife reads one state from what hc says of a terminal", () => {
  const claude = { status: { app: "claude-code", state: "idle" } };
  const shell = { pid: 77, foreground: { name: "bash", argv: ["bash"] } };
  expect(paneLife(null)).toBe("gone");
  expect(paneLife(terminal({ state: "finished", keep: true }))).toBe("gone");
  expect(paneLife(terminal({ ...claude, pid: 5 }))).toBe("claude");
  expect(paneLife(terminal({ ...claude, keep: true, pid: 5 }))).toBe("claude");
  // Kept and live with no process: Herdr is relaunching it.
  expect(paneLife(terminal({ keep: true, pid: null }))).toBe("coming-back");
  expect(paneLife(terminal({ keep: true }))).toBe("coming-back");
  // Kept, with a process that is not Claude: Herdr brought the pane back without it.
  expect(paneLife(terminal({ keep: true, ...shell }))).toBe("shell");
  // Not kept, not Claude: a launch on its way to Claude, or a program of the person's. Never a shell to resume.
  expect(paneLife(terminal({ ...shell }))).toBe("claude");
  expect(paneLife(terminal({ keep: false, ...shell }))).toBe("claude");
  // hc's `keep` is read tolerantly: an unexpected value is no `keep`, and never an invalid terminal.
  expect(paneLife(terminal({ keep: "yes", ...shell }))).toBe("claude");
});

test("a pane that is coming back or a shell says so, with a fix that never closes it", () => {
  expect(paneNotRunning("claude", "t2")).toBeNull();
  expect(paneNotRunning("gone", "t2")).toBeNull();
  const back = paneNotRunning("coming-back", "t2");
  expect(back?.why).toBe("t2 is coming back after a restart.");
  expect(back?.fix).toContain("Herdr is bringing it back; wait");
  const shell = paneNotRunning("shell", "t2");
  expect(shell?.why).toBe("t2 is a shell: Claude is not running in it.");
  expect(shell?.fix).toBe(`bring its conversation back: ${COMMAND} herdr resume t2`);
  for (const words of [back, shell]) expect(JSON.stringify(words)).not.toContain("herdr stop");
});
