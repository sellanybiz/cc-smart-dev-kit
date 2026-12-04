import { describe, expect, test } from "bun:test";
import { world } from "../testing/fake-machine";
import { runCompanionSteps } from "./companions";

describe("runCompanionSteps", () => {
  test("a step that fails does not stop the next one: Claude Code's last line for it, ok false", () => {
    const { machine, calls } = world({
      bins: {
        claude: [
          'if [ "$2" = marketplace ]; then',
          "  echo 'cloning example-org/example-plugins' >&2",
          "  echo 'clone failed: no network' >&2",
          "  exit 3",
          "fi",
          "exit 0",
        ].join("\n"),
      },
    });
    const result = runCompanionSteps(
      [
        {
          argv: ["claude", "plugin", "marketplace", "add", "example-org/example-plugins"],
          line: "+ marketplace example-plugins",
        },
        {
          argv: ["claude", "plugin", "install", "example@example-plugins"],
          line: "+ plugin example",
        },
      ],
      machine,
    );
    expect(result).toEqual({
      lines: [
        "! claude plugin marketplace add example-org/example-plugins failed (exit 3): clone failed: no network",
        "+ plugin example",
      ],
      ok: false,
    });
    expect(calls().split("\n")).toEqual([
      "claude plugin marketplace add example-org/example-plugins",
      "claude plugin install example@example-plugins",
      "",
    ]);
  });

  test("steps that all work: their own lines, ok true", () => {
    const { machine } = world();
    const result = runCompanionSteps(
      [
        {
          argv: ["claude", "plugin", "install", "example@example-plugins"],
          line: "+ plugin example",
        },
      ],
      machine,
    );
    expect(result).toEqual({ lines: ["+ plugin example"], ok: true });
  });
});
