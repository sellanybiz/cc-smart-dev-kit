/**
 * The plugin's hooks as Claude Code runs them: `plugin/hooks/hooks.json` names each bundle in
 * shell form, through the bun shim `bin/cc-smart-dev-kit-bun.sh`, and each `src/entries/<name>.ts`
 * reads its JSON on stdin and answers on stdout. (`cc-smart-dev-kit hook notify` is the one
 * hook a person's settings wire: `src/cli/hook-commands.test.ts`.)
 */
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { buildEntry, ENTRIES_DIR } from "../../scripts/build-entry";
import { reachableFiles } from "../build-info/import-walk";
import { cliPaths } from "../cli/paths";
import { recordMcpServer } from "../mcp/records";
import { RESOLVE_GIT_TIMEOUT_MS } from "../project/resolve";
import { bunConfigArg } from "../setup/bun-config";
import { hookEnv, makeRepo, runBundle, runEntry, runHook, writeClaudeFile } from "../testing/hooks";
import { subprocessGuard } from "../testing/port-guard";
import { tempDir } from "../testing/temp";
import { optOutDetail } from "../update/background";
import { readLastCheck, updateFiles } from "../update/state";
import { GH_TIMEOUT_MS } from "../workflow/merge-check";
import { GUARD_BUDGET_MS, SHORT_GUARD_BUDGET_MS } from "./budget";
import { GUARD_GIT_TIMEOUT_MS } from "./git";
import { HOOK_LOG_ENV } from "./run";
import { GUARD_BUNDLES, HOOKS, sessionNameHook, USER_HOOKS, userAwayHook } from "./specs";
import { AWAY_ASK_TOOLS } from "./user-away";

const ROOT = join(import.meta.dir, "..", "..");

interface Handler {
  type: string;
  command: string;
  args?: string[];
  timeout?: number;
  /** Claude Code's "what happens when the hook fails": `block` or nothing (continue). */
  onFailure?: string;
}
interface Group {
  matcher?: string;
  hooks: Handler[];
}

const hooksJson = JSON.parse(readFileSync(join(ROOT, "plugin", "hooks", "hooks.json"), "utf8")) as {
  hooks: Record<string, Group[]>;
};

/** Every (event, matcher, bundle, timeout) hooks.json wires. */
const wired = Object.entries(hooksJson.hooks).flatMap(([event, groups]) =>
  groups.flatMap((group) =>
    group.hooks.map((handler) => ({ event, matcher: group.matcher ?? null, handler })),
  ),
);

/** Claude Code's placeholder for the plugin's own folder, filled in by Claude Code. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's placeholder, filled in by Claude Code.
const PLUGIN_ROOT = "${CLAUDE_PLUGIN_ROOT}";
/** The bun shim's file name: it ends in .sh on purpose (below). */
const SHIM = "cc-smart-dev-kit-bun.sh";

/** The bundle a handler runs, from the path under `dist/` in its command. */
const bundleOf = (handler: Handler): string =>
  (handler.command.match(/\/dist\/([a-z-]+)\.js/) ?? [])[1] ?? "";

/**
 * The shell Claude Code runs a shell-form hook with: `/bin/sh` on macOS and Linux, Git Bash
 * on Windows. Resolved before any test replaces PATH, so bash is found where the machine has it.
 */
const SHELL = process.platform === "win32" ? (Bun.which("bash") ?? "bash") : "/bin/sh";

/** The guards the kit no longer has (6.0.0): its only guard is the heavy-job queue. */
const REMOVED_GUARDS = [
  "git-guard",
  "merge-guard",
  "deploy-guard",
  "main-folder-guard",
  "agent-guard",
  "session-escape-guard",
] as const;

describe("hooks.json", () => {
  test("wires none of the removed guards: no entry, no spec, no source entry file", () => {
    expect(
      wired
        .map(({ handler }) => bundleOf(handler))
        .filter((name) => REMOVED_GUARDS.includes(name as never)),
    ).toEqual([]);
    expect(
      HOOKS.map((spec) => spec.name).filter((name) => REMOVED_GUARDS.includes(name as never)),
    ).toEqual([]);
    for (const name of REMOVED_GUARDS) {
      expect({ name, entry: existsSync(join(ROOT, "src", "entries", `${name}.ts`)) }).toEqual({
        name,
        entry: false,
      });
    }
  });

  test("registered session-name matcher resets an unnamed context on clear", async () => {
    const registered = wired.find(
      ({ event, handler }) => event === "SessionStart" && bundleOf(handler) === "session-name",
    );
    expect(registered?.matcher).toBe("startup|resume|compact|clear");
    const repo = makeRepo();
    writeClaudeFile(repo, "cc-smart-dev-kit.json", { sessionNames: true });
    const env = hookEnv();
    const input = { session_id: "11111111-2222-3333-4444-555555555555", cwd: repo };
    const prompt = { ...input, hook_event_name: "UserPromptSubmit" };
    const first = await runHook(sessionNameHook, prompt, env);
    expect(first.stdout).toContain("This session has no name yet.");
    expect(await runHook(sessionNameHook, prompt, env)).toEqual({});
    if (
      registered?.matcher !== null &&
      registered?.matcher !== undefined &&
      new RegExp(`^(?:${registered.matcher})$`).test("clear")
    ) {
      const result = await runHook(
        sessionNameHook,
        { ...input, hook_event_name: "SessionStart", source: "clear" },
        env,
      );
      expect(JSON.parse(result.stdout ?? "{}").hookSpecificOutput.additionalContext).toBe(
        `This session has no name yet. Name it once, as soon as its main task is clear: people and other sessions find it by this name in ListAgents and /resume. Run: cc-smart-dev-kit session-name ${input.session_id} "<the task, in a few words>"`,
      );
    }
    expect(await runHook(sessionNameHook, prompt, env)).toEqual(first);
    expect(await runHook(sessionNameHook, prompt, env)).toEqual({});
  });
  test("every handler is shell form: the quoted .sh shim, the missing-bun mode and one quoted bundle in dist/, with its own timeout", () => {
    // The shim's first argument says what it does when bun is missing: a guard fails closed
    // by asking the person; every other hook is quiet, one line (`GUARD_BUNDLES`).
    for (const { event, handler } of wired) {
      expect(handler.type).toBe("command");
      // Shell form: no `args`, so Claude Code passes the string to a shell — `sh -c` on
      // macOS and Linux, Git Bash on Windows. Exec form cannot work on Windows: it needs a
      // `command` that resolves to a real executable, and an extensionless sh script is not
      // one (`docs/claude-code-contract.md` § Windows). In shell form the shell expands
      // `${CLAUDE_PLUGIN_ROOT}`, which Claude Code exports, so every placeholder is quoted:
      // a plugin folder with a space stays one word.
      expect(handler.args).toBeUndefined();
      const bundle = bundleOf(handler);
      const mode =
        event === "PreToolUse" && GUARD_BUNDLES.has(bundle) ? "--missing=ask" : "--missing=quiet";
      expect(handler.command).toBe(
        `"${PLUGIN_ROOT}/bin/${SHIM}" ${mode} "${PLUGIN_ROOT}/dist/${bundle}.js"`,
      );
      expect(typeof handler.timeout).toBe("number");
    }
  });

  test("a guard fails closed in Claude Code too: onFailure block on its PreToolUse entry, on nothing else", () => {
    // Claude Code lets a call through when a hook fails to start, times out, exits with
    // another code than 0 or 2, or prints something it cannot read — unless the entry says
    // `"onFailure": "block"` (2.1.295+). The shim's own answers and the frame's `onCrash`
    // cover a guard that runs; this covers one that cannot start at all (the plugin folder is
    // gone, so the shim is gone too). Only a guard's PreToolUse entry blocks: an
    // informational hook that fails must never stop a person's work, and on PostToolUse a
    // block would stop nothing (the call already ran).
    for (const { event, handler } of wired) {
      const guard = event === "PreToolUse" && GUARD_BUNDLES.has(bundleOf(handler));
      expect(handler.onFailure).toBe(guard ? "block" : undefined);
    }
    // And the list is not empty: every guard's PreToolUse entry blocks.
    expect(wired.filter(({ handler }) => handler.onFailure === "block").length).toBe(
      wired.filter(
        ({ event, handler }) => event === "PreToolUse" && GUARD_BUNDLES.has(bundleOf(handler)),
      ).length,
    );
  });

  test("the first token is the shim and ends in .sh: Claude Code runs it through bash on Windows", () => {
    // Claude Code rewrites a shell-form command whose first token ends in `.sh` to
    // `bash <command>` on Windows, so the shim needs no execute bit there. The check is on
    // the token with its quotes stripped, so it must be the quoted path, not a bare word.
    const firstToken = (command: string): string => {
      const command0 = command.trim();
      if (command0.startsWith('"')) return command0.slice(1, command0.indexOf('"', 1));
      return command0.split(/\s/)[0] ?? "";
    };
    for (const { handler } of wired) {
      expect(firstToken(handler.command)).toBe(`${PLUGIN_ROOT}/bin/${SHIM}`);
    }
  });

  test("a plugin folder with a space: the command runs the bundle through the shim, whole", () => {
    // What Claude Code does with the placeholders on macOS and Linux: it exports the plugin
    // folder and the shell expands it (`sh -c <command>`). This runs one wired command
    // exactly as an installed plugin does, from a folder whose name has a space, against a
    // fake bun that prints the arguments it got: an unquoted placeholder would split the
    // path into three words.
    const root = join(tempDir("plugin root"), "plugin folder");
    mkdirSync(join(root, "bin"), { recursive: true });
    mkdirSync(join(root, "dist"));
    copyFileSync(join(ROOT, "plugin", "bin", SHIM), join(root, "bin", SHIM));
    chmodSync(join(root, "bin", SHIM), 0o755);
    const bin = tempDir("smoke-path");
    // The fake bun answers the shim's `--version` like a bun the plugin accepts, and prints
    // the LAST argument of a real run (the shim puts its own `--no-env-file` and `--config=`
    // flags in front of the bundle) — POSIX sh, so no `${@: -1}`.
    writeFileSync(
      join(bin, "bun"),
      `#!/bin/sh
case $1 in
  --version) echo "1.9.9" ;;
  *) for arg in "$@"; do last=$arg; done; printf "fake-bun <%s>\\n" "$last" ;;
esac
`,
    );
    chmodSync(join(bin, "bun"), 0o755);
    const handler = wired.find(({ handler: h }) => bundleOf(h) === "update-check")?.handler;
    expect(handler).toBeDefined();
    const command = (handler?.command ?? "").replaceAll(PLUGIN_ROOT, root);
    // The bundle the command names: a real file (the fake bun only prints its arguments,
    // so nothing runs it), and what the shim must hand over as ONE argument. Built the way
    // the command builds it — `${CLAUDE_PLUGIN_ROOT}/dist/…` — so on Windows it is the
    // folder's own `\` path, then `/dist/…`: exactly what bun gets there.
    const bundle = `${root}/dist/update-check.js`;
    writeFileSync(bundle, "// the bundle the shim hands to bun\n");
    const run = Bun.spawnSync([SHELL, "-c", command], {
      // The shell, and the fake bun first: the shim is what that shell runs, and the shim
      // finds a bun. `$HOME` holds no launcher, so the PATH is the only place bun can come from.
      env: { HOME: tempDir("smoke-home"), PATH: `${bin}:/usr/bin:/bin` },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString()).toBe(`fake-bun <${bundle}>\n`);
  });

  test("each bundle it names has an entry in src/entries/, and every plugin hook is wired", () => {
    const bundles = new Set(wired.map(({ handler }) => bundleOf(handler)));
    for (const bundle of bundles) {
      expect(existsSync(join(ROOT, "src", "entries", `${bundle}.ts`))).toBe(true);
    }
    expect([...bundles].sort()).toEqual([...HOOKS.map((spec) => spec.name), ...USER_HOOKS].sort());
  });

  test("the hooks rule's paths: list holds the source entry of every bundle hooks.json runs", () => {
    // The rule loads itself when a file in its `paths:` list is touched, so an entry missing from
    // the list would be edited with none of the hook contract in front of the editor.
    const rule = readFileSync(join(ROOT, ".claude", "rules", "hooks.md"), "utf8");
    const frontmatter = rule.split("\n---\n")[0] ?? "";
    const listed = [...frontmatter.matchAll(/^\s+-\s+"([^"]+)"\s*$/gm)].map((match) => match[1]);
    const missing = [...new Set(wired.map(({ handler }) => bundleOf(handler)))]
      .map((bundle) => `src/entries/${bundle}.ts`)
      .filter((entry) => !listed.includes(entry));
    expect(missing).toEqual([]);
  });

  test("no worktree hook: a plugin WorktreeCreate would replace Claude Code's worktrees everywhere", () => {
    // `WorktreeCreate` and `WorktreeRemove` are never wired: they would replace Claude Code's
    // own worktrees in every project. A `SubagentStop` hook is allowed only when it touches no
    // worktree, so the SubagentStop entries here are checked by name and nothing else:
    // `review-record` (the merge gate's record), `subagent-background` (a subagent's
    // hand-back with its own background work still running), `builder-finish` (a builder's
    // hand-back with its brief's task still holding open blocking steps) and `agent-usage`
    // (each subagent's cost on record) and `herdr-resume` (which agents run, for the command that
    // resumes the session). SubagentStart is `review-record`'s own start (it notes the commit a
    // review agent starts on) and `herdr-resume`'s, and nothing else. CwdChanged is
    // `herdr-resume`'s alone (a folder that changed is a new report), and so is SessionEnd (how
    // a session ended decides whether it comes back).
    expect(Object.keys(hooksJson.hooks).sort()).toEqual([
      "CwdChanged",
      "PostModelSwitch",
      "PostToolUse",
      "PostToolUseFailure",
      "PreToolUse",
      "SessionEnd",
      "SessionStart",
      "Stop",
      "SubagentStart",
      "SubagentStop",
      "UserPromptSubmit",
    ]);
    const bundlesFor = (event: string) =>
      wired.filter(({ event: one }) => one === event).map(({ handler }) => bundleOf(handler));
    expect(bundlesFor("Stop")).toEqual([
      "fable-session",
      "verify-gate",
      "keep-going",
      "user-away",
      "herdr-resume",
    ]);
    expect(bundlesFor("SessionStart")).toContain("task-start");
    expect(bundlesFor("SubagentStart")).toEqual(["review-record", "herdr-resume"]);
    expect(bundlesFor("CwdChanged")).toEqual(["herdr-resume"]);
    expect(bundlesFor("SessionEnd")).toEqual(["herdr-resume"]);
    // The first prompt is where a new session's permission mode first shows (a session start
    // names none), so `herdr-resume` hears it before the first turn can be cut.
    expect(bundlesFor("UserPromptSubmit")).toEqual([
      "session-name",
      "tier-view",
      "user-away",
      "herdr-resume",
    ]);
    expect(bundlesFor("SubagentStop")).toEqual([
      "review-record",
      "subagent-background",
      "builder-finish",
      "agent-usage",
      "herdr-resume",
    ]);
  });

  test("each hook is wired for exactly the events it handles", () => {
    for (const spec of HOOKS) {
      const events = wired
        .filter(({ handler }) => bundleOf(handler) === spec.name)
        .map(({ event }) => event);
      expect([...new Set(events)].sort()).toEqual([...spec.events].sort());
    }
  });

  test("the job-route matcher is exactly the tools that run a command its judge reads", () => {
    const matcher = wired.find(({ handler }) => bundleOf(handler) === "job-route")?.matcher;
    // Both of Claude Code's shell tools and Monitor, which runs a command too — a limit a session
    // steps around by changing tools is not a limit. Named, Monitor arrives as itself: under
    // `Bash` alone it arrives as a `Bash` call, whose rewrite Claude Code ignores.
    expect(matcher).toBe("Bash|PowerShell|Monitor");
  });

  test("the user-away hook: the two tools that ask the person on PreToolUse, each prompt and each stop; no permission prompt", () => {
    const entries = wired.filter(({ handler }) => bundleOf(handler) === "user-away");
    // Written by hand, so a changed list is seen here and not only in the constant.
    expect(entries.map(({ event, matcher }) => [event, matcher])).toEqual([
      ["PreToolUse", "AskUserQuestion|ExitPlanMode"],
      ["Stop", null],
      ["UserPromptSubmit", null],
    ]);
    expect(entries.map(({ event }) => event).sort()).toEqual([...userAwayHook.events].sort());
    expect(AWAY_ASK_TOOLS.join("|")).toBe("AskUserQuestion|ExitPlanMode");
    // Only its PreToolUse entry fails closed; the other two never stop a prompt
    // or a turn's end (`onFailure: block` never goes on a Stop entry).
    expect(entries.map(({ handler }) => handler.onFailure)).toEqual([
      "block",
      undefined,
      undefined,
    ]);
    // A hook never approves for the person, and no hook answers Claude Code's own permission
    // prompt either: `PermissionRequest` is not wired at all.
    expect(hooksJson.hooks).not.toHaveProperty("PermissionRequest");
  });

  test("the timeouts: short for a guard", () => {
    const timeout = (bundle: string) =>
      wired.find(({ handler }) => bundleOf(handler) === bundle)?.handler.timeout;
    expect(timeout("job-route")).toBe(10);
  });

  test("a hook's budget is shorter than the hook's own timeout, the room to answer in between", () => {
    const timeoutMs = (bundle: string) =>
      (wired.find(({ handler }) => bundleOf(handler) === bundle)?.handler.timeout ?? 0) * 1000;
    // `after-merge` runs on `GUARD_BUDGET_MS`; `job-route`'s question about `workflow propose`
    // shares the short one (`budget.ts`).
    expect(GUARD_BUDGET_MS).toBeLessThan(timeoutMs("after-merge"));
    expect(SHORT_GUARD_BUDGET_MS).toBeLessThan(timeoutMs("job-route"));
  });

  test("every git call inside a hook stays well inside that hook's own timeout", () => {
    // `after-merge`: two `gh` calls of its own timeout, inside the 30 s hooks.json gives it.
    expect(GH_TIMEOUT_MS).toBeLessThan(30_000 / 2);
    expect(GUARD_GIT_TIMEOUT_MS).toBeLessThan(10_000); // job-route
    expect(RESOLVE_GIT_TIMEOUT_MS).toBeLessThan(10_000); // the frame's project lookup, in every hook
  });
});

describe("the entries, run as Claude Code runs them", () => {
  test("job-route: a heavy command is queued, a raw background session is left alone; the run is logged with its weight", () => {
    const repo = makeRepo();
    writeClaudeFile(repo, "cc-smart-dev-kit.json", { jobs: { route: true } });
    const log = join(tempDir("log"), "hooks.log");
    const env = { ...hookEnv(), [HOOK_LOG_ENV]: log };
    const call = (command: string) =>
      runEntry(
        "job-route",
        JSON.stringify({
          hook_event_name: "PreToolUse",
          cwd: repo,
          tool_name: "Bash",
          tool_input: { command },
        }),
        env,
      );
    const queued = call("bunx tsc --noEmit");
    expect(queued.exitCode).toBe(0);
    const answer = JSON.parse(queued.stdout).hookSpecificOutput;
    expect(answer.updatedInput.command).toContain("job run --kind tsc -- bunx tsc --noEmit");
    // Nothing else is judged: a raw background session gets no answer at all.
    expect(call("claude --bg")).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    // The log line carries the answer, its cwd, and what the hook read (`facts`): `doctor --live`
    // reads that to prove the hook read the line, not only that it ran.
    const logged = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(logged[0]).toMatchObject({
      hook: "job-route",
      event: "PreToolUse",
      cwd: repo,
      exitCode: 0,
    });
    expect(logged[0].facts.weight).toBe("heavy");
  });

  // What each guard says it cannot check, when it cannot read its input: a guard that cannot
  // judge a call asks (written by hand, one per guard in `GUARD_BUNDLES`).
  const CANNOT_CHECK: Record<string, string> = {
    "user-away": "whether the person is available",
  };

  test("the list of guards above is the list of guards", () => {
    expect(Object.keys(CANNOT_CHECK).sort()).toEqual([...GUARD_BUNDLES].sort());
  });

  test.each(
    HOOKS.filter((spec) => !GUARD_BUNDLES.has(spec.name)).map(
      (spec) => [spec.name, spec.crashExitCode ?? 0] as const,
    ),
  )("%s: input that is not JSON is one stderr line, exit %j", (name, exitCode) => {
    const run = runEntry(name, "not json", hookEnv());
    expect(run).toEqual({
      exitCode,
      stdout: "",
      stderr: `cc-smart-dev-kit ${name}: the hook input is not JSON\n`,
    });
  });

  test.each([...GUARD_BUNDLES])(
    "%s: input that is not JSON is an ask, never a pass: a guard that cannot read a call does not let it through",
    (name) => {
      const run = runEntry(name, "not json", hookEnv());
      expect(run).toEqual({
        exitCode: 0,
        stdout: JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "ask",
            permissionDecisionReason: `cc-smart-dev-kit cannot check ${CANNOT_CHECK[name]}: the hook input is not JSON`,
          },
        }),
        stderr: "",
      });
    },
  );

  test("no plugin hook exits 1 on a bad input: a bug never stops work", () => {
    expect(HOOKS.filter((spec) => spec.crashExitCode !== undefined)).toEqual([]);
  });
});

describe("the hook bundles, built as Claude Code runs them", () => {
  /**
   * Builds one hook's entry the way `scripts/build.ts` does, into a temp folder (never
   * `plugin/dist`, which is the committed build), and returns the file `hooks.json` would run.
   * The config checker it loads on a cache miss is built beside it, as in `plugin/dist`.
   * A temp folder lives for one test, so each test builds its own.
   */
  async function built(name: string): Promise<string> {
    const dist = tempDir("hook-bundle");
    await buildEntry(join(ENTRIES_DIR, `${name}.ts`), dist);
    await buildEntry(join(ENTRIES_DIR, "config-check.ts"), dist);
    return join(dist, `${name}.js`);
  }

  /** Every bundle `hooks.json` runs: the hooks with a spec, and the `USER_HOOKS` without one. */
  const BUNDLES = [...HOOKS.map((spec) => spec.name), ...USER_HOOKS];

  /**
   * The most bytes each bundle may have, written by hand: the measured build (bun 1.4.4, one
   * entry built alone) plus about a tenth. Every hook bundle was about 585 KB when each entry
   * loaded `specs.ts`, which builds every hook; one that imports its own spec is 266 to 357 KB.
   * So the budget catches a bundle that loads the whole list. It can miss one extra spec: a small
   * one adds less than the tenth the budget allows. The import walk below catches any extra
   * spec, and the log-name test catches a swapped one. A hook that
   * grows on purpose raises its own number here, with its reason in the commit.
   */
  const BUNDLE_BUDGET_BYTES: Record<string, number> = {
    // 376 KB measured: the task store's reader, behind a dynamic import, for the lead's Kept note.
    "after-merge": 414_000,
    // agent-usage, herdr-resume, session-name and verify-gate hold no zod module ("no zod on a
    // warm run" below): a parser that creeps back in is about 200 KB over their budgets.
    "agent-usage": 39_300,
    "builder-finish": 320_000,
    "fable-session": 330_000,
    // 79.8 KB measured: the resume contract, the session records, the frame and the record's lock
    // (`setup/lock.ts`), the permission mode, the model (and the `/model` reader of the transcript's
    // tail), the background tasks of a Stop, the Windows console write
    // and start time (`machine/windows-process.ts`), the launch forms (`herdr/launch-argv.ts`), the
    // open-session records of plain terminals (`sessions/open-records.ts`: write, sweep and end)
    // and Windows' shutdown question (`machine/windows-shutdown.ts`), the private write's retry of
    // a rename Windows refuses (`setup/write.ts`), no parser. 83.9 KB measured: the continued-turn
    // mark, the used flag, the early SessionEnd step, and the one rule for a process that is gone
    // with its process snapshot came in.
    "herdr-resume": 92_000,
    // job-route holds no zod module: its chain was cut (`jobs/kind-defaults`, `workflow/merge`).
    // 177.3 KB measured: the Windows start-time reader (`machine/windows-process.ts`) came in.
    // 178.5 KB measured: the refusal of a heavy Monitor call, and its words.
    "job-route": 180_000,
    "keep-going": 350_000,
    // 10 KB: it imports no spec and no frame, only the hook's own few modules.
    "playwright-output": 12_000,
    "review-record": 330_000,
    // 32.7 KB measured: one more path in `cliPaths` (the OmniRoute task's definition).
    "session-name": 32_900,
    "subagent-background": 310_000,
    "task-start": 330_000,
    "tier-view": 330_000,
    "update-check": 355_000,
    "user-away": 330_000,
    "verify-gate": 96_000,
    "worktree-leftovers": 320_000,
  };

  test("every bundle hooks.json runs has a size budget, and no budget is left for one that is gone", () => {
    expect(Object.keys(BUNDLE_BUDGET_BYTES).sort()).toEqual([...BUNDLES].sort());
  });

  test.each(BUNDLES)("%s: the built bundle stays inside its size budget", async (name) => {
    const size = Bun.file(await built(name)).size;
    expect(size).toBeLessThanOrEqual(BUNDLE_BUDGET_BYTES[name] ?? 0);
  });

  test.each(BUNDLES)("%s: its entry reaches only its own hook spec, never specs.ts", (name) => {
    const specFiles = [...reachableFiles(join(ENTRIES_DIR, `${name}.ts`))]
      .map((file) => relative(ROOT, file).split(sep).join("/"))
      .filter((file) => file.startsWith("src/hooks/specs"))
      .sort();
    // A `USER_HOOKS` bundle has no spec and never enters the frame: it reaches none.
    const own = USER_HOOKS.includes(name) ? [] : [`src/hooks/specs/${name}.ts`];
    expect(specFiles).toEqual(own);
  });

  test("the subprocess gets the flags the shim gives a hook, so a folder's .env and bunfig.toml stay out", () => {
    const script = join(tempDir("bundle-flags"), "flags.js");
    writeFileSync(script, "console.log(JSON.stringify(process.execArgv));");
    const run = runBundle(script, "", hookEnv());
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout).slice(0, 2)).toEqual([
      "--no-env-file",
      bunConfigArg(join(ROOT, "plugin")),
    ]);
  });

  test.each(HOOKS.map((spec) => [spec.name, spec.crashExitCode ?? 0] as const))(
    "%s: the built bundle runs as a subprocess, and its log line names this hook",
    async (name, exitCode) => {
      // The log line is the proof that the entry wired its own spec: an entry that imports
      // another hook's spec type-checks, and runs, and logs the other name.
      const log = join(tempDir("bundle-log"), "hooks.log");
      const run = runBundle(await built(name), "not json", {
        ...hookEnv(),
        [HOOK_LOG_ENV]: log,
      });
      expect(run.exitCode).toBe(exitCode);
      const logged = readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(logged.map((line) => line.hook)).toEqual([name]);
    },
  );

  // The two `USER_HOOKS` bundles have no spec and never enter the frame, so they log no name.
  // Each one's own proof that the built file is wired: the answer only its own code gives.
  test("playwright-output: the built bundle puts a named screenshot in the browser's output folder", async () => {
    const env = hookEnv();
    const paths = cliPaths(env);
    const server = JSON.stringify({ args: ["browser", "mcp"], command: "/l" });
    recordMcpServer(paths.stateDir, "playwright", server, "then");
    mkdirSync(dirname(paths.userConfigFile), { recursive: true });
    writeFileSync(
      paths.userConfigFile,
      JSON.stringify({ mcpServers: { playwright: JSON.parse(server) } }),
    );
    const run = runBundle(
      await built("playwright-output"),
      JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "mcp__playwright__browser_take_screenshot",
        tool_input: { filename: "check.png" },
      }),
      env,
    );
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    expect(JSON.parse(run.stdout).hookSpecificOutput.updatedInput).toEqual({
      filename: join(paths.browserOutputDir, "check.png"),
    });
  });

  test("update-check: the built bundle answers a session start, and records the switch that holds updates", async () => {
    // DISABLE_AUTOUPDATER keeps the check from starting anything: the hook records why and ends.
    const env = { ...hookEnv(), DISABLE_AUTOUPDATER: "1" };
    const run = runBundle(
      await built("update-check"),
      JSON.stringify({ hook_event_name: "SessionStart", source: "startup" }),
      env,
    );
    expect(run).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    const last = readLastCheck(updateFiles(cliPaths(env).stateDir));
    expect(last?.result).toBe("skipped");
    expect(last?.detail).toBe(optOutDetail("DISABLE_AUTOUPDATER"));
  });

  describe("the project file through a built hook", () => {
    const jobRouteInput = (repo: string, command: string) =>
      JSON.stringify({
        hook_event_name: "PreToolUse",
        cwd: repo,
        tool_name: "Bash",
        tool_input: { command },
      });

    test("job-route: the first run checks the file, the second reads the cache; the route works on both", async () => {
      const file = await built("job-route");
      const repo = makeRepo();
      writeClaudeFile(repo, "cc-smart-dev-kit.json", { jobs: { route: true } });
      const log = join(tempDir("config-log"), "hooks.log");
      const env = { ...hookEnv(), [HOOK_LOG_ENV]: log };
      for (let run = 0; run < 2; run += 1) {
        const result = runBundle(file, jobRouteInput(repo, "bunx tsc --noEmit"), env);
        expect(result.stderr).toBe("");
        expect(JSON.parse(result.stdout).hookSpecificOutput.updatedInput.command).toContain(
          "job run --kind tsc -- bunx tsc --noEmit",
        );
      }
      const configs = readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).config);
      expect(configs).toEqual(["checked", "cached"]);
    });

    test("job-route: the person's own default is checked and cached like the project's, and a broken one routes nothing", async () => {
      const file = await built("job-route");
      const repo = makeRepo();
      writeClaudeFile(repo, "cc-smart-dev-kit.json", { worktrees: { base: "main" } });
      const env = hookEnv();
      const paths = cliPaths(env);
      mkdirSync(dirname(paths.workflowConfigFile), { recursive: true });
      writeFileSync(paths.workflowConfigFile, JSON.stringify({ switches: { jobRoute: true } }));
      for (let run = 0; run < 2; run += 1) {
        const result = runBundle(file, jobRouteInput(repo, "bunx tsc --noEmit"), env);
        expect(result.stderr).toBe("");
        expect(JSON.parse(result.stdout).hookSpecificOutput.updatedInput.command).toContain(
          "job run --kind tsc -- bunx tsc --noEmit",
        );
      }
      const entries = readdirSync(join(paths.stateDir, "checked")).filter((name) =>
        name.endsWith(".json"),
      );
      expect(entries).toHaveLength(2);
      // The file breaks: the hook leaves the line as written, and says nothing.
      writeFileSync(paths.workflowConfigFile, '{"switches": {"jobRoute": "yes"}}');
      expect(runBundle(file, jobRouteInput(repo, "bunx tsc --noEmit"), env)).toEqual({
        exitCode: 0,
        stdout: "",
        stderr: "",
      });
    });

    test("without the checker beside it, a hook fails closed in its own way with the one fix", async () => {
      const file = await built("job-route");
      const dist = dirname(file);
      rmSync(join(dist, "config-check.js"));
      const repo = makeRepo();
      writeClaudeFile(repo, "cc-smart-dev-kit.json", { jobs: { route: true } });
      // job-route cannot read the file's `jobs` part, so the person's own default decides: off.
      const left = runBundle(file, jobRouteInput(repo, "bunx tsc --noEmit"), hookEnv());
      expect(left).toEqual({ exitCode: 0, stdout: "", stderr: "" });
      // An informational hook says the problem in one line.
      const named = await built("session-name");
      rmSync(join(dirname(named), "config-check.js"));
      const said = runBundle(
        named,
        JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          cwd: repo,
          session_id: "s",
          prompt: "hi",
        }),
        hookEnv(),
      );
      expect(said.exitCode).toBe(0);
      expect(said.stdout).toBe("");
      expect(said.stderr.split("\n").filter((line) => line !== "")).toHaveLength(1);
      expect(said.stderr).toContain(
        "cc-smart-dev-kit session-name: The plugin's config checker is not usable",
      );
      expect(said.stderr).toContain("claude plugin install cc-smart-dev-kit@cc-smart-dev-kit");
    });

    test("a checker that throws a plain error is a crash of the hook, not a config problem", async () => {
      const file = await built("job-route");
      const dist = dirname(file);
      writeFileSync(
        join(dist, "config-check.js"),
        'export function checkProjectText() { throw new Error("a bug in the parser"); }\nexport function checkWorkflowText() { throw new Error("a bug in the parser"); }\n',
      );
      const repo = makeRepo();
      writeClaudeFile(repo, "cc-smart-dev-kit.json", { jobs: { route: true } });
      const result = runBundle(file, jobRouteInput(repo, "bunx tsc --noEmit"), hookEnv());
      expect(result).toEqual({
        exitCode: 0,
        stdout: "",
        stderr: "cc-smart-dev-kit job-route: a bug in the parser\n",
      });
    });
  });

  describe("no zod on a warm run", () => {
    /**
     * zod writes `globalThis.__zod_globalConfig` when its core is evaluated. This preload gives
     * that name a getter that leaves a mark file, and a setter, so zod's `?? (… = {})` still works:
     * a getter alone would make a cold run crash and still write the mark.
     */
    const TRAP = `import { appendFileSync } from "node:fs";
let stored;
Object.defineProperty(globalThis, "__zod_globalConfig", {
  configurable: true,
  get() {
    appendFileSync(process.env.ZOD_MARK, "x");
    return stored;
  },
  set(value) {
    stored = value;
  },
});
`;

    /**
     * The hooks whose warm run evaluates no zod, each with the answer it gives to the input
     * below, which a crash would not give. The frame change made those whose bundle came out
     * with no zod module when `run.ts`'s project imports were stubbed; `job-route` cut its own
     * chain after it; `ZOD_BEHIND_IMPORT` names the hooks whose bundle still holds zod, behind a
     * dynamic import that this run never reaches.
     */
    const ZOD_FREE: Record<
      string,
      { input: (cwd: string) => object; stdout?: string; stderr?: string }
    > = {
      "after-merge": {
        // A line that merges nothing: the hook ends with no note, and loads neither the workflow
        // resolver nor the clean's start.
        input: (cwd) => ({
          hook_event_name: "PostToolUse",
          session_id: "s",
          cwd,
          tool_name: "Bash",
          tool_input: { command: "ls" },
        }),
        stderr: "",
      },
      "agent-usage": {
        input: (cwd) => ({ hook_event_name: "SubagentStop", session_id: "s", cwd }),
        stderr: "cc-smart-dev-kit agent-usage: the input names no agent transcript\n",
      },
      "herdr-resume": {
        // A session start in a terminal with no token: it reports nothing and says nothing.
        input: (cwd) => ({
          hook_event_name: "SessionStart",
          session_id: "s",
          cwd,
          source: "startup",
        }),
        stderr: "",
      },
      "verify-gate": {
        // An edit with no run of the project's fast check since: the one Stop block.
        input: (cwd) => {
          const transcript = join(tempDir("zod-transcript"), "session.jsonl");
          const edit = {
            type: "tool_use",
            id: "t1",
            name: "Edit",
            input: { file_path: join(cwd, "a.ts") },
          };
          const line = { type: "assistant", message: { role: "assistant", content: [edit] } };
          writeFileSync(transcript, `${JSON.stringify(line)}\n`);
          return { hook_event_name: "Stop", session_id: "s", cwd, transcript_path: transcript };
        },
        stdout: "has not run the project's fast check since: run `bun test`",
      },
      "job-route": {
        input: (cwd) => ({
          hook_event_name: "PreToolUse",
          session_id: "s",
          cwd,
          tool_name: "Bash",
          tool_input: { command: "bunx tsc --noEmit" },
        }),
        stdout: "job run --kind tsc -- bunx tsc --noEmit",
        stderr: "",
      },
      "session-name": {
        // A session names itself once, so each run is a new session.
        input: (cwd) => ({
          hook_event_name: "UserPromptSubmit",
          session_id: crypto.randomUUID(),
          cwd,
          prompt: "hello",
        }),
        stdout: "This session has no name yet.",
      },
    };

    /** The `ZOD_FREE` hooks whose bundle holds zod, but loads it only behind a dynamic import. */
    const ZOD_BEHIND_IMPORT = ["after-merge"];

    test("the list is the hooks whose bundles hold no zod module, and the ones that load it behind an import", async () => {
      const withZod: string[] = [];
      for (const name of BUNDLES) {
        const dist = tempDir("zod-list");
        await buildEntry(join(ENTRIES_DIR, `${name}.ts`), dist);
        if (/^\/\/ node_modules\/zod\//m.test(readFileSync(join(dist, `${name}.js`), "utf8")))
          withZod.push(name);
      }
      const zodless = Object.keys(ZOD_FREE).filter((name) => !ZOD_BEHIND_IMPORT.includes(name));
      expect(BUNDLES.filter((name) => !withZod.includes(name)).sort()).toEqual(
        ["playwright-output", ...zodless].sort(),
      );
      expect(ZOD_BEHIND_IMPORT.filter((name) => !withZod.includes(name))).toEqual([]);
    });

    test.each(Object.keys(ZOD_FREE))(
      "%s: a cold cache evaluates zod (the control) and a warm one does not, with the same answer",
      async (name) => {
        const dist = tempDir("hook-bundle");
        await buildEntry(join(ENTRIES_DIR, `${name}.ts`), dist);
        await buildEntry(join(ENTRIES_DIR, "config-check.ts"), dist);
        const trap = join(tempDir("zod-trap"), "trap.js");
        writeFileSync(trap, TRAP);
        const repo = makeRepo();
        writeClaudeFile(repo, "cc-smart-dev-kit.json", {
          sessionNames: true,
          checks: { fast: "bun test" },
          worktrees: { base: "main" },
        });
        const env = hookEnv();
        // The route comes from the person's own default, so the personal file is read (checked,
        // then cached) through the same sibling as the project's.
        const personalFile = cliPaths(env).workflowConfigFile;
        mkdirSync(dirname(personalFile), { recursive: true });
        writeFileSync(personalFile, JSON.stringify({ switches: { jobRoute: true } }));
        const marks = tempDir("zod-marks");
        const guard = subprocessGuard();
        const run = (mark: string) => {
          const result = Bun.spawnSync(
            [
              process.execPath,
              "--no-env-file",
              bunConfigArg(join(ROOT, "plugin")),
              "--preload",
              trap,
              ...guard.args,
              join(dist, `${name}.js`),
            ],
            {
              env: { ...env, ...guard.env, ZOD_MARK: mark },
              stdin: Buffer.from(JSON.stringify(ZOD_FREE[name]?.input(repo))),
              stdout: "pipe",
              stderr: "pipe",
            },
          );
          return {
            exitCode: result.exitCode,
            stdout: result.stdout.toString(),
            stderr: result.stderr.toString(),
          };
        };
        const answers = (result: ReturnType<typeof run>) => {
          const want = ZOD_FREE[name];
          expect(result.exitCode).toBe(0);
          if (want?.stdout !== undefined) expect(result.stdout).toContain(want.stdout);
          if (want?.stderr !== undefined) expect(result.stderr).toBe(want.stderr);
        };
        const cold = run(join(marks, "cold"));
        answers(cold);
        expect(existsSync(join(marks, "cold"))).toBe(true);
        const warm = run(join(marks, "warm"));
        answers(warm);
        expect(existsSync(join(marks, "warm"))).toBe(false);
      },
    );
  });
});
