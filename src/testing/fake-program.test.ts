/**
 * The fake program maker: a fake is found by its name on a PATH, gets its arguments as they
 * are (the ones a `.cmd` file could not take), hands them on to a real program unchanged,
 * keeps stdin, stderr and the exit code, and is gone with everything it started when killed.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { shellQuote } from "../shell/quote";
import { systemPath, writeFakeProgram } from "./fake-program";
import { cleanGitEnv, tempDir } from "./temp";
import { PROCESS_TEST_TIMEOUT_MS } from "./timeouts";

setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

/** What callers pass: git formats, `--jq` filters, comment bodies, URLs, paths. */
const ARGS = [
  "a b",
  "--format=%H %(refname)",
  "%PATH%",
  '.[] | select(.name == "x")',
  'a" & echo X & "',
  "a^b <c> !d!",
  "line one\nline two",
  "",
  "back\\",
  "it's",
  "$HOME `x`",
  "repos/o/r/rulesets?per_page=100",
  "*",
  "@file",
  "/usr/x",
  "--flag=/x",
  "C:\\a\\b",
  "é ü",
];

function run(argv: string[], env = cleanGitEnv(), stdin?: string) {
  const result = Bun.spawnSync(argv, {
    env,
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString(),
    err: result.stderr.toString(),
  };
}

describe("writeFakeProgram", () => {
  test("the script gets every argument as it is", () => {
    const file = writeFakeProgram(tempDir(), "tool", `for a do printf '[%s]' "$a"; done`);
    expect(run([file, ...ARGS]).out).toBe(ARGS.map((arg) => `[${arg}]`).join(""));
  });

  test("the script hands its arguments on to a real program as they are", () => {
    const dir = tempDir();
    const print = join(dir, "print.js");
    writeFileSync(print, "console.log(JSON.stringify(process.argv.slice(2)));\n");
    const file = writeFakeProgram(
      dir,
      "tool",
      `exec ${shellQuote(process.execPath)} ${shellQuote(print)} "$@"`,
    );
    expect(JSON.parse(run([file, ...ARGS]).out)).toEqual(ARGS);
  });

  test("stdin, stderr and the exit code are the script's own", () => {
    const file = writeFakeProgram(tempDir(), "tool", "cat; echo oops >&2; exit 3");
    expect(run([file], cleanGitEnv(), "hello\n")).toEqual({
      code: 3,
      out: "hello\n",
      err: "oops\n",
    });
  });

  test("a PATH finds it by its name, also a name that ends in .exe", () => {
    const dir = tempDir();
    writeFakeProgram(dir, "my-tool", "echo plain");
    writeFakeProgram(dir, "other.exe", "echo exe");
    const env = { ...cleanGitEnv(), PATH: [dir, ...systemPath()].join(delimiter) };
    expect(run(["my-tool"], env).out).toBe("plain\n");
    expect(run(["other.exe"], env).out).toBe("exe\n");
  });

  test("a script finds the system's basics when the PATH holds only the fakes", () => {
    const dir = tempDir();
    const file = writeFakeProgram(dir, "tool", "command -v cat >/dev/null && echo found");
    const basics = process.platform === "win32" ? [dir] : [dir, ...systemPath()];
    expect(run([file], { ...cleanGitEnv(), PATH: basics.join(delimiter) }).out).toBe("found\n");
  });

  test("writing it again replaces what it does", () => {
    const dir = tempDir();
    writeFakeProgram(dir, "tool", "echo first");
    const file = writeFakeProgram(dir, "tool", "echo second");
    expect(run([file]).out).toBe("second\n");
  });

  test("killing it ends what it started, so its output closes at once", async () => {
    const file = writeFakeProgram(tempDir(), "tool", "echo started; exec sleep 30");
    const started = Date.now();
    const child = Bun.spawn([file], {
      env: cleanGitEnv(),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 2_000,
      windowsHide: true,
    });
    // Reads to the end of the stream, which comes only when no process holds it open.
    expect(await new Response(child.stdout).text()).toBe("started\n");
    await child.exited;
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
