/**
 * The one maker of a test's fake program. Where the system runs a `#!/bin/sh` file, the fake is
 * that file. On Windows it is the same script with a small `.exe` beside it
 * (`fake-program-launcher.ts`) that runs the script through Git Bash's `sh`. A `.cmd` beside
 * it would not do: Bun refuses to hand a batch file an argument that holds `&`, `%`, `^`,
 * `|`, `<`, `>`, a quote or a line break (git's `%H`, a `--jq` filter, a comment body), and
 * killing it leaves what it started running.
 */
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gitBash } from "../cli/git-bash";
import { shellQuote } from "../shell/quote";

/** How the launcher hands the script its arguments: quoted words for `set --`. */
export const FAKE_ARGS_VARIABLE = "KIT_FAKE_ARGS";

/** The first line of a script the launcher runs, after `#!`: it takes the arguments. */
const TAKE_ARGS = `if [ -n "\${${FAKE_ARGS_VARIABLE}+x}" ]; then eval "set -- $${FAKE_ARGS_VARIABLE}"; unset ${FAKE_ARGS_VARIABLE}; fi`;

const LAUNCHER_ENTRY = join(import.meta.dir, "fake-program-launcher.ts");

/** The files the launcher is compiled from: a change in one makes a new launcher. */
const LAUNCHER_SOURCES = [
  LAUNCHER_ENTRY,
  ...["fake-program.ts", "../shell/quote.ts", "../machine/windows-ffi.ts"].map((file) =>
    join(import.meta.dir, file),
  ),
];

const NEEDS_GIT_FOR_WINDOWS = "the tests need Git for Windows: its sh runs the fake programs";

/** This Windows' Git Bash, for a test that starts it: it throws where there is none. */
export function testGitBash(): string {
  const path = gitBash();
  if (path === null) throw new Error(NEEDS_GIT_FOR_WINDOWS);
  return path;
}

/** Git for Windows' `usr\bin`: its `sh`, and the basics a script calls (`cat`, `cp`, `sleep`). */
function gitUsrBin(): string {
  const path = testGitBash();
  for (const folder of [join(dirname(path), "..", "usr", "bin"), dirname(path)]) {
    if (existsSync(join(folder, "sh.exe"))) return folder;
  }
  throw new Error(NEEDS_GIT_FOR_WINDOWS);
}

/**
 * The folders of the system's own basics, for a test that builds a PATH of its own: the fakes
 * go first, then these. Join them with `node:path`'s `delimiter`.
 */
export function systemPath(): string[] {
  if (process.platform !== "win32") return ["/usr/bin", "/bin"];
  const git = Bun.which("git");
  return git === null ? [gitUsrBin()] : [gitUsrBin(), dirname(git)];
}

let launcher: string | null = null;

/**
 * The compiled launcher, one for every run on this machine: built on first need into the temp
 * folder, under a name made from what goes into it, and run once, because Windows scans a new
 * program before its first start and that takes seconds.
 */
function launcherExe(): string {
  if (launcher !== null) return launcher;
  const sh = join(gitUsrBin(), "sh.exe");
  const sources = LAUNCHER_SOURCES.map((file) => readFileSync(file, "utf8"));
  const key = Bun.hash([Bun.version, sh, ...sources].join("\0")).toString(16);
  const folder = join(tmpdir(), `cc-smart-dev-kit-fake-program-${key}`);
  const exe = join(folder, "launcher.exe");
  if (!existsSync(exe)) {
    mkdirSync(folder, { recursive: true });
    const built = join(folder, `build-${process.pid}.exe`);
    run(folder, [
      process.execPath,
      "build",
      "--compile",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      "--define",
      `FAKE_SH=${JSON.stringify(sh)}`,
      "--outfile",
      built,
      LAUNCHER_ENTRY,
    ]);
    try {
      renameSync(built, exe);
    } catch (error) {
      // Another test process built it first.
      if (!existsSync(exe)) throw error;
      rmSync(built, { force: true });
    }
    writeFileSync(join(folder, "launcher"), "exit 0\n");
    run(folder, [exe]);
  }
  launcher = exe;
  return exe;
}

function run(cwd: string, argv: string[]): void {
  const result = Bun.spawnSync(argv, { cwd, stdout: "pipe", stderr: "pipe", windowsHide: true });
  if (result.exitCode !== 0) {
    throw new Error(`${argv.join(" ")} failed: ${result.stderr.toString()}`);
  }
}

/**
 * Builds the launcher before the first test needs it, so no test's own time limit pays for the
 * build (the preload, `setup.ts`). Nothing to do off Windows.
 */
export function prepareFakePrograms(): void {
  if (process.platform === "win32") launcherExe();
}

/**
 * Writes the fake program `name` into `dir`: `body` is `sh` text that sees the call's arguments
 * as `$@`. A PATH that holds `dir` finds it by `name`, on every system. Returns the file that
 * runs: the script, or on Windows the `.exe` beside it (`name` may already end in `.exe`).
 */
export function writeFakeProgram(dir: string, name: string, body: string): string {
  mkdirSync(dir, { recursive: true });
  if (process.platform !== "win32") {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  }
  const stem = name.replace(/\.exe$/i, "");
  writeFileSync(join(dir, stem), `#!/bin/sh\n${TAKE_ARGS}\n${body}\n`);
  const exe = join(dir, `${stem}.exe`);
  if (!existsSync(exe)) linkSync(launcherExe(), exe);
  return exe;
}

/**
 * The program a test starts to run the `#!/bin/sh` script at `file`: the file itself, and on
 * Windows, which runs no such file, a fake program in `dir` that hands it to Git Bash's `sh`
 * with every argument as given. The script rewrites paths for the programs it starts, as in a
 * Git Bash of the person's own.
 */
export function runnableScript(dir: string, file: string): string {
  if (process.platform !== "win32") return file;
  const body = `unset MSYS_NO_PATHCONV\nexec ${shellQuote(file)} "$@"`;
  return writeFakeProgram(dir, `run-${basename(file)}`, body);
}

/**
 * `writeFakeProgram` for a fake written in JavaScript: this test's own Bun runs `js`. A
 * `#!<bun>` file would not start on Windows.
 */
export function writeFakeBunProgram(dir: string, name: string, js: string): string {
  const script = join(dir, `${name}.js`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(script, js);
  const body = `exec ${shellQuote(process.execPath)} ${shellQuote(script)} "$@"`;
  return writeFakeProgram(dir, name, body);
}
