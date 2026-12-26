---
paths:
  - "src/hooks/**"
  - "src/entries/after-merge.ts"
  - "src/entries/agent-usage.ts"
  - "src/entries/builder-finish.ts"
  - "src/entries/config-check.ts"
  - "src/entries/fable-session.ts"
  - "src/entries/herdr-resume.ts"
  - "src/entries/job-route.ts"
  - "src/entries/keep-going.ts"
  - "src/entries/playwright-output.ts"
  - "src/entries/review-record.ts"
  - "src/entries/session-name.ts"
  - "src/entries/subagent-background.ts"
  - "src/entries/task-start.ts"
  - "src/entries/tier-view.ts"
  - "src/entries/update-check.ts"
  - "src/entries/user-away.ts"
  - "src/entries/verify-gate.ts"
  - "src/entries/worktree-leftovers.ts"
  - "src/entries/worktrees-clean.ts"
  - "plugin/hooks/**"
  - "plugin/bin/**"
---

# Hooks: The Contract

A hook is a program Claude Code runs at a fixed moment (a session starts, a tool is
about to run, a worktree is made). This is the contract every hook follows; how they fit
together is `docs/design/hooks.md` § The hooks. The Claude Code behaviour behind each point, and
the version it was proved on: `docs/claude-code-contract.md`. The `paths:` list names the
hook entries only: `cli.ts`, `router.ts` and `portal.ts` are other bundles.

The one guard (`job-route`), answers and failures: `hooks-guards.md`. Retired notifications and guards: `docs/design/hooks.md` § The notifier and § Retired in 6.0.0.
Session-start behavior and self-update: `session-start.md`.

## Who wires it

Plugin hook specs in `HOOKS` are wired through `plugin/hooks/hooks.json`. Project-scoped
hooks stay silent without a project file; machine-wide hooks still judge their domains.
A switchable hook honors `ownHooks` (`hooks-guards.md`).

**Every project uses Claude Code's own worktrees** (`<repo>/.claude/worktrees/<name>` on
`worktree-<name>`), and they need no hook. The plugin's old worktree engine is retired
(1.0.0): its three hook names only print the fix, and `project init` takes their lines out.

**Never wire WorktreeCreate or WorktreeRemove in `hooks.json`.** A WorktreeCreate hook
replaces Claude Code's own creation in every project where it is wired, for sessions and
subagents, and one that prints no folder makes the creation fail (proved live). So a plugin
WorktreeCreate cannot step aside for a project that did not opt in, and a hook-made worktree
loses Claude Code's lock, its cleanup marker, `-w "#123"` and its Git LFS handling.

**A plugin SubagentStop hook that touches no worktree is fine.** Five are wired, all on the
subagent's stop (`review-record` and `herdr-resume` also run on SubagentStart, and `herdr-resume` on
SessionStart, UserPromptSubmit, Stop, CwdChanged and SessionEnd too): `review-record`,
`subagent-background`, `builder-finish`, `agent-usage` and `herdr-resume`. `agent-usage` (the
person's spend), `builder-finish` (their task list) and `herdr-resume` (their terminal) are
machine-wide; the other two are silent for a project that never opted in. None removes anything,
and no two answer the same thing; what each does: `docs/design/hooks.md` § The hooks.
`entries.test.ts` fails when `hooks.json` wires WorktreeCreate, WorktreeRemove, or a
SubagentStart or SubagentStop entry outside that list, so a new entry is checked before it is
wired. The review gate `review-record` feeds stops
mistakes, not a same-user process set on getting past it (`docs/design/workflow.md` § The
review record).

## The plugin's hooks: shell form, through the bun shim

Every entry in `plugin/hooks/hooks.json` uses the shell form, never the exec form:

```json
{ "type": "command", "command": "\"${CLAUDE_PLUGIN_ROOT}/bin/cc-smart-dev-kit-bun.sh\" --missing=quiet \"${CLAUDE_PLUGIN_ROOT}/dist/<name>.js\"", "timeout": 10 }
```

- **Why not exec form:** on Windows exec form needs a `command` that is a real executable,
  and a shell script is not one — such a hook never starts there, and a hook that cannot
  start lets the call through. In shell form Claude Code gives the string to a shell: `sh -c`
  on macOS and Linux, Git Bash on Windows, where a first token ending in `.sh` is run as
  `bash <command>`, so the shim needs no execute bit. `docs/windows-hooks.md`, and
  `docs/claude-code-contract.md` § Windows for what that rests on and what is still owed a
  real Windows run.
- **The quotes are load-bearing:** in shell form Claude Code exports `${CLAUDE_PLUGIN_ROOT}`
  rather than substituting it, so the shell expands it — only the quotes keep a plugin folder
  with a space in it one word.
- **Never `"command": "bun"`.** Claude Code started from a desktop launcher or a service
  may have no bun on PATH, and then the hook never runs (seen live). `plugin/bin/cc-smart-dev-kit-bun.sh`
  finds bun where the launcher does (the bun baked into `~/.local/bin/cc-smart-dev-kit`,
  `$BUN_INSTALL/bin/bun`, `~/.bun/bin/bun`, then PATH — each also as `bun.exe`, which is
  what Windows has); it uses only shell built-ins, so it works with an empty PATH too.
  **It starts bun with `--no-env-file` and a `--config=` flag
  pointing at the plugin's own empty `bunfig.toml`** (`plugin/bunfig.toml`), like the launcher and
  `bin/cc-smart-dev-kit`: bun would otherwise add the working folder's `.env` files to the
  hook and run its `bunfig.toml`, and a hook must see the environment Claude Code gave it.
  `src/hooks/bun-shim.test.ts` and `src/setup/bun-shim.test.ts`
  check the order, both names, both flags and both modes. **A Bun older than `MIN_BUN` fails closed
  here**, the same way as a missing one, with its own message: an older Bun drops
  `--no-env-file` without a word, so the hook would run on guarantees the plugin does not
  have. The shim asks `bun --version` only when the bun is not the one setup baked into the
  launcher — that one setup already proved, so an ordinary hook pays nothing for the check.
  On Windows the same checks read the `bun.exe` it found, through the same MSYS path rules.
- **The shim's first argument says what to do when no bun is found**, and is never passed
  to bun: `--missing=ask` prints one PreToolUse answer on stdout, asking the person, and
  exits 0; `--missing=quiet` writes one line on stderr and exits 0; `--missing=fail` writes
  one line on stderr and **exits 1**, for the command (`plugin/bin/cc-smart-dev-kit`), which must
  never report success when it did not run. An informational hook never stops a session on its own.
- **`user-away`'s PreToolUse entry (the two question tools) also asks when its bundle file is
  gone** (`--missing=ask` checks the file): Claude Code deletes an old plugin version folder some
  time after an update, and bun told to run a file that is not there only prints its error and
  exits 1, which Claude Code reads as a failure that goes on. That entry's `hooks.json` line also
  says **`"onFailure": "block"`**, the second belt for a hook that cannot start at all.
- **That one entry passes `--missing=ask`**: with no bun it asks instead of letting a question
  tool run. **Every other hook, `job-route` included, passes `--missing=quiet`**, so a missing
  bun is one stderr line and the session goes on: the heavy-job queue never asks.
- `<name>` is a bundle built from `src/entries/<name>.ts` (`bundles-and-releases.md`).
  The hook's logic lives in `src/hooks/`, where it can be tested; the entry is two lines:
  `runHookEntry(<its spec>)` from `src/hooks/run.ts`, with the spec from **its own module**,
  `src/hooks/specs/<name>.ts`. **Never import `specs.ts` in an entry**: it builds the whole
  `HOOKS` list, so the bundle would carry every hook (583 KB each, against 266 to 357 KB
  with the split). A spec that needs a helper another spec shares imports it from its own
  module (`guard-crash.ts`), never from `specs.ts`: a cycle there throws at load, and
  `user-away` runs with `onFailure: block`.
- The command string is fixed: the quoted shim, the mode, the quoted bundle, nothing else.
  `entries.test.ts` asserts the whole string, so a stray quote or a bare path fails a test
  rather than a person's session.
- A new plugin hook: its logic in `src/hooks/`, its spec in `src/hooks/specs/<name>.ts` (listed
  in `HOOKS` and re-exported in `specs.ts`), its entry, its `hooks.json` entry, a row in
  `src/hooks/matrix.test.ts` and a size budget in `entries.test.ts`. `entries.test.ts` fails
  when they do not match: it also builds every entry into a temp folder, runs the built bundle
  as a subprocess and checks that its log line names its own hook and that its size is inside
  its budget. Its import walk (each entry reaches only its own spec, never `specs.ts`) catches
  an extra spec that the size budget misses. The `paths:` list above must hold
  `src/entries/<name>.ts` for every bundle `hooks.json` runs, and a test fails when one is missing:
  add the entry to the list in the same change.

## The frame: every hook runs through `run.ts`

`handleHook` runs each hook in this order; never skip a step in a new hook.

1. **Read the input**; not JSON, another event, or a `cwd` outside git: nothing to do. A spec's
   `beforeProject` runs here, before anything of git or the project file is read, and an answer
   from it ends the run: only for work a short budget cannot wait with (`herdr-resume`'s
   SessionEnd, whose end mark is so written whatever `ownHooks` says).
2. **`ownHooks`** (`hooks-guards.md` § The project's own copy).
3. **Read `cc-smart-dev-kit.json`**, once, through the checked cache; broken or too new: fail closed (`hooks-guards.md` § Fail closed).
4. **Run.** `user-away`'s question-tool crash answers through `onCrash` (`hooks-guards.md` § Fail safe).
5. **Record an ask**: an answer that asks the person is appended to `guard-asks.jsonl`
   (`hooks-guards.md` § Fail safe).

## The project file: one read, through the checked cache

The frame reads the project file (`job-route` also the person's workflow file) once, through
`src/hooks/checked-config.ts`: a cache of checked answers keyed by the file's bytes and the
parser's build fingerprint. The parsers sit in the sibling bundle `dist/config-check.js`
(`src/entries/config-check.ts`), loaded only on a miss: `docs/design/hooks.md` § The checked project file.

- **A hook passes the frame's read on** (`context.project`); it never reads the file again and
  never calls `loadProjectConfig()` (the CLI's reader, which loads zod).
- **A module on a zod-free hook's path** imports `src/project/locate.ts` and
  `src/project/config-facts.ts`, never `project/resolve.ts` or `config.ts`, and no zod. A warm
  run of `agent-usage`, `herdr-resume`, `session-name`, `verify-gate` and `job-route` loads no zod, and
  `after-merge` loads it only on a line that merges: `entries.test.ts` traps and budgets them.
- **A missing sibling fails closed** (one fix: reinstall the plugin); a config problem in it
  is data, said in the old words; any other error inside it stays a crash.
- **A lazy `import()` never goes in a module `tasks-mcp.js` reaches** (the design page says why).

## Find the project from the input's `cwd`

The hook reads its input as JSON on stdin. **Use the input's `cwd`** (`locateCheckout()`
from `src/project/locate.ts`; the frame reads the file). It follows the session into a worktree.

- Never `CLAUDE_PROJECT_DIR`: it stays at the folder the session started in.
- Never `process.cwd()`.
- Without a project file, project-specific hooks stay silent. Machine-wide hooks still
  judge their domains (`hooks-guards.md`).

## Quiet output

Claude Code reads a hook's stdout: a PreToolUse decision is JSON, and SessionStart's text
goes into the session's context.

- **stdout carries the contract's answer and nothing else.** No banners, no progress,
  no "ok". A setup command's output goes to stderr.
- Diagnostics go to stderr, one short line.
- A hook that has nothing to do prints nothing.
- `CC_SMART_DEV_KIT_HOOK_LOG`, when set, gets one JSON line per run (`run.ts`: the hook, the event,
  the input's `cwd`, the exit code, stdout, and the spec's `logFacts`): what `doctor --live`
  reads. `logFacts` is for facts about what the hook's own parser read (`job-route` logs
  the programs of the command line), so a live check proves a guard **answered**, not only
  that it ran. It never changes the answer, and never goes on stdout.

## Reading a shell line: one reader

Every hook that asks what a Bash or PowerShell line runs reads it with `src/shell/command.ts`
(the merge reader in `after-merge.ts`, job-route, the classifier). Never write a
second lexer or a split on `;` beside it: a guard and the queue must see the same commands.

- **The dialect comes from the input's `tool_name`** (`dialectOfTool`): Bash and PowerShell
  quote differently (`"C:\repo\"` ends at its last quote only in PowerShell). Not told the
  tool, a guard reads both (`readingsOf`); PowerShell runs nothing of a line with a bare `<`,
  so a bash here-doc read that way adds no question.
- **A guard reads every way a line may run**: both dialects when unknown, joined at a
  trailing escape and not, and blind when a quote never closes. A check for something
  that RAN (the after-merge note) reads the open quote as text.
- **A program named at run time** (`$GIT`, `$(which git)`) comes back `computed`. A hook
  whose domain words are in a computed command does not stay silent about it.
- **A new spelling that gets past a guard is fixed in the reader**, with a test named after
  the finding, never with a special case in one guard.
- **A 64 KB line stays well inside the guard's time** (`job-route.test.ts`): no step may cost
  more than linear time, and git is asked once a folder per run.

Wrappers, nested commands and examples: `docs/design/hooks.md`.

## Timeouts

- Give every hook an explicit timeout and every child a shorter one. PreToolUse stays fast.
- Share one deadline across children (`src/hooks/budget.ts`). Give each child the smaller
  of its own limit and the time left. At zero time, do not start it: a Bun timeout of zero
  means no timeout. If judgment cannot finish, ask; an informational note skips the work.
- `job-route` and `user-away` get a short timeout; a hook that waits gets a long one.

## Tests

Run each hook with a JSON input through `runHook` (`src/testing/hooks.ts`, the same frame
the entry uses), in a temp git repo (`testing.md`): with and without `cc-smart-dev-kit.json`,
in a worktree, with `ownHooks` listing it and with an unlisted project hook on the same event,
with `requires` not met, and with a broken `cc-smart-dev-kit.json` (`matrix.test.ts` runs the
`ownHooks` and `requires` cases for every hook). Assert stdout exactly, and cover the
missing-input and failure paths. Each plugin entry also runs once as a subprocess with stdin
(`entries.test.ts`). Never real user files. The shim has its own tests (`src/hooks/bun-shim.test.ts`).
