/** The fake machine of the setup tests: its fakes run and log on every system. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { world } from "./fake-machine";
import { PROCESS_TEST_TIMEOUT_MS } from "./timeouts";

setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

describe("world", () => {
  test("each command is its fake, found by name, and logged", () => {
    const w = world({ git: true, bins: { gpg: 'echo "gpg ran" >&2; exit 1' } });
    expect(w.machine.run(["gpg", "--dearmor"])).toEqual({ exitCode: 1, output: "gpg ran\n" });
    expect(w.machine.run(["powershell.exe", "-NoProfile", "-Command", "a; b"]).exitCode).toBe(0);
    expect(w.machine.run(["git", "--version"]).output).toStartWith("git version ");
    expect(w.machine.run(["apt-cache"]).exitCode).toBe(127);
    expect(w.calls()).toBe("gpg --dearmor\npowershell.exe -NoProfile -Command a; b\n");
  });

  test("the fake claude keeps an MCP registration in the test's own home", () => {
    const w = world({ mcp: true });
    const config = { type: "stdio", command: "a b", args: ['say "hi"'] };
    const added = w.machine.run([
      "claude",
      "mcp",
      "add-json",
      "--scope",
      "user",
      "one",
      JSON.stringify(config),
    ]);
    expect(added.exitCode).toBe(0);
    const kept = JSON.parse(readFileSync(join(w.home, ".claude", ".claude.json"), "utf8"));
    expect(kept.mcpServers).toEqual({ one: config });
    // The line itself differs by system: some `echo`s read the JSON's backslashes.
    expect(w.mcpCalls()).toHaveLength(1);
  });
});
