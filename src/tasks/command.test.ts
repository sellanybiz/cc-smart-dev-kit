import { expect, setDefaultTimeout, test } from "bun:test";
import { delimiter, dirname, join } from "node:path";
import { COMMAND } from "../build-info";
import { writeSessionRecord } from "../testing/hooks";
import { subprocessGuard } from "../testing/port-guard";
import { cleanGitEnv, git, tempDir } from "../testing/temp";
import { PROCESS_TEST_TIMEOUT_MS } from "../testing/timeouts";

setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

const CLI = join(import.meta.dir, "../entries/cli.ts");
test("task command creates, lists, completes and checks as a process", async () => {
  const home = tempDir();
  const cwd = tempDir();
  git(cwd, "init", "-b", "main");
  git(cwd, "commit", "--allow-empty", "-m", "initial");
  const guard = subprocessGuard();
  const env = {
    ...cleanGitEnv(),
    ...guard.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    PATH: [dirname(process.execPath), dirname(Bun.which("git") ?? "/usr/bin/git")].join(delimiter),
  };
  async function run(...args: string[]) {
    const process = Bun.spawn([Bun.which("bun") ?? "bun", ...guard.args, CLI, "task", ...args], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      code: await process.exited,
      text: await new Response(process.stdout).text(),
      error: await new Response(process.stderr).text(),
    };
  }
  expect(await run("add", "Read the result")).toEqual({
    code: 0,
    text: '#1 "Read the result"\n',
    error: "",
  });
  expect(await run("list")).toEqual({ code: 0, text: "#1 [pending] Read the result\n", error: "" });
  expect(
    (
      await run(
        "add",
        "Bound",
        "--agent",
        "builder-a",
        "--branch",
        "phase-a",
        "--worktree",
        "/tmp/phase-a",
        "--base",
        "abc123",
      )
    ).code,
  ).toBe(0);
  expect((await run("show", "#2")).text).toContain(
    "Agent: builder-a\nBranch: phase-a\nWorktree: /tmp/phase-a\nBase: abc123",
  );
  expect(
    (
      await run(
        "set",
        "#2",
        "--agent",
        "builder-b",
        "--branch",
        "phase-b",
        "--worktree",
        "/tmp/phase-b",
        "--base",
        "def456",
      )
    ).code,
  ).toBe(0);
  expect(
    (
      await run(
        "start",
        "#2",
        "--agent",
        "builder-c",
        "--branch",
        "phase-c",
        "--worktree",
        "/tmp/phase-c",
        "--base",
        "fedcba",
      )
    ).code,
  ).toBe(0);
  expect((await run("show", "#2")).text).toContain(
    "Agent: builder-c\nBranch: phase-c\nWorktree: /tmp/phase-c\nBase: fedcba",
  );
  expect(await run("done", "#1")).toEqual({
    code: 0,
    text: '#1 "Read the result" · done\n',
    error: "",
  });
  expect(await run("check")).toEqual({
    code: 0,
    text: "Deploy tasks: no problems found.\n",
    error: "",
  });
  expect(
    (
      await run(
        "add",
        "Check a missing path",
        "--kind",
        "prod",
        "--deploy",
        "before",
        "--type",
        "blocking",
        "--ref",
        "missing.sql",
      )
    ).code,
  ).toBe(0);
  expect((await run("check")).code).toBe(1);
  expect(await run("take", "#2")).toEqual({
    code: 1,
    text: "",
    error: "take needs a resolvable calling session\n",
  });
  // A usage mistake: one line on stderr and where the help is, never the whole usage.
  expect(await run("list", "--typo")).toEqual({
    code: 2,
    text: "",
    error: "Unknown option: --typo\nSee: cc-smart-dev-kit task --help\n",
  });
  // A refused call: its reason on stderr, exit 1.
  expect(await run("done", "#9")).toEqual({ code: 1, text: "", error: "Task not found: #9\n" });
});

test("task command holds the plan shape: a phase starts with tasks, a step closes with proof, a plan holds a waiting task", async () => {
  const home = tempDir();
  const cwd = tempDir();
  git(cwd, "init", "-b", "main");
  git(cwd, "commit", "--allow-empty", "-m", "initial");
  const guard = subprocessGuard();
  const env = {
    ...cleanGitEnv(),
    ...guard.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    PATH: [dirname(process.execPath), dirname(Bun.which("git") ?? "/usr/bin/git")].join(delimiter),
  };
  async function run(...args: string[]) {
    const process = Bun.spawn([Bun.which("bun") ?? "bun", ...guard.args, CLI, "task", ...args], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      code: await process.exited,
      text: await new Response(process.stdout).text(),
      error: await new Response(process.stderr).text(),
    };
  }
  expect((await run("add", "The plan", "--plan", "p")).code).toBe(0);
  expect((await run("add", "An area", "--plan", "p", "--phase", "A")).code).toBe(0);
  // A phase with no task does not start; the refusal names the call that adds one.
  expect(await run("start", "#2")).toEqual({
    code: 1,
    text: "",
    error:
      '#2 "An area" has no tasks: add its steps first, each with its done-check (task_create with parent "#2"), then start it\n',
  });
  expect((await run("add", "A step", "--parent", "#2")).code).toBe(0);
  expect((await run("start", "#2")).code).toBe(0);
  // A step closes with its proof: evidence to finish, a note to drop.
  expect((await run("done", "#3")).error).toContain("a step closes done with evidence");
  expect((await run("drop", "#3")).error).toContain("a step is dropped with a note");
  expect((await run("done", "#3", "--evidence", "ran the check: ok")).code).toBe(0);
  // A plan holds a task that waits there for a phase.
  expect(await run("add", "A later ask", "--parent", "#1")).toEqual({
    code: 0,
    text: '#4 "A later ask" under #1\n',
    error: "",
  });
  expect((await run("done", "#2")).code).toBe(0);
  expect((await run("done", "#1")).error).toBe("open tasks: #4 A later ask\n");
});

/** `task <args>` run as its own process in a fresh repo with its own home: its exit code and output. */
/**
 * The task command as a process in a fresh repo. With `session`, a live-session record names this
 * test's process, so every command runs as that Claude session (`callerOf` finds its ancestor).
 */
function taskCli(session?: string) {
  const home = tempDir();
  const cwd = tempDir();
  git(cwd, "init", "-b", "main");
  git(cwd, "commit", "--allow-empty", "-m", "initial");
  const guard = subprocessGuard();
  const env = {
    ...cleanGitEnv(),
    ...guard.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    PATH: [dirname(process.execPath), dirname(Bun.which("git") ?? "/usr/bin/git")].join(delimiter),
  };
  if (session !== undefined) writeSessionRecord(env, { sessionId: session, cwd, name: session });
  return async (...args: string[]) => {
    const child = Bun.spawn([Bun.which("bun") ?? "bun", ...guard.args, CLI, "task", ...args], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      code: await child.exited,
      text: await new Response(child.stdout).text(),
      error: await new Response(child.stderr).text(),
    };
  };
}

test("task command sets a plan's files with --path, replaces them on set, and clears them with --no-files", async () => {
  const run = taskCli();
  expect(
    (await run("add", "The plan", "--plan", "p", "--path", "src/a/", "--path", "./docs/x.md")).code,
  ).toBe(0);
  expect((await run("show", "#1")).text).toContain("Files: docs/x.md, src/a/");
  expect((await run("set", "#1", "--path", "lib/")).code).toBe(0);
  expect((await run("show", "#1")).text).toContain("Files: lib/\n");
  expect((await run("set", "#1", "--no-files")).code).toBe(0);
  expect((await run("show", "#1")).text).not.toContain("Files:");
  // A refusal comes back as the command's failure, with the fix.
  expect((await run("set", "#1", "--path", "../out")).error).toBe(
    'file "../out" goes up with "..": list the path from the repository root\n',
  );
  expect((await run("set", "#1", "--path", "x", "--no-files")).code).toBe(2);
  // A wildcard overlaps nothing, so it is refused as in plans.mergeFiles, on a set and on an add.
  expect((await run("set", "#1", "--path", "src/*.ts")).error).toContain(
    "holds a pattern character",
  );
  expect((await run("add", "Wild plan", "--plan", "w", "--path", "src/?.ts")).error).toContain(
    "holds a pattern character",
  );
  // A task is no plan: it holds no file list.
  expect((await run("add", "Loose task")).code).toBe(0);
  expect((await run("set", "#2", "--path", "x")).error).toContain(
    "only a plan task has a file list",
  );
});

test("task command stacks a plan on another with --stacked-on and clears it with --no-stack", async () => {
  // Only the lead of both plans stacks one: a terminal with no session leads none.
  const terminal = taskCli();
  expect((await terminal("add", "Base plan", "--plan", "p")).code).toBe(0);
  expect((await terminal("add", "Built on p", "--plan", "q", "--stacked-on", "p")).error).toBe(
    '#2 "Built on p" cannot be stacked on "p": #2 "Built on p" and #1 "Base plan" are not led by this session. A plan is stacked only on another plan of the same lead, whose branch it is built on\n',
  );
  const run = taskCli("lead");
  expect((await run("add", "Base plan", "--plan", "p")).code).toBe(0);
  expect((await run("add", "Built on p", "--plan", "q", "--stacked-on", "p")).code).toBe(0);
  expect((await run("show", "#2")).text).toContain(
    '#2 "Built on p" [plan · pending · stacked on p]',
  );
  expect((await run("set", "#2", "--stacked-on", "q")).error).toBe(
    '#2 "Built on p" cannot be stacked on itself\n',
  );
  expect((await run("set", "#2", "--no-stack")).text).toBe('#2 "Built on p" · pending\n');
  expect((await run("set", "#2", "--stacked-on", "p", "--no-stack")).code).toBe(2);
});

test("task import claude-mem is gone: an unknown word, exit 2, the usage line", async () => {
  expect(await taskCli()("import", "claude-mem")).toEqual({
    code: 2,
    text: "",
    error: `Unknown task command: import\nSee: ${COMMAND} task --help\n`,
  });
});
