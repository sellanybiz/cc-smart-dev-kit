import { expect, test } from "bun:test";
import { herdrChecks } from "./doctor";
import type { HcRunner } from "./hc";

test("doctor counts children and warns about a blocked independent session", () => {
  const r: HcRunner = (args) => ({
    exitCode: 0,
    stderr: "",
    stdout:
      args[0] === "--version"
        ? "hc 0.1.20"
        : JSON.stringify(
            args[0] === "server"
              ? { core: { id: "core", name: "local" }, version: "0.1.20" }
              : args[0] === "ls"
                ? {
                    terminals: [
                      { address: "t1", state: "live" },
                      { address: "t2", state: "live" },
                    ],
                  }
                : {
                    address: args.at(-1),
                    name: "solo",
                    state: "live",
                    labels:
                      args.at(-1) === "t1"
                        ? { "kit.lead": "core/lead" }
                        : { "kit.independent": "1" },
                    status: { state: "blocked" },
                  },
          ),
  });
  expect(herdrChecks(r, {})).toEqual([
    { ok: true, text: "Herdr: hc 0.1.20 is new enough." },
    { ok: true, text: "Herdr: core core answers." },
    {
      ok: true,
      info: true,
      text: "Herdr: 1 live kit children, 1 independent sessions; 2 blocked.",
    },
    {
      ok: true,
      warn: true,
      text: "Herdr: independent session solo (t2) is blocked; nobody may be watching.",
      fix: "Open its pane: hc attach t2",
    },
  ]);
});

test("Herdr absence is information; old version warns with fix", () => {
  expect(
    herdrChecks(() => {
      throw new Error("missing");
    }),
  ).toEqual([
    {
      ok: true,
      info: true,
      text: "Herdr: hc is not installed; session orchestration is optional.",
    },
  ]);
  const old: HcRunner = () => ({ exitCode: 0, stdout: "hc 0.1.19", stderr: "" });
  expect(herdrChecks(old)).toEqual([
    {
      ok: true,
      warn: true,
      text: "Herdr: hc 0.1.19 is too old (needs 0.1.20).",
      fix: "Update Herdr and hc.",
    },
  ]);
});

function resumeRunner(version: string, terminal: Record<string, unknown>): HcRunner {
  return (args) => ({
    exitCode: 0,
    stderr: "",
    stdout:
      args[0] === "--version"
        ? `hc ${version}`
        : JSON.stringify(
            args[0] === "server"
              ? { core: { id: "core", name: "local" }, version }
              : args[0] === "ls"
                ? { terminals: [] }
                : { address: "t1", state: "live", labels: {}, ...terminal },
          ),
  });
}
const IN_PANE = { HC_TERMINAL_ID: "t1" };

test("doctor says whether this terminal comes back after a restart", () => {
  const kept = resumeRunner("0.1.23", { keep: true });
  expect(herdrChecks(kept, { ...IN_PANE, OSC7577_TOKEN: "x" })[1]).toEqual({
    ok: true,
    text: "Herdr: this terminal comes back after a restart.",
  });
  expect(herdrChecks(kept, IN_PANE)[1]).toEqual({
    ok: true,
    warn: true,
    text: "Herdr: this terminal is kept, but it has no OSC7577_TOKEN, so Claude cannot tell Herdr how to resume it.",
    fix: "Open a new Herdr pane: a pane made before hc brought the token has none.",
  });
  const old = herdrChecks(resumeRunner("0.1.22", { keep: true }), IN_PANE)[1];
  expect(old).toMatchObject({ warn: true, fix: expect.stringContaining("hc update") });
  expect(herdrChecks(resumeRunner("0.1.23", { keep: false }), IN_PANE)[1]).toMatchObject({
    warn: true,
    text: "Herdr: this terminal (t1) is not kept, so Herdr does not bring it back after a restart.",
    fix: "hc keep t1",
  });
  // Outside a Herdr terminal there is nothing to say.
  expect(herdrChecks(kept, {})).toHaveLength(3);
});

test("doctor counts a child coming back or in a shell apart from the running ones", () => {
  const r: HcRunner = (args) => ({
    exitCode: 0,
    stderr: "",
    stdout:
      args[0] === "--version"
        ? "hc 0.1.23"
        : JSON.stringify(
            args[0] === "server"
              ? { core: { id: "core", name: "local" }, version: "0.1.23" }
              : args[0] === "ls"
                ? { terminals: ["a", "b", "c"].map((address) => ({ address, state: "live" })) }
                : {
                    address: args.at(-1),
                    state: "live",
                    labels: { "kit.lead": "core/lead" },
                    keep: true,
                    ...(args.at(-1) === "a"
                      ? { pid: 4, status: { app: "claude-code", state: "idle" } }
                      : args.at(-1) === "b"
                        ? {}
                        : { pid: 5 }),
                  },
          ),
  });
  expect(herdrChecks(r, {})[2]).toEqual({
    ok: true,
    info: true,
    text: "Herdr: 1 live kit children, 0 independent sessions; 0 blocked; 1 coming back after a restart; 1 without Claude (cc-smart-dev-kit herdr resume <terminal>).",
  });
});
