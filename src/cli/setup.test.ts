/**
 * `setup` with a terminal: the auto-mode question, `--yes`, and the order of the
 * questions. Run in this process with a fake machine whose terminal answers what the
 * test says (`src/testing/fake-machine.ts`); git is the real one, on a temp project.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readMcpRecords, recordMcpServer } from "../mcp/records";
import { serenaLeftoverPaths } from "../mcp/retired";
import { applyManagedJson } from "../setup/managed-json";
import { restore } from "../setup/restore";
import { retryWatchdogDeclinedFile } from "../setup/retry-watchdog";
import { listBackups, readChanged, writeManagedFile } from "../setup/write";
import { readAnswer } from "../signin/state";
import { capturePrinted, changeLines, printed, world } from "../testing/fake-machine";
import { writeFakeProgram } from "../testing/fake-program";
import { nativeHomePaths, nativePath } from "../testing/native-path";
import { takenOverRecord, writeOwnedRecords } from "../testing/owned-records";
import { cleanGitEnv, git, tempDir } from "../testing/temp";
import { cliPaths } from "./paths";
import { pathStep, type SetupOptions, statuslineDeclinedFile } from "./setup";

capturePrinted();

describe("Herdr manual setup offer", () => {
  test("default consent precedes writes; installation repeats preserve the GUI and never launch", async () => {
    const w = world({
      answer: (question) => {
        if (question.includes("Herdr"))
          expect(existsSync(join(w.paths.binDir, "cc-smart-dev-kit"))).toBe(false);
        return true;
      },
    });
    let fetched = 0;
    let installed = false;
    w.machine.fetchText = async () => {
      fetched++;
      expect(w.questions.some((q) => q.includes("Herdr"))).toBe(true);
      return "fake data";
    };
    const run = w.machine.run;
    w.machine.run = (argv, options) => {
      // By its name: Windows finds it as `sh.exe`, with its own separators.
      if (basename(argv[0] ?? "", ".exe") === "sh") {
        installed = true;
        return { exitCode: 0, output: "fake" };
      }
      return run(argv, options);
    };
    w.machine.exists = (path) =>
      installed && (path.endsWith("herdr-app") || path.endsWith("herdr-core"));
    expect(await w.setup({ env: { DISPLAY: ":1" } })).toBe(0);
    expect(fetched).toBe(1);
    expect(printed.join("\n")).toContain("Herdr GUI installed; herdr-core is present");
    expect(await w.setup({ env: { DISPLAY: ":1" } })).toBe(0);
    expect(fetched).toBe(1);
    expect(w.detached).toEqual([]);
  });

  test("opt-out, decline, dry-run and no terminal without yes never fetch", async () => {
    for (const scenario of ["opt-out", "decline", "dry-run", "no-terminal"] as const) {
      const w = world({ answer: scenario === "no-terminal" ? null : false });
      w.machine.fetchText = async () => {
        throw new Error("must not fetch");
      };
      expect(
        await w.setup({
          env: { DISPLAY: ":1" },
          herdr: scenario !== "opt-out",
          dryRun: scenario === "dry-run",
        }),
      ).toBe(0);
      expect(w.detached).toEqual([]);
      if (scenario === "opt-out" || scenario === "dry-run")
        expect(w.questions.some((q) => q.includes("Herdr"))).toBe(false);
    }
  });

  test("noninteractive yes consents, but installer failure leaves unrelated setup complete", async () => {
    const w = world({ answer: null });
    let fetched = 0;
    w.machine.fetchText = async () => {
      fetched++;
      throw new Error("offline");
    };
    expect(await w.setup({ env: { DISPLAY: ":1" }, yes: true })).toBe(1);
    expect(fetched).toBe(1);
    expect(existsSync(join(w.paths.binDir, "cc-smart-dev-kit"))).toBe(true);
    expect(printed.join("\n")).toContain("Herdr installation incomplete: offline");
    expect(w.detached).toEqual([]);
  });
});

const RULE = "In my-app: never touch the production database.";
const QUESTION = "Write these auto-mode entries?";

/** A git project with one commit and a `.claude/cc-smart-dev-kit.json`. */
function project(config: unknown): string {
  const dir = tempDir("project");
  git(dir, "init", "-q");
  git(dir, "commit", "--allow-empty", "-q", "-m", "first");
  mkdirSync(join(dir, ".claude"));
  writeFileSync(join(dir, ".claude", "cc-smart-dev-kit.json"), JSON.stringify(config));
  return dir;
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

describe("setup on a terminal: the auto-mode entries", () => {
  test("asked; yes: added after the person's own entries, owned; restore takes out only ours", async () => {
    const repo = project({ autoMode: [RULE] });
    const w = world({ git: true });
    const settings = readJson(w.paths.settingsFile);
    settings.autoMode = { environment: ["$defaults", "Mine: github.com/example-org"] };
    writeFileSync(w.paths.settingsFile, JSON.stringify(settings, null, 2));
    expect(await w.setup({ project: repo })).toBe(0);
    expect(w.questions).toEqual([QUESTION, "Allow the kit's task tools?"]);
    expect(printed).toContain(
      nativeHomePaths(
        `  ~ ~/.claude/settings.json: autoMode.environment: added ${JSON.stringify(RULE)}`,
      ),
    );
    expect(readJson(w.paths.settingsFile).autoMode).toEqual({
      environment: ["$defaults", "Mine: github.com/example-org", RULE],
    });
    restore(w.paths.stateDir);
    expect(readJson(w.paths.settingsFile).autoMode).toEqual({
      environment: ["$defaults", "Mine: github.com/example-org"],
    });
  });

  test("--yes on a terminal: shown, not asked, written; a second run changes nothing", async () => {
    const repo = project({ autoMode: [RULE] });
    const w = world({ git: true });
    expect(await w.setup({ project: repo, yes: true })).toBe(0);
    expect(w.questions).toEqual([]);
    expect(printed).toContain(`  + ${JSON.stringify(RULE)}`);
    expect(readJson(w.paths.settingsFile).autoMode).toEqual({
      environment: ["$defaults", RULE],
    });
    printed.length = 0;
    expect(await w.setup({ project: repo })).toBe(0);
    expect(changeLines()).toEqual([]);
    expect(printed.join("\n")).toContain("Nothing to change. Setup is up to date");
    expect(printed.join("\n")).not.toContain("Auto mode");
    expect(printed.join("\n")).not.toContain("Done:");
  });

  test("--dry-run on a terminal: the entries as changes, the no-terminal note left out, nothing asked or written", async () => {
    const repo = project({ autoMode: [RULE] });
    const w = world({ git: true });
    const before = readFileSync(w.paths.settingsFile, "utf8");
    expect(await w.setup({ project: repo, dryRun: true })).toBe(0);
    expect(printed).toContain(
      nativeHomePaths(
        `  ~ ~/.claude/settings.json: autoMode.environment: added ${JSON.stringify(RULE)}`,
      ),
    );
    // A terminal is there: the note a run without one prints stays out.
    expect(printed.join("\n")).not.toContain("left out");
    expect(w.questions).toEqual([]);
    expect(readFileSync(w.paths.settingsFile, "utf8")).toBe(before);
    expect(printed).toContain("Dry run: nothing was written or run.");
  });

  test("the person says no: left out, and the rest of setup is done", async () => {
    const repo = project({ autoMode: [RULE] });
    const w = world({ git: true, answer: false });
    expect(await w.setup({ project: repo })).toBe(0);
    expect(printed).toContain("  · auto-mode entries left out (you said no)");
    expect(readJson(w.paths.settingsFile).autoMode).toBeUndefined();
    expect(
      readJson(w.paths.settingsFile).extraKnownMarketplaces["cc-smart-dev-kit"].autoUpdate,
    ).toBe(false);
  });

  test("the project changes its rules: the next setup shows and makes exactly that change", async () => {
    const repo = project({ autoMode: [RULE, "In my-app: old rule."] });
    const w = world({ git: true });
    await w.setup({ project: repo, yes: true });
    writeFileSync(
      join(repo, ".claude", "cc-smart-dev-kit.json"),
      JSON.stringify({ autoMode: [RULE, "In my-app: new rule."] }),
    );
    printed.length = 0;
    await w.setup({ project: repo, yes: true });
    expect(printed).toContain('  + "In my-app: new rule."');
    expect(printed).toContain('  - "In my-app: old rule."');
    expect(readJson(w.paths.settingsFile).autoMode.environment).toEqual([
      "$defaults",
      RULE,
      "In my-app: new rule.",
    ]);
  });
});

describe("setup in a worktree: where the entries come from", () => {
  test("the worktree's own file: the question names it, and says plainly that it differs from the main checkout's", async () => {
    const repo = project({ autoMode: [RULE] });
    const worktree = join(tempDir("wt"), "feature");
    git(repo, "worktree", "add", "-q", "-b", "feature", worktree);
    mkdirSync(join(worktree, ".claude"), { recursive: true });
    writeFileSync(
      join(worktree, ".claude", "cc-smart-dev-kit.json"),
      JSON.stringify({ autoMode: ["In my-app: a rule only this branch has."] }),
    );
    const w = world({ git: true });
    await w.setup({ project: worktree });
    expect(printed.slice(2, 6)).toEqual([
      nativeHomePaths(
        `Auto mode: trust rules from ${join(worktree, ".claude", "cc-smart-dev-kit.json")} ("autoMode"), for autoMode.environment in ~/.claude/settings.json:`,
      ),
      `  This worktree's file is not the same as the main checkout's (${join(repo, ".claude", "cc-smart-dev-kit.json")}). The rules below come from this worktree's file.`,
      '  + "$defaults"',
      '  + "In my-app: a rule only this branch has."',
    ]);
  });

  test("a worktree with no file of its own: the main checkout's file is named, and nothing more is said", async () => {
    const repo = project({ autoMode: [RULE] });
    const worktree = join(tempDir("wt"), "plain");
    git(repo, "worktree", "add", "-q", "-b", "plain", worktree);
    const w = world({ git: true });
    await w.setup({ project: worktree });
    expect(printed[2]).toBe(
      nativeHomePaths(
        `Auto mode: trust rules from ${join(repo, ".claude", "cc-smart-dev-kit.json")} ("autoMode"), for autoMode.environment in ~/.claude/settings.json:`,
      ),
    );
    expect(printed[3]).toBe('  + "$defaults"');
  });
});

describe("every question comes first", () => {
  test("the status-line question joins the same pass: auto mode and status line, all before anything runs", async () => {
    const repo = project({ autoMode: [RULE] });
    const order: string[] = [];
    const w = world({
      git: true,
      statuslineAnswered: false,
      answer: (question) => {
        order.push(`asked: ${question}`);
        return true;
      },
      bins: { gpg: 'echo "gpg ran" >&2; exit 1' },
    });
    expect(await w.setup({ project: repo })).toBe(0);
    expect(w.calls()).toBe("");
    expect(order).toEqual([
      `asked: ${QUESTION}`,
      "asked: Allow the kit's task tools?",
      "asked: Show cc-smart-dev-kit's status line in Claude Code (plan usage, a warning from 85 %, and any gateway fallback)?",
    ]);
    // Both accepted settings are written.
    const settings = readJson(w.paths.settingsFile);
    // Forward slashes on every system, quoted where the path needs it (a Windows drive).
    expect(settings.statusLine.command).toContain("/.local/bin/cc-smart-dev-kit");
    expect(settings.statusLine.command).not.toContain("\\");
    expect(settings.statusLine.command).toEndWith(" statusline");
    expect(settings.autoMode).toEqual({ environment: ["$defaults", RULE] });
  });
});

describe("the status line setup wrote", () => {
  /** What an older setup wrote: an owned key, its path with backslashes on Windows. */
  const OLDER = { command: "'C:\\Users\\me\\bin\\cc-smart-dev-kit' statusline", type: "command" };

  function olderStatusline() {
    const w = world();
    applyManagedJson({
      file: w.paths.settingsFile,
      stateDir: w.paths.stateDir,
      set: [[["statusLine"], OLDER]],
    });
    return w;
  }

  test("is written again in today's form, without a question", async () => {
    const w = olderStatusline();
    expect(await w.setup()).toBe(0);
    const { command } = readJson(w.paths.settingsFile).statusLine;
    expect(command).toContain("/.local/bin/cc-smart-dev-kit");
    expect(command).not.toContain("\\");
  });

  test("stays as the person changed it", async () => {
    const w = olderStatusline();
    const settings = readJson(w.paths.settingsFile);
    settings.statusLine = { command: "my-own-status", type: "command" };
    writeFileSync(w.paths.settingsFile, JSON.stringify(settings));
    expect(await w.setup()).toBe(0);
    expect(readJson(w.paths.settingsFile).statusLine).toEqual(settings.statusLine);
  });
});

describe("UX-11: --yes asks nothing it may skip", () => {
  const WATCHDOG = "CLAUDE_CODE_RETRY_WATCHDOG";
  const RECHECK = "CLAUDE_CODE_RETRY_WATCHDOG_USAGE_LIMIT_RECHECK_MS";
  const CAP = "CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS";
  const ON_NOTE =
    '  · retry watchdog: on, so every Claude session on this machine waits and retries at a limit instead of failing ("Retrying in …"; Esc cancels); a limit that resets more than 24 hours away ends the wait; a `claude -p` script can wait until a model answers; to turn it off: cc-smart-dev-kit setup --no-retry-watchdog';

  test("on a terminal, --yes offers neither the status line nor a watchdog question, and turns the watchdog on", async () => {
    const w = world({ statuslineAnswered: false, retryWatchdogDeclined: false });
    expect(await w.setup({ yes: true })).toBe(0);
    expect(w.questions).toEqual([]);
    expect(readJson(w.paths.settingsFile).statusLine).toBeUndefined();
    expect(readJson(w.paths.settingsFile).env).toMatchObject({
      [WATCHDOG]: "1",
      [RECHECK]: "300000",
      [CAP]: "86400000",
    });
    // Not a "no": a later plain setup on a terminal still asks the status-line question, and
    // finds the watchdog already on.
    expect(existsSync(statuslineDeclinedFile(w.paths.stateDir))).toBe(false);
    expect(existsSync(retryWatchdogDeclinedFile(w.paths.stateDir))).toBe(false);
    expect(await w.setup()).toBe(0);
    expect(w.questions).toHaveLength(1);
  });

  test("a dry run with --yes names the watchdog it would turn on, and writes nothing", async () => {
    const w = world({ retryWatchdogDeclined: false });
    const before = readFileSync(w.paths.settingsFile, "utf8");
    expect(await w.setup({ dryRun: true, yes: true })).toBe(0);
    expect(printed).toContain(ON_NOTE);
    expect(readFileSync(w.paths.settingsFile, "utf8")).toBe(before);
    expect(existsSync(retryWatchdogDeclinedFile(w.paths.stateDir))).toBe(false);
  });
});

describe("setup and the MCP servers' record", () => {
  /** A fake `claude` that says, at each `mcp add-json`, whether the lock and the record are there. */
  function watchingClaude(stateDir: string, seen: string): string {
    const lock = JSON.stringify(join(stateDir, "lock"));
    const records = JSON.stringify(join(stateDir, "mcp-servers.json"));
    return [
      'if [ "$1 $2" = "mcp add-json" ]; then',
      `  if [ -e ${lock} ]; then held=locked; else held=unlocked; fi`,
      `  if grep -q "\\"$5\\"" ${records} 2>/dev/null; then rec=recorded; else rec=unrecorded; fi`,
      `  echo "$5 $held $rec" >> ${JSON.stringify(seen)}`,
      "fi",
      "exit 0",
    ].join("\n");
  }

  test("ST-4: every claude mcp add-json runs inside the lock, with its record written first", async () => {
    const w = world();
    const seen = join(w.home, "seen.log");
    // The world's fake `claude` (it keeps its mode), now watching this world's state folder.
    writeFakeProgram(w.bin, "claude", watchingClaude(w.paths.stateDir, seen));
    expect(await w.setup()).toBe(0);
    expect(readFileSync(seen, "utf8")).toBe(
      [
        "playwright locked recorded",
        "shadcn locked recorded",
        "cc-smart-dev-kit-tasks locked recorded",
        "",
      ].join("\n"),
    );
  });

  test("ST-5: a record setup cannot read: no MCP server is touched, and the file stays", async () => {
    const w = world();
    const file = join(w.paths.stateDir, "mcp-servers.json");
    writeFileSync(file, "{not json");
    expect(await w.setup()).toBe(0);
    expect(readFileSync(file, "utf8")).toBe("{not json");
    // No fake was called at all here, so the log may not exist: either way, no `claude mcp`.
    const logFile = join(w.home, "calls.log");
    expect(existsSync(logFile) ? readFileSync(logFile, "utf8") : "").not.toContain("claude mcp ");
    expect(printed.join("\n")).toContain(
      nativeHomePaths("! cannot read ~/.claude/cc-smart-dev-kit/mcp-servers.json ("),
    );
    expect(printed.join("\n")).not.toContain("registered again");
  });
});

describe("setup turns Claude Code's auto memory on", () => {
  const SHORT = nativeHomePaths("~/.claude/settings.json");
  const KEY_LINE = `  ~ ${SHORT}: autoMemoryEnabled: (none) -> true`;
  const autoMemoryLines = () =>
    printed.filter((line) => /autoMemoryEnabled|auto memory/.test(line));
  const bytes = (w: ReturnType<typeof world>) => [
    readFileSync(w.paths.settingsFile, "utf8"),
    existsSync(join(w.paths.stateDir, "owned.json")),
  ];

  test("the dry run says what the real run does and writes nothing; a second run has nothing; restore takes it out", async () => {
    const w = world();
    const before = bytes(w);
    expect(await w.setup({ dryRun: true })).toBe(0);
    const dry = autoMemoryLines();
    expect(dry).toEqual([
      KEY_LINE,
      `  · would turn auto memory on: autoMemoryEnabled true in ${SHORT}`,
    ]);
    expect(bytes(w)).toEqual(before);

    printed.length = 0;
    expect(await w.setup()).toBe(0);
    expect(autoMemoryLines()).toEqual([
      KEY_LINE,
      "  · auto memory: on (autoMemoryEnabled set to true by cc-smart-dev-kit); /memory in Claude Code turns it off",
    ]);
    expect(readJson(w.paths.settingsFile).autoMemoryEnabled).toBe(true);

    printed.length = 0;
    expect(await w.setup()).toBe(0);
    expect(printed.join("\n")).toContain("Nothing to change. Setup is up to date");
    expect(autoMemoryLines()).toEqual([]);

    restore(w.paths.stateDir);
    expect(readJson(w.paths.settingsFile).autoMemoryEnabled).toBeUndefined();
  });

  test("the switch variable turns it off: setup warns, as doctor does, and never says it is on", async () => {
    const w = world();
    expect(await w.setup({ env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } })).toBe(0);
    expect(printed).toContain(
      "  ! auto memory is off here: CLAUDE_CODE_DISABLE_AUTO_MEMORY is set in the environment this command runs in; remove CLAUDE_CODE_DISABLE_AUTO_MEMORY from your shell, or from the settings file whose env sets it (a Claude Code session puts those there too); cc-smart-dev-kit doctor in the project's folder names that file",
    );
    expect(printed.join("\n")).not.toContain("auto memory: on");
    // The key is still the kit's: the variable is the person's to remove.
    expect(readJson(w.paths.settingsFile).autoMemoryEnabled).toBe(true);
  });

  test("the switch variable set to 0 forces it on: the person's own false draws no warning", async () => {
    const w = world();
    expect(await w.setup()).toBe(0);
    // The person turns it off by hand after setup wrote it: it is theirs now.
    writeFileSync(
      w.paths.settingsFile,
      JSON.stringify({ ...readJson(w.paths.settingsFile), autoMemoryEnabled: false }),
    );
    printed.length = 0;
    expect(await w.setup()).toBe(0);
    expect(printed.join("\n")).toContain("auto memory is off by your own autoMemoryEnabled");
    printed.length = 0;
    expect(await w.setup({ env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" } })).toBe(0);
    expect(printed).toContain(
      '  · auto memory: on (CLAUDE_CODE_DISABLE_AUTO_MEMORY is "0" in the environment this command runs in, which forces it on whatever autoMemoryEnabled says)',
    );
    expect(printed.join("\n")).not.toContain("auto memory is off");
    expect(readJson(w.paths.settingsFile).autoMemoryEnabled).toBe(false);
  });

  test("a settings file that is not a JSON object stops setup before any write", async () => {
    const w = world();
    writeFileSync(w.paths.settingsFile, "{bad");
    expect(await w.setup()).toBe(1);
    expect(readFileSync(w.paths.settingsFile, "utf8")).toBe("{bad");
    expect(existsSync(join(w.paths.stateDir, "owned.json"))).toBe(false);
  });
});

describe("setup takes back what an older setup left in claude-mem's settings", () => {
  const WORK_STATE = "CLAUDE_MEM_WORK_STATE_ENABLED";
  const MEMORY = "CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED";
  const SHORT = nativeHomePaths("~/.claude-mem/settings.json");
  /** claude-mem's settings.json as it seeds itself (the keys that matter), before any setup. */
  const SEEDED = {
    CLAUDE_MEM_MODEL: "claude-haiku-4-5-20251001",
    CLAUDE_MEM_PROVIDER: "claude",
    [WORK_STATE]: "",
    [MEMORY]: "true",
  };
  type World = ReturnType<typeof world>;

  /** What 6.x setup left: the two start-block switches written "false", owned and tracked. */
  function olderSetup(w: World): string {
    const file = join(w.home, ".claude-mem", "settings.json");
    mkdirSync(join(w.home, ".claude-mem"), { recursive: true });
    writeFileSync(file, JSON.stringify(SEEDED, null, 2), { mode: 0o600 });
    applyManagedJson({
      file,
      stateDir: w.paths.stateDir,
      set: [
        [[WORK_STATE], "false"],
        [[MEMORY], "false"],
      ],
      unchosen: () => true,
    });
    return file;
  }

  /** The lines of the report that name claude-mem or one of its keys. */
  const claudeMemLines = () => printed.filter((line) => /claude-mem|CLAUDE_MEM_/.test(line));
  /** The bytes of the files a dry pass must leave as they are. */
  const bytes = (w: World, file: string) =>
    [file, join(w.paths.stateDir, "owned.json"), join(w.paths.stateDir, "changed.json")].map(
      (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    );

  test("the keys it wrote go: the dry run says what the real run does, and a second run has nothing", async () => {
    const w = world();
    const file = olderSetup(w);
    const backups = nativeHomePaths(
      `~/.claude/cc-smart-dev-kit/backups/${encodeURIComponent(file)}/`,
    );
    const before = bytes(w, file);

    expect(await w.setup({ dryRun: true })).toBe(0);
    const dry = claudeMemLines();
    expect(bytes(w, file)).toEqual(before);

    printed.length = 0;
    expect(await w.setup()).toBe(0);
    const real = claudeMemLines();
    const backup = listBackups(w.paths.stateDir, file).at(-1);
    if (backup === undefined) throw new Error("the real run made no backup");
    expect(real.slice(0, 4)).toEqual([
      `  - ${SHORT}: ${WORK_STATE}: removed (cc-smart-dev-kit set it)`,
      `  - ${SHORT}: ${MEMORY}: removed (cc-smart-dev-kit set it)`,
      `  · ${SHORT}: a copy of the file as it was is in ${backup.path.replace(w.home, "~")}`,
      '  · If you keep claude-mem, its to-do list and memory-use block come back at session start, and its summaries run on its own default, on your Claude login. To avoid that, uninstall claude-mem, or set CLAUDE_MEM_WORK_STATE_ENABLED and CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED to "false" by hand in its settings.',
    ]);
    // The dry run makes no copy: its one different line says where a real run keeps one.
    expect(dry).toEqual(
      real
        .slice(0, 4)
        .map((line, index) =>
          index === 2
            ? `  · ${SHORT}: a real run keeps a copy of the file as it is now in ${backups}`
            : line,
        ),
    );
    // The one sentence of the restart step that is about claude-mem.
    expect(real).toHaveLength(5);
    expect(real[4]).toContain("claude-mem's start hook reads its new settings then too");
    // Everything else in the file stays; the claims and the tracking are gone.
    expect(readJson(file)).toEqual({
      CLAUDE_MEM_MODEL: SEEDED.CLAUDE_MEM_MODEL,
      CLAUDE_MEM_PROVIDER: "claude",
    });
    expect(JSON.stringify(readJson(join(w.paths.stateDir, "owned.json")))).not.toContain(
      "CLAUDE_MEM_",
    );
    expect(Object.keys(readChanged(w.paths.stateDir))).not.toContain(file);

    printed.length = 0;
    expect(await w.setup()).toBe(0);
    expect(printed.join("\n")).toContain("Nothing to change. Setup is up to date");
    expect(claudeMemLines()).toEqual([]);
  });

  test("a clean machine: no line about claude-mem, and no file made for it", async () => {
    const w = world();
    expect(await w.setup()).toBe(0);
    expect(claudeMemLines()).toEqual([]);
    expect(existsSync(join(w.home, ".claude-mem"))).toBe(false);
  });

  test("a key the person changed since stays theirs, and only setup's claim goes", async () => {
    const w = world();
    const file = olderSetup(w);
    writeFileSync(file, JSON.stringify({ ...readJson(file), [MEMORY]: "true" }, null, 2));
    expect(await w.setup()).toBe(0);
    expect(readJson(file)[MEMORY]).toBe("true");
    expect(readJson(file)[WORK_STATE]).toBeUndefined();
    expect(printed).toContain(
      `  · ${SHORT}: ${MEMORY}: changed since cc-smart-dev-kit set it; left alone`,
    );
  });

  /** The one sentence an incomplete take-back adds, after the `!` lines. */
  const INCOMPLETE =
    "what an older cc-smart-dev-kit left in claude-mem's settings was not all taken back";

  test("a file that cannot be read: one ! line, the file whole, every other step done, exit 1", async () => {
    const w = world();
    const file = olderSetup(w);
    writeFileSync(file, "{not json");
    expect(await w.setup()).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("{not json");
    expect(printed.filter((line) => line.includes(`! ${SHORT}: cannot be read`))).toHaveLength(1);
    expect(printed.filter((line) => line.includes(INCOMPLETE))).toHaveLength(1);
    // The verdict is the one place of the rerun step: the ✗ line carries no fix of its own.
    expect(printed.filter((line) => line.includes("run cc-smart-dev-kit setup again"))).toEqual([
      nativeHomePaths(
        "✗ Setup is not finished: do what the ✗ and ! lines above say, then run cc-smart-dev-kit setup again. Each changed file has a backup in ~/.claude/cc-smart-dev-kit/backups/.",
      ),
    ]);
    expect(printed.some((line) => line.includes("Fix: fix what the ! lines"))).toBe(false);
    expect(existsSync(join(w.paths.binDir, "cc-smart-dev-kit"))).toBe(true);
    expect(JSON.stringify(readJson(join(w.paths.stateDir, "owned.json")))).toContain(WORK_STATE);
  });

  test("a dry run that finds a file it cannot read: the ✗ says what a real run would not do, and the verdict says a real run would not finish", async () => {
    const w = world();
    const file = olderSetup(w);
    expect(await w.setup()).toBe(0);
    // Setup took it back; a second older setup's keys come again in a file that cannot be read.
    writeFileSync(
      join(w.paths.stateDir, "owned.json"),
      JSON.stringify({ [file]: [{ path: [WORK_STATE], value: "false" }] }),
    );
    writeFileSync(file, "{not json");
    printed.length = 0;

    // A dry run exits 0, as every dry run does, whatever it finds.
    expect(await w.setup({ dryRun: true })).toBe(0);

    const out = printed.join("\n");
    expect(out).toContain(
      "what an older cc-smart-dev-kit left in claude-mem's settings would not all be taken back",
    );
    expect(out).not.toContain("was not all taken back");
    expect(printed).toContain(
      "✗ A real run would not finish: do what the ✗ and ! lines above say first.",
    );
    expect(out).not.toContain("Nothing to change. Setup is up to date.");
  });

  // Root writes anywhere, so a folder without write permission is no problem for it. Windows
  // has no POSIX modes: chmod cannot make a folder that refuses a write there.
  test.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
    "a write that fails: one line, the file whole and tracked, every other step done, exit 1",
    async () => {
      const w = world();
      const file = olderSetup(w);
      const before = readFileSync(file, "utf8");
      chmodSync(dirname(file), 0o500);
      try {
        expect(await w.setup()).toBe(1);
      } finally {
        chmodSync(dirname(file), 0o700);
      }
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(
        printed.filter((line) => line.includes(`! ${SHORT}: could not be taken back (`)),
      ).toHaveLength(1);
      expect(printed.filter((line) => line.includes(INCOMPLETE))).toHaveLength(1);
      expect(existsSync(join(w.paths.binDir, "cc-smart-dev-kit"))).toBe(true);
      expect(Object.keys(readChanged(w.paths.stateDir))).toContain(file);
    },
  );

  test("the choices file the portal's card wrote is removed, and a dry run leaves it", async () => {
    const w = world();
    const choices = join(w.paths.stateDir, "claude-mem-choices.json");
    writeFileSync(choices, "{}\n");
    expect(await w.setup({ dryRun: true })).toBe(0);
    expect(existsSync(choices)).toBe(true);
    const line = nativeHomePaths(
      `  - ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: removed (the choices made in claude-mem's card of the portal; cc-smart-dev-kit no longer has it)`,
    );
    expect(printed).toContain(line);
    printed.length = 0;
    expect(await w.setup()).toBe(0);
    expect(existsSync(choices)).toBe(false);
    expect(printed).toContain(line);
  });

  test("only the choices file goes: no backup is claimed and no restart is asked for", async () => {
    const w = world();
    expect(await w.setup()).toBe(0);
    writeFileSync(join(w.paths.stateDir, "claude-mem-choices.json"), "{}\n");
    printed.length = 0;
    expect(await w.setup()).toBe(0);
    const out = printed.join("\n");
    expect(out).toContain("claude-mem-choices.json: removed");
    expect(out).toContain("Done: 1 change,");
    expect(out).not.toContain("has a backup");
    expect(out).not.toContain("Start a new Claude Code session");
  });

  test("a claude-mem file that changed: the verdict names the backups, and the restart step names claude-mem", async () => {
    const w = world();
    olderSetup(w);
    expect(await w.setup()).toBe(0);
    const out = printed.join("\n");
    expect(out).toContain(
      nativeHomePaths("Each changed file has a backup in ~/.claude/cc-smart-dev-kit/backups/"),
    );
    expect(out).toContain("claude-mem's start hook reads its new settings then too");
  });

  test("a value a take-over recorded comes back as the person had it", async () => {
    const w = world();
    const file = join(w.home, ".claude-mem", "settings.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...SEEDED, [WORK_STATE]: "false" }, null, 2));
    writeOwnedRecords(w.paths.stateDir, {
      [file]: [takenOverRecord([WORK_STATE], "true", "false")],
    });
    expect(await w.setup()).toBe(0);
    expect(readJson(file)[WORK_STATE]).toBe("true");
    expect(printed).toContain(
      `  ~ ${SHORT}: ${WORK_STATE}: put back as it was before cc-smart-dev-kit took it over`,
    );
  });
});

describe("setup takes back what an older setup left for Serena", () => {
  /**
   * What an older setup left: `serena` in Claude Code's own config, naming its context file —
   * recorded as setup's own when `ours` — the context as a tracked whole file, and the
   * serena-root records.
   */
  function olderSerena(w: ReturnType<typeof world>, ours: boolean) {
    const where = serenaLeftoverPaths(w.paths);
    const json = JSON.stringify({
      args: ["serena", "start-mcp-server", "--context", where.contextFile],
      command: "uvx",
    });
    writeFileSync(
      w.paths.userConfigFile,
      JSON.stringify({ mcpServers: { serena: JSON.parse(json) } }),
    );
    if (ours) recordMcpServer(w.paths.stateDir, "serena", json, "2026-10-01T00:00:00.000Z");
    writeManagedFile(where.contextFile, "single_project: false\n", {
      kind: "whole-file",
      newFileMode: 0o644,
      stateDir: w.paths.stateDir,
    });
    mkdirSync(where.recordDir, { recursive: true });
    writeFileSync(join(where.recordDir, "11111111-2222-3333-4444-555555555555.txt"), "unknown");
    return where;
  }

  const CONTEXT_REMOVED = nativeHomePaths(
    "  - ~/.local/share/cc-smart-dev-kit/serena/contexts/worktree.yml: removed (Serena's context; Serena is retired in 0.6.0)",
  );
  const FOLDER_REMOVED = nativeHomePaths(
    "  - ~/.local/share/cc-smart-dev-kit/serena/: removed (Serena's folder, empty now)",
  );
  const RECORDS_REMOVED = nativeHomePaths(
    "  - ~/.claude/cc-smart-dev-kit/serena-root/: removed (the serena-root hook's records; Serena is retired in 0.6.0)",
  );
  const KEPT = nativeHomePaths(
    "  · ~/.local/share/cc-smart-dev-kit/serena/contexts/worktree.yml: left in place: serena still starts Serena with it",
  );

  test("its own registration through `claude mcp remove`, then the context file and the records", async () => {
    const w = world();
    const where = olderSerena(w, true);
    expect(await w.setup()).toBe(0);
    expect(w.mcpCalls()).toContain("claude mcp remove serena --scope user");
    expect(printed).toContain("  - MCP server serena removed from your user config");
    expect(printed).toContain(CONTEXT_REMOVED);
    expect(printed).toContain(FOLDER_REMOVED);
    expect(printed).toContain(RECORDS_REMOVED);
    expect(readMcpRecords(w.paths.stateDir).serena).toBeUndefined();
    expect(existsSync(where.folder)).toBe(false);
    expect(existsSync(where.recordDir)).toBe(false);
    expect(readChanged(w.paths.stateDir)[where.contextFile]).toBeUndefined();
  });

  test("a serena of the person's own: no command runs, and the file it starts with stays", async () => {
    const w = world();
    const where = olderSerena(w, false);
    expect(await w.setup()).toBe(0);
    expect(w.mcpCalls().filter((call) => call.includes("serena"))).toEqual([]);
    expect(printed).toContain(KEPT);
    expect(printed).not.toContain(CONTEXT_REMOVED);
    expect(existsSync(where.contextFile)).toBe(true);
    // The plugin's own records go all the same: nothing of the person's reads them.
    expect(printed).toContain(RECORDS_REMOVED);
    expect(existsSync(where.recordDir)).toBe(false);
  });

  test("a `claude mcp remove` that fails: the registration, its record and the file it names all stay; exit 1", async () => {
    const w = world({
      bins: {
        claude: [
          'case "$*" in "mcp remove serena --scope user") echo "remove failed" >&2; exit 1 ;; esac',
          "exit 0",
        ].join("\n"),
      },
    });
    const where = olderSerena(w, true);
    expect(await w.setup()).toBe(1);
    expect(printed).toContain("  ! $ claude mcp remove serena --scope user failed (remove failed)");
    expect(printed).toContain(KEPT);
    expect(existsSync(where.contextFile)).toBe(true);
    expect(readMcpRecords(w.paths.stateDir).serena).toBeDefined();
  });

  test("--dry-run: each step is shown, and nothing is run or removed", async () => {
    const w = world();
    const where = olderSerena(w, true);
    expect(await w.setup({ dryRun: true })).toBe(0);
    expect(printed).toContain("  $ claude mcp remove serena --scope user");
    expect(printed).toContain(CONTEXT_REMOVED);
    expect(printed).toContain(FOLDER_REMOVED);
    expect(printed).toContain(RECORDS_REMOVED);
    expect(printed).toContain("Dry run: nothing was written or run.");
    expect(w.mcpCalls()).toEqual([]);
    expect(existsSync(where.contextFile)).toBe(true);
    expect(existsSync(where.recordDir)).toBe(true);
    expect(readMcpRecords(w.paths.stateDir).serena).toBeDefined();
  });
});

describe("D33: setup lists the repos that still carry a retired worktree piece", () => {
  /** A repo a saved session of this machine worked in, with a retired field in its config. */
  function oldRepo(w: ReturnType<typeof world>): { dir: string; config: string } {
    const config = JSON.stringify({ worktrees: { base: "main", prefix: "app-wt-" } });
    const dir = project({});
    writeFileSync(join(dir, ".claude", "cc-smart-dev-kit.json"), config);
    const folder = join(w.paths.projectsDir, "-old-repo");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "s1.jsonl"), `${JSON.stringify({ cwd: dir, type: "user" })}\n`);
    return { config, dir };
  }

  /** The line one such repo gets: the file as this system writes it, and the folder quoted on Windows. */
  function retiredLine(dir: string): string {
    const folder = process.platform === "win32" ? `'${dir}'` : dir;
    return `  ! ${dir} still has worktrees.prefix in ${nativePath(".claude/cc-smart-dev-kit.json")}, retired in 1.0.0: cd ${folder} && cc-smart-dev-kit project init`;
  }

  test("D33: every run names each such repo once, with the fix; the repo itself is not changed", async () => {
    const w = world({ git: true });
    const { config, dir } = oldRepo(w);
    const line = retiredLine(dir);
    expect(await w.setup({ env: cleanGitEnv() })).toBe(0);
    expect(printed.filter((printedLine) => printedLine === line)).toHaveLength(1);
    printed.length = 0;
    // A second run, with nothing else to change, still says it.
    expect(await w.setup({ env: cleanGitEnv() })).toBe(0);
    expect(changeLines()).toEqual([]);
    expect(printed.join("\n")).toContain("Nothing to change. Setup is up to date");
    expect(printed).toContain(line);
    expect(readFileSync(join(dir, ".claude", "cc-smart-dev-kit.json"), "utf8")).toBe(config);
  });

  test("D33: --dry-run names it too", async () => {
    const w = world({ git: true });
    const { dir } = oldRepo(w);
    expect(await w.setup({ dryRun: true, env: cleanGitEnv() })).toBe(0);
    expect(printed).toContain(retiredLine(dir));
    expect(printed).toContain("Dry run: nothing was written or run.");
  });
});

describe("pathStep", () => {
  test("a bin folder under a home folder whose name starts with .. is written from $HOME", () => {
    const paths = { ...cliPaths({ HOME: "/home/user" }), binDir: "/home/user/..local/bin" };
    expect(pathStep(paths, "linux", { SHELL: "/bin/bash" })).toEqual({
      text: "Add ~/..local/bin to your PATH, so the cc-smart-dev-kit command works: add this line to ~/.bashrc, then open a new terminal:",
      command: 'export PATH="$HOME/..local/bin:$PATH"',
    });
  });

  test("a bin folder outside the home folder is written in full", () => {
    const paths = { ...cliPaths({ HOME: "/home/user" }), binDir: "/opt/kit/bin" };
    expect(pathStep(paths, "linux", { SHELL: "/bin/bash" })).toEqual({
      text: "Add /opt/kit/bin to your PATH, so the cc-smart-dev-kit command works: add this line to ~/.bashrc, then open a new terminal:",
      command: 'export PATH="/opt/kit/bin:$PATH"',
    });
  });
});

describe("setup on Windows: the sign-in task", () => {
  /** A fake PowerShell that takes every task command, and what it was given. */
  function signinWorld(answer: boolean | null) {
    const scripts: string[] = [];
    const questions: string[] = [];
    const w = world({ platform: "win32" });
    const task = { refused: false };
    const signin = {
      runner: (argv: string[]) => {
        scripts.push(argv.at(-1) ?? "");
        return task.refused
          ? { exitCode: 1, output: "Access is denied" }
          : { exitCode: 0, output: "" };
      },
      account: "PC\\me",
      confirm:
        answer === null
          ? null
          : (question: string) => {
              questions.push(question);
              return answer;
            },
    };
    const setup = async (extra: Partial<SetupOptions> = {}) => {
      printed.length = 0;
      await w.setup({ signin, ...extra });
      return printed.join("\n");
    };
    const registered = () =>
      scripts.filter((script) => script.startsWith("Register-ScheduledTask")).length;
    return { paths: w.paths, questions, registered, scripts, setup, task };
  }

  test("asked once with yes: the task is registered, and a later setup leaves it alone", async () => {
    const s = signinWorld(true);
    expect(await s.setup()).toContain(
      "task cc-smart-dev-kit-signin: your sessions come back at your next sign-in",
    );
    expect(s.questions).toEqual(["Bring your sessions back when you sign in to Windows?"]);
    expect(s.registered()).toBe(1);
    expect(readAnswer(s.paths.stateDir)).toBe("yes");
    expect(await s.setup()).not.toContain("cc-smart-dev-kit-signin");
    expect(s.questions).toHaveLength(1);
    expect(s.registered()).toBe(1);
  });

  test("no is kept: nothing is registered and it is not asked again", async () => {
    const s = signinWorld(false);
    expect(await s.setup()).toContain("left off (you said no)");
    expect(readAnswer(s.paths.stateDir)).toBe("no");
    await s.setup();
    await s.setup({ yes: true });
    expect(s.questions).toHaveLength(1);
    expect(s.scripts).toEqual([]);
  });

  test("--yes takes the default without asking", async () => {
    const s = signinWorld(null);
    await s.setup({ yes: true });
    expect(s.registered()).toBe(1);
  });

  test("no terminal: not asked, not registered, and asked at a later setup", async () => {
    const s = signinWorld(null);
    expect(await s.setup()).toContain("not asked without a terminal");
    expect(s.scripts).toEqual([]);
    expect(readAnswer(s.paths.stateDir)).toBeNull();
  });

  test("--dry-run says it would ask, and asks and writes nothing", async () => {
    const s = signinWorld(true);
    expect(await s.setup({ dryRun: true })).toContain("would ask (yes is the default)");
    expect(await s.setup({ dryRun: true, yes: true })).toContain(
      "the task that brings your sessions back at sign-in",
    );
    expect(s.questions).toEqual([]);
    expect(s.scripts).toEqual([]);
    expect(readAnswer(s.paths.stateDir)).toBeNull();
  });

  test("a refused registration is a failure with its fix, and the next setup asks again", async () => {
    const s = signinWorld(true);
    s.task.refused = true;
    const text = await s.setup();
    expect(text).toContain("Access is denied");
    expect(text).toContain("cc-smart-dev-kit signin on");
    expect(readAnswer(s.paths.stateDir)).toBeNull();
    s.task.refused = false;
    await s.setup();
    expect(s.questions).toHaveLength(2);
    expect(s.registered()).toBe(2);
  });

  test("on another system there is no question", async () => {
    const s = signinWorld(true);
    await s.setup({ machine: world().machine });
    expect(s.questions).toEqual([]);
    expect(s.scripts).toEqual([]);
  });
});

describe("setup and a retired MCP server", () => {
  test("sequential-thinking it registered: a dry run only says it, setup takes it back, a second run changes nothing", async () => {
    const w = world();
    const config = w.paths.userConfigFile;
    const registered = {
      args: ["-y", "@modelcontextprotocol/server-sequential-thinking@1.0.0"],
      command: "bunx",
    };
    recordMcpServer(w.paths.stateDir, "sequential-thinking", JSON.stringify(registered), "then");
    writeFileSync(config, JSON.stringify({ mcpServers: { "sequential-thinking": registered } }));
    // `claude mcp` in JavaScript: the world's fakes are `sh` scripts, which Windows cannot start.
    const removed: string[] = [];
    const { run, which } = w.machine;
    w.machine.which = (command) => (command === "claude" ? command : which(command));
    w.machine.run = (argv, options) => {
      const [program, group, verb] = argv;
      if (program !== "claude" || group !== "mcp") return run(argv, options);
      const servers = readJson(config).mcpServers;
      if (verb === "remove") {
        removed.push(argv[3] ?? "");
        delete servers[argv[3] ?? ""];
      } else servers[argv[5] ?? ""] = JSON.parse(argv[6] ?? "");
      writeFileSync(config, JSON.stringify({ mcpServers: servers }));
      return { exitCode: 0, output: "" };
    };

    expect(await w.setup({ dryRun: true })).toBe(0);
    expect(printed).toContain("  $ claude mcp remove sequential-thinking --scope user");
    expect(removed).toEqual([]);

    expect(await w.setup()).toBe(0);
    expect(removed).toEqual(["sequential-thinking"]);
    expect(readJson(config).mcpServers["sequential-thinking"]).toBeUndefined();
    expect(readMcpRecords(w.paths.stateDir)["sequential-thinking"]).toBeUndefined();

    printed.length = 0;
    expect(await w.setup()).toBe(0);
    expect(printed.join("\n")).not.toContain("sequential-thinking");
    expect(removed).toHaveLength(1);
  });
});
