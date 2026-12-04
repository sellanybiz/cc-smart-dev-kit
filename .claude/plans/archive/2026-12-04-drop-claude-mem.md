# claude-mem leaves the kit; Claude Code's auto memory takes its place (`drop-claude-mem`)

**Summary**
- The kit stops depending on claude-mem and stops managing it: no dependency, no setup step, no `claude-mem` command, no portal card, no `task import claude-mem`, no skill text.
- `setup` takes back, once, what an older setup left in claude-mem's settings file, through one small retired module that `restore` and `doctor` share. claude-mem itself stays installed: it is the person's plugin now.
- Memory moves to Claude Code's own auto memory: `setup` turns it on with one owned key, `doctor` reports it, and the memory-routing skill points at it. Release 7.0.0.

## Context

The owner (2026-12-04): "drop claude-mem support and all of it fully from our plugin", then
"and enable claude auto memory instead".

Today claude-mem is a hard dependency (`plugin/.claude-plugin/plugin.json`), and about 120
tracked files name it: `setup` writes its settings, a command and a portal card choose its route,
key and fallback, `doctor` checks it, the task command imports its old lists, the installers add
its marketplace, and five skills point at its tools.

## Research

From `code.claude.com/docs` and the Claude Code CHANGELOG, read on 2026-12-04:

- **A dropped dependency stays installed.** "Auto-installed dependencies stay until you run
  `claude plugin prune`" (plugins/install, said for an uninstall; an update that only drops the
  dependency is not documented). `claude plugin prune` (alias `autoremove`, since 2.1.121;
  `--dry-run`, `-y`) removes auto-installed plugins nothing needs, and never one the person
  installed. The docs do not say how to mark an auto-installed plugin as the person's own.
- **`allowCrossMarketplaceDependenciesOn`** is the current field, read at install time only.
- **Auto memory** (memory page): notes Claude writes itself, in
  `~/.claude/projects/<project>/memory/` with a `MEMORY.md` index (its first 200 lines or 25KB
  load at session start). On by default in local sessions; off by default in a self-hosted
  environment. The `/memory` toggle saves `autoMemoryEnabled` to the user settings; a project's
  own settings can set it too; `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` turns it off. The main
  session's memory is not loaded into subagents, and the toggle does not turn it on in a
  background session or one another session started.
- **Seen on one machine (Claude Code 2.1.336):** a user `settings.json` holding
  `"autoMemoryEnabled": false`, written by hand, and a session there with no memory folder.
- **Not known:** whether the `/memory` toggle writes `true` or removes the key when it turns
  memory on; what `prune` does with a claude-mem that came in as the kit's dependency.

## Code exploration

- `src/machine/claude-mem.ts` (751 lines) and `claude-mem-choices.ts` (1,241): the plan, the
  choices, the take-over, and `restoreTakenOver` with its helpers (`backupHoldingTakenKey`,
  `keyKeepsItsAddress`, `planSecret`, `secretRestoreLine`, `pairedAddress`, `isSecretPath`).
  `TODO_TOOLS_KEY` (Claude Code's own task-tools switch, not claude-mem's) lives there too, and
  `setup.ts` and `doctor.ts` still need it.
- `src/setup/managed-json.ts`, `applyManagedJson`: `remove` puts a plain taken-over value back
  itself and leaves a taken-over secret; `release` writes a value and drops the claim (no value:
  only the claim goes); `withdraw` removes a key the kit wrote and drops the claim; all three
  take `dryRun`. `claim` has one caller, the take-over. The passes read one snapshot of the
  records, so one key goes into one list only.
- `src/setup/restore.ts`: `restore()` walks `changed.json` only and has no dry run. On one real
  machine the kit owns two keys in claude-mem's file while `changed.json` does not track the
  file: the take-back must work from `owned.json`.
- `src/cli/setup.ts`: `decideClaudeMem`, `applyClaudeMem`, `claudeMemChanged`, `restartStep`;
  setup always runs a read-only pass first (`applySetup(…, true, …)`), outside the lock.
- `src/cli/doctor.ts`: `claudeMemChecks`. `src/cli/restore.ts`: `takeOverBack`,
  `forgetClaudeMemChoice`, in both stages. `src/cli/paths.ts`: `claudeMemSettingsFile`, which
  follows `CLAUDE_MEM_DATA_DIR`.
- `src/portal/actions.ts` (five `claudemem.*` actions), `api/data.ts`, `api/types.ts`,
  `api/wire-mirror.ts`; `portal/src/`: the card, its words, `api/{adapt,mock,refresh,types,wire}.ts`,
  `views/machine.tsx`.
- `src/tasks/command.ts` (`import claude-mem`), `src/tasks/work/import-claude-mem.ts`.
  `src/testing/claude-mem-db.ts` also holds `legacyCreateTask`, a general fixture nine test files
  import (two under `src/portal/api/`, one under `src/hooks/`). `reserve.test.ts` and
  `store.test.ts` reach `isSessionWork` through the import.
- `src/update/`: `companionsBehind` skips a marketplace `MARKETPLACE_SOURCES` does not name;
  `update.test.ts` uses claude-mem for the range cases; `major-notes.json` has one note per major
  version, read from the new version's copy, at most 120 characters.
- The retirement pattern: `src/mcp/retired.ts` (Serena, 0.6.0) and the rule in
  `.claude/rules/setup-and-managed-files.md`. One owned settings key: `src/setup/max-subagents.ts`.

## Decisions

1. **Take back, not a clean break** (the owner, 2026-12-04, over "hand them over unchanged" and
   "clean break, no code"). `setup` undoes what the kit still owns in claude-mem's file. It is
   the repo's rule for a retired piece, `restore` keeps working, and a route that points at a
   gateway backend with a copy of its key would otherwise stop following the gateway and fail
   silently later. Its cost: a retired module of about 350 lines stays.
2. **What it changes on a machine that keeps claude-mem.** The file returns to what it would hold
   without the kit: the two start-block switches go (claude-mem's to-do list and memory-use block
   come back at session start, beside the kit's task list and auto memory), and a route or key
   set through the kit goes (summaries run on claude-mem's own default, Claude Haiku on the
   person's login). A value a take-over recorded comes back as the person had it. Setup prints
   each change, the backup that holds the file as it was, and one line that says this and names
   the way out: uninstall claude-mem, or set the two switches to `"false"` by hand.
3. **The kit never removes claude-mem.** The README names `claude plugin uninstall` and
   `claude plugin prune`, and says to read `prune --dry-run` first: it may list claude-mem.
4. **The records choose the file.** The take-back acts on every file in `owned.json` that holds a
   record whose key name starts with `CLAUDE_MEM_`, and on those records only. So a moved
   `CLAUDE_MEM_DATA_DIR` or an old nested file is covered, and `cliPaths()` loses claude-mem's path.
5. **Auto memory: one owned key.** `setup` writes `autoMemoryEnabled: true` in the user
   settings, owned like every key (`restore` removes it). A value of the person's own stays; when
   it turns memory off, setup and doctor say so with a `!` line and how to turn it on. Never a ✗.
   No flag and no question: nothing here differs between people yet.
6. **No stand-in commands.** `cc-smart-dev-kit claude-mem` and `task import claude-mem` answer as
   any unknown word does. The 7.0.0 major note and the CHANGELOG say to import open claude-mem
   lists before updating.
7. **Version 7.0.0** (the owner, 2026-12-04). A major version waits for each person's
   `cc-smart-dev-kit update`, so no machine changes in the background.
8. **The range check stays.** It is general (Claude Code's dependencies take a version range).
   Its tests inject a manifest that gives the remaining companion a made-up range.
9. **History stays.** `CHANGELOG.md`, archived plans, research and audit files, other plans in the
   live folder and dated history in `docs/roadmap.md` keep their words. The finished plan
   `2026-10-29-claude-mem-work-state` moves to the archive, with its `briefs/` folder.

## Approach

### 1. The retired module (phase `retired`)

New `src/machine/claude-mem-retired.ts`, the one home of what still knows claude-mem. It imports
nothing from the two modules that go.

- `CLAUDE_MEM_RETIRED_IN` (the release number), the key-name prefix, the choices file's name,
  the three secret key names and the address each belongs to.
- `claudeMemLeftovers(paths)`, read-only: the files and records decision 4 names, and whether
  the choices file exists.
- `takeBackClaudeMem(paths, { dryRun, onBeforeWrite? })`: for each file, **one** `applyManagedJson`
  call — `release` for the plain taken-over values and the secrets' plans (today's `planSecret`
  logic), `withdraw` for a secret with no home, `remove` for every other owned key, with
  `secret`, `createdObject` and `dryRun` — then stop tracking the file (`forgetChange`) and remove
  the choices file. One backup, one write, and the dry run shows what the real run does. It takes
  no lock (its callers hold it), prints nothing and returns: the lines (key names, never a value;
  a secret's line and the summary name the backup's path), whether a file changed, and whether a
  file could not be read (one `!` line with the fix; nothing thrown).
- `claudeMemLeftoverCheck(paths)`: doctor's one ✗ line while anything is left, fix
  `cc-smart-dev-kit setup`; null on a clean machine.

### 2. The CLI (phase `cli`, after `retired`, `portal` and `tasks`)

- Delete `src/machine/claude-mem.ts`, `src/machine/claude-mem-choices.ts`, `src/cli/claude-mem.ts`
  and their tests; the `claude-mem` case in `src/entries/cli.ts`; `CLAUDE_MEM_HELP` and its row.
- `setup.ts`: `decideClaudeMem` and `applyClaudeMem` go; `takeBackClaudeMem` runs beside Serena's
  clean-up on the read-only pass and the real one; the restart step keeps one sentence for a
  changed claude-mem file; a failed write is one `!` line and exit 1.
- `doctor.ts`: `claudeMemChecks` goes; the leftover check joins the companions' group.
- `restore.ts`: both stages call `takeBackClaudeMem` before their own pass, which then finds the
  file forgotten; a failure holds the file back and exits 1, as today.
- `paths.ts` loses `claudeMemSettingsFile` and `CLAUDE_MEM_DATA_DIR`.
- `TODO_TOOLS_KEY` moves to `src/tasks/words.ts`, beside `RETIRED_TASK_TOOLS`.
- `applyManagedJson` loses `claim`, which has no caller left; a record a take-over made is still
  read (`taken`, `was`, `wasSha256`).
- `companions.ts`: `MARKETPLACE_SOURCES` loses the marketplace. Fixtures and tests follow:
  `fake-machine.ts`, `update.test.ts` (decision 8), `manifest.test.ts`, `proxy.test.ts` (the case
  for the deleted check goes), the comment in `src/gateway/plain-text.ts`.

### 3. Auto memory (phase `memory`, after `cli` and `docs`)

- New `src/setup/auto-memory.ts`, shaped like `max-subagents.ts`: `AUTO_MEMORY_KEY`
  (`["autoMemoryEnabled"]`), `AUTO_MEMORY_OFF_ENV`, `autoMemoryState`, `planAutoMemory` (the pair
  for setup's one managed JSON write, and a note) and `autoMemoryLine`.
- States of the user key: unset → setup writes `true`; ours → nothing; the person's own `true` →
  nothing, no line; the person's own other value → left, a `!` line; removed after the kit wrote
  it → left, an information line.
- `doctor`, one line in **The plugin** group, for the current folder: on; or `!` with the place
  that turns it off — the user key, the project's `.claude/settings.json` or
  `settings.local.json`, or the environment variable (the process's, or a settings file's `env`).
- This phase also writes the docs of its own part and checks the README's setup and doctor
  lines against the merged code: the auto memory section in `docs/design/setup.md`, the README,
  and the contract rows for auto memory and `claude plugin prune`.

### 4. The portal (phase `portal`)

Remove the five `claudemem.*` actions, `claudeMem` from `/api/machine`, the three wire types and
their mirror rows, the card, its words and their tests, and the card's place on the Machine page.
It leaves `src/portal/api/phase-steps.test.ts` and `project-tasks.test.ts` alone (phase `tasks`).

### 5. Tasks (phase `tasks`)

Remove `task import claude-mem`, its module and its test. `legacyCreateTask` moves to
`src/testing/legacy-tasks.ts` and all nine importers follow. The cases that reach `isSessionWork`
through the import keep their proof with a fixture that inserts a task no session owns; only the
import's own cases go. `isSessionWork` stays, its comment loses the name.

### 6. The installers' tests (phase `install`)

The lead already changed `install.sh` and `install.ps1` (commit `8575ba86`). This phase brings
`scripts/install.test.ts`, the Windows fake and the Windows smoke script in line.

### 7. Instruction text (phase `text`)

- `plugin/skills/memory-routing/SKILL.md`: the Memory home is Claude Code's auto memory (its
  memory folder and `MEMORY.md` index; Claude Code's own instructions say how to write it), or
  the project's memory tool. "Search before you save" reads the index and searches the folder.
  A session with no memory folder (auto memory off, a subagent, a background session) puts the
  fact in its report or a task note.
- `plugin/skills/{build,code-structure,impact-analysis,subagent-decision}/SKILL.md`: the lines
  that name claude-mem's tools use Grep, Read and `Explore`.
- `.claude/CLAUDE.md`, `.claude/rules/neutrality.md`, `.claude/rules/setup-and-managed-files.md`:
  examples that name claude-mem get another real example; the retired line gains this one.

### 8. Docs (phase `docs`)

`README.md`; `docs/design/claude-mem.md` shrinks to the retirement (what an older setup left,
what setup takes back, what it leaves, decision 2's effect); the index in `docs/design.md`; the
other design pages' lines; `docs/gateway.md`; `docs/migrate.md`; `docs/roadmap.md` (current lines
and the new step); `docs/claude-code-contract.md` (rows only claude-mem needed go). It writes no
auto memory section and quotes no output line (phase `memory` does).

### 9. The lead, after the phases

Move `2026-10-29-claude-mem-work-state` and its `briefs/` to the archive; the 7.0.0 line in
`src/update/major-notes.json`; `CHANGELOG.md`; the version (the installers' copies too);
`bun run build` and `bun run build:portal`; the full check; both validates; the review; the
pull request.

## Files to change

`src/machine/claude-mem.ts`, `src/machine/claude-mem.test.ts`, `src/machine/claude-mem-choices.ts`,
`src/machine/claude-mem-choices.test.ts`, `src/machine/claude-mem-retired.ts`,
`src/machine/claude-mem-retired.test.ts`, `src/machine/companions.ts`, `src/cli/claude-mem.ts`,
`src/cli/claude-mem.test.ts`, `src/cli/setup.ts`, `src/cli/setup.test.ts`,
`src/cli/setup-claude-default.test.ts`, `src/cli/setup-output.test.ts`, `src/cli/setup-tasks.test.ts`,
`src/cli/doctor.ts`, `src/cli/doctor.test.ts`, `src/cli/restore.ts`, `src/cli/restore.test.ts`,
`src/cli/help.ts`, `src/cli/help.test.ts`, `src/cli/paths.ts`, `src/cli/cli.test.ts`,
`src/entries/cli.ts`, `src/setup/auto-memory.ts`, `src/setup/auto-memory.test.ts`,
`src/setup/managed-json.ts`, `src/setup/managed-json.test.ts`, `src/tasks/words.ts`,
`src/testing/fake-machine.ts`, `src/testing/claude-mem-db.ts`, `src/testing/legacy-tasks.ts`,
`src/update/update.test.ts`, `src/update/major-notes.json`, `src/build-info/manifest.test.ts`,
`src/gateway/plain-text.ts`, `src/gateway/proxy.test.ts`, `src/hooks/builder-finish.test.ts`,
`src/portal/`, `portal/src/`, `src/tasks/command.ts`, `src/tasks/command.test.ts`,
`src/tasks/work/`, `.claude-plugin/marketplace.json`, `scripts/install.test.ts`,
`scripts/install-windows-fakes/claude.ts`, `scripts/install-windows-smoke.ps1`,
`plugin/skills/memory-routing/SKILL.md`, `plugin/skills/build/SKILL.md`,
`plugin/skills/code-structure/SKILL.md`, `plugin/skills/impact-analysis/SKILL.md`,
`plugin/skills/subagent-decision/SKILL.md`, `.claude/CLAUDE.md`, `.claude/rules/neutrality.md`,
`.claude/rules/setup-and-managed-files.md`, `README.md`, `docs/`.

Merge files (the lead's): `plugin/.claude-plugin/plugin.json`, `install.sh`, `install.ps1`,
`CHANGELOG.md`, `plugin/dist/`, `plugin/portal-ui/`.

## Patterns to follow

- A retired piece: `src/mcp/retired.ts` and its wiring in `setup.ts`.
- One owned settings key: `src/setup/max-subagents.ts`.
- Every write to a user file through `src/setup/`; every step takes `dryRun`, with a test.
- Command output: `.claude/rules/command-output.md`. Tests: `.claude/rules/testing.md` (a case
  is never deleted while the behaviour it proves stays).
- Names from `src/build-info/`; paths from `cliPaths()`.

## Edge cases

- **The read-only pass and `--dry-run`**: the same lines as the real run; the file, `owned.json`
  and the lock stay byte for byte the same.
- **Keys owned in a file `changed.json` does not track**: taken back; the tracking the take-back's
  own write makes is forgotten again.
- **claude-mem's file is gone** while records remain: the claims are dropped, no file is made.
- **The file cannot be read** (not JSON, not an object, no permission): one `!` line with the
  fix, every other setup step still runs, and doctor keeps its ✗ line.
- **A key the person changed since**: theirs; it stays, the claim goes.
- **A key the person pasted through the portal**: removed with the route; the line names the
  backup that holds it, never the key.
- **A taken-over secret the kit replaced**: `planSecret`'s cases, unchanged (the key must belong
  to the address the file is left with).
- **A write fails**: one `!` line, the file stays whole and tracked, setup and restore exit 1.
- **Records under another path** (a moved data folder, an old nested file's `env`): decision 4.
- **`restore` on a machine that never ran the new setup**, in both stages and with `--now`: the
  same function, the same result.
- **A second setup**: "Nothing to change."
- **A machine without claude-mem, fresh**: no claude-mem line anywhere.
- **An older portal still running** writes claude-mem's file again through its card: doctor's ✗
  line returns, and the next setup takes it back. Not prevented.
- **A second config folder still on 6.x** writes the shared file again: the same.
- **Auto memory**: the person's own `false`, a non-boolean, the environment variable, a project
  that turns it off, the person removing the kit's key, `restore`, a settings file that is not a
  JSON object, the `/memory` toggle writing while setup runs (the writer's compare and retry).
- **An older installer with the new plugin, or the reverse**: an extra marketplace is harmless;
  `update` checks the new version's own dependency list.
- **Concurrency, money, permissions**: writes run under the caller's lock; the note-taker's move
  to the person's login is printed (decision 2); a give-back leaves the file at mode 600.
- **Performance, UI**: the Machine page loses a card; nothing else.

## What could break

- `ClaudeMemFacts` and `claudeMem` on `/api/machine`: the portal's wire types and mirror test.
- `companions()` readers: `setup`, `doctor`, `update`.
- `cliPaths()` consumers of `claudeMemSettingsFile`: the task command, restore, doctor.
- `restore`'s two stages and their exit codes.
- The installers' step lines, which three test files quote.
- `applyManagedJson`'s other callers when `claim` goes (the browser's setup uses `unchosen`,
  which stays).
- A project whose own add-on names claude-mem's tools: it keeps working, the add-on wins.

## A simpler approach?

Deleting everything with no retired module is less code. The owner weighed it and chose the
take-back (decision 1).

## Rollback

Revert the pull request and release a higher version with the old behaviour. A machine that ran
7.0.0's setup has claude-mem's file back at its own values; the older setup writes its keys again.
The `autoMemoryEnabled` key goes with `restore`, or by hand.

## How we prove it

- Tests beside the code: the retired module (each edge above), auto memory (each state, dry
  run, restore), setup's and doctor's lines, restore's two stages, the installers' tests.
- `bun run check`, `cd portal && bun run test`, `bun run check:portal`, both validates, CI
  (the Windows smoke job proves `install.ps1`).
- A grep for the name over the tracked files finds it only in: the retired module and its test,
  the tests that prove the take-back in `setup`, `doctor` and `restore`, the retirement's doc
  section and README note, the major note, `CHANGELOG.md`, the archives, research and audit
  files, other plans, dated history in `docs/roadmap.md`, and the built `plugin/dist/`.
- Two review rounds and the final review (`cc-smart-dev-kit:senior-engineer`, `opus` at `xhigh`:
  managed files, a secret, the installers, a release).
- Only the owner can judge: the update on one machine (`update`, `setup`, `doctor`, then
  `/memory` shows auto memory on; `claude plugin prune --dry-run` shows what it would remove).

## Homes

- **New:** `src/machine/claude-mem-retired.ts` (everything that still knows claude-mem);
  `src/setup/auto-memory.ts` (the key, its state, its words); `src/testing/legacy-tasks.ts`
  (`legacyCreateTask`, moved).
- **Moved:** `TODO_TOOLS_KEY` to `src/tasks/words.ts`.
- **Reused:** `applyManagedJson`, `ownedRecords`, `createdObjects`, `forgetChange`, `listBackups`
  (`src/setup/`); `ownership` and the state shape of `max-subagents.ts`; the `Check` type.
- **Deleted:** the two claude-mem machine modules, the command, the import, the card, `claim`.

## Phases and waves

| Phase | Area | Agent | Model, effort |
|---|---|---|---|
| `retired` | the retired module and its test | builder | `sonnet`, `high` |
| `portal` | the portal's server and app | builder | `sonnet`, `high` |
| `tasks` | the task command, the store's tests, the fixture's new home | builder | `sonnet`, `high` |
| `install` | the installers' tests and fakes | builder | `sonnet`, `high` |
| `text` | skills and repo rules | rules-maintainer | `sonnet`, `high` |
| `docs` | README and `docs/` | builder | `sonnet`, `high` |
| `cli` | setup, doctor, restore, help, paths, the deletions | builder | `sonnet`, `high` |
| `memory` | auto memory in setup and doctor, and its docs | builder | `sonnet`, `high` |

Wave 1: `retired`, `portal`, `tasks`, `install`, `text`, `docs`. Wave 2: `cli` (it needs the
retired module, and a tree where `src/portal/` and `src/tasks/` no longer import what it
deletes). Wave 3: `memory` (it shares `setup.ts` and `doctor.ts` with `cli`, and the README with
`docs`). Then the lead's part.
