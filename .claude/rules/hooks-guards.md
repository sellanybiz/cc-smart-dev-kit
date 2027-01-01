---
paths:
  - "src/hooks/job-route*"
  - "src/shell/kit-invocation*"
  - "src/hooks/user-away*"
  - "src/hooks/prompt-source.ts"
  - "src/hooks/specs.ts"
  - "src/hooks/specs/**"
  - "src/hooks/guard-crash.ts"
  - "src/hooks/run.ts"
  - "src/hooks/fail-closed.test.ts"
  - "src/hooks/matrix.test.ts"
  - "src/hooks/ask-log.ts"
  - "src/entries/job-route.ts"
  - "src/entries/user-away.ts"
  - "src/entries/verify-gate.ts"
---

# The One Guard: `job-route`, And The Question Tools

Since 6.0.0 (the owner: "the only guard our kit will support will be the heavy-job guard") the
kit has **one guard, `job-route`**, the heavy-job queue's door, and it **never asks the person**:
it queues a heavy command or refuses a heavy run mixed with other commands, and judges nothing
else (no launch, push, merge or deploy). The six guard hooks, `user-away`'s parking and `job-route`'s launch judge were retired
(`docs/design/hooks.md` § Retired in 6.0.0): never add a hook that asks the person, approves a
permission dialog or blocks a call for a policy; a rule for Claude is an instruction in
`plugin/`, not a hook. The hook frame and shell reader: `hooks.md`. Event contracts and
evidence: `docs/claude-code-contract.md`. Detailed behavior: `docs/design/hooks.md`.

## A machine-wide hook

- `job-route` runs even outside git or without a project file (it leaves the line as written
  there), and is `alwaysOn`: a project cannot silence it through `ownHooks`. `user-away` is `alwaysOn`
  too, because the switch is the person's. Other machine-wide hooks can honor `ownHooks`.
- Rewrite a heavy Bash call through the jobs API with PreToolUse `updatedInput`, never run
  the command in the hook. Keep the Bash tool's working folder.
- A Monitor call is refused, never rewritten: a Monitor is stopped at its deadline (5 minutes by
  default, 30 at most), and the wait for a slot counts against it, so a rewritten job could be
  killed while it waits. The matcher names `Monitor`, or the call arrives as a `Bash` call, and a
  rewrite of it has no effect.
- **The kit's own command is recognised in one place** (`kitArguments`,
  `src/shell/kit-invocation.ts`): its name, a path to the launcher, its bundle behind another
  program. A spelling that gets past it is fixed there.

## While the person is away

- `user-away` refuses `AskUserQuestion` and `ExitPlanMode`, saying: take the recommended option,
  keep working, record it with `user park --kind decision`. It denies Claude Code's own
  permission dialog then too (`PermissionRequest`), and parks nothing. It never approves one.
- `user available` and `user status` keep their dialog, so the person who is back can answer it:
  the return starts with them. `EnterWorktree` into a folder that is gone is denied away or not.
- The frame has no step that turns another hook's ask into a parked action.
- An unreadable away state keeps the original answer and logs one stderr line. Its own crash
  is not converted.
- An automated turn is never the person's prompt (`src/hooks/prompt-source.ts`, the one
  home), and a prompt from the person never switches the state back.

## The project's own copy: `ownHooks`

- Read `ownHooks` before the full project config. A listed plugin hook exits silently so
  the project's copy runs alone. A project hook on the same event is not enough.
- Validate names against the one plugin hook list (`PLUGIN_HOOK_NAMES`). A hook you retire,
  or make `alwaysOn`, keeps its name in `RETIRED_HOOK_NAMES` or `UNSWITCHABLE_HOOK_NAMES`
  (`src/project/config.ts`): it still parses and silences nothing, and doctor says it can go.
  Dropping a name fails the strict parse, and then every hook fails closed.
- Keep an `ownHooks` matrix test: listed means silent, unlisted means active.

## Fail closed when `cc-smart-dev-kit.json` cannot be used

- Never treat a broken or too-new project file as no file. `job-route` leaves the line as
  written (no project to route for); an informational hook gives one context or stderr line. A
  machine-wide rule that does not read the broken field still judges the call.
- `ownHooks` still comes first for a switchable hook.

## Fail safe

| Failure | `user-away` question tools | `job-route` and informational hooks |
|---|---|---|
| Code throws or input is not JSON | Ask in its domain through `onCrash` | One stderr line (the line runs as written), exit 0 |
| Bundle or Bun missing or too old | Shim asks with `--missing=ask` | Shim reports quietly (`--missing=quiet`) |
| Cannot start, timeout or failed exit | PreToolUse `onFailure: block` | Let work continue |

- A PreToolUse hook decides with its answer, never exit code 2. No informational hook uses
  a failure exit to stop work. The CLI uses `--missing=fail` and must not claim success.
- Put `onFailure: block` only on `user-away`'s question-tool PreToolUse entry, never Stop,
  SubagentStop or `job-route`.
- A Stop hook blocks at most once per change, checks `stop_hook_active`, and never returns
  `additionalContext`. `verify-gate` uses its own feedback mark; a failed check cannot trap
  the turn. Test changes after a reminder as well as repeated stops.
- `subagent-background` blocks only for background work found in the agent's own tool
  results, never an id from its brief or a file. A failed read never blocks its stop.
- `agent-usage` only appends its record; failures are stderr lines, never blocks.
- `herdr-resume` writes its resume record before its terminal report, both under the record's
  lock. A record it cannot write sends no report, a lock it cannot have in time sends none, a
  folder that no longer exists is never reported (none that exists: nothing is sent, but the
  record still follows the session and its agents), and
  a report hc would refuse is not sent; each is a stderr line, never a block. The record's
  `reported` field says which command hc was last told (the work and the permission mode): a send
  that fails leaves it empty, so the next event sends again. Only a session start may change the
  session; any other event acts only for the session Claude's own record names. Its `Stop` runs
  every turn, so one that changes nothing reads the record and ends, with no lock, write or report.
  A resume never passes `bypassPermissions`: the person's yes grants it, never a restart.
- The frame's masked ask log (`ask-log.ts`) records any answer that asks the person. Failed
  logging never changes the answer.
- Hooks may start a detached cleanup, never wait for it or remove work themselves. The
  cleanup takes its own machine lock, keeps live or unprovable work and logs its failures.
  Held git locks defer a cleanup round without sleeping or retrying until success.
