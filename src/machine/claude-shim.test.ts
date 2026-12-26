/**
 * npm's `claude.cmd` on Windows (`claude.ts`): the kit runs the program the shim names, because
 * `cmd.exe` cannot carry an argument with a quote, and `claude mcp add-json` takes JSON. The
 * shim is written as npm's own `cmd-shim` writes it for a binary.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { systemPath, writeFakeProgram } from "../testing/fake-program";
import { tempDir } from "../testing/temp";
import { claudeArgv, hostedClaudeArgv, spawnable } from "./claude";
import { realMachine } from "./machine";

const PACKAGE_BIN = ["node_modules", "@anthropic-ai", "claude-code", "bin"];

/** An npm global folder: the shim, and the program it runs, which prints each argument. */
function npmInstall() {
  const dir = tempDir("npm global");
  const program = join(dir, ...PACKAGE_BIN, "claude.exe");
  writeFakeProgram(join(dir, ...PACKAGE_BIN), "claude.exe", 'printf "%s\\n" "$@"');
  const shim = join(dir, "claude.cmd");
  writeFileSync(
    shim,
    [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      `"%dp0%\\${[...PACKAGE_BIN, "claude.exe"].join("\\")}"   %*`,
      "",
    ].join("\r\n"),
  );
  return { dir, program, shim };
}

/** What `claude mcp add-json` is handed: quotes, a percent sign, an ampersand. */
const JSON_ARGUMENT = JSON.stringify({
  command: "C:\\a b\\x.cmd",
  env: { KEY: ["$", "{KEY} & 100%"].join("") },
});

describe("npm's claude.cmd", () => {
  test("runs the program it names, with every argument as it is", () => {
    const { program, shim } = npmInstall();
    expect(claudeArgv(shim, ["mcp", JSON_ARGUMENT], "win32")).toEqual({
      argv: [program, "mcp", JSON_ARGUMENT],
      verbatim: false,
    });
    expect(hostedClaudeArgv(shim, ["--resume", "x y"])).toEqual({
      argv: [program, "--resume", "x y"],
    });
  });

  test("a runner's bare `claude` is that program too; every other command stays", () => {
    const { program, shim } = npmInstall();
    const which = (command: string) => (command === "claude" ? shim : null);
    expect(spawnable(["claude", "--version"], which, "win32")).toEqual({
      cmd: [program, "--version"],
      windowsVerbatimArguments: false,
    });
    expect(spawnable([shim, "plugin"], which, "win32").cmd).toEqual([program, "plugin"]);
    for (const argv of [["git", "status"], ["C:\\bin\\other.cmd"]]) {
      expect(spawnable(argv, which, "win32")).toEqual({
        cmd: argv,
        windowsVerbatimArguments: false,
      });
    }
    expect(spawnable(["claude", "x"], which, "linux").cmd).toEqual(["claude", "x"]);
  });

  test("a batch file that is no shim goes through cmd, which refuses what it cannot carry", () => {
    const dir = tempDir("claude-batch");
    const batch = join(dir, "claude.cmd");
    writeFileSync(batch, "@echo off\r\necho hi %*\r\n");
    expect(spawnable([batch, "agents"], () => null, "win32").cmd[0]).toBe("cmd");
    expect(() => spawnable([batch, '{"a":1}'], () => null, "win32")).toThrow(
      "cmd.exe cannot carry",
    );
  });

  // Only Windows runs a `.cmd`; this is the machine every `setup` command goes through.
  test.skipIf(process.platform !== "win32")(
    "the machine's runner hands it JSON whole",
    () => {
      const { dir } = npmInstall();
      const PATH = [dir, ...systemPath()].join(";");
      const machine = realMachine({ ...process.env, PATH, Path: PATH }, null);
      const result = machine.run(["claude", "mcp", "add-json", JSON_ARGUMENT]);
      expect(result).toEqual({
        exitCode: 0,
        output: `mcp\nadd-json\n${JSON_ARGUMENT}\n`,
      });
    },
    60_000,
  );
});

describe("every start of claude goes through claude.ts", () => {
  const SRC = join(import.meta.dir, "..");
  /** `Bun.spawn(["claude", …`, `spawnSync("claude", …` or `{ cmd: ["claude", …`. */
  const DIRECT = /spawn(?:Sync)?\(\s*(?:\{\s*cmd:\s*)?\[?\s*["'`]claude["'`]/;

  test("no file spawns the bare name", () => {
    expect(DIRECT.test('Bun.spawnSync(["claude", "--version"], {')).toBe(true);
    expect(DIRECT.test('Bun.spawn({\n  cmd: ["claude", "agents"],')).toBe(true);
    const direct = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .filter((file) => DIRECT.test(readFileSync(join(SRC, file), "utf8")));
    expect(direct).toEqual([]);
  });
});
