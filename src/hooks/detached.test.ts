/**
 * Starting a program that must outlive the process that starts it (`detached.ts`): the argv
 * each system gets — Linux and macOS unchanged, Windows behind the `cmd /c start` trampoline
 * (oven-sh/bun#31603) with every argument quoted for cmd.exe — that the program really
 * starts, and that a program which will not start is one line, never a throw.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import { cmdArgument, detachedArgv, startDetached, windowsRun, windowsStart } from "./detached";

/** True on native Windows, where the POSIX modes and `sh` scripts are not what the tests assume. */
const NO_POSIX_MODES = process.platform === "win32";

/** Waits for `check` to say yes, up to `timeoutMs`; false when it never does. */
async function until(check: () => boolean, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) await Bun.sleep(20);
  return check();
}

describe("detachedArgv", () => {
  test("Linux and macOS keep the argv unchanged", () => {
    const argv = ["/home/u/.bun/bin/bun", "/p/dist/update-check.js", "--background"];
    expect(detachedArgv("linux", argv)).toEqual(argv);
    expect(detachedArgv("darwin", argv)).toEqual(argv);
  });

  test("Windows: cmd, the switches, and one command line with every argument quoted", () => {
    const argv = [
      "C:\\Users\\u\\.bun\\bin\\bun.exe",
      "--no-env-file",
      "C:\\p\\dist\\update-check.js",
      "--background",
    ];
    expect(detachedArgv("win32", argv)).toEqual([
      "cmd",
      "/d",
      "/s",
      "/v:off",
      "/c",
      String.raw`"start "" /b "C:\Users\u\.bun\bin\bun.exe" "--no-env-file" "C:\p\dist\update-check.js" "--background""`,
    ]);
  });

  test("the line cmd.exe reads once the spawner joins it: one quoted word per argument", () => {
    // A path with a space, a folder with a `&`, a `^`, a `!` and parentheses: cmd.exe reads
    // none of them as its own, because each argument is one quoted word. `/s` strips exactly
    // the outer pair, and what is left is `start "" /b …`.
    const argv = ["C:\\Program Files\\Bun & Co\\bun.exe", "--flag=(x)", "C:\\a^b\\!run"];
    expect(detachedArgv("win32", argv).join(" ")).toBe(
      String.raw`cmd /d /s /v:off /c "start "" /b "C:\Program Files\Bun & Co\bun.exe" "--flag=(x)" "C:\a^b\!run""`,
    );
  });

  test("a run of backslashes at the end of an argument is doubled", () => {
    // The program's own reader (the C runtime) takes `\"` as a quote: without the doubling,
    // a path ending in `\` would lose the quote that closes it.
    expect(cmdArgument("C:\\dir\\")).toEqual({ ok: true, text: String.raw`"C:\dir\\"` });
    expect(cmdArgument("plain")).toEqual({ ok: true, text: '"plain"' });
    expect(cmdArgument("")).toEqual({ ok: true, text: '""' });
  });

  test("an argument cmd.exe has no way to carry: no argv at all, and the reason", () => {
    const cases: Array<[string, string]> = [
      ["C:\\a%b\\bun.exe", "a % is read as a variable name, inside double quotes too"],
      ['C:\\a"b', 'a " would end the quoted argument'],
      ["C:\\a\nb\\x.exe", "a line break ends the command line"],
    ];
    for (const [argument, reason] of cases) {
      expect(cmdArgument(argument)).toEqual({ ok: false, reason });
      expect(windowsStart([argument])).toEqual({ argument, ok: false, reason });
      expect(detachedArgv("win32", [argument])).toEqual([]);
    }
    expect(windowsStart([])).toEqual({
      argument: "",
      ok: false,
      reason: "there is no program to start",
    });
  });

  test("windowsRun: the same quoting, with no start trampoline: cmd waits for the .cmd", () => {
    const argv = ["C:\\Program Files\\nodejs\\claude.cmd", "--bg", "-w", "task-K-x", "do it; now"];
    expect(windowsRun(argv)).toEqual({
      argv: [
        "cmd",
        "/d",
        "/s",
        "/v:off",
        "/c",
        String.raw`""C:\Program Files\nodejs\claude.cmd" "--bg" "-w" "task-K-x" "do it; now""`,
      ],
      ok: true,
    });
    expect(windowsRun(["C:\\a%b\\claude.cmd"])).toEqual({
      argument: "C:\\a%b\\claude.cmd",
      ok: false,
      reason: "a % is read as a variable name, inside double quotes too",
    });
  });
});

describe("startDetached", () => {
  test.skipIf(NO_POSIX_MODES)(
    "Linux: the program runs, and starting it reports nothing",
    async () => {
      const dir = tempDir("detached");
      const marker = join(dir, "ran");
      const errors: string[] = [];
      startDetached(
        "linux",
        [process.execPath, "-e", `await Bun.write(${JSON.stringify(marker)}, "ran")`],
        { onError: (message) => errors.push(message) },
      );
      expect(await until(() => existsSync(marker))).toBe(true);
      expect(readFileSync(marker, "utf8")).toBe("ran");
      expect(errors).toEqual([]);
    },
  );

  test.skipIf(!NO_POSIX_MODES)(
    "Windows: the trampoline starts a program that outlives this call",
    async () => {
      // The real path the notifier, the usage alert and the background clean take: `cmd /c
      // start "" /b`, which breaks the child out of Bun's kill-on-close job object. On Linux
      // this case is the `Linux:` one above; here it runs on the platform it exists for.
      const dir = tempDir("detached-windows");
      const script = join(dir, "marker.js");
      const marker = join(dir, "ran");
      writeFileSync(script, `await Bun.write(${JSON.stringify(marker)}, "ran");\n`);
      const errors: string[] = [];
      startDetached("win32", [process.execPath, script], {
        onError: (message) => errors.push(message),
      });
      expect(await until(() => existsSync(marker), 10_000)).toBe(true);
      expect(readFileSync(marker, "utf8")).toBe("ran");
      expect(errors).toEqual([]);
    },
  );

  test.skipIf(NO_POSIX_MODES)(
    "Linux: a program that is not there is one line, never a throw",
    async () => {
      const errors: string[] = [];
      startDetached("linux", ["/no/such/program/here"], {
        onError: (message) => errors.push(message),
      });
      expect(await until(() => errors.length > 0)).toBe(true);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("/no/such/program/here");
    },
  );

  test.skipIf(NO_POSIX_MODES)(
    "Windows: a program that will not start is one line, never a throw",
    () => {
      const errors: string[] = [];
      // `cmd` is not here (this test runs where the POSIX modes do), so the trampoline cannot
      // start: one line through `onError`. On Windows the `Windows:` case above proves the
      // start itself.
      startDetached("win32", ["definitely-not-a-program"], {
        onError: (message) => errors.push(message),
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("cmd");
    },
  );

  // The spawner is a fake: a `start` with no `/b` would open a window.
  test("Windows, a window of its own: start without /b, the outer cmd hidden", () => {
    const calls: unknown[][] = [];
    const spawn = spyOn(Bun, "spawnSync").mockImplementation(((...args: unknown[]) => {
      calls.push(args);
      return { exitCode: 0 };
    }) as never);
    const errors: string[] = [];
    const argv = ["C:\\Windows\\System32\\conhost.exe", "C:\\claude.exe", "--resume", "x"];
    try {
      startDetached("win32", argv, {
        cwd: "C:\\a b",
        env: {},
        ownWindow: true,
        onError: (message) => errors.push(message),
      });
    } finally {
      spawn.mockRestore();
    }
    expect(errors).toEqual([]);
    expect(calls).toEqual([
      [
        [
          "cmd",
          "/d",
          "/s",
          "/v:off",
          "/c",
          '"start "" "C:\\Windows\\System32\\conhost.exe" "C:\\claude.exe" "--resume" "x""',
        ],
        {
          cwd: "C:\\a b",
          env: {},
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          windowsHide: true,
          windowsVerbatimArguments: true,
        },
      ],
    ]);
  });

  test("Windows: an argument cmd.exe cannot carry is one line, and nothing runs", () => {
    const errors: string[] = [];
    startDetached("win32", ["C:\\Users\\100%\\bun.exe", "--background"], {
      onError: (message) => errors.push(message),
    });
    expect(errors).toEqual([
      // The refusal, not a spawn that failed: `cmd` is not started at all.
      'cannot run "C:\\Users\\100%\\bun.exe" through cmd.exe: a % is read as a variable name, inside double quotes too; nothing was started',
    ]);
  });

  test("Windows: the refusal stays one line when the argument holds a line break", () => {
    const errors: string[] = [];
    startDetached("win32", ["C:\\a\nb\\x.exe"], {
      onError: (message) => errors.push(message),
    });
    expect(errors).toEqual([
      'cannot run "C:\\a b\\x.exe" through cmd.exe: a line break ends the command line; nothing was started',
    ]);
  });
});
