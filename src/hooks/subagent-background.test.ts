/**
 * The subagent-background hook: a subagent never hands back while background work it started
 * still runs. The Claude Code side — SubagentStop fires with the task still running, its
 * `background_tasks` is the SESSION's list, and `{"decision":"block","reason":…}` makes the
 * subagent continue with that reason — is proved offline on 2.1.308 and recorded in
 * `docs/claude-code-contract.md` § Hooks.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { hookEnv, makeRepo, runHook, writeClaudeFile } from "../testing/hooks";
import { tempDir } from "../testing/temp";
import { subagentBackgroundHook } from "./specs";
import { HAND_BACK_REASON } from "./subagent-background";

const SESSION = "11111111-2222-3333-4444-555555555555";
const AGENT = "0a1b2c3d4e5f60718";
const CHILD = "f00dfeedcafebeef1";

/** The stop's whole answer, written by hand: a plain reason, and no context. */
const BLOCK = JSON.stringify({
  decision: "block",
  reason: "Your background work is still running: wait for it or stop it, then report.",
});

/** The task entry a background shell leaves in `background_tasks` (2.1.308). */
const SHELL_TASK = {
  id: "shell1234",
  type: "shell",
  status: "running",
  description: "the tests",
  command: "bun test",
};

/** A repo with the project's file, so the hook is on. */
function repoWithConfig(): string {
  const repo = makeRepo();
  writeClaudeFile(repo, "cc-smart-dev-kit.json", {});
  return repo;
}

/**
 * One tool result the agent's transcript holds: the assistant's `tool_use` line and the
 * `user` line that answers it, the way Claude Code writes them (`docs/claude-code-contract.md`
 * § Hooks). `tool` is the call that produced the result — the hook counts an id only in a
 * result of the agent's own Bash or Agent call.
 */
interface ToolResult {
  text: string;
  tool?: "Agent" | "Bash" | "Monitor" | "PowerShell" | "Read";
  /** True to write the result's `content` as text blocks (the shape a real Agent result has). */
  blocks?: boolean;
}

/**
 * A subagent transcript with the given tool results, written the way Claude Code writes one:
 * every line carries the agent's own `agentId`.
 */
function transcript(...said: Array<string | ToolResult>): string {
  const path = join(tempDir("subagent-transcript"), "agent.jsonl");
  const lines: string[] = [];
  said.forEach((one, index) => {
    const result: ToolResult = typeof one === "string" ? { text: one } : one;
    const id = `toolu_${index + 1}`;
    lines.push(
      JSON.stringify({
        type: "assistant",
        agentId: AGENT,
        message: {
          content: [
            { type: "tool_use", id, name: result.tool ?? "Bash", input: { command: "sleep 60" } },
          ],
        },
      }),
    );
    lines.push(
      JSON.stringify({
        type: "user",
        agentId: AGENT,
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: id,
              content: result.blocks === true ? [{ type: "text", text: result.text }] : result.text,
            },
          ],
        },
      }),
    );
  });
  writeFileSync(path, lines.map((line) => `${line}\n`).join(""));
  return path;
}

/** A transcript holding one plain prompt line (the brief the agent started from). */
function prompt(text: string): string {
  const path = join(tempDir("subagent-transcript"), "agent.jsonl");
  writeFileSync(
    path,
    `${JSON.stringify({
      type: "user",
      agentId: AGENT,
      message: { content: [{ type: "text", text }] },
    })}\n`,
  );
  return path;
}

/** A SubagentStop input for `repo`, with the fields a test overrides. */
function stop(repo: string, overrides: Record<string, unknown> = {}) {
  return {
    hook_event_name: "SubagentStop",
    session_id: SESSION,
    cwd: repo,
    agent_id: AGENT,
    agent_type: "general-purpose",
    stop_hook_active: false,
    ...overrides,
  };
}

describe("the hook", () => {
  test("it blocks once, with the plain reason and no context, when its own background work is still running", async () => {
    const repo = repoWithConfig();
    const result = await runHook(
      subagentBackgroundHook,
      stop(repo, {
        agent_transcript_path: transcript(
          "Command running in background with ID: shell1234. Output is being written to: /tmp/claude/tasks/shell1234.output.",
        ),
        background_tasks: [SHELL_TASK],
      }),
      hookEnv(),
    );
    expect(result).toEqual({ stdout: BLOCK });
    // Never `additionalContext`: a Stop-family hook's context keeps the turn going by itself
    // (`.claude/rules/hooks-guards.md` § Fail safe), and the block's reason is the whole message.
    expect(result.stdout).not.toContain("additionalContext");
    expect(HAND_BACK_REASON).toBe(
      "Your background work is still running: wait for it or stop it, then report.",
    );
  });

  // Each wording as a 2.1.358 result has it, with what Claude Code may write around it: the
  // command's own output before it, a note about the folder after it.
  const MOVED: Array<[string, string]> = [
    ["started there", "Command running in background with ID: shell1234."],
    [
      "moved by the person",
      "Command was manually backgrounded by user with ID: shell1234. Output is being written to: C:\\tmp\\shell1234.output.",
    ],
    [
      "moved after a time, below the output so far",
      "ran 12 of 40 tests\nCommand was moved to the background (ID: shell1234) after running for 180s. Output is being written to: /tmp/shell1234.output.",
    ],
    [
      "moved for a waiting message",
      "Command was moved to the background (ID: shell1234) so that a message that arrived while it was running can reach you; it was not interrupted. Output is being written to: /tmp/shell1234.output.",
    ],
    [
      "moved at its timeout",
      "Command did not complete within its 178s timeout and was moved to the background (ID: shell1234). Output is being written to: /tmp/shell1234.output.\nSession cwd remains /repo — directory changes made by the background command do not apply to it.",
    ],
  ];

  describe.each(["Bash", "PowerShell"] as const)("a %s command in the background", (tool) => {
    test.each(MOVED)("%s: the agent's own work, so it blocks", async (_how, text) => {
      const repo = repoWithConfig();
      const result = await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript({ text, tool }),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      );
      expect(result).toEqual({ stdout: BLOCK });
    });
  });

  test("a Monitor it started and left running is its background work", async () => {
    const repo = repoWithConfig();
    const text =
      "Monitor started (task shell1234, expires in 1m unless the source ends first; you get one notice at expiry). You will be notified on each event.";
    const input = stop(repo, {
      agent_transcript_path: transcript({ text, tool: "Monitor" }),
      background_tasks: [{ ...SHELL_TASK, type: "monitor" }],
    });
    expect(await runHook(subagentBackgroundHook, input, hookEnv())).toEqual({ stdout: BLOCK });
  });

  test("the last wording of a result is Claude Code's: an id the command's output printed is not the agent's", async () => {
    // The command printed a log that holds another task's line, then went to the background.
    const repo = repoWithConfig();
    const env = hookEnv();
    const input = stop(repo, {
      agent_transcript_path: transcript(
        "Command running in background with ID: mainshell. Output is being written to: /tmp/a.\nCommand was moved to the background (ID: shell1234) after running for 180s. Output is being written to: /tmp/b.",
      ),
      background_tasks: [SHELL_TASK, { ...SHELL_TASK, id: "mainshell" }],
    });
    expect(await runHook(subagentBackgroundHook, input, env)).toEqual({ stdout: BLOCK });
    expect((await runHook(subagentBackgroundHook, input, env)).stderr).toContain(
      "background work of this agent (shell1234) is still running",
    );
  });

  test("a wording quoted in the middle of a line of output is no launch: no block", async () => {
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript(
            'notes.md:12: "Command running in background with ID: shell1234"',
          ),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("none when nothing is in flight", async () => {
    const repo = repoWithConfig();
    const path = transcript("Command running in background with ID: shell1234.");
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, { agent_transcript_path: path, background_tasks: [] }),
        hookEnv(),
      ),
    ).toEqual({});
    // No field at all is the same as an empty array.
    expect(
      await runHook(subagentBackgroundHook, stop(repo, { agent_transcript_path: path }), hookEnv()),
    ).toEqual({});
  });

  test("never twice: the stop its own block caused (stop_hook_active) is silent", async () => {
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          stop_hook_active: true,
          agent_transcript_path: transcript("Command running in background with ID: shell1234."),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("only its own work counts: a task of the session it did not start is none of its business", async () => {
    // The session's own background shell (proved on 2.1.308: a foreground subagent's stop
    // lists it). The subagent's transcript never names that id.
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript("echo hi"),
          background_tasks: [
            {
              id: "mainshell",
              type: "shell",
              status: "running",
              description: "the main session's dev server",
              command: "sleep 60",
            },
          ],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("a background subagent's own entry in the list is not its background work", async () => {
    // A subagent launched in the background appears in its own stop's list, and its transcript
    // carries its own id as `agentId` on every line: without the self-exclusion it would
    // match itself and block every background subagent.
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript("echo hi"),
          background_tasks: [
            {
              id: AGENT,
              type: "subagent",
              status: "running",
              description: "proof agent",
              agent_type: "general-purpose",
            },
          ],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("a child agent it launched in the background counts as its background work", async () => {
    const repo = repoWithConfig();
    const result = await runHook(
      subagentBackgroundHook,
      stop(repo, {
        agent_transcript_path: transcript({
          blocks: true,
          text: `Async agent launched successfully. agentId: ${CHILD} (internal ID - do not mention to the user.)`,
          tool: "Agent",
        }),
        background_tasks: [
          {
            id: CHILD,
            type: "subagent",
            status: "running",
            description: "the searches",
            agent_type: "Explore",
          },
        ],
      }),
      hookEnv(),
    );
    expect(result).toEqual({ stdout: BLOCK });
  });

  test("F2b-4: the parent's background id in the brief is not work this agent started: no block", async () => {
    // The brief says what the parent waits on, so its id appears in the agent's text. A plain
    // substring over the transcript would block the hand-back, and the reason ("wait for it or
    // stop it") could make the agent stop the parent's work.
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: prompt(
            `Your task: build the phase. The parent's tests run in the background (task shell1234); do not wait for it.`,
          ),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("F2b-4: an id a file the agent read names is not a task it started: no block", async () => {
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript({
            text: "notes.md\n- the lead's background task shell1234 writes /tmp/out.log\n",
            tool: "Read",
          }),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
    // Even a Bash result that merely mentions the id is no background launch of this agent.
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript("echo shell1234"),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("F2b-4: a child agent's id in a non-Agent result is not a launch of it: no block", async () => {
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript({
            text: `grep found: agentId: ${CHILD} in the log`,
            tool: "Bash",
          }),
          background_tasks: [
            {
              id: CHILD,
              type: "subagent",
              status: "running",
              description: "the searches",
              agent_type: "Explore",
            },
          ],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("a transcript it was not told, or cannot read, is no block: it cannot tell whose work it is", async () => {
    const repo = repoWithConfig();
    // No path in the input.
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, { background_tasks: [SHELL_TASK] }),
        hookEnv(),
      ),
    ).toEqual({});
    // A path that is not a file.
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: join(tempDir("missing-transcript"), "agent.jsonl"),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  test("a task entry without a string id is ignored", async () => {
    const repo = repoWithConfig();
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript("echo hi"),
          background_tasks: [{ type: "shell", status: "running" }, "not-a-task"],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });

  describe("one block per background task, not one per stop", () => {
    /** The stop of an agent whose transcript shows it started `shell`, still in the list. */
    const stopWith = (repo: string, shell: string, overrides: Record<string, unknown> = {}) =>
      stop(repo, {
        agent_transcript_path: transcript(`Command running in background with ID: ${shell}.`),
        background_tasks: [{ ...SHELL_TASK, id: shell }],
        ...overrides,
      });

    test("a re-woken agent stops again with stop_hook_active false: the second stop goes through, saying why", async () => {
      // Claude Code wakes the agent when its task reports, and the new stop carries
      // `stop_hook_active: false`: the same block and report used to repeat 4 or 5 times.
      const repo = repoWithConfig();
      const env = hookEnv();
      expect(await runHook(subagentBackgroundHook, stopWith(repo, "shell1234"), env)).toEqual({
        stdout: BLOCK,
      });
      expect(await runHook(subagentBackgroundHook, stopWith(repo, "shell1234"), env)).toEqual({
        stderr:
          "cc-smart-dev-kit subagent-background: background work of this agent (shell1234) is still running, and it was told once: this stop goes through.",
      });
      // And it stays through: the record holds.
      expect(await runHook(subagentBackgroundHook, stopWith(repo, "shell1234"), env)).toEqual({
        stderr:
          "cc-smart-dev-kit subagent-background: background work of this agent (shell1234) is still running, and it was told once: this stop goes through.",
      });
    });

    test("a new background task of the same agent is blocked once more", async () => {
      const repo = repoWithConfig();
      const env = hookEnv();
      expect((await runHook(subagentBackgroundHook, stopWith(repo, "shell1234"), env)).stdout).toBe(
        BLOCK,
      );
      expect((await runHook(subagentBackgroundHook, stopWith(repo, "shell5678"), env)).stdout).toBe(
        BLOCK,
      );
      expect(
        (await runHook(subagentBackgroundHook, stopWith(repo, "shell5678"), env)).stdout,
      ).toBeUndefined();
    });

    test("another agent with the same task id is its own record", async () => {
      const repo = repoWithConfig();
      const env = hookEnv();
      await runHook(subagentBackgroundHook, stopWith(repo, "shell1234"), env);
      const other = stopWith(repo, "shell1234", { agent_id: "9f8e7d6c5b4a39281" });
      expect((await runHook(subagentBackgroundHook, other, env)).stdout).toBe(BLOCK);
    });

    test("a record that cannot be kept lets the stop through: a subagent must always be able to finish", async () => {
      const repo = repoWithConfig();
      const env = hookEnv();
      // The record's folder is a file, so nothing can be written there.
      mkdirSync(cliPaths(env).stateDir, { recursive: true });
      writeFileSync(join(cliPaths(env).stateDir, "subagent-background"), "not a folder");
      const result = await runHook(subagentBackgroundHook, stopWith(repo, "shell1234"), env);
      expect(result.stdout).toBeUndefined();
      expect(result.stderr).toStartWith("cc-smart-dev-kit subagent-background: ");
    });
  });

  test("off with no cc-smart-dev-kit.json: a project that never opted in does not notice the plugin", async () => {
    const repo = makeRepo("plain");
    expect(
      await runHook(
        subagentBackgroundHook,
        stop(repo, {
          agent_transcript_path: transcript("Command running in background with ID: shell1234."),
          background_tasks: [SHELL_TASK],
        }),
        hookEnv(),
      ),
    ).toEqual({});
  });
});
