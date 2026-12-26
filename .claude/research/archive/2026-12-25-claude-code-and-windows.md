# Claude Code 2.1.358 and native Windows: what was found and what was proved

Written 2026-12-25 on a Linux machine, for the session that goes on with this work **on Windows**.
The plans built on it: `.claude/plans/archive/2026-12-25-claude-code-2-1-358.md`,
`.claude/plans/archive/2026-12-25-windows-sessions-back.md`, `.claude/plans/archive/2026-12-25-windows-parity.md`.

## Proved on real Windows (GitHub's Windows Server 2025, Bun 1.4.3, Herdr core 0.1.23)

| Question | Answer |
|---|---|
| Does Herdr bring a terminal back after `hc server stop` and `hc server start`? | Yes, twice out of twice, two terminals: same address, name, folder with a space, exact arguments (spaces, quotes), one through a `.cmd`. The program was a stand-in, not `claude` |
| Can a hidden process with pipes, as Claude Code runs hooks, write the OSC 7577 report? | Yes: `FreeConsole`, `AttachConsole(<parent pid>)`, `CreateFileW("CONOUT$")`, `WriteConsoleW` through `bun:ffi`, 1.2 to 1.7 ms |
| May a user without administrator rights register a sign-in task? | `Register-ScheduledTask`: yes. `schtasks /create /sc onlogon`: access denied |
| How long does a process's start time take? | 0.7 ms through `bun:ffi` (`GetProcessTimes`), the same value as PowerShell, which takes 625 ms to 2.2 s |
| Does a task that runs `bun.exe` directly show a window? | Yes (the router's task today). Through `conhost.exe --headless`: no window |
| Does `Stop-ScheduledTask` end a program under `conhost --headless`? | **No.** `conhost` ends, the program lives on |
| Does `RestartOnFailure` restart a program that exits with an error? | No, not within 3 minutes. A time trigger that repeats each minute does |
| Does Herdr's core outlive the task that started it? | Yes, still up more than 3 minutes later |

## Proved on Linux with Claude Code 2.1.358

- Both `claude plugin validate … --strict` pass. `doctor --live`: 5 of 5 live proofs pass.
- A variable in `--settings '{"env":{…}}'` reaches a SessionStart hook. Claude Code hides
  `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` and `CLAUDE_CODE_RESUME_PROMPT` from hooks, whether they come
  from the process or from the settings.
- `--allowedTools` takes every word after it: put the prompt before it.

## Proved on the Windows PC (Windows 11, Claude Code 2.1.358, Herdr 0.1.23, 2026-12-26)

- **Open point 1: yes.** An interactive `claude --model haiku` in a Herdr terminal, in a new trusted
  temp folder, ran `sleep 120`; its process was force-killed mid-command (the transcript ended on the
  tool call, with no result). `claude --resume <id> --settings '{"env":{"CLAUDE_CODE_RESUME_INTERRUPTED_TURN":"1","CLAUDE_CODE_RESUME_PROMPT":"<note>"}}'`,
  with neither variable in the process environment, sent the note by itself and answered as it asked.
  So on Windows hc's command can be `claude --resume <id> --settings <JSON>`: no `session-run`
  program is needed (plan `windows-sessions-back` § 3, the "if not" branch drops).
- **Open point 2, the session record:** `~/.claude/sessions/<pid>.json` holds `procStart` as the
  process's creation time in FILETIME units (100 ns since 1601), as a decimal string; it equals
  `startedAt`. There is no `procStartFt`. It also holds `kind`, `entrypoint`, `status` and
  `pidDomain` (`win32:<host>`). `GetProcessTimes` gives the same number, so no conversion is needed.
- **Open point 2, the lock reason:** an agent worktree's lock reads `claude agent agent-<id> (pid <pid>)`,
  with no start time. A reused pid shows only when its process started after the lock file was written.
- **The resume report, live, with the new code** (a private Herdr core, `HC_SESSION=<name>`, and the
  built plugin through `--plugin-dir`): the SessionStart hook wrote its record 0.4 s after the start
  and hc took the report. The core was stopped in the middle of a `sleep 100` and started again: the
  same conversation came back in its terminal and went on with the command, with nobody typing.
- `hc server status` against a stopped core answers `unavailable`, exits with an error and starts
  nothing: what `coreStopped` rests on.
- **`herdr start` works**: a linked child ran 5 seconds after the command, with `%`, `&` and `;` in its
  brief.
- **Git Bash cuts the parent chain.** A shell script started from Claude's Bash tool has a dead pid as
  its Windows parent, so the installed command (`~/.local/bin/cc-smart-dev-kit`, a script) cannot walk
  up to Claude or to its terminal; `herdr report` from the child was refused. A program started
  straight from the Bash tool, and a hook's script, keep a whole chain.
  Fixed the same day (`src/jobs/ancestry.ts` joins a proved `CLAUDE_PID`): a child's report through a
  script reached its lead word for word.
- **A Herdr core started by hand inside a Claude session hands that session's `CLAUDE*` variables**,
  `CLAUDE_PID` with them, to every terminal it opens.
- **A window closed with the X runs SessionEnd** (an idle session in a console window, closed by the
  window's own close message), with the reason `other`: the hook started 1.4 s after the close and was cut about 1.3 s later,
  so a hook that needs longer never finishes there. The Claude process ended by itself.

## Open: prove on the Windows PC before code rests on it

1. A turn killed in the middle goes on when the two resume variables come from `--settings`, in an
   **interactive** session. One try on Linux gave no answer: no session went on, not even with the
   variables in the process environment, and the cause was not found (the test sessions were made with
   `claude -p`, and the folder was not trusted yet; either may be why).
2. What Claude Code writes in `~/.claude/sessions/<pid>.json` on Windows (`procStart`, `procStartFt`)
   and as a worktree's lock reason.
3. `SessionEnd`: its reason, and whether a hook ends in 1.5 seconds, at a window closed with X, a
   sign-out, a restart and a shutdown; and whether `GetSystemMetrics(SM_SHUTTINGDOWN)` is safe there.
4. Windows Terminal tabs opened by a sign-in task live on after the task.
5. A real `claude` in Herdr: start, report, restart, hard power-off, Fast Startup.
6. In auto mode, whether a `SubagentStop` block comes before the lead has the report
   (`SubagentHandback`).
7. Whether a session behind the router ever uses the new paths under `/v1/messages/`.

## The test suite on Windows (run 51812721324, 7.3.0)

GitHub's Windows Server 2025, Bun 1.4.3, each test file in its own process. The job hit its 45-minute
limit before it wrote its summary, so a few files at the end may not have run. **141 of 322 test
files failed or did not finish.** "none" means the file gave no count (it timed out or did not load).
Most of these are not proved to be faults of the kit: many tests need `sh`, `/proc` or a `#!/bin/sh`
fake. Nobody has sorted the real faults out yet. The full logs, kept for a limited time:
`gh run download 51812721324 -n suite`.

| File that failed | Passed | Failed |
|---|---|---|
| `scripts/install.test.ts` | none | none |
| `scripts/readme-install.test.ts` | 2 | 1 |
| `src/browser/check.test.ts` | 6 | 1 |
| `src/browser/chrome.test.ts` | 26 | 1 |
| `src/browser/doctor.test.ts` | 13 | 2 |
| `src/browser/launcher.test.ts` | 15 | 4 |
| `src/browser/legacy.test.ts` | 11 | 5 |
| `src/build-info/bun.test.ts` | 10 | 2 |
| `src/cli/cache-miss.test.ts` | 8 | 1 |
| `src/cli/cli.test.ts` | 49 | 113 |
| `src/cli/doctor.test.ts` | 23 | 17 |
| `src/cli/gateway-cli.test.ts` | 44 | 77 |
| `src/cli/hook-commands.test.ts` | 7 | 2 |
| `src/cli/launch.test.ts` | 17 | 33 |
| `src/cli/live-check.test.ts` | 4 | 5 |
| `src/cli/migrate.test.ts` | 12 | 25 |
| `src/cli/paths.test.ts` | 5 | 1 |
| `src/cli/project-checks.test.ts` | 13 | 103 |
| `src/cli/report.test.ts` | 8 | 1 |
| `src/cli/restore.test.ts` | 8 | 15 |
| `src/cli/setup-claude-default.test.ts` | 8 | 11 |
| `src/cli/setup-model-picker.test.ts` | 5 | 11 |
| `src/cli/setup-output.test.ts` | 0 | 7 |
| `src/cli/setup-plans.test.ts` | 0 | 6 |
| `src/cli/setup-remote-control.test.ts` | 0 | 11 |
| `src/cli/setup-tasks.test.ts` | 9 | 1 |
| `src/cli/setup.test.ts` | 3 | 33 |
| `src/cli/statusline-answer.test.ts` | 7 | 2 |
| `src/cli/statusline-folder.test.ts` | 2 | 3 |
| `src/cli/statusline-plans.test.ts` | 0 | 10 |
| `src/cli/usage.test.ts` | 10 | 1 |
| `src/cli/usage-window.test.ts` | 7 | 1 |
| `src/gateway/commands-project.test.ts` | 42 | 16 |
| `src/gateway/commands.test.ts` | 72 | 24 |
| `src/gateway/doctor.test.ts` | 15 | 2 |
| `src/gateway/history-answer.test.ts` | 1 | 7 |
| `src/gateway/history-read.test.ts` | 6 | 13 |
| `src/gateway/history.test.ts` | 25 | 7 |
| `src/gateway/project-state.test.ts` | 39 | 14 |
| `src/gateway/proxy.test.ts` | 4 | 3 |
| `src/herdr/brief.test.ts` | 6 | 2 |
| `src/herdr/command-scenarios.test.ts` | 40 | 79 |
| `src/herdr/doctor.test.ts` | 4 | 8 |
| `src/herdr/hc.test.ts` | 4 | 2 |
| `src/herdr/plans.test.ts` | 4 | 49 |
| `src/herdr/resume-command.test.ts` | 45 | 3 |
| `src/herdr/resume.test.ts` | 69 | 1 |
| `src/herdr/review-fixes.test.ts` | 4 | 5 |
| `src/hooks/after-merge.test.ts` | 101 | 21 |
| `src/hooks/bun-shim.test.ts` | 1 | 18 |
| `src/hooks/fable-session.test.ts` | 27 | 1 |
| `src/hooks/git.test.ts` | 13 | 1 |
| `src/hooks/herdr-resume.test.ts` | 125 | 3 |
| `src/hooks/keep-going.test.ts` | 50 | 35 |
| `src/hooks/local-files.test.ts` | 10 | 10 |
| `src/hooks/matrix.test.ts` | 130 | 24 |
| `src/hooks/playwright-output.test.ts` | 10 | 3 |
| `src/hooks/review-record.test.ts` | 54 | 27 |
| `src/hooks/task-start.test.ts` | 15 | 5 |
| `src/hooks/unsaved-changes.test.ts` | 18 | 5 |
| `src/hooks/verify-gate.test.ts` | 36 | 2 |
| `src/hooks/worktree-leftovers.test.ts` | 39 | 5 |
| `src/issues/doctor.test.ts` | 21 | 1 |
| `src/jobs/classify.test.ts` | 205 | 71 |
| `src/jobs/commands.test.ts` | 23 | 10 |
| `src/jobs/doctor.test.ts` | 12 | 3 |
| `src/jobs/git-hooks.test.ts` | 21 | 8 |
| `src/jobs/hook-command.test.ts` | 9 | 1 |
| `src/jobs/hook-folder.test.ts` | 14 | 21 |
| `src/jobs/script-file.test.ts` | 160 | 1 |
| `src/jobs/store.test.ts` | 11 | 1 |
| `src/machine/claude-mem-retired.test.ts` | 16 | 33 |
| `src/machine/companions.test.ts` | 0 | 2 |
| `src/machine/herdr.test.ts` | 2 | 4 |
| `src/machine/hold-port.test.ts` | 1 | 1 |
| `src/omniroute/omniroute.test.ts` | 27 | 23 |
| `src/portal/actions-gateway-key.test.ts` | 10 | 3 |
| `src/portal/actions.test.ts` | 4 | 6 |
| `src/portal/api/data.test.ts` | 15 | 5 |
| `src/portal/api/project-gateway.test.ts` | 1 | 10 |
| `src/portal/api/projects.test.ts` | 5 | 25 |
| `src/portal/api/project-tasks.test.ts` | 3 | 8 |
| `src/portal/api/work.test.ts` | 2 | 5 |
| `src/portal/cli-child.test.ts` | 11 | 1 |
| `src/portal/command.test.ts` | 24 | 1 |
| `src/portal/lifecycle.test.ts` | 24 | 1 |
| `src/portal/server.test.ts` | 114 | 20 |
| `src/project/deploy-skill.test.ts` | 40 | 1 |
| `src/project/generated.test.ts` | 14 | 2 |
| `src/project/resolve.test.ts` | 25 | 31 |
| `src/sessions/finished.test.ts` | 9 | 1 |
| `src/sessions/flow.test.ts` | 22 | 1 |
| `src/sessions/sessions.test.ts` | 30 | 25 |
| `src/setup/auto-memory.test.ts` | 54 | 3 |
| `src/setup/bun-shim.test.ts` | 0 | 8 |
| `src/setup/herdr.test.ts` | 1 | 2 |
| `src/setup/instructions.test.ts` | 23 | 15 |
| `src/setup/launcher.test.ts` | 8 | 13 |
| `src/setup/lock.test.ts` | 13 | 8 |
| `src/setup/managed-folder.test.ts` | 10 | 5 |
| `src/setup/managed-json.test.ts` | 54 | 3 |
| `src/setup/marketplace-access.test.ts` | 29 | 6 |
| `src/setup/restore.test.ts` | 20 | 3 |
| `src/setup/user-json.test.ts` | 5 | 1 |
| `src/shell/change-dir.test.ts` | 4 | 1 |
| `src/tasks/command-deploy.test.ts` | 3 | 36 |
| `src/tasks/command.test.ts` | 1 | 4 |
| `src/tasks/context.test.ts` | 3 | 5 |
| `src/tasks/deploy/deploy.test.ts` | 50 | 4 |
| `src/tasks/files-check.test.ts` | 6 | 1 |
| `src/tasks/mcp.test.ts` | 4 | 1 |
| `src/tasks/ops-checkout.test.ts` | 0 | 3 |
| `src/tasks/ops-deploy.test.ts` | 5 | 3 |
| `src/tasks/release-check-ci.test.ts` | 0 | 1 |
| `src/tasks/requires-gate.test.ts` | 1 | 3 |
| `src/tasks/stack-proof.test.ts` | 7 | 18 |
| `src/tasks/work/adopt.test.ts` | 0 | 7 |
| `src/tasks/work/files.test.ts` | 19 | 9 |
| `src/tasks/work/history.test.ts` | 7 | 1 |
| `src/tasks/work/reserve.test.ts` | 25 | 36 |
| `src/tasks/work/stacked.test.ts` | 1 | 10 |
| `src/tasks/work/store.test.ts` | 5 | 2 |
| `src/tasks/work/swap.test.ts` | 0 | 4 |
| `src/testing/setup.test.ts` | 9 | 1 |
| `src/update/retired-repos.test.ts` | 3 | 6 |
| `src/update/update.test.ts` | 31 | 52 |
| `src/user-away/state.test.ts` | 18 | 1 |
| `src/workflow/claims.test.ts` | 54 | 2 |
| `src/workflow/commands.test.ts` | 94 | 38 |
| `src/workflow/merge-check.test.ts` | 70 | 14 |
| `src/workflow/propose.test.ts` | 1 | 39 |
| `src/workflow/review-cover.test.ts` | 56 | 1 |
| `src/workflow/reviews.test.ts` | 25 | 1 |
| `src/workflow/slop.test.ts` | 32 | 2 |
| `src/workflow/write.test.ts` | 9 | 1 |
| `src/worktrees/against.test.ts` | 13 | 23 |
| `src/worktrees/branch-sweep.test.ts` | 5 | 15 |
| `src/worktrees/leftover-folders.test.ts` | 8 | 3 |
| `src/worktrees/owner-children.test.ts` | 4 | 15 |
| `src/worktrees/paths.test.ts` | 13 | 1 |
| `src/worktrees/worktrees.test.ts` | 32 | 59 |

## Two dates

- **5 January 2027 or later:** paid plans behind a proxy or custom CA send some model requests to paths
  under `/v1/messages/` (Claude Code changelog 2.1.352).
- **16 February 2027, 18:00 UTC:** auto mode's separate safety check ends; the judge slot then does
  nothing, and sessions on a model that is not Claude ask or are refused
  (`https://code.claude.com/docs/en/auto-mode-classifier-billing`).

## The reports, as the agents gave them

Each main claim the plans use was checked in the code; the rest was not. Paths are relative to the
repo. `<scratch>` files are gone.

## Report: Changelog 2.1.336 to 2.1.358

Report: slice A, Claude Code 2.1.336–2.1.358. I read all 1552 lines and checked the relevant entries against the code, plus current pages on code.claude.com (hooks, auto-mode-classifier-billing, permission-modes, llm-gateway-protocol, network-config, env-vars, statusline). Nothing was run live, no tests, no repo changes (downloaded docs are only in the scratchpad). Paths are relative to the worktree; "row N" is the line number in docs/claude-code-contract.md.

### 1. BREAKS or WRONG NOW (ranked)

**1. Auto mode and the gateway's affordable backends: a dated break, the most important item.**
- Entry, 2.1.339: "Added a warning that auto mode's built-in safety check is ending, in sessions that connect to Anthropic directly or through a gateway and don't get the server-side check that replaces it".
- Docs (/auto-mode-classifier-billing): from **February 16, 2027**, sessions on non-Claude models, or behind a gateway that drops the check, get approval prompts, or denials in `-p`, background sessions and teammate panes.
- Ours: src/gateway/router.ts around lines 2095–2110 sends affordable-slot and fallback requests to a non-Claude backend, which cannot return `safeguard_results`. Also the judge stand-in (`claudeFirstJudge`, router.ts about line 3320), checks-down.ts, the judge slot and the judge test.
- Failure: builders on a non-Claude slot in auto mode are denied or prompted. The "Claude is limited, a worker model judges" stand-in stops working, and the judge machinery goes dead.
- Sooner than that: llm-gateway-protocol says one response without results makes Claude Code fall back to its own checks, and a session can stop asking after a failure.
- Fix: the router cannot fake verdicts. Decide before February: say so in docs/gateway.md, doctor and status (auto mode is Claude-only; use another permission mode for backend slots), and retire the judge features. docs/gateway.md has no mention of 2027.
- Default all-Claude config: router.ts passes headers and body through (`anthropicRequestHeaders` around line 470 keeps `anthropic-beta`), so it should be fine. Check it live (section 2).

**2. Contract row 397 ("When auto mode's client-side safety check gets no answer, Claude Code denies").**
- 2.1.339: "Changed auto mode to ask you in more cases, instead of refusing, when its safety check can't run". 2.1.337: `-p` now ends `is_error`, exit 1; `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` opts out.
- Stale: docs/gateway.md about lines 937–943 ("denies the action"), the header of src/gateway/checks-down.ts ("auto mode approves nothing"), and likely the "stop and wait" line the tier-view hook gives.
- Fix: interactive sessions now ask; rewrite the row and those texts.

**3. Subagent cap default.**
- 2.1.349: "Changed the default limit on subagents running at once in a session from 20 to 64, or 32 with 4 GB of memory or less". env-vars page agrees.
- Wrong: contract row 322 and docs/design/setup.md lines 195–196 ("default without the key is 20").
- Also 2.1.354: Claude now "starts the rest as others finish", so "told not to retry" is doubtful.
- The kit's managed `10` (src/setup/max-subagents.ts) is now far below the default. Keeping it is a choice for the person.

**4. Hook inputs now carry the model.**
- 2.1.345: "Added `model` and `context_window.context_window_size` to what tool, permission and Stop hooks receive". The hooks docs include SubagentStop; inside a subagent it is the subagent's model.
- Wrong: contract row 55 ("a Stop input carries effort and no model"), row 91 ("The model of that answer is not in the input"), and src/hooks/fable-session.ts lines 31–33 ("Stop's input has no model field").
- Nothing fails at runtime. Fix the text; optionally read `input.model`.

**5. Status line fallback is wrong (minor).**
- 2.1.336: `used_percentage` now counts "against the auto-compact window... for the full window, use `total_input_tokens / context_window_size`".
- src/cli/statusline-context.ts lines 7–9 and 72–78 multiply `used_percentage` by `context_window_size`, which overstates tokens when an auto-compact window is set.
- Only used when `total_input_tokens` is absent. Fix: drop the fallback, or multiply by the compact window. Row 206.

### 2. CHECK LIVE on 2.1.358

- **Router path prefix (most urgent).** 2.1.352: "some model requests now use paths under `/v1/messages/`... January 5, 2027 or later... behind a proxy or custom CA". network-config says to match the prefix.
  - router.ts lines 396–397 and 3240/3291 treat only the exact `/v1/messages` and `count_tokens` as model calls. Anything else goes `direct()` to Anthropic: no slot routing, alias, fallback, history or limit tracking, and router thinking blocks are not stripped (`forClaude`, line 2000).
  - I could not confirm that a loopback `ANTHROPIC_BASE_URL` triggers it. Log the request paths at the router; match the prefix either way.
- **Rows 394 and 402, server-side review through the router** (default config): in auto mode, `/status` should show "Auto mode server: Enabled"; then repeat with one backend-answered turn. For row 402, 2.1.347 adds "retries once, then turns off optional API features until `/clear`".
- **Row 93, builder-finish and subagent-background in auto mode.** 2.1.353: "Fixed `SubagentStop` hooks being unable to block a subagent that reports through `SubagentHandback`". So in auto mode the kit's blocks probably did not work on 2.1.310 and do now. The contract never mentions SubagentHandback. Run a builder with open steps.
- **review-record with SubagentHandback.** src/hooks/transcript.ts lines 320–327 count a `[handback-send-enforce]` nudge as a new prompt, so such a review records nothing. Run a senior-engineer review in auto mode and look for the record. This is not new in this slice.
- **Row 307** ("A running session keeps the old one until Claude Code restarts"). 2.1.339/2.1.337: open sessions load newly installed plugins on their own. Run the background update with a session open; the major-version hold depends on this.
- **Rows 237, 238, 241** (worktree isolation and locks). 2.1.345 fixed "subagents' worktrees staying locked after their background work ended" and isolated sessions refusing loops and `source`.
- **Rows 55/56, resume, and effort.** 2.1.354: Opus and Sonnet 5.6 start at **medium**, and a saved 5.5 level does not carry over. A lead cut in its first turn resumes at medium. The person should set `/effort` again, since the kit recommends Opus at high.
- **Model menu (row 389).** src/gateway/model-picker.ts uses family aliases, so 5.6 should follow. Confirm in `/model`.
- **Herdr start and resume.** New dialogs can stall an unattended child: the Remote Control question (2.1.339), "conversation continues on a different account" (2.1.339), and managed-settings defaulting to No. No kit code matches screen text.

Already handled: the 5.6 `thinking` rules and prices (router.ts about lines 780–1000, prices.ts). The kit does not set `CLAUDE_CODE_EXTRA_BODY`. No skill has `$10`-style arguments or doubled backslashes (grep of plugin/). `claude mcp get` redaction does not touch the Scope and Status lines doctor reads.

### 3. WORKAROUNDS now obsolete or fixed upstream

- **src/hooks/job-route.ts lines 50–57 and 755–762 (deny instead of rewrite in auto mode), contract row 100.** Fixes in 2.1.340 and 2.1.353. The hooks docs now say that in interactive and VS Code sessions on a direct API connection, a plugin `command` hook can change Bash calls without denial; elsewhere Claude just re-issues the call. The deny could probably go. The denial can still appear for unsandboxed calls, or after another hook changed an earlier call. Prove it live first.
- **src/hooks/fable-session.ts, transcript tail read at every Stop:** `input.model` replaces it.
- herdr-resume's `/model` transcript scan is still needed (an unfinished first turn has no Stop).

### 4. NEW and useful (not part of the upgrade)

- `model` and context window size on hook inputs (2.1.345).
- Deny and ask rules on one parameter of an MCP tool (2.1.352).
- `customHeadersHelper` for gateway headers (2.1.341).
- `claude stop`, `rm` and `respawn` accept the full session ID (2.1.354).
- `CLAUDE_CODE_RETRY_WATCHDOG_MAX_SUBAGENT_MODEL_LIMIT_WAIT_MS` ends a subagent's limit wait (2.1.336).
- `/code-review --stack` (2.1.352).

### 5. Windows entries (hooks, shells, plugins, MCP, sessions)

- 2.1.358: auto mode checks an unwritten-target `rm` in Git Bash.
- 2.1.354: long Bash (over ~30k characters) and PowerShell (over ~32k) commands fixed; EMFILE in auto mode with hundreds of worktrees; Grep/Glob "Refusing to search" with a relative Read deny rule; `.mcp.json` and agents linked to a network share load once trusted.
- 2.1.353: scripts failing to move files after a command is stopped in a slow Git repo.
- 2.1.352: transcripts lost messages to antivirus locks; dev servers ran on after a Monitor stop; Glob/Grep subfolder patterns.
- 2.1.349: with Cygwin or MSYS2 `git`, auto mode assumes uncommitted work (Git for Windows should be first on PATH; a possible doctor check).
- 2.1.348: refuses `rm` of the home folder in Git Bash; faster Bash where Git Bash takes over 10 s to start. My inference: on such PCs the kit's 5–10 s hook timeouts may be tight.
- 2.1.346: PowerShell 5.1 piped scripts lost their first command; MCP servers added in a terminal were missing in VS Code.
- 2.1.345: subagents and workflows failed after wake; garbled CJK output.
- 2.1.341: commands continued after quit or rewind; VS Code and terminal share folder trust; Bash refuses commands whose backslashes a PreToolUse hook doubled. job-route does not double them (src/shell/quote.ts keeps them as they are).
- 2.1.340: Bash treats backslashes like Git Bash (check live: a queued command with a Windows path); Python MCP tools and network-drive commands hung.
- 2.1.339: worktrees now use the main checkout's trust, memory and MCP servers; `.claude.json` replaced when online-only; `claude --bg` named-pipe crash; temp paths use long names (rules naming 8.3 paths need both).
- 2.1.337/2.1.336: long commands cut short; children outliving a stopped command or Claude Code; `disableWindowsBashCommandSplit`; junction folders refused; large worktree removal freeze.

### Not confirmed

- Whether one backend-answered turn turns server review off for the whole session.
- What triggers the `/v1/messages/*` paths.
- Whether the docs pages match the 2.1.358 binary exactly.
- Claude Code behaviour before 2.1.336 (the sibling slices).

## Report: Changelog 2.1.327 to 2.1.335

Research: Claude Code 2.1.327 to 2.1.335 against this plugin. I read all 1577 lines. I changed nothing, ran no tests and started no Claude session. All paths are under . "Row N" means line N of docs/claude-code-contract.md.

### 1. Breaks or wrong now (ranked)

**A. The status line measures context against 1M, but sessions now compact near 400K.**
- Entry: 2.1.335 "Changed auto-compact's per-model auto setting to near 400K on most current 1M models". The model-config docs date it from 2.1.334. They say Fable, Sonnet 5+, Haiku 5.5 and Opus 4.7+ compact near 400K on `auto` (about 367K tokens): https://code.claude.com/docs/en/model-config
- Ours: src/cli/statusline-context.ts:12-15 and :102-107 (`"auto"` or no key means the model's own window), README.md:1606 ("`1M` for a current model"), row 207.
- Failure: with no window saved, 312k shows as `31% of 1M` just before compaction. The warning mark never fires if `alerts.usagePercent` is above about 37%.
- Also from the 2.1.336 slice (a sibling's, confirmed in https://code.claude.com/docs/en/statusline): `used_percentage` now counts against the auto-compact window. So the fallback at statusline-context.ts:71-77 (`used_percentage/100 * size`) is now wrong, and row 206 needs an update.
- Fix: take the percentage from `used_percentage`. The docs also give exceptions (auto-compact off, a resume already past 400K, a raised window), so don't hardcode 400K or a model list.

**B. Auto mode's client-side safety check is ending. This breaks the gateway judge on a set date.**
- Entry: 2.1.327 "Changed auto mode's notice about falling back to billed classifier requests to say that an upcoming release removes the fallback; each action it would have checked will be asked about or denied".
- Docs: https://code.claude.com/docs/en/auto-mode-classifier-billing. The fallback ends **2027-02-16 18:00 UTC**, about 7.5 weeks from today. Behind a gateway, prompts or denials "can already" replace it.
- Ours: the judge slot and stand-in (docs/gateway.md:43-50 and § The judge slot; src/gateway/judge-test.ts, safety-checks.ts, checks-down.ts, the judge path in router.ts), rows 394 and 397.
- Failure: the router no longer receives separate check requests, so the judge slot, its stand-in while Claude is limited, and its counts do nothing. A main session answered by a non-Claude backend, including a model-slot fallback, gets approval prompts or denials.
- Fix: a design decision for the person. The server-side check needs the `anthropic-beta` header, the `safeguards` field, `safeguard_results` and tool-use IDs forwarded unchanged (https://code.claude.com/docs/en/llm-gateway-protocol). Row 394 has not been proved live.

**C. Minor: the router's own 400s are now resent before the person sees them.**
- Entry: 2.1.334 "an unknown 400 or 422 is silently resent, then without earlier thinking".
- Ours: src/gateway/router.ts:3520 (unknown or off slot, `anthropicError(400, …)`).
- Failure: on a conversation that holds thinking blocks, there are up to two extra sends. The docs say the error then ends with "start a new session", which misleads, because the fix is a gateway command.
- Fix: answer `REFUSAL_STATUS` (424), as src/gateway/refusal.ts does for backend refusals. The thread 400 (threads.ts:47) carries an error code Claude Code knows, so it is fine.

Checked and **not** broken:
- The single-value `--tools` and `--allowedTools` in src/cli/live-check.ts:166-169.
- `monitor` in `background_tasks`: herdr-resume counts by status, and subagent-background matches by id.
- CRLF headers: everything is LF.
- No skill has `model:` frontmatter.
- The slot names contain neither "sonnet" nor "haiku".

### 2. Check live on 2.1.358

| Rows | Entry | What to run |
|---|---|---|
| 404 and the table in refusal.ts (proved on 2.1.306) | 2.1.334 | Fake server answering 424, and 400, with thinking blocks in the history. The 424 must be sent once. |
| 394 | 2.1.327 | Auto-mode session through the router; `/status` "Auto mode server". |
| 206, 207 | 2.1.334/335 | Footer with no window set, then after `/autocompact`. |
| 224, 234, 235 | 2.1.327: `ExitWorktree` asks, or refuses, before removing unsaved work | `doctor --live` (its allow list covers `ExitWorktree`), plus remove on a dirty worktree in don't-ask mode. |
| 59 | 2.1.327: path checks refuse some symlinks; "inside a working directory" changed | Start a herdr child; it must read its brief with no prompt, also through a symlinked folder. |
| 58, 93 | 2.1.329 `monitor` type; 2.1.333 background changes | One Stop and one SubagentStop with a background shell and a Monitor. Also confirm the "Command running in background with ID" text. |
| Plugin checks | 2.1.333 validate changes; 2.1.327 `/status` lists | Both `claude plugin validate … --strict`; `/status` shows no broken files or never-matching hook matchers. |

**Code Mode** (2.1.328 to 2.1.333) is opt-in, off by default and not available through a gateway: https://code.claude.com/docs/en/code-mode. It only matters for someone who turns it on:
- `PreToolUse` hooks still apply under the usual tool names.
- A hook that times out with no `onFailure` now **refuses** the call. That covers job-route and playwright-output, and contradicts docs/design/hooks.md:79.
- The docs don't say what the transcript holds. verify-gate, subagent-background and keep-going read it for `tool_use` blocks. This needs one session with the variable set and a hook log.

### 3. Workarounds now obsolete

I found none that can safely be removed.
- 2.1.334 resends without "thinking off" when a model refuses it. Keep `requestForClaudeFallback` (row 412): it covers more fields and saves a request.
- These are fixed upstream and we had no workaround: parallel worktree agents "failed to read commondir", `claude rm` doing nothing (2.1.335), `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` sending an unasked request (2.1.333), and CLAUDE.md link definitions lost beside HTML comments (2.1.330).

### 4. New and useful (report only)

- 2.1.335 `Interrupt` hook: herdr-resume could record that the person stopped a turn with Esc, so a resume does not continue it (docs/design/herdr.md near line 741 lists this as not run).
- 2.1.331 `optionalDependencies` in plugin manifests: a possible home for companion plugins.
- 2.1.330 `commandPrinted` / `commandFailed` in `claude plugin install --json`: useful to the installer.
- 2.1.333 `claude plugin validate` now lists what a plugin runs: useful at release.

### 5. Windows entries (hooks, shells, plugins, MCP, sessions)

- **2.1.335:**
  - Managed `disableWindowsBashCommandSplit`.
  - Long Bash commands now reach Git Bash whole or are refused (Pro/Max).
  - Claude is told more about Git Bash paths, failed commands and the working folder.
  - Claude in Chrome connects with non-ASCII install paths.
- **2.1.334:**
  - Official marketplace updates no longer fail on a briefly held file.
  - PowerShell permission prompt no longer shows encoded text.
- **2.1.333:**
  - Command hooks start faster under Git Bash, and PowerShell waits less.
  - No more full CPU after a watched folder is deleted.
  - Tool calls are no longer refused at the root of network or virtual drives.
  - CRLF skill, rule and agent headers are now read.
  - Git marketplaces retry when files are busy.
  - A crash with some security software is fixed.
- **2.1.332:** `marketplace add` retries; a silent exit on some company PCs is fixed; Glob is faster.
- **2.1.331:**
  - No more repeated write prompts on FAT32/exFAT in some plugin sessions.
  - The first Bash command is faster.
  - Registry managed settings: non-ASCII is fixed, and HKLM outranks the settings file.
- **2.1.330:** Bash no longer stays slow after a slow Git Bash start; Grep and Glob are faster.
- **2.1.328:** Code Mode shell commands run in Git Bash.
- **2.1.327:**
  - `claudeMdExcludes` drive-letter case is fixed.
  - System32 `powershell.exe` now wins over one earlier on PATH.
  - `git.exe` starts directly, and PowerShell is faster.
  - PowerShell asks before one more command.
  - Auto mode honours `.\script` allow rules.

None of these breaks our code as far as I read it.

**Outside my slice, but important for the user's Windows request:** the herdr-resume hook does nothing on Windows (src/hooks/herdr-resume.ts:535), so Herdr auto-resume does not work there today.

### Not confirmed

- Whether OmniRoute or another backend rejects or drops `safeguards`.
- Code Mode's transcript format, and whether job-route's input rewrite works there.
- Anything in section 2: it rests on docs and code, not on a 2.1.358 run.

## Report: Changelog 2.1.311 to 2.1.326

Research: what Claude Code 2.1.311 to 2.1.326 breaks, weakens or makes obsolete in the plugin.

R = . I read the whole slice (<scratch>/cc/c-2.1.326-to-311.md).

Answer: two real gaps, both in hooks. One deprecated setting to check live. One serious open question about auto mode behind the gateway.

### 1. Breaks or wrong now

**1a. A subagent can hand back while a moved-to-background command still runs.**
- 2.1.318: "Changed background subagents to move a shell command to the background after 3 minutes on all providers".
- 2.1.317: "SendMessage so a message to a running background agent arrives earlier: its running command moves to the background".
- Code: R/src/hooks/subagent-background.ts:63 matches only `Command running in background with ID: (…)`. Contract row: R/docs/claude-code-contract.md:93 ("A `SubagentStop` hook's input carries `background_tasks`…").
- Other phrasings in the 2.1.358 binary: "Command was moved to the background (ID: …) after running for …", "…timeout and was moved to the background (ID: …", "Command was manually backgrounded by user with ID: …". I got the first one live on 2.1.358 in my own run.
- Failure: a builder's `bun test` passes 3 minutes. The hook finds no id the agent started, so it does not block, and the builder can report while its tests run.
- Fix: accept all these phrasings, and add test fixtures.
- Same place, Windows, not from the changelog: only `result.tool === "Bash"` counts there, and `isOwnTaskNotice` in R/src/hooks/transcript.ts requires "Bash" too. PowerShell background commands are ignored.

**1b. Heavy commands run through Monitor skip the queue.**
- 2.1.314: "Fixed hooks matching Bash not running on shell commands started by the Monitor tool; such hooks can block or ask, but not approve or rewrite those commands".
- Code: `jobRoute` in R/src/hooks/job-route.ts (about lines 796-866) never checks for Monitor. A non-PowerShell tool name reads as "bash" (:774), and outside auto mode it answers `updatedInput` (`rewriteAnswer`). The git-hook prefix uses the same rewrite.
- Failure: `Monitor("bun test")` in default or accept-edits mode. The rewrite is ignored, so the tests run with no slot.
- Fix: answer a deny (`routeDenial`) for Monitor calls.
- Not proved: which `tool_name` the hook receives. Check it live; if it is "Bash", tell Monitor apart by its input (`timeout_ms`, `persistent`).

### 2. Check live on 2.1.358

**2a. `subagentStatusLine`** (R/plugin/settings.json, contract row :216).
- 2.1.323: "Removed the `subagentStatusLine` setting: subagent rows always use the default look".
- This conflicts with 2.1.358. `claude plugin validate plugin --strict` lists the command under "Runs:", prints "subagentStatusLine is deprecated in favor of mods and will stop working in a future release", and exits 0. The binary still holds the execution messages.
- So I do not call it broken. Run: interactive session, one background subagent, look at the agent-panel row.
- Either way, plan its replacement (mods) or remove it, together with `subagent-statusline` and R/README.md around line 1630.

**2b. Auto mode behind the gateway when the main session is on a backend** (contract row :394, "Auto mode's safety check can run on Anthropic's side").
- 2.1.319: "Changed auto mode with telemetry or feature flags off, including behind LLM gateways: calls the server can't check are asked about or denied, with no fallback to the built-in classifier; set `CLAUDE_CODE_AUTO_MODE_SERVER=0` to keep using it".
- The router drops `anthropic-beta` for backends (R/src/gateway/router.ts, `BACKEND_HEADER_ALLOW_LIST`, about line 417). Nothing in R/src handles the `safeguards` body field, so a backend cannot give a verdict.
- The row's fallback (a 400 naming the field, then the local classifier) cannot happen if a backend answers 400: R/src/gateway/refusal.ts:44 and :58 turn it into 424.
- Run: gateway session, main model on a backend, auto mode, a non-trivial Bash call, with telemetry on and off. Watch for `(safety check)` lines, or asks and denials.
- R/docs/gateway.md § The judge slot ("Claude Code makes that check itself") may be stale.
- A sibling's range matters here: 2.1.339 warns that "auto mode's built-in safety check is ending" for gateways, so `=0` is at best a stopgap.

**2c. Herdr auto-resume** (contract row :52; R/src/herdr/resume.ts:146).
- 2.1.319: "Fixed `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` re-running a turn that was interrupted in plan mode when the session resumes in another permission mode".
- A child killed in plan mode and resumed in another mode now stays idle. Run that kill and resume, and check the resume keeps the child's mode.

**2d. Compaction rows** (:87, :476).
- 2.1.323: post-compaction `SessionStart` now receives `agent_id` and `agent_type` when a subagent compacts.
- Of our SessionStart hooks I grepped, only herdr-resume reads `agent_id`. session-name, fable-session, tier-view and task-start could now skip agent compactions. This is an improvement, not a regression.

**2e. Probably fine, one live run would prove it.**
- 2.1.326 refuses some git commands in isolated subagents. R/plugin/agents/builder.md uses `git reset --hard`. The binary's refusal text says to use "git commit, git reset or git rebase" on the worktree's own branch, so it should pass.
- 2.1.323 assumes 1M context for unknown model ids. Normal gateway routes send Claude ids, so only ad-hoc `<backend>:<model>` or slot-name models are affected.

### 3. Workaround now obsolete
- 2.1.319 fixed `${CLAUDE_PLUGIN_ROOT}` substitution in a plugin's `subagentStatusLine`. Contract row :216 and R/docs/design/hooks.md (about lines 378-398) still say it does not expand. The launcher path still works, so only the text is wrong.
- I found no other removable workaround in what I checked.

### 4. New and useful (not part of the upgrade)
- 2.1.323 `engines["claude-code"]` in plugin.json: state the minimum Claude Code version.
- 2.1.319 `permissions.denyInsteadOfPrompting`: could serve unattended or user-away runs.
- 2.1.323 mods: the named successor to `subagentStatusLine`.
- 2.1.323 `CLAUDE_CODE_RESUME_HINT_COMMAND`: the exit hint can name the kit's resume command.
- 2.1.323 `CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES`: fewer requests to backend slots.
- 2.1.318 `loginExpiresAt` in `claude auth status`: `doctor` could warn before a login ends.

### 5. Windows entries (hooks, shells, plugins, MCP, sessions)
- **2.1.326:**
  - The PowerShell tool asks or refuses more commands (four entries: more asks, some even in bypass mode, malformed ones denied, functions named like built-ins refused).
  - Auto mode now judges wildcard allow rules whose program is a backslash path, so such calls can be blocked.
  - Responses no longer lose backslashes in paths.
  - The first Bash command and file reads or edits are faster.
- **2.1.325:**
  - `/resume` no longer hides sessions over drive-letter case or slashes, and keeps saved trust. Our R/src/sessions/saved-sessions.ts:85 already handles those spellings.
  - A startup stall on an unreadable PATH entry is fixed.
- **2.1.323:**
  - Some file-reading Bash commands no longer run unprompted.
  - A `.exe` now wins over a `.cmd` beside it (programs Claude Code runs).
  - "Working directory was deleted" on some drives is fixed.
  - Plugin and marketplace installs no longer fail at 260-character paths.
  - `/memory` shows paths correctly.
- **2.1.321:**
  - `FileChanged` with a lowercase drive letter is fixed.
  - Program lookup skips relative and UNC PATH entries and network-share links, and picks up PATH from settings.
  - Edit and NotebookEdit fixes on network and WSL paths.
  - Faster startup.
- **2.1.319:** config saves wait longer for a locked file.
- **2.1.317:**
  - Tool calls no longer refused on some volumes.
  - Scratchpad paths no longer grow past the path limit.
- **2.1.316:**
  - PowerShell hooks now block on exit 2 (ours run through bash).
  - Git Bash keeps aliases and functions with errexit and pipefail.
  - Grep and Glob no longer hang.

None of these needs a code change that I could show.

### Checked, no impact found
- No parsing of the old "session limit" wording.
- No plugin `agent` setting.
- Setup adds no Bash wildcard allow rules.
- Fable 5.2 is already in the price table.
- Both `claude plugin validate … --strict` runs pass on 2.1.358.

### Not confirmed and not done
- No Claude session or test suite was run. Items 1b and 2a-2d need live proof.
- The only runs were the two `plugin validate` calls, with a throwaway HOME in the scratchpad. The repo stayed clean.
- I did not check what OmniRoute does with `safeguards`.
- I did not walk every contract row: I searched it by topic.

## Report: Windows audit 1: hooks, jobs, tasks, worktrees

Audit: hooks, jobs, shell, tasks, worktrees, user-away, workflow, issues, project, lock.ts. Read-only, nothing run. All paths are under ``.

### Findings

**1. HIGH: Windows can never remove a half-removed worktree.** (high confidence)
- Where: `src/worktrees/machine-facts.ts:545` (`mountPoints` returns "unknown" off Linux), used at `scan.ts:658` and `scan-parked.ts:274`.
- Trigger: `git worktree remove` fails after the move (open handle, antivirus, long path), leaving `<name>-removing-<ts>`.
- Person sees: "its mount points could not be read", on every later clean. The folders pile up.
- Fix: a win32 branch that returns no Linux-style mounts. `walkLeftover` must still refuse junctions and volume mounts.

**2. HIGH: Locked builder and session worktrees are never released, even by `--remove`.** (high)
- Where: `src/worktrees/scan.ts:525` (`lockPlatform` is Linux only), used at `:507`, `:517`, `:535`, `:557`.
- Trigger: the lead runs `worktrees --remove` after a merge, or a session died.
- Person sees: kept as locked. The text at `:785` promises "its lead removes it after the merge", which is false here. While Claude Code holds locks, finished builders pile up until `git worktree unlock` by hand.
- Fix, step 1: allow win32 for the dead-pid path. `processIsGone` already works there, and an agent lock needs no start time.
- Step 2 (owner mode and reused pids): parents from `runningPrograms`, and a `win:<ticks>` start reader. A real Windows lock reason is needed first, to learn what `start S` holds.

**3. HIGH: `job run` starts the job `detached` on Windows.** (medium-high; Node documents that a detached child gets its own console)
- Where: `src/jobs/launch.ts:168`.
- Trigger: any queued heavy command. `docs/windows-jobs.md` says the child has no console, so console grandchildren (bash, then node or tsc) allocate their own.
- Person sees: console windows popping up, and possibly output landing in them.
- Fix: `detached: !windows`. `taskkill /T` needs no process group.

**4. HIGH: Task #703, what actually breaks.** (high on the code path)
- Where: `tasks/work/queries.ts:852-853`, `tasks/work/identity.ts:48,73`, `hooks/sessions.ts:50`.
- After `/clear`: the start time is null, so a claim needs the same session id, which has changed. `ownerOf` (`queries.ts:314`) then disowns the running plan. It shows as "another session" (live pid), task calls refuse it or need force, and reminders go quiet.
- After a reboot plus `claude --resume`, which matters for auto-resume: if Windows reused the old pid, `claimGone` is false. The claims are not moved to the resumed session and look live elsewhere. `sessionEnded` is false too.
- Fix: add `CreationDate.ToFileTimeUtc()` to `LIST_PROGRAMS`; use it as `win:` procStart in `callerOf`; compare it in `claimLive`, `claimGone` and `sessionRecordOf`. This needs no knowledge of `procStartFt`. Reading `procStartFt` is the alternative once its format is seen.

**5. MEDIUM: `callerOf` looks only two processes up off Linux.** (code high; real depth unknown)
- Where: `tasks/work/identity.ts:162-167`.
- Trigger: hooks and CLI calls through Git Bash, where `exec` adds a process, so claude can be third or higher. The MCP server (cmd, then bun) fits in two.
- Person sees: `pid: null`, so keep-going, task-start and `task` commands treat the session's own claims as someone else's.
- Fix: try `env.CLAUDE_PID` first (hooks have it), then the whole chain with `processAncestors` (`jobs/ancestry.ts:87`).

**6. MEDIUM: The same function runs a PowerShell process listing even when the parent already matches.** (high)
- Where: `identity.ts:162-163`. `grandparent` is computed before any record is tried.
- Trigger: every new hook or status line process.
- Person sees: 1 to 3 s extra (estimate). `task-start` has a 5 s timeout and the listing is allowed 15 s, so SessionStart can lose its task lines.
- Fix: resolve lazily; finding 5's `CLAUDE_PID` avoids it.

**7. MEDIUM: A live file lock counts as stale after 10 minutes.** (high)
- Where: `src/setup/lock.ts:87-119,215`. There is no Windows start time (MSYS `ps` has no `-o`).
- Trigger: any holder running longer than 10 minutes, so a second run takes over its lock.
- Same root cause in the sibling's area: `update/state.ts:358-367` registers no session on Windows, silently.
- Fix: give `processStartTime` the PowerShell reader from `jobs/windows.ts`.

**8. LOW: Targeted tests with Windows paths are judged as full runs.** (medium)
- Where: `jobs/kind-defaults.ts:447` accepts only `./` or `/`.
- Trigger: `bun test .\a.test.ts` or `C:/…/a.test.ts`, so it queues or is refused.
- Fix: also accept `.\` and drive paths.

### Git hooks queueing: what enabling needs
1. Remove the win32 gates: `job-route.ts:376`, `cli/setup.ts:359`, `jobs/doctor.ts:27`.
2. `hook-folder.ts` runs `job run -- "$real"` for `#!` hooks. Bun cannot start a shell script on Windows, so it must be `sh "$real"`.
3. The script compares `$GIT_CONFIG_VALUE_n` with `${0%/*}` as text. Write forward slashes, and check what Git for Windows passes as `$0`.
4. Fix finding 3 first.

### Known limits
`job run` nesting is found through `/proc` only. An inner `job run` waits for its parent's slot forever at max 1. An environment marker set on the child would fix every platform.

### Needs a real Windows run
- Rename over a file another process is reading (`setup/write.ts:119`, unlocked readers of `user-away/state.ts`), and `openSync "wx"` on a just-deleted lock (EPERM is not retried).
- `job run -- node_modules/.bin/tsc` or `pnpm` (`.cmd` or shebang shims).
- Fast Startup keeps `uptime()` across shutdowns, so the stale-record filter (`sessions.ts:92`) may pass old records.
- Whether `git worktree remove` follows junctions inside `node_modules`.
- Long paths under `.claude/worktrees/`.
- The `bash -c '…'` quoting through bun to MSYS bash.

### Tests (by grep, not run)
CI already runs `entries`, `job-route`, `command`, `detached`, `session-name` and `auto-clean` on Windows.

Could run with a small change:
- Replace `sh -c` with `process.execPath -e`: `jobs/{launch,commands,shell-parity}.test.ts` (the signal cases stay POSIX).
- Replace the `#!/bin/sh` fake git or gh with a Bun or `.cmd` fake: `project/resolve`, `tasks/files-check`, `hooks/{after-merge,matrix,keep-going}`, `workflow/{commands,propose}`, `worktrees/worktrees`.
- Use junctions instead of `"dir"` symlinks: `hooks/verify-gate`.

Need Git Bash or a POSIX-mode skip: `hooks/{bun-shim,unsaved-changes}`, `setup/{bun-shim,lock}`, `jobs/{git-hooks,hook-folder,hook-command}`.

Linux by design: `jobs/live-systemd`, `tasks/bundle` (already skips), and the lock proofs in `worktrees`.

Findings 1 and 2 need win32 cases that do not inject `mounts` or `platform: "linux"`.

### Coverage
I read closely the identity, session, lock, worktree release, job launch and queue rewrite, and git-hooks folder code. `shell/`, `workflow/`, `issues/`, `project/` and `user-away/` got pattern searches plus spot reads, with nothing proved there. I did not audit herdr, sessions or the sibling's folders.

## Report: Windows audit 2: setup, gateway, OmniRoute, portal, browser, update

Audit: native Windows failures in installer, setup, CLI, machine, gateway, OmniRoute, portal, update, browser, MCP — platform parity (read-only, no tests run, no Windows run)

All paths are under 

FINDINGS

F1 HIGH (confidence high). The portal thinks Windows has no router service.
- Where: src/entries/portal.ts:209,238; src/portal/actions.ts:215. The CLI correctly uses routerServiceKind (src/entries/cli.ts).
- Trigger: "Restart the router", or the Machine page's doctor.
- Sees: restart says the machine has no PowerShell (gateway/commands.ts:2107). Doctor shows a false "needs systemd (Linux)", with the fix "turn the gateway off" (gateway/doctor.ts:233-238). socketCheck also reports a missing systemd socket unit (:660).
- Guard/fix: no win32 case. Use routerServiceKind(platform, which) and windowsAccount(env) in both places.

F2 HIGH (high). An installed OmniRoute is never found.
- Where: src/omniroute/install.ts:193,199. globalRootOf matches "/" only; join() gives "\".
- Trigger: `bun add -g omniroute`, then `omniroute status`.
- Sees: "not installed here ... install it"; no doctor line, empty portal card.
- Fix: turn "\" into "/" before matching. Also guess %APPDATA%\npm\node_modules (npm on Windows has no lib folder).

F3 HIGH (high). OmniRoute cannot be updated, rolled back or started.
- Where: src/omniroute/commands.ts:460,569 (`!ctx.systemd`, refused); unit discovery reads *.service files only.
- Trigger: update or rollback (CLI or portal), or a logon.
- Sees: "needs systemd". Nothing in the kit starts OmniRoute on any OS; on this machine a hand-written systemd user unit does. On Windows the affordable slots fail after each logon.
- Fix: a second per-user Scheduled Task, modelled on service-windows.ts:
  - logon trigger plus watchdog (see F5), hidden (F4);
  - action: node.exe `...\omniroute\bin\omniroute.mjs serve --no-open` (the Linux unit uses Node, not Bun);
  - task discovery in findOmniroute, status and doctor;
  - update/rollback: stop the task before the package install (native modules may be locked), then start it;
  - Task Scheduler has no EnvironmentFile: check that OmniRoute reads ~/.omniroute/.env itself, else use a wrapper.

F4 HIGH (medium-high). The router task opens a visible console window.
- Where: src/gateway/service-windows.ts:283 (InteractiveToken), :312-313 (runs bun.exe directly). `<Hidden>` would not help.
- Trigger: logon or `gateway setup`.
- Sees: a console or Windows Terminal window stays open; closing it kills the router. The header comment (:21, "A task has no console") is wrong for this logon type.
- Fix: run `conhost.exe --headless "<bun>" ...`; update taskAction and the actionCurrent comparison with it. conhost returns exit code 0 always, so pair it with F5.

F5 HIGH (medium; prove on Windows). A crashed router probably stays down.
- Where: service-windows.ts:305-308, RestartOnFailure, PT1M x3.
- Trigger: the router exits with an error after starting.
- Sees: subagents fail until the next logon. Community reports say RestartOnFailure covers a failed launch, not a non-zero exit; in any case it stops after 3. Linux uses Restart=always.
- Fix: add a time trigger repeating every minute (IgnoreNew already stops duplicates); `stop` and the "run gateway serve" hint must disable the task.

F6 MEDIUM (high). Moving machines orphans tasks, plans and review records.
- Where: src/tasks/context.ts:85 and src/workflow/reviews.ts:84-86 key them by sha256 of the absolute repo path.
- Trigger: copy the state folder and clone the repo at a Windows path.
- Sees: an empty task list; the old rows are still in work.db.
- Fix: a re-key or export/import command. None exists.

F7 LOW (medium). `restore` deletes the .cmd that is running it.
- Where: src/setup/launcher-cmd.ts:151-155.
- Trigger: `cc-smart-dev-kit restore` from PowerShell or cmd.
- Sees: "The batch file cannot be found." and a wrong exit code.
- Fix: run and exit on one line: `... %* & call exit /b %%ERRORLEVEL%%`.

F8 LOW (medium). install.ps1 reads UTF-8 JSON as ANSI on PowerShell 5.1.
- Where: install.ps1:273,286 (also 252,266,300,311,352): no -Encoding UTF8.
- Trigger: a profile folder with non-ASCII letters.
- Sees: a garbled plugin path, so later steps fail.
- Fix: add -Encoding UTF8.

ANSWERS
- Portal (Q3): it starts through the cmd `start /b` trampoline and child actions look right; survival after the hook exits is still an owed live proof. Restart after update kills the old server hard, which frees the port. Buttons broken: F1, F3.
- Status line (Q4): written as `'C:\Users\x\.local\bin\cc-smart-dev-kit' statusline`. Claude Code's docs say it runs through Git Bash, else PowerShell. The quotes make it work in Git Bash; it would not in PowerShell. The subagent line (`"$HOME/.local/bin/..."`) is fine in Git Bash. Real run still owed.
- Self-update, restore, doctor --live (Q5): no break proven beyond F7.
- Browser (Q6): nothing found. I suspected Chrome dies with the CLI (Bun job object) and refuted it: per the maintainer's closing reply on oven-sh/bun#31603, detached children are not killed. That also questions the comment in src/hooks/detached.ts (sibling's area).

MOVING CHECKLIST (Q7; no export/import command)
- Copy: ~/.config/cc-smart-dev-kit/ (gateway.json, workflow.json, machines.json have no /home or /media paths here; also heavy-jobs.json), ~/.claude/cc-smart-dev-kit/tavily.key, and ~/.omniroute/ with OmniRoute stopped (I infer the gateway's OmniRoute key only works with that database).
- Do not copy: settings.json (Linux statusLine command; setup treats it as the person's own and will not replace it), owned*.json, mcp-servers.json (Linux paths).
- Redo: browser token.
- Fix by hand: portal-projects.json (absolute folders); Claude memory folders under ~/.claude/projects/ are named from the old path and need renaming.
- Lost without work: tasks and reviews (F6).

NEEDS A REAL WINDOWS RUN (hunches)
- An npm-installed claude.cmd is spawned without claudeArgv (update/apply.ts, portal/facts.ts, mcp/register.ts); the native claude.exe is fine.
- live-check.ts compares cwd strings exactly; a short (8.3) TEMP name could give a false failure.
- managed-folder.ts:241 may hit EPERM renaming portal-ui while the old server holds a file.
- setup rewriting its own running .cmd.
- Whether Stop-ScheduledTask also kills bun under conhost.

IMPROVEMENT
Write the status line path with forward slashes, as Claude Code's docs advise.

TESTS (by inspection, none run)
- Write `#!/bin/sh` fakes, so cannot run as they are:
  - setup: bun-shim, launcher-cmd, launcher, lock, marketplace-access, restore
  - cli: cli, gateway-cli, git-timeout, hook-commands, launch, live-check, migrate, restore, setup, statusline-folder, statusline-plans
  - others: gateway/project-state, omniroute, portal/server, portal/api/{data,projects}, update, browser/launcher
  - through shared helpers src/testing/{fake-machine,fake-gh,hooks}.ts: cli/setup-*, doctor, project-init, project-checks, machine/{companions,herdr}, setup/{herdr,user-json}, portal/actions, portal/api/work, portal/workflow-adapter
  - machine/claude already runs in Windows CI, with skips.
- Small change: launcher, launcher-cmd, bun-shim, lock, marketplace-access, git-timeout (guard the POSIX case, or run sh through Git Bash). The rest need the shared fakes rewritten for Windows. omniroute also needs F2 first.
- Likely to run now, absent from windows.yml: most other gateway/*, browser/*, portal/{lifecycle,static,facts}, cli/{statusline,usage,paths,args}. Add them and see.

Coverage: read the code paths behind Q1-Q7 and checked test files by search. Not read line by line: the whole of src/portal views, most gateway router internals, src/mcp beyond registration, and test assertions that might depend on path separators. Not covered: hooks, jobs, tasks (except the key), worktrees, herdr, sessions.

## Report: Second read of the plans

Second opinion on three plans: `claude-code-2-1-358` (P1), `windows-sessions-back` (P2), `windows-parity` (P3).

I only read. I ran no tests, builds or live sessions, and changed nothing. I went past the usual 40 calls. "Proved" means read at the source. "Suspected" is marked.

### Verdicts

- **P1: build after these changes.** Correct §1 and the Monitor part of §4 first.
- **P2: build after these changes.** Replace the end rule in §4. Prove a simpler form of `session-run` before building §3.
- **P3: build after these changes.** Take `move` out into its own plan, and correct `off` in §3.
- **Order:** 1, 2, 3 is right. P1 ships alone, before 5 January (11 days). The 16 February 2027 18:00 UTC date matches the docs.

### Plan 1

**[High] §4 `job-route`: the planned Monitor refusal cannot work with today's matcher.**
- Evidence: `plugin/hooks/hooks.json:17` wires `Bash|PowerShell`. Docs (`ccdocs/hooks.md:447-456`): such a matcher receives a Monitor command as "A Bash call", and `updatedInput` has "No effect".
- Consequence: the hook cannot tell Monitor from Bash. Outside auto mode its rewrite is ignored, so the heavy command runs raw.
- Fix: use the matcher `Bash|PowerShell|Monitor`, read Monitor's own input, and refuse. The docs already answer "a live run first shows which `tool_name`"; keep the live run as proof only.
- Add to the file list: `plugin/hooks/hooks.json`, `src/hooks/specs/job-route.ts`, `src/hooks/entries.test.ts`, `.claude/rules/hooks-guards.md`.
- Confidence: high.

**[High] §1: "byte for byte" on the new paths skips the owner's D6 strip.**
- Evidence: `forClaude` returns the body untouched unless the path is one of the two constants (`src/gateway/router.ts:1996-2002`). `.claude/rules/gateway.md` says every request to a Claude target loses router-marked thinking.
- Consequence: a session holding a backend's marked thinking sends Anthropic signatures it refuses.
- Fix: apply `forClaude` to every message path that has a JSON body.
- List a decision for each path gate in `router.ts`: 1381, 1947 (silent-stream limit), 2000, 2107 (backend URL), 2393, 2433, 2518, 2927, 2947, 3242, 3266, 3359, 3396, 3451, 3541, 3709.
- On the thread path, refuse a backend by path. `threadContinueRefusal` returns null when the body has no `thread.type: "continue"`.
- Confidence: high on the gate, medium on how the new bodies look.

**[High, premise unproved] Goal and §1: nothing shows that a session behind this router uses these paths.**
- Evidence: `docs/claude-code-contract.md:414` says threads are off when `ANTHROPIC_BASE_URL` is not Anthropic's. The gateway docs list only the two known paths (`ccdocs/llm-gateway-protocol.md:51,70`). The changelog speaks of proxies and custom certificates (`cc/a-2.1.358-to-336.md:406-407`).
- Consequence: a capture "at a local proxy" can show the paths under conditions the router never has.
- Fix: capture two cases through the router's real conditions:
  - `ANTHROPIC_BASE_URL` on loopback, with a proxy or custom CA set;
  - a session started off the gateway, then `gateway on`.
- A fake Anthropic may never receive the server-side flag, so a negative result is weak.
- If neither case shows the paths, keep only the sorter, the log-once line and the safe refusal, and reword the goal.

**[High] §4 `subagent-background`: in auto mode the report leaves before SubagentStop.**
- Evidence: in auto mode a subagent delivers its report through the `SubagentHandback` tool (`ccdocs/hooks.md:2176`), and a PreToolUse hook can deny that call (`:2282`).
- Consequence (suspected): a SubagentStop block comes after the lead already has the report, so the plan's goal fails in the mode builders often run in.
- Fix: prove it live first. If confirmed, check at PreToolUse `SubagentHandback`.
  - Check what that event's input says about running tasks; I did not.
  - It would be a second guard, so it needs the owner's yes and a rule change.
- Also decide whether a running Monitor counts. The goal says "whatever way", but `startedByAgent` (`src/hooks/subagent-background.ts:128`) reads only Bash and Agent calls.

**[Medium] §3: "a session on Claude needs nothing" is wrong in two cases.**
- Evidence: `ccdocs/auto-mode-classifier-billing.md` asks for Claude Code 2.1.345 or later, and for `CLAUDE_CODE_AUTO_MODE_SERVER=0` to be removed.
- Fix: `doctor` checks both.

**[Medium] §5: a window worked out from a rounded percentage will jump.**
- Evidence: the docs' example value is a whole number (`"used_percentage": 8`). At 1%, the window could be wrong by about half. That the value is always rounded is suspected.
- Fix: show Claude Code's percentage. Name a window only when it is known: the person's setting, or the full window with auto-compact off.

**[Medium] §2: `.claude/rules/gateway.md` still says a slot-named request gets a 400, and is not in the file list.**
- Fix: add the file. Prove the 424 again on 2.1.358; the last proof is 2.1.306 (contract:402, 404).

**[Low]**
- The resend change is in 2.1.335, not 2.1.334 (`cc/b-2.1.335-to-327.md:17`).
- Do not import `checks-end.ts` from `checks-down.ts`: that file is in `router.js`.
- Task #697 is this plan's work: name and close it with issue #36.
- Task #790 waits for a router change: take it in here.

### Plan 2

**[High] §4: the end rule brings back windows the person closed.**
- Evidence: the plan restores a session whose end "lies within two minutes of the last end on this machine". The latest closed window is itself the last end, so it always qualifies. Closed at 15:00, shut down at 18:00: it comes back. That contradicts the plan's own "a window closed an hour before the shutdown stays closed".
- Fix: SessionEnd asks Windows whether it is shutting down (`GetSystemMetrics(SM_SHUTTINGDOWN)`). Herdr's core does this, and its comment says it includes sign-out (`herdr-core/src/platform/mod.rs`, `host_shutdown_in_progress`).
  - Shutting down, or no end recorded: restore. Otherwise: closed.
  - If the hook cannot run during a shutdown, there is no end, which is the right answer.
- Prove first: the core warns that first loading USER32 during a shutdown can interrupt the exit. Test that through `bun:ffi`.
- Linux and macOS need their own stated rule.

**[High] §3: `session-run` is probably not needed, and as designed it breaks a rule.**
- Evidence: the launcher runs `dist\cli.js` from the version folder, so each session would hold a bun process there for its whole life. `.claude/rules/bundles-and-releases.md:35` forbids that. It also brings Ctrl+C, exit-code and allow-list code.
- Simpler: Claude Code writes a settings `env` block into its process environment (`cc/docs/env.md:83,111`), and `childClaudeFlags` already passes `--settings` (`src/herdr/resume.ts:176`). Put the kit's variables in that one JSON and start `claude` directly.
- For Windows Terminal tabs, pass a settings file path if quoting JSON fails.
- Prove first on 2.1.358: `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`, `CLAUDE_CODE_RESUME_PROMPT` and `KIT_HERDR_CHILD` work that way, and the hook sees the last one.
- If not: run `session-run` from a stable copy under `~/.local/share`. Use the `.cmd` itself as argv[0], the form the probe proved, not `launcherArgv`'s `cmd.exe /c`.

**[High] §1 and §5: the shared task driver would start Herdr and Claude at low priority.**
- Evidence: `src/gateway/service-windows.ts:304` writes `<Priority>7</Priority>`; the plan's list of inputs leaves priority out. Microsoft: 7 is below normal, 4-6 normal (https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-priority). That child processes inherit it is from memory.
- Fix: make priority an input, 5 for the sign-in task. The router's stays 7.

**[High] §3: the kit's pane readers do not recognise Claude on Windows.**
- Evidence: `isLiveClaude` compares with `claude` exactly (`src/herdr/pane-life.ts:17-19`); hc reports names with `.exe`.
- After a resume the log shows `hc.exe __resume` in front, never Claude.
- With a `.cmd` start, the core takes `cmd.exe`'s newest child (`windows_foreground.rs`, `newest_child`), which would be bun.
- `runsOtherSession` looks up Claude's record by those pids (`src/sessions/command.ts:269`), so it always answers false.
- Consequence: live state rests on `status.app` alone, and a pane that moved to another session is misread.
- Fix: accept `claude.exe`, and find the session through the resume record's process. Starting `claude.exe` directly makes the first start right too.

**[Medium] §2: drop "`CLAUDE_PID` first".**
- It is proved for hooks at SessionStart only (contract:473), not for MCP servers. A nested `claude` could inherit the outer value and claim tasks as the lead (suspected).
- Fix: use the parent chain, which `bun:ffi` makes cheap. Accept `CLAUDE_PID` only when it is in that chain.

**[Medium] §4: the record is needed, but can be simpler.**
- Claude Code's own records do not suffice: all 22 on this machine belong to live processes, so dead ones appear to be cleared.
- Fix: key the record by process (pid and start time). `/clear` and an in-session `/resume` then overwrite it, with no move logic. Share one record module with the Herdr record.
- Define "plain terminal" through the session record's `kind` and `entrypoint`, and say what happens to VS Code, desktop and background sessions.

**[Medium] §5: "default yes" breaks a written rule.**
- `.claude/rules/setup-commands.md:48`: "asked once, and the default is no". The owner chose this, so write the exception there. Add that file, and `.claude/CLAUDE.md`'s layout row for `src/signin/`, to the list.

**[Medium] Phases.**
- `herdr` is too big for one builder: split start from resume, unless `session-run` goes.
- `claims` changes `src/setup/lock.ts` and `src/hooks/sessions.ts`, both inside the `herdr-resume` bundle: rebuild `dist` after each merge.
- Load `bun:ffi` lazily and only on Windows, or the hooks' size and time budgets move.

**Prove in `base`, before code rests on it:**
- SessionEnd's reason, and whether it finishes in 1.5 s, at a window close, a sign-out and a shutdown;
- `procStart` and `procStartFt` in a real Windows record;
- Windows Terminal, not only the core, survives the end of the task;
- a real `claude`, a real sign-in and Fast Startup. CI cannot show these: its runner is elevated.

### Plan 3

**[High] §3: "`stop` and `off` switch the task off" would break running sessions.**
- Evidence: there is no `gateway stop` command (`src/gateway/commands.ts`, the switch near 2648-2684), and `off` changes only settings today. `.claude/rules/gateway.md` § The service: stopping the router while sessions still point at it makes each of them fail. A session keeps its last URL when the setting is removed (contract:412).
- Fix: `off` never touches the task. Only `restore` disables it and ends the program, in its existing second stage. If a stop command is wanted, design it as a new one with its own warning.

**[High] §6: `move` is too wide, and is not in the request as quoted to me.**
- Ask the owner, and make it its own plan. Its export half must ship before the Linux PC is replaced.
- Keep: tasks, notes, plans, memory, saved sessions.
- Cut: reviews (tied to local worktrees), kit settings and Claude settings (run `setup` again), and `--with-keys` with the OmniRoute folder.
- Prove first that a Linux transcript, with Linux paths in it, resumes on Windows.

**[Medium] §1: `src/worktrees/agent-lock.ts` is missing from the list.**
- It builds `proc:<start>` itself (`:41`) and by default reads parents from `/proc`, so `--remove` by the owning session would still fail. `scan.ts` also compares the program name with `claude`, not `claude.exe`.

**[Medium] Phases.**
- `worktrees`, `jobs`, `gateway` and `move` write tests while `suite-helpers` rewrites the shared fakes. Make them wait for it.

**[Medium, suspected] §2: a "nested" variable on every platform can leak.**
- A program that a job leaves running inherits it, and its later jobs skip the queue. Keep `/proc` on Linux; use the variable only elsewhere.

**[Low]** Add `.claude/rules/gateway.md` and `portal.md` to the list.

### Homes

- No other open plan in the task store claims these files; #319 (queued, another project) was not opened.
- P2 names #703. P2 and P3 cover part of #708: name it and say what stays owed.

### Checked and right

- The router treats only two paths as model calls.
- The status line is the only reader of `contextUseOf`.
- Herdr starts go through `sh` and `env`, and resume is off on Windows. `processStart` has no value off Linux.
- P2's files are not in `router.js`. The Windows log supports two resumes with arguments intact.

### Not checked

- `restore.ts` in full, most of `src/omniroute/`, the portal pages, `install.sh` and `install.ps1`, `scan-parked.ts`, and most design pages.
- Whether a worktree with an open file "stays whole" on Windows (P3 edge case).
- Which sessions the 2.1.358 binary sends to the new paths: it is bytecode, so I could not read it.

## Report: Edge cases of the plans

Edge cases: three plans (P1 = claude-code-2-1-358, P2 = windows-sessions-back, P3 = windows-parity). I read them against the code, Herdr core 0.1.23 source and the Windows proof log.

I changed nothing and ran no tests, builds or Windows runs. "Proven" below means read in the code or the plan, not executed. **W** = needs a real Windows run. "P2:80" = line 80 of that plan. Code paths are relative to . "From memory" = Windows or Claude Code behaviour I did not look up.

**Fix these before building:** rows 1-8. Row 1 decides how P2 starts anything, and one change (a stable copy of `session-run` that bun starts directly, not through the `.cmd`) also closes rows 17 and 20.

### Plan statements that are wrong or too strong
- **P2:80** "A window closed an hour before the shutdown stays closed": false for the last window closed (row 9).
- **P2:88 and P2:133** "a marker per session stops a second copy": the marker sits only in `signin run`, and it is a 5-minute timer (rows 6, 16).
- **P2:140** "the task runs the stable launcher, never a version folder": the launcher still needs `installed_plugins.json` and `<version>/dist/cli.js` (row 17).
- **P2:164** "records are small files that an older version ignores": Herdr's saved commands are not records; they name `herdr session-run` (row 17).
- **P3:22** "the export leaves keys out": not for a token in settings `env`, nor for transcripts (row 3).
- **P3:62** "claims are cleared": this breaks "sessions keep their plans" after the move (row 11).

### Ranked scenarios

| # | Plan | Rank | Trigger | Outcome | Gap | Smallest change to the plan | Test | Proven |
|---|---|---|---|---|---|---|---|---|
| 1 | P2 | Critical, likely, **W** | Sign-in with several kept Herdr terminals. The core respawns them in one loop (`kept.rs` `recover_kept`), each through the `.cmd` launcher, in the same second | The launcher's answer file is `cc-smart-dev-kit-lookup-%RANDOM%%RANDOM%.txt` (`src/setup/launcher-cmd.ts:131`), written, read, then deleted. `cmd.exe` seeds `%RANDOM%` from the clock in whole seconds, so they share one file. A loser prints "plugin is not installed", exits 1 and becomes a bare shell. hc then has no resume command for it next time either (`docs/design/herdr.md` § Limits: lost within ten seconds of a resume) | The proof used its own `launch.cmd`, with 2 terminals, never the kit's launcher. P2:138 staggers only the plain tabs | On Windows, hc and the tabs run a stable copy of `session-run` with bun directly (as the router's copy is), not the `.cmd`. Or the lookup uses no shared file | Windows job: start 12 launchers at once, all exit 0 | Shared name: yes (code, and devblogs.microsoft.com/oldnewthing/?p=13673). The actual loss: W |
| 2 | P1 | Critical, likely | The plugin updates itself in the background; the person does not run `gateway setup` before 5 January | The old router copy keeps running (`src/update/apply.ts:4-5`) and sends `/v1/messages/threads/…` straight to Anthropic on the person's login, past their slots (`src/gateway/router.ts:3240`). Only `update.log` and `doctor` say the copy is old (`src/update/background.ts:405`, `src/gateway/doctor.ts:256`), and neither says what it costs | P1:131 leaves it to the changelog. The goal at P1:10 is missed on every such machine | Add a `ROUTER_FEATURES` entry for the new paths. `doctor`, `gateway status` and one session-start line name the missing feature and the date | Health answer without the feature gives the warning; with it, none | Yes |
| 3 | P3 | Critical, likely | `move export` without `--with-keys`, with a token in settings `env`, or a secret once printed in a session | A token holds no path, so P3:66 counts it as "own key" and copies it. The transcripts (P3:65) carry whatever was printed. The file says it holds no keys | "Holds no path" is the wrong test for "holds no secret" | Export `env` as names only, values with `--with-keys`. State plainly that sessions may hold secrets, and offer to leave them out | An `env` token is absent from the default export | Yes, from the plan text |
| 4 | P1 | Critical, possible | A thread turn for a slot answered by a backend, whose body has no `thread` object because the id is in the URL | `threadContinueRefusal(body)` answers null (`src/gateway/threads.ts:34-37`, called at `router.ts:2365`). Half a conversation goes to `baseUrl + pathname` (~`router.ts:2107`) | P1:41 reuses a check that reads only the body. A JSON body with no `model` has no answer either (P1:117 covers only "no JSON body") | On `thread-messages` the **path** decides the refusal, never the body. State the answer for a missing model | Thread path, no `thread` field, backend target: `thread_unsupported_request`, and the backend gets no request | Code: yes. Body shape: no; the capture step (P1:46) settles it |
| 5 | P2 | Critical, possible, **W** | The new kit compares `win:<ticks>` with a claim that holds Claude's own `procStart` text | `callerOf` stores `record.procStart` as Claude wrote it (`src/tasks/work/identity.ts`). If the formats differ, a live claim reads as gone and a second session takes the plan. P2:53 ("an older claim has no start time") holds only if Windows records carry none | No rule for two values of different kinds | Values of different kinds mean "unknown", never "gone". Convert Claude's format in one place. `startTicks` answers null for a process that has exited but whose handle is still open | Mixed formats: `claimGone` is false | Code: yes. The Windows format: W |
| 6 | P2 | Critical, possible, **W** | A plain session is killed (record has no end), then resumed inside Herdr. Or Windows Terminal's own layout restore reruns the tab's command beside `signin run` | Two Claudes on one session id and one transcript. The hook writes records only for plain terminals (P2:69), so a start in Herdr never removes the old one | The duplicate check is only in `signin run`; `session-run` itself has none | `session-run` takes a per-session lock and refuses while a live process holds the id. A start in Herdr deletes the plain record | `session-run` twice for one id: one Claude starts | Stale record: yes, from the plan. Layout restore rerunning commands: from memory, W |
| 7 | P2 | Critical, possible, **W** | A turn runs something that freezes the PC. The person powers off and signs in | `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` (`src/herdr/resume.ts:254`) continues that turn by itself and freezes the PC again, before `signin off` can be typed | No limit on automatic continuing | Count continued turns that never finished. After one, bring the session back idle and say why. Add a way to skip one sign-in | Second start with no finished turn between: the variable is not set | From plan and code; the loop itself is W |
| 8 | P2 | Critical, possible | A plain session started with `launch --no-gateway` or `--profile`, or with another `CLAUDE_CONFIG_DIR` | It comes back on the default route or login, or "no conversation found". The record has no such field (P2:70), and the launch settings file is deleted when the session ends (`src/cli/launch.ts`) | Herdr documents this as a limit (`docs/design/herdr.md` § Limits). P2 spreads it to unattended starts without saying so | Record the launch mode and config folder, and rebuild both. If they cannot be rebuilt, do not open the session; name it | A `--profile` session's payload names the profile | Yes |
| 9 | P2 | Warning, likely | The person closes their last Claude window with X at 17:00; the PC goes off at 18:00 | "Within two minutes of the last end on this machine" (P2:79) compares that session with itself, so it always comes back, and may go on working | The rule has no time for when the machine really stopped | Compare with the stop time (event log or a heartbeat), not the newest end | One record, ended an hour before the stop: stays closed | Yes, from the plan's own rule |
| 10 | P2 | Warning, likely, **W** | A tab is closed with X and Windows kills everything before the hook runs or an end mark is written | A record with "no end" (P2:79) comes back at every sign-in for 14 days (P2:132) | Nothing marks an end while the PC stays on | Any hook run stamps an end on records whose process is gone | Process gone, another session's prompt runs: the record gets an end | Rule: yes. The hook being cut: W |
| 11 | P3 | Warning, likely | Import, then `claude --resume` of a session that owned a plan | The plan is free, not "mine": `resumedClaim` needs the claim's session id (`src/tasks/work/queries.ts:860-887`), and P3:62 clears claims. If files get new times, `sessions --open` also sees many sessions "closed together" and offers them all (`src/sessions/saved-sessions.ts:321-379`) | Clearing drops the one field that links them | Keep the session id; clear only pid and start time, and count them as gone. Keep file times | Import, resume by id: the plan is "mine". Month-old sessions are not offered | Yes |
| 12 | P2 | Warning, likely, **W** | The sign-in task is rendered from the router's template | `<Priority>7</Priority>` (`src/gateway/service-windows.ts:304`) is below normal. Children inherit it, so the core, every Claude and every build from them run slow all day | P2:44 lists the task's inputs without priority | Make priority an input; the sign-in task uses normal (4 to 6) | Rendered XML, plus the priority class of a started child on Windows | Value and class: yes (Microsoft's Task Scheduler docs). Inheritance: from memory, W |
| 13 | P1 | Warning, likely | A thread call answered by Claude | About 14 more places in `router.ts` compare with `MESSAGES_PATH` (1381, 1947, 2000, 2433, 2518, 2927, 2947, 3266, 3359, 3396, 3451, 3541, 3709 and others): silent-stream limit, thinking clean-up, cooldown, history. A thread call skips each one. Example: thinking the router marked stays in, and Claude can answer 400 | P1:39 names only limits, history and error logging | List every site with its answer for `thread-messages` | One table test: path kind by behaviour | Sites: yes. The 400: not proven |
| 14 | P3 | Warning, likely | On the new PC: setup first, then import | Setup has already created `CLAUDE.md` with its block (`src/setup/instructions.ts:22,93`), and P3:64 never writes over an existing file, so the person's own text is not imported. Same for a `MEMORY.md` from a first session | "Existing" includes files the kit made | A file with only the kit's block takes the person's text; otherwise show both, as for settings | Setup, import: the person's text and the block are both there | Yes |
| 15 | P2 | Warning, possible | A session in the VS Code extension's panel or the desktop app | It also runs the hooks and may get a "plain" record, so it opens as a tab while its own app restores it | P2:69 does not define "plain terminal" | Record only `kind: interactive` with `entrypoint: cli`, attended, no Herdr terminal | A record with another entrypoint writes nothing | No: the other apps' field values were not seen |
| 16 | P2 | Warning, possible | A second restart within 5 minutes (an update's double reboot, or P2's own restart tests) | `openedRecently` trusts a time on disk for 5 minutes (`src/sessions/command.ts:194-222`), so the sessions just opened do not come back | P2:121 reuses `markOpened` as it is | Tie the marker to the process or sign-in that opened it | Marker 3 minutes old, process gone: opens | Yes |
| 17 | P2 | Warning, possible | A rollback, `restore`, or a power cut during a plugin update | hc's saved command calls `herdr session-run` through a launcher that is gone, has no `dist/cli.js`, or is too old to know the command. No Herdr session comes back. On Linux the saved command needs only `env claude`, on purpose | P2:140 and P2:164 | The stable copy of row 1; read `v: 1` forever; `restore` keeps the copy or says what stops coming back | Plugin folder missing: `session-run` still starts Claude | Yes, from the code |
| 18 | P2 | Critical, rare | A Claude session starts a terminal, editor or the core (`hc server start` adopts the caller's variables, `hc --skill`), and a new Claude runs inside it | The new session's task server can inherit the first session's `CLAUDE_PID`. With "`CLAUDE_PID` first" (P2:49) it acts as the **other live session** and claims or closes its tasks. Today's walk up the parents cannot do that. Docs: Claude Code sets the variable only for tool commands and hooks, not MCP servers | No check that `CLAUDE_PID` is one of the caller's own parents | Walk the parents first (cheap with `bun:ffi`), or accept `CLAUDE_PID` only when it is in that chain. `signin run` and `hc server start` get a cleaned environment | `CLAUDE_PID` names live A, parents hold B: the caller is B | Not seen live: none of 20 running Claudes here carries it. Proof: read the task server's environment in such a nested session |
| 19 | P3 | Warning, possible | A heavy job leaves something running (dev server, watcher, daemon) that later starts another heavy job | It still carries the "nested" variable, skips the queue, and two heavy jobs run at once. `src/jobs/ancestry.ts:14-18` rejects a variable on purpose, because a job must get exactly its own environment | P3:34 reverses that decision without saying so | The value names the lease and counts only while that lease is held. Keep `/proc` on Linux | Variable from a released lease: the job queues | Yes, from the code |
| 20 | P2 | Warning, possible, **W** | Setup or an update rewrites the launcher while `session-run` has lived under it for hours. Or Ctrl+C is pressed early | `cmd` reads a batch file again after its child ends, so it continues at a wrong place. Ctrl+C can bring "Terminate batch job (Y/N)?", which `session-run` cannot stop for `cmd` | P2:58 handles Ctrl+C only in `session-run` | Same as row 1: no `.cmd` above a long-lived session | Rewrite the launcher under a stand-in, then exit; Ctrl+C before the stand-in is ready | No: from memory, W |
| 21 | P2 | Warning, possible, **W** | The person ends all sessions with `/exit`, then shuts down | Git Bash, the shim, bun, then the frame's git call and config read (`src/hooks/run.ts`) must fit in 1.5 s. If cut, the end-mark rule (P2:76) gives a time near the last end, so sessions closed on purpose return | The fallback cannot tell "ended by the person" | A `SessionEnd` path that deletes the record first, before git and config. Measure it | Time budget in the Windows job | No: W |
| 22 | P2 | Warning, possible, **W** | The router's task and the sign-in task start together | A continued turn meets a refused connection and may use up its retries, ending in an error instead of going on | `run` (P2:86) never looks at the router | When settings point at the router, wait for it (bounded) before the core and the tabs | Router answers late: the first tab opens after it | Order: yes. Retries running out: W |
| 23 | P3 | Warning, possible, **W** | `gateway setup` in the middle of a signed-in day | If the minute check repeats on the logon trigger, it may not start until the next sign-in. P3:20 measured "a trigger that repeats each minute" but not which kind. P3:40 switches the task off for `stop` and `off`, not for the restart inside `gateway setup`, so the check can start the router mid-swap | Trigger kind and the restart path are not stated | Use a time trigger for the check, and switch the task off around the restart too | Register mid-session, kill the router: back within a minute | No: W |
| 24 | P3 | Warning, possible | The same plan slug on both PCs; or a repo folder reached by another spelling | The unique index `task_plan(project, plan)` (`src/tasks/work/db.ts:35-41`) refuses the row; P3:123 only renumbers tasks. `repoKey` hashes the raw path text (`src/workflow/reviews.ts:84`), so a slash or drive-letter difference shows an empty list | Slugs and path spelling | Name the slug rule (rename and note it). Take the key from `locateCheckout` in the found folder. Match main checkouts only, or every repo with a worktree becomes "two folders with one remote" | Same slug on both sides; import with `--repos` in forward slashes | Yes, from the code |
| 25 | P2 | Warning, possible, **W** | The core is started once from an administrator terminal | hc drops the saved resume of **every** terminal (`resume.rs` `prepare_state`), also for the next normal start. P2:64 has `doctor` say why, after they are lost | No recovery | `signin run` compares the kit's resume records with terminals that came back as a shell, names them, and offers or runs the kit's own `herdr resume` | A record whose terminal is a shell is reported and resumed | hc source: yes. Live: W |

**Smaller, not ranked:** hc reports programs with `.exe` on Windows, but `runsClaude` in `src/herdr/pane-life.ts` compares with `"claude"` exactly.

### Covered (a guard or the plan already answers it)
- **Core dying with its hidden task:** measured, still up more than 3 minutes after the task ended (P2:33). Not measured: whether `wt` tabs started from the task also survive.
- **Stopping a headless router leaves bun on the port:** P3:40-43 handles it.
- **Damaged record after a power cut:** `atomicWrite` syncs to disk before the rename (`src/setup/write.ts:78-124`).
- **Normal Windows shutdown:** hc keeps the resume record (`host_shutdown_in_progress`).
- **Two cores at once:** hc's `core.lock`.
- **A status question starting a core on Windows:** it never does.
- **A profile address with the new paths:** the prefix is stripped before sorting (`router.ts:3624-3630`).
- **A dev server trapping a builder:** one block per task (`src/hooks/subagent-background.ts`).

### Skipped axes
Tenants, payments, and UI or screen sizes: nothing in these plans touches them.

### Not covered
- Any real Windows run, including the true format of `procStart` there.
- Background (`claude --bg`) sessions, which no plan mentions.
- Herdr's desktop app and its own autostart; a PC with Herdr's window open.
- P3: OmniRoute's task, the `cli` phase, console details of jobs, the Windows test suite and its CI cost.
- P1: the status line, Monitor, `review-record` and `fable-session` parts, beyond reading the plan.
