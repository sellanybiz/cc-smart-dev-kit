/**
 * The kit's git hooks folder (`hook-folder.ts`): the script against real git, the folder's
 * write, its state and its refresh. Real git in temp repos, a fake launcher that records its
 * calls, a temp home. Every expected value is written by hand. On Windows the same tests run
 * through Git for Windows; the ones about the execute bit are skipped there (it has none).
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { findGitBash } from "../cli/git-bash";
import { cliPaths } from "../cli/paths";
import { LAUNCHER_NAME } from "../setup/launcher";
import { shellQuote } from "../shell/quote";
import { writeFakeProgram } from "../testing/fake-program";
import {
  type GitHookWorld,
  gitHookWorld,
  runIn,
  stageFile,
  writeFileIn,
} from "../testing/git-hook-world";
import { cleanGitEnv, git, tempDir } from "../testing/temp";
import { HOOK_NAMES } from "./git-hooks";
import {
  gitHooksState,
  HOOK_FILE_MODE,
  hookLauncher,
  hookScript,
  installGitHooksFolder,
  refreshGitHooksFolder,
} from "./hook-folder";

const WINDOWS = process.platform === "win32";

// A script run there starts Git Bash and git several times, and each start is slow.
if (WINDOWS) setDefaultTimeout(30_000);

/** A path as `sh` and git write it: with `/`. */
const forward = (path: string) => path.split(sep).join("/");

/** How a test starts a script of the kit's folder by hand: Windows starts none by itself. */
function scriptArgv(script: string, ...args: string[]): string[] {
  if (!WINDOWS) return [script, ...args];
  const bash = findGitBash(process.env, { exists: existsSync, which: Bun.which }).path;
  return [bash ?? "sh", forward(script), ...args];
}

/** A hook that writes `marker` into `<repo>/<file>` (and exits `code`). */
function markerHook(file: string, code = 0): string {
  return `#!/bin/sh\necho ran >> "${forward(file)}"\nexit ${code}\n`;
}

/** A world with the kit's folder installed and a launcher that answers `answer`. */
function installed(answer: string | null, exit = 0): GitHookWorld {
  const world = gitHookWorld();
  world.install();
  world.fakeLauncher({ answer, exit });
  return world;
}

describe("the folder", () => {
  test("holds one script per hook name, all the same text, all executable", () => {
    const world = gitHookWorld();
    expect(installGitHooksFolder(world.paths)).toEqual({
      files: HOOK_NAMES.length,
      outcome: "created",
    });
    const folder = world.paths.gitHooksFolder;
    expect(folder).toBe(join(world.home, ".local", "share", "cc-smart-dev-kit", "git-hooks"));
    const text = hookScript(join(world.home, ".local", "bin", "cc-smart-dev-kit"));
    for (const name of HOOK_NAMES) {
      expect(readFileSync(join(folder, name), "utf8")).toBe(text);
      if (!WINDOWS) expect(statSync(join(folder, name)).mode & 0o777).toBe(0o755);
    }
    // Only the hook names and the kit's own mark: never `push-to-checkout` or `proc-receive`.
    expect(readdirSync(folder).sort()).toEqual([...HOOK_NAMES, ".cc-smart-dev-kit-owned"].sort());
    expect(installGitHooksFolder(world.paths)).toEqual({
      files: HOOK_NAMES.length,
      outcome: "unchanged",
    });
  });

  test("a dry run writes nothing", () => {
    const world = gitHookWorld();
    expect(installGitHooksFolder(world.paths, { dryRun: true })).toEqual({
      files: HOOK_NAMES.length,
      outcome: "created",
    });
    expect(existsSync(world.paths.gitHooksFolder)).toBe(false);
    expect(existsSync(world.paths.stateDir)).toBe(false);
  });

  test.skipIf(WINDOWS)("a folder whose scripts lost their execute bit is rewritten", () => {
    const world = gitHookWorld();
    installGitHooksFolder(world.paths);
    chmodSync(join(world.paths.gitHooksFolder, "pre-commit"), 0o644);
    expect(installGitHooksFolder(world.paths).outcome).toBe("updated");
    expect(statSync(join(world.paths.gitHooksFolder, "pre-commit")).mode & 0o777).toBe(
      HOOK_FILE_MODE,
    );
  });

  test("a rewrite keeps the folder where it is, fixes a stale script, and drops a file that does not belong", () => {
    const world = gitHookWorld();
    installGitHooksFolder(world.paths);
    const folder = world.paths.gitHooksFolder;
    const before = statSync(folder).ino;
    writeFileIn(join(folder, "pre-commit"), "#!/bin/sh\n# an older version\n", 0o755);
    writeFileIn(join(folder, "push-to-checkout"), "#!/bin/sh\n", 0o755);
    rmSync(join(folder, "commit-msg"));
    expect(installGitHooksFolder(world.paths)).toEqual({
      files: HOOK_NAMES.length,
      outcome: "updated",
    });
    // The same folder (never renamed away), complete, with nothing left over.
    expect(statSync(folder).ino).toBe(before);
    expect(readdirSync(folder).sort()).toEqual([...HOOK_NAMES, ".cc-smart-dev-kit-owned"].sort());
    expect(gitHooksState(world.paths)).toEqual({ kind: "ok" });
  });

  test("while it is rewritten over and over, no script is ever missing", async () => {
    const world = gitHookWorld();
    installGitHooksFolder(world.paths);
    const folder = world.paths.gitHooksFolder;
    // Another process looks at every name in a loop while this one rewrites the folder.
    const watcherFile = join(tempDir("git-hooks-watcher"), "watch.ts");
    const stopFile = join(tempDir("git-hooks-stop"), "stop");
    writeFileSync(
      watcherFile,
      `import { existsSync } from "node:fs";
import { join } from "node:path";
const [folder, stop, ...names] = process.argv.slice(2);
let looks = 0;
const missing = new Set();
while (!existsSync(stop)) {
  for (const name of names) if (!existsSync(join(folder, name))) missing.add(name);
  looks++;
}
console.log(JSON.stringify({ looks, missing: [...missing] }));
`,
    );
    const watcher = Bun.spawn([process.execPath, watcherFile, folder, stopFile, ...HOOK_NAMES], {
      stdout: "pipe",
      env: cleanGitEnv(),
    });
    // A wrong mode makes each pass rewrite every script.
    for (let round = 0; round < 40; round++) {
      for (const name of HOOK_NAMES) chmodSync(join(folder, name), round % 2 === 0 ? 0o644 : 0o700);
      installGitHooksFolder(world.paths);
    }
    writeFileSync(stopFile, "");
    const seen = JSON.parse(await new Response(watcher.stdout).text()) as {
      looks: number;
      missing: string[];
    };
    expect(seen.looks).toBeGreaterThan(0);
    expect(seen.missing).toEqual([]);
  });

  test("a dry run, and a real run, need no temporary folder: an unusable TMPDIR changes nothing", () => {
    const world = gitHookWorld();
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = join(world.home, "no-such-folder");
    try {
      expect(installGitHooksFolder(world.paths, { dryRun: true })).toEqual({
        files: HOOK_NAMES.length,
        outcome: "created",
      });
      expect(existsSync(world.paths.gitHooksFolder)).toBe(false);
      expect(existsSync(join(world.home, "no-such-folder"))).toBe(false);
      expect(installGitHooksFolder(world.paths).outcome).toBe("created");
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  });

  test("the launcher's path is baked in, quoted: a home with a space and an apostrophe works", () => {
    const parent = tempDir("git-hooks-quote");
    const home = join(parent, "it's a home");
    mkdirSync(home);
    const paths = cliPaths({ HOME: home });
    installGitHooksFolder(paths);
    const text = readFileSync(join(paths.gitHooksFolder, "pre-commit"), "utf8");
    expect(text).toContain(
      `launcher='${[parent, "it'\\''s a home", ".local", "bin", "cc-smart-dev-kit"].join(sep)}'\n`,
    );
    expect(hookLauncher(paths)).toBe(join(home, ".local", "bin", "cc-smart-dev-kit"));
    // And it runs: a launcher at that path answers `queue x`, and `job run` runs the real hook.
    const world = gitHookWorld();
    const marker = join(world.repo, "marker");
    writeFileIn(join(world.repo, ".git", "hooks", "pre-commit"), markerHook(marker), 0o755);
    writeFileIn(
      hookLauncher(paths),
      '#!/bin/sh\n[ "$2" = hook ] && echo "queue x" && exit 0\nshift 6; exec "$@"\n',
      0o755,
    );
    const ran = runIn(
      world.repo,
      scriptArgv(join(paths.gitHooksFolder, "pre-commit")),
      cleanGitEnv(),
    );
    expect(ran.code).toBe(0);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
  });
});

describe("the script, run by real git", () => {
  test("a heavy hook goes through the launcher's `job run`, with the real file after --", () => {
    const world = installed("queue test:run");
    const marker = join(world.repo, "marker");
    const hook = join(world.repo, ".git", "hooks", "pre-commit");
    writeFileIn(hook, markerHook(marker), 0o755);
    stageFile(world.repo);
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"]).code).toBe(0);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    expect(world.calls()).toEqual([
      "job hook pre-commit",
      `job run --hook --kind test:run -- ${forward(hook)}`,
    ]);
  });

  test("a light hook runs direct: no `job run`", () => {
    const world = installed("direct");
    const marker = join(world.repo, "marker");
    writeFileIn(join(world.repo, ".git", "hooks", "pre-commit"), markerHook(marker), 0o755);
    stageFile(world.repo);
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"]).code).toBe(0);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    expect(world.calls()).toEqual(["job hook pre-commit"]);
  });

  test("the hook's own exit code stops the commit, as it does without the kit", () => {
    const world = installed("direct");
    const marker = join(world.repo, "marker");
    writeFileIn(join(world.repo, ".git", "hooks", "pre-commit"), markerHook(marker, 1), 0o755);
    stageFile(world.repo);
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"]).code).toBe(1);
    expect(git(world.repo, "log", "--format=%s")).toBe("first\n");
  });

  test("a launcher that fails, answers garbage or is missing never blocks: the hook runs as it is", () => {
    const hookIn = (world: GitHookWorld) => {
      const marker = join(world.repo, "marker");
      writeFileIn(join(world.repo, ".git", "hooks", "pre-commit"), markerHook(marker, 7), 0o755);
      return marker;
    };
    // `job hook` exits 1 while it prints a queue answer: the answer is not trusted.
    const failing = installed("queue test:run", 1);
    const marker = hookIn(failing);
    const ran = runIn(
      failing.repo,
      scriptArgv(join(failing.paths.gitHooksFolder, "pre-commit")),
      failing.routedEnv(),
    );
    // The real hook's own code (7) comes back.
    expect(ran.code).toBe(7);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    expect(failing.calls()).toEqual(["job hook pre-commit"]);
    // Answers that are not `direct` or `queue <kind>`: all run direct.
    for (const answer of [
      "queue",
      "queue ",
      "queue a b",
      "rm -rf /",
      "queue a\nqueue b",
      "queue $(id)",
    ]) {
      const world = installed(answer);
      hookIn(world);
      const result = runIn(
        world.repo,
        scriptArgv(join(world.paths.gitHooksFolder, "pre-commit")),
        world.routedEnv(),
      );
      expect(result.code).toBe(7);
      expect(world.calls()).toEqual(["job hook pre-commit"]);
    }
    // No launcher at all.
    const bare = gitHookWorld();
    bare.install();
    hookIn(bare);
    expect(
      runIn(bare.repo, scriptArgv(join(bare.paths.gitHooksFolder, "pre-commit")), bare.routedEnv())
        .code,
    ).toBe(7);
  });

  test("no hook: git goes on, and the launcher is never started", () => {
    const world = installed("queue test:run");
    stageFile(world.repo);
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"]).code).toBe(0);
    expect(world.calls()).toEqual([]);
  });

  test.skipIf(WINDOWS)("a hook that is not executable: git's own hint, exit 0, nothing run", () => {
    const world = installed("queue test:run");
    const marker = join(world.repo, "marker");
    const hook = join(world.repo, ".git", "hooks", "pre-commit");
    writeFileIn(hook, markerHook(marker), 0o644);
    stageFile(world.repo);
    const result = world.run(world.repo, ["commit", "-q", "-m", "two"]);
    expect(result.code).toBe(0);
    expect(result.err).toContain(
      `hint: The '${hook}' hook was ignored because it's not set as executable.`,
    );
    expect(existsSync(marker)).toBe(false);
    expect(world.calls()).toEqual([]);
  });

  test.skipIf(WINDOWS)(
    "the hint for a hook that is not executable follows git's own switches: advice.ignoredHook and GIT_ADVICE",
    () => {
      const world = installed("queue test:run");
      const hook = join(world.repo, ".git", "hooks", "pre-commit");
      writeFileIn(hook, markerHook(join(world.repo, "marker")), 0o644);
      const hint = `hint: The '${hook}' hook was ignored because it's not set as executable.`;
      const commit = (extra: string[], env?: Record<string, string>) => {
        stageFile(world.repo, `f${Math.random()}.txt`);
        return world.run(world.repo, [...extra, "commit", "-q", "-m", "x"], env);
      };
      // The same switches that silence git's own hint (probed on git 2.53, with the same hook).
      expect(commit([]).err).toContain(hint);
      expect(commit(["-c", "advice.ignoredHook=true"]).err).toContain(hint);
      for (const off of ["false", "no", "0"]) {
        const quiet = commit(["-c", `advice.ignoredHook=${off}`]);
        expect(quiet.code).toBe(0);
        expect(quiet.err).toBe("");
      }
      // GIT_ADVICE is a git boolean (probed on git 2.53): set and empty, false, no, off, 0 (any
      // case) are off; true, yes, on, 1 are on.
      for (const off of ["", "false", "no", "off", "0", "FALSE", "No"]) {
        const noAdvice = commit([], { ...world.routedEnv(), GIT_ADVICE: off });
        expect([off, noAdvice.code, noAdvice.err]).toEqual([off, 0, ""]);
      }
      for (const on of ["true", "yes", "on", "1"]) {
        expect(commit([], { ...world.routedEnv(), GIT_ADVICE: on }).err).toContain(hint);
      }
      expect(world.calls()).toEqual([]);
    },
  );

  test("a heavy hook with no #! line runs through /bin/sh in the queue, and its exit code comes back", () => {
    const world = gitHookWorld();
    world.install();
    // The fake `job run` starts its command like the real one: no `sh` fallback for it.
    world.fakeLauncher({ answer: "queue test:run", strict: true });
    const marker = join(world.repo, "marker");
    const hook = join(world.repo, ".git", "hooks", "pre-commit");
    writeFileIn(hook, `echo ran >> "${forward(marker)}"\nexit 7\n`, 0o755);
    const script = join(world.paths.gitHooksFolder, "pre-commit");
    const ran = runIn(world.repo, scriptArgv(script), world.routedEnv());
    expect(ran.code).toBe(7);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    // On Windows Git Bash hands the launcher's `/bin/sh` to Bun as that file's Windows path.
    const sh = WINDOWS ? /\/usr\/bin\/sh(\.exe)?$/ : /^\/bin\/sh$/;
    const [asked, queued = ""] = world.calls();
    expect(asked).toBe("job hook pre-commit");
    const [options, command = ""] = queued.split(" -- ");
    expect(options).toBe("job run --hook --kind test:run");
    expect(command.slice(0, -forward(hook).length - 1)).toMatch(sh);
    expect(command.slice(-forward(hook).length)).toBe(forward(hook));
    // With a #! line the file itself is the command.
    writeFileIn(hook, markerHook(marker, 5), 0o755);
    expect(runIn(world.repo, scriptArgv(script), world.routedEnv()).code).toBe(5);
    expect(world.calls().at(-1)).toBe(`job run --hook --kind test:run -- ${forward(hook)}`);
  });

  // Windows has no execute bit, and `sh` there calls a file with no `#!` line not executable:
  // git runs every hook file, so the script must not skip it.
  test.skipIf(!WINDOWS)(
    "on Windows a hook with no #! line is run, not skipped as not executable",
    () => {
      for (const answer of ["direct", "queue test:run"]) {
        const world = installed(answer);
        const marker = join(world.repo, "marker");
        const hook = join(world.repo, ".git", "hooks", "pre-commit");
        writeFileIn(hook, `echo ran >> "${forward(marker)}"\nexit 7\n`);
        const script = join(world.paths.gitHooksFolder, "pre-commit");
        const ran = runIn(world.repo, scriptArgv(script), world.routedEnv());
        expect([answer, ran.code, ran.err]).toEqual([answer, 7, ""]);
        expect(readFileSync(marker, "utf8")).toBe("ran\n");
      }
    },
  );

  // Git for Windows runs `pre-commit.exe` as the pre-commit hook, so the script must not end
  // before it: its `sh` finds the file by the name without `.exe`. `job hook` finds no text to
  // read there and answers direct.
  test.skipIf(!WINDOWS)("on Windows a pre-commit.exe hook is run too", () => {
    const bash = findGitBash(process.env, { exists: existsSync, which: Bun.which }).path ?? "";
    // Git's own `false.exe`, a program that exits 1; `bin\\bash.exe` sits beside `usr\\bin`.
    const failing = join(dirname(bash), "..", "usr", "bin", "false.exe");
    const world = installed("direct");
    copyFileSync(failing, join(world.repo, ".git", "hooks", "pre-commit.exe"));
    const script = join(world.paths.gitHooksFolder, "pre-commit");
    expect(runIn(world.repo, scriptArgv(script), world.routedEnv()).code).toBe(1);
    expect(world.calls()).toEqual(["job hook pre-commit"]);
  });

  test("the repo's own core.hooksPath (relative) is the folder that is read, from a subfolder", () => {
    const world = installed("queue test:run");
    git(world.repo, "config", "core.hooksPath", "hooks");
    const marker = join(world.repo, "marker");
    const hook = join(world.repo, "hooks", "pre-commit");
    writeFileIn(hook, markerHook(marker), 0o755);
    stageFile(world.repo);
    const deep = join(world.repo, "sub", "deep");
    mkdirSync(deep, { recursive: true });
    expect(world.run(deep, ["commit", "-q", "-m", "two"]).code).toBe(0);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    expect(world.calls()).toEqual([
      "job hook pre-commit",
      `job run --hook --kind test:run -- ${forward(hook)}`,
    ]);
  });

  test("husky v9: the stub runs, not .husky/<name>; a stub with no .husky/<name> never starts the launcher", () => {
    const world = installed("queue tsc");
    git(world.repo, "config", "core.hooksPath", ".husky/_");
    const marker = join(world.repo, "marker");
    // What husky v9 writes for each name: a stub that runs `.husky/<name>` through `sh`.
    const stub = (name: string) =>
      `#!/usr/bin/env sh\necho "stub ${name}" >> "${forward(marker)}"\n[ -f ".husky/${name}" ] && sh -e ".husky/${name}"\nexit 0\n`;
    writeFileIn(join(world.repo, ".husky", "_", "pre-commit"), stub("pre-commit"), 0o755);
    writeFileIn(join(world.repo, ".husky", "_", "post-commit"), stub("post-commit"), 0o755);
    // The person's hook: not executable, as husky v9 leaves it.
    writeFileIn(join(world.repo, ".husky", "pre-commit"), 'echo "body" >> "marker"\n', 0o644);
    stageFile(world.repo);
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"]).code).toBe(0);
    expect(readFileSync(marker, "utf8")).toBe("stub pre-commit\nbody\n");
    // The queue ran the STUB (the file in the real hooks folder), never `.husky/pre-commit`.
    expect(world.calls()).toEqual([
      "job hook pre-commit",
      `job run --hook --kind tsc -- ${forward(join(world.repo, ".husky", "_", "pre-commit"))}`,
    ]);
    // post-commit has a stub and no `.husky/post-commit`: no launcher call, no stub run.
    expect(world.calls().some((call) => call.includes("post-commit"))).toBe(false);
    expect(readFileSync(marker, "utf8")).not.toContain("stub post-commit");
  });

  test("husky v9 with HUSKY=0: the stub runs direct, and the launcher is never asked", () => {
    const world = installed("queue tsc");
    git(world.repo, "config", "core.hooksPath", ".husky/_");
    const marker = join(world.repo, "marker");
    writeFileIn(
      join(world.repo, ".husky", "_", "pre-commit"),
      `#!/usr/bin/env sh\n[ "$HUSKY" = 0 ] && exit 0\necho "stub" >> "${forward(marker)}"\n`,
      0o755,
    );
    writeFileIn(join(world.repo, ".husky", "pre-commit"), "bun run typecheck\n", 0o644);
    stageFile(world.repo);
    const off = world.run(world.repo, ["commit", "-q", "-m", "two"], {
      ...world.routedEnv(),
      HUSKY: "0",
    });
    expect(off.code).toBe(0);
    expect(world.calls()).toEqual([]);
    expect(existsSync(marker)).toBe(false);
  });

  test("pre-push: the refs on stdin reach the real hook, queued or direct, through a real push", () => {
    for (const answer of ["queue test:run", "direct"]) {
      const world = installed(answer);
      const remote = tempDir("git-hooks-remote");
      git(remote, "init", "-q", "--bare");
      git(world.repo, "remote", "add", "origin", remote);
      const seen = join(world.repo, "stdin.txt");
      writeFileIn(
        join(world.repo, ".git", "hooks", "pre-push"),
        `#!/bin/sh\ncat > "${forward(seen)}"\necho "$1 $2" > "${forward(seen)}.args"\n`,
        0o755,
      );
      const branch = git(world.repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
      const head = git(world.repo, "rev-parse", "HEAD").trim();
      const pushed = world.run(world.repo, ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
      expect(pushed.code).toBe(0);
      expect(readFileSync(seen, "utf8")).toBe(
        `HEAD ${head} refs/heads/${branch} ${"0".repeat(head.length)}\n`,
      );
      expect(readFileSync(`${seen}.args`, "utf8")).toBe(`origin ${remote}\n`);
    }
  });

  test("stdin passes through a direct hook run by hand", () => {
    const world = installed("direct");
    const seen = join(world.repo, "stdin.txt");
    writeFileIn(
      join(world.repo, ".git", "hooks", "pre-push"),
      `#!/bin/sh\ncat > "${forward(seen)}"\n`,
      0o755,
    );
    const result = runIn(
      world.repo,
      scriptArgv(join(world.paths.gitHooksFolder, "pre-push"), "origin", "url"),
      world.routedEnv(),
      "a b c d\n",
    );
    expect(result.code).toBe(0);
    expect(readFileSync(seen, "utf8")).toBe("a b c d\n");
  });

  test("git without the pair never meets the folder: the repo's own hook runs alone", () => {
    const world = installed("queue test:run");
    const marker = join(world.repo, "marker");
    writeFileIn(join(world.repo, ".git", "hooks", "pre-commit"), markerHook(marker), 0o755);
    stageFile(world.repo);
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"], cleanGitEnv()).code).toBe(0);
    expect(world.calls()).toEqual([]);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
  });
});

describe("the script takes its own pair out of the environment", () => {
  /** A hook that writes what git config and the GIT_CONFIG_* variables look like from inside it. */
  function seeingHook(world: GitHookWorld): { file: string; seen: string } {
    const seen = join(world.repo, "seen");
    const file = join(world.repo, ".git", "hooks", "pre-commit");
    writeFileIn(
      file,
      `#!/bin/sh
{
  git config core.hooksPath
  git config safe.directory
  echo "count=\${GIT_CONFIG_COUNT-unset}"
  echo "key0=\${GIT_CONFIG_KEY_0-unset}"
  echo "key1=\${GIT_CONFIG_KEY_1-unset}"
} > "${forward(seen)}"
`,
      0o755,
    );
    return { file, seen };
  }

  /** The kit's pair, as a routed command sets it, after `before` pairs of the person's own. */
  function pairsEnv(world: GitHookWorld, before: [string, string][]): Record<string, string> {
    const env: Record<string, string> = { ...cleanGitEnv() };
    const all = [...before, ["core.hooksPath", world.paths.gitHooksFolder]];
    env.GIT_CONFIG_COUNT = String(all.length);
    all.forEach(([key, value], index) => {
      env[`GIT_CONFIG_KEY_${index}`] = key ?? "";
      env[`GIT_CONFIG_VALUE_${index}`] = value ?? "";
    });
    return env;
  }

  for (const [branch, answer] of [
    ["direct", "direct"],
    ["queue", "queue test:run"],
  ] as const) {
    test(`the ${branch} branch: the hook sees the person's own setup, no pair and no count`, () => {
      const world = installed(answer);
      const { seen } = seeingHook(world);
      stageFile(world.repo);
      expect(world.run(world.repo, ["commit", "-q", "-m", "two"]).code).toBe(0);
      expect(readFileSync(seen, "utf8")).toBe("count=unset\nkey0=unset\nkey1=unset\n");
      expect(world.calls()).toHaveLength(answer === "direct" ? 1 : 2);
    });

    test(`the ${branch} branch: a pair of the person's below the kit's survives, the count goes down by one`, () => {
      const world = installed(answer);
      const { seen } = seeingHook(world);
      stageFile(world.repo);
      const env = pairsEnv(world, [["safe.directory", "*"]]);
      expect(world.run(world.repo, ["commit", "-q", "-m", "two"], env).code).toBe(0);
      expect(readFileSync(seen, "utf8")).toBe("*\ncount=1\nkey0=safe.directory\nkey1=unset\n");
    });
  }

  // A repo git reads only because a pair of the person's trusts it (safe.directory): asked with
  // every pair thrown away, git saw no repo, so the script ended with 0 and the failing hook
  // never ran.
  test("a repo trusted only by the person's own pair still runs its hook", () => {
    const world = installed("direct");
    const marker = join(world.repo, "marker");
    writeFileIn(
      join(world.repo, ".git", "hooks", "pre-commit"),
      `#!/bin/sh\necho ran > "${forward(marker)}"\nexit 1\n`,
      0o755,
    );
    stageFile(world.repo);
    const env = pairsEnv(world, [["safe.directory", "*"]]);
    env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1";
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"], env).code).toBe(1);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
  });

  test("the key is read in any case", () => {
    const world = installed("direct");
    const { seen } = seeingHook(world);
    stageFile(world.repo);
    const env = pairsEnv(world, []);
    env.GIT_CONFIG_KEY_0 = "CORE.HOOKSPATH";
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"], env).code).toBe(0);
    expect(readFileSync(seen, "utf8")).toBe("count=unset\nkey0=unset\nkey1=unset\n");
  });

  test("a pair at the top that is not the kit's is left alone", () => {
    const world = installed("direct");
    const { seen } = seeingHook(world);
    stageFile(world.repo);
    const env = pairsEnv(world, []);
    env.GIT_CONFIG_COUNT = "2";
    env.GIT_CONFIG_KEY_1 = "user.name";
    env.GIT_CONFIG_VALUE_1 = "x";
    expect(world.run(world.repo, ["commit", "-q", "-m", "two"], env).code).toBe(0);
    expect(readFileSync(seen, "utf8")).toBe(
      `${world.paths.gitHooksFolder}\ncount=2\nkey0=core.hooksPath\nkey1=user.name\n`,
    );
  });

  test("a core.hooksPath pair at the top for another folder is left alone", () => {
    const world = installed("direct");
    // Run the script by hand: git would never bring it here with that pair, which is the point.
    const script = join(world.paths.gitHooksFolder, "pre-commit");
    const out = join(world.repo, "out");
    const real = join(world.repo, ".git", "hooks", "pre-commit");
    writeFileIn(
      real,
      `#!/bin/sh\necho "\${GIT_CONFIG_COUNT-unset} \${GIT_CONFIG_VALUE_0-unset}" > "${forward(out)}"\n`,
      0o755,
    );
    const env = {
      ...cleanGitEnv(),
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.hooksPath",
      GIT_CONFIG_VALUE_0: "/somewhere/else",
    };
    expect(runIn(world.repo, scriptArgv(script), env).code).toBe(0);
    expect(readFileSync(out, "utf8")).toBe("1 /somewhere/else\n");
  });

  test("a count that is not a plain whole number, or a pair that is missing, changes nothing", () => {
    const world = installed("direct");
    const script = join(world.paths.gitHooksFolder, "pre-commit");
    const out = join(world.repo, "out");
    writeFileIn(
      join(world.repo, ".git", "hooks", "pre-commit"),
      `#!/bin/sh\necho "\${GIT_CONFIG_COUNT-unset}" > "${forward(out)}"\n`,
      0o755,
    );
    for (const count of [
      "abc",
      "-1",
      "01",
      "0",
      "1;touch pwned",
      "$(touch pwned)",
      "99999999999",
    ]) {
      const env = { ...cleanGitEnv(), GIT_CONFIG_COUNT: count };
      expect(runIn(world.repo, scriptArgv(script), env).code).toBe(0);
      expect([count, readFileSync(out, "utf8")]).toEqual([count, `${count}\n`]);
    }
    expect(existsSync(join(world.repo, "pwned"))).toBe(false);
    // A count of 1 with no pair behind it: the script leaves it alone too.
    const env = { ...cleanGitEnv(), GIT_CONFIG_COUNT: "1" };
    expect(runIn(world.repo, scriptArgv(script), env).code).toBe(0);
    expect(readFileSync(out, "utf8")).toBe("1\n");
  });
});

describe("gitHooksState", () => {
  test("a folder without the kit's mark is not the kit's, whatever it holds", () => {
    const world = gitHookWorld();
    installGitHooksFolder(world.paths);
    rmSync(join(world.paths.gitHooksFolder, ".cc-smart-dev-kit-owned"));
    expect(gitHooksState(world.paths)).toEqual({ kind: "not-ours" });
  });

  test("missing, ok, and each problem named", () => {
    const world = gitHookWorld();
    expect(gitHooksState(world.paths)).toEqual({ kind: "missing" });
    installGitHooksFolder(world.paths);
    expect(gitHooksState(world.paths)).toEqual({ kind: "ok" });
    const folder = world.paths.gitHooksFolder;
    chmodSync(join(folder, "pre-commit"), 0o644);
    writeFileSync(join(folder, "pre-push"), "#!/bin/sh\n# an older version\n");
    chmodSync(join(folder, "pre-push"), 0o755);
    writeFileSync(join(folder, "push-to-checkout"), "#!/bin/sh\n");
    rmSync(join(folder, "commit-msg"));
    // The hook names in the list's order, then any file that should not be there.
    expect(gitHooksState(world.paths)).toEqual({
      kind: "problems",
      problems: [
        ...(WINDOWS ? [] : ["pre-commit is not executable"]),
        "commit-msg is missing",
        "pre-push is from another version",
        "push-to-checkout should not be there",
      ],
    });
  });
});

describe("refreshGitHooksFolder", () => {
  /** A world with the folder written, then one script made stale. */
  function stale(version: string): GitHookWorld {
    const world = gitHookWorld();
    installGitHooksFolder(world.paths);
    writeFileIn(join(world.paths.gitHooksFolder, "pre-commit"), "#!/bin/sh\n# older\n", 0o755);
    // Claude Code's record of the installed plugin version.
    writeFileIn(
      world.paths.installedPluginsFile,
      JSON.stringify({
        plugins: {
          "cc-smart-dev-kit@cc-smart-dev-kit": [{ scope: "user", installPath: "/x", version }],
        },
      }),
    );
    return world;
  }

  test("rewrites a stale folder setup wrote, from the installed version's session only", async () => {
    const world = stale("2.0.0");
    expect(await refreshGitHooksFolder(world.paths, "1.0.0")).toBe(false);
    expect(gitHooksState(world.paths).kind).toBe("problems");
    expect(await refreshGitHooksFolder(world.paths, "2.0.0")).toBe(true);
    expect(gitHooksState(world.paths)).toEqual({ kind: "ok" });
    expect(await refreshGitHooksFolder(world.paths, "2.0.0")).toBe(false);
  });

  test("never creates the folder, and never touches one setup did not write", async () => {
    const world = gitHookWorld();
    writeFileIn(
      world.paths.installedPluginsFile,
      JSON.stringify({
        plugins: {
          "cc-smart-dev-kit@cc-smart-dev-kit": [
            { scope: "user", installPath: "/x", version: "2.0.0" },
          ],
        },
      }),
    );
    expect(await refreshGitHooksFolder(world.paths, "2.0.0")).toBe(false);
    expect(existsSync(world.paths.gitHooksFolder)).toBe(false);
    // A folder at that path the person made: no record, so no rewrite.
    writeFileIn(join(world.paths.gitHooksFolder, "pre-commit"), "#!/bin/sh\nmine\n", 0o755);
    expect(await refreshGitHooksFolder(world.paths, "2.0.0")).toBe(false);
    expect(readFileSync(join(world.paths.gitHooksFolder, "pre-commit"), "utf8")).toBe(
      "#!/bin/sh\nmine\n",
    );
  });

  test("with no record of the installed version it does nothing", async () => {
    const world = gitHookWorld();
    installGitHooksFolder(world.paths);
    writeFileIn(join(world.paths.gitHooksFolder, "pre-commit"), "#!/bin/sh\n# older\n", 0o755);
    expect(await refreshGitHooksFolder(world.paths, "2.0.0")).toBe(false);
  });
});

// The whole path on Windows: real git, the kit's folder, the real command from the source, a
// heavy slot, Git Bash starting the hook, and a second job inside it. With one slot, a second job
// that did not see it is nested would wait for its own parent for ever.
describe.skipIf(!WINDOWS)("on this Windows machine, the queued hook", () => {
  test("holds the only slot, also for a hook with no #! line, and a job inside it runs at once", () => {
    const world = gitHookWorld();
    world.install();
    const cli = forward(join(import.meta.dir, "..", "entries", "cli.ts"));
    writeFakeProgram(
      world.paths.binDir,
      LAUNCHER_NAME,
      `exec ${shellQuote(forward(process.execPath))} --no-env-file ${shellQuote(cli)} "$@"`,
    );
    writeFileIn(
      join(world.repo, "a.test.ts"),
      'import { test } from "bun:test";\ntest("x", () => {});\n',
    );
    const seen = forward(join(world.repo, "seen"));
    // A script the hook names at run time, so `job hook` cannot read the `job run` inside it.
    const launcher = '"$HOME/.local/bin/cc-smart-dev-kit"';
    writeFileIn(
      join(world.repo, "inner.sh"),
      `${launcher} job status > '${seen}.status'
${launcher} job run --kind tsc -- true x
echo "inner=$?" > '${seen}'
`,
    );
    writeFileIn(
      join(world.repo, ".git", "hooks", "pre-commit"),
      `#!/bin/sh
bun test >/dev/null 2>&1 || exit 3
sh "$(git rev-parse --show-toplevel)/inner.sh"
exit 5
`,
      0o755,
    );
    stageFile(world.repo);
    const env = {
      ...world.routedEnv(),
      HOME: world.home,
      USERPROFILE: world.home,
      CLAUDE_CONFIG_DIR: join(world.home, ".claude"),
    };
    const commit = () => {
      const result = Bun.spawnSync(["git", "commit", "-q", "-m", "two"], {
        cwd: world.repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
        windowsHide: true,
        timeout: 60_000,
      });
      return [result.exitCode, result.stderr.toString()];
    };
    // The hook ran to its end (`exit 5`), so git refused the commit.
    expect(commit()).toEqual([1, ""]);
    expect(readFileSync(`${seen}`, "utf8")).toBe("inner=0\n");
    expect(readFileSync(`${seen}.status`, "utf8")).toContain("Heavy jobs: 1 of 1 slot in use");

    // The same hook with no `#!` line, which plain Git for Windows cannot start: the queue runs
    // it through `/bin/sh`, a path Git Bash rewrites for the native launcher.
    writeFileIn(
      join(world.repo, ".git", "hooks", "pre-commit"),
      `bun test >/dev/null 2>&1 || exit 3\n${launcher} job status > '${seen}.status'\necho ran > '${seen}'\nexit 5\n`,
    );
    expect(commit()).toEqual([1, ""]);
    expect(readFileSync(seen, "utf8")).toBe("ran\n");
    expect(readFileSync(`${seen}.status`, "utf8")).toContain("Heavy jobs: 1 of 1 slot in use");
  }, 90_000);
});
