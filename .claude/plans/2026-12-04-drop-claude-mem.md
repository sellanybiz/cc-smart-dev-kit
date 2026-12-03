# claude-mem leaves the kit; Claude Code's auto memory takes its place (`drop-claude-mem`)

**Summary**
- The kit stops depending on claude-mem and stops managing it: no dependency, no setup step, no `claude-mem` command, no portal card, no `task import claude-mem`, no doctor lines, no skill text.
- `setup` takes back, once, what an older setup left in claude-mem's settings file (the same undo `restore` does today). claude-mem itself stays installed: it is the person's plugin now.
- Memory moves to Claude Code's own auto memory: `setup` turns it on with one owned key, `doctor` reports it, and the memory-routing skill points at it. Release 7.0.0 (a command and a dependency are removed).

## Context

The owner (2026-12-04): "drop claude-mem support and all of it fully from our plugin", then
"and enable claude auto memory instead".

Today claude-mem is a hard dependency (`plugin/.claude-plugin/plugin.json`), and about 120
tracked files name it: `setup` writes its settings, a command and a portal card choose its route,
key and fallback, `doctor` checks it, the task command imports its old lists, the installers add
its marketplace, and five skills point at its tools.

## Research

Full report: the researcher's hand-back in the session of 2026-12-04, from
`code.claude.com/docs` and the Claude Code CHANGELOG. Condensed:

- **A dropped dependency stays installed.** "Auto-installed dependencies stay until you run
  `claude plugin prune`" (plugins/install, said for an uninstall; an update that only drops the
  dependency is not documented). `claude plugin prune` (alias `autoremove`, since 2.1.121;
  `--dry-run`, `-y`) removes auto-installed plugins nothing needs, and never one the person
  installed. So the kit removes nothing: the README names the two commands.
- **`allowCrossMarketplaceDependenciesOn`** is the current field, read at install time only.
- **Auto memory** (memory page): notes Claude writes itself, in
  `~/.claude/projects/<project>/memory/` with a `MEMORY.md` index (its first 200 lines or 25KB
  load at session start). On by default in local sessions. The `/memory` toggle saves
  `autoMemoryEnabled` to the user settings; `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` turns it off.
  The main session's memory is not loaded into subagents.
- **Seen on one machine (Claude Code 2.1.336):** a user `settings.json` holding
  `"autoMemoryEnabled": false`, and a session there with no memory folder. The key name is real.

## Code exploration

- `src/machine/claude-mem.ts` (751 lines) and `claude-mem-choices.ts` (1,241): the plan, the
  choices, the take-over, and `restoreTakenOver` with its helpers (`backupHoldingTakenKey`,
  `keyKeepsItsAddress`, `planSecret`, `secretRestoreLine`, `pairedAddress`, `isSecretPath`,
  `shownClaudeMemValue`, `forgetClaudeMemChoices`, `CHOICES_FILE`).
- `src/cli/claude-mem.ts`, the `claude-mem` case in `src/entries/cli.ts`, `CLAUDE_MEM_HELP` in
  `src/cli/help.ts`.
- `src/cli/setup.ts`: `decideClaudeMem`, `applyClaudeMem`, `claudeMemChanged`, `restartStep`.
- `src/cli/doctor.ts`: `claudeMemChecks`, `claudeMemStartBlocksCheck`.
- `src/cli/restore.ts`: `takeOverBack`, `forgetClaudeMemChoice`, in both stages.
- `src/cli/paths.ts`: `claudeMemSettingsFile`, `claudeMemDataDir`.
- `src/portal/actions.ts` (`claudemem.*`, five actions), `api/data.ts`, `api/types.ts`,
  `api/wire-mirror.ts`; `portal/src/`: the card, its words, `api/{adapt,mock,refresh,types,wire}.ts`,
  `views/machine.tsx`.
- `src/tasks/command.ts` (`import claude-mem`), `src/tasks/work/import-claude-mem.ts`,
  `src/testing/claude-mem-db.ts`.
- `src/machine/companions.ts` (`MARKETPLACE_SOURCES`), `src/testing/fake-machine.ts`.
- `install.sh` (`COMPANION_MARKETPLACES`), `install.ps1`, `scripts/install*`.
- The retirement pattern: `src/mcp/retired.ts` (Serena, 0.6.0), wired in `setup.ts`; the rule in
  `.claude/rules/setup-and-managed-files.md` ("What a retired piece left is taken back by setup
  with the same helpers… `--dry-run` shows each step; `doctor` has one ✗ line until it is done").
- The pattern for one owned settings key: `src/setup/max-subagents.ts`.

## Decisions

1. **Take back, not a clean break.** Two ways were open. *Clean break*: delete every line and
   leave claude-mem's file as it is. It leaves values the kit wrote (two switches, a backend
   address, a copy of a gateway key) in another program's file, with records nothing reads, and
   `restore` could no longer undo them. *Take back* (chosen): the repo's own rule for a retired
   piece. `setup` undoes what it still owns there, with the helpers `restore` uses, and a small
   retired module stays, as `src/mcp/retired.ts` has since 0.6.0. Its cost: about 250 lines stay
   that name claude-mem, and the machine changes when setup runs (below).
2. **What "take back" changes on a machine that keeps claude-mem.** Its file returns to what it
   would hold without the kit: the two start-block switches go (claude-mem's to-do list and its
   memory-use block come back on), and a route the kit or the person set through the kit goes
   (summaries run on claude-mem's own default, Claude Haiku on the person's login). A value a
   take-over recorded comes back as the person had it. Setup prints each change and one line that
   says this. The other way (release every claim and change nothing) keeps today's behaviour but
   breaks the rule in 1; it is the undo if the owner prefers it.
3. **The kit never removes claude-mem.** It is the person's plugin and their memory store. The
   README and the CHANGELOG name `claude plugin prune` and `claude plugin uninstall`.
4. **Auto memory: one owned key.** `setup` writes `autoMemoryEnabled: true` in the user
   settings, owned like every key (`restore` removes it). A value of the person's own stays, with
   a `!` line that says how to turn it on. `doctor` has one line; a person's own "off" is
   information, never a failure. No flag: nothing here differs between people yet.
5. **No stand-in commands.** `cc-smart-dev-kit claude-mem` and `task import claude-mem` answer as
   any unknown word does. The CHANGELOG says to import open claude-mem lists before updating.
6. **Version 7.0.0.** A command and a dependency are removed (the `release` skill: major, with
   the owner's yes; the pull request asks for it). A major version waits for each person's
   `cc-smart-dev-kit update`, so no machine changes in the background.
7. **History stays.** `CHANGELOG.md`, archived plans, research files and dated history in
   `docs/roadmap.md` keep their words: they say what was true then. The finished plan
   `2026-10-29-claude-mem-work-state` moves to the archive.

## Approach

### 1. The CLI and the retired module (phase `cli`)

- Delete `src/machine/claude-mem.ts`, `src/machine/claude-mem-choices.ts`, `src/cli/claude-mem.ts`
  and their tests; the `claude-mem` case in `src/entries/cli.ts`; `CLAUDE_MEM_HELP` and its row in
  `src/cli/help.ts`; `decideClaudeMem`, `claudeMemChanged` and the claude-mem part of
  `restartStep` in `src/cli/setup.ts`; `claudeMemChecks` in `src/cli/doctor.ts`.
- New `src/machine/claude-mem-retired.ts`, the one home of what is left:
  - `CLAUDE_MEM_RETIRED_IN` (the release number, one home), the choices file's name, the two
    secret key names and the address each belongs to.
  - `putBackTakenOver(paths, hooks?)`: today's `restoreTakenOver`, moved with its helpers,
    unchanged in behaviour.
  - `planClaudeMemTakeBack(paths)` (read-only: what the kit still owns in the file, and whether
    the choices file exists) and `takeBackClaudeMem(paths, dryRun)`: put taken-over values back,
    remove every key the kit still owns in that file (through `applyManagedJson`'s `remove`, or
    `restore()`'s own pass for the one file), stop tracking the file, remove the choices file.
    It returns the lines; it prints nothing.
  - One doctor check: ✗ while the kit still owns a key there or the choices file exists, fix
    `cc-smart-dev-kit setup`; no line at all on a clean machine.
- `src/cli/setup.ts` calls it beside Serena's clean-up, on the dry pass and the real one;
  `src/cli/restore.ts` keeps its two calls, now into the retired module.
- `src/cli/paths.ts` keeps `claudeMemSettingsFile` (the retired module's one path).
- `plugin/.claude-plugin/plugin.json`: `dependencies` loses claude-mem.
  `.claude-plugin/marketplace.json`: the allow list loses `thedotmack`.
  `src/machine/companions.ts`: `MARKETPLACE_SOURCES` loses it. The range check stays: it is
  general, and its tests use a neutral made-up plugin id.
- Fixtures: `src/testing/fake-machine.ts`, `src/update/update.test.ts`,
  `src/build-info/manifest.test.ts`, `src/setup/managed-json.test.ts`, the CLI tests.

### 2. Auto memory (phase `memory`, after `cli`)

- New `src/setup/auto-memory.ts`, shaped like `max-subagents.ts`: `AUTO_MEMORY_KEY`
  (`["autoMemoryEnabled"]`), `AUTO_MEMORY_OFF_ENV` (`CLAUDE_CODE_DISABLE_AUTO_MEMORY`),
  `autoMemoryState`, `planAutoMemory` (the pair to merge into setup's one managed JSON write, and
  a note) and `autoMemoryLine` (doctor's and setup's words).
- States: unset → setup writes `true`; ours → nothing; the person's own `true` → nothing, no
  line; the person's own other value → left, a `!` line; removed after the kit wrote it → left,
  an information line. The environment variable set in the settings' `env` or the process:
  information that it wins.
- `doctor`: one line in **The plugin** group.

### 3. The portal (phase `portal`)

Remove the five `claudemem.*` actions, `claudeMem` from `/api/machine`, the three wire types and
their mirror rows, the card, its words and their tests, and the card's place on the Machine page.

### 4. Tasks (phase `tasks`)

Remove `task import claude-mem`, its module, its test and `src/testing/claude-mem-db.ts`. The
store still reads rows an import made: `isSessionWork` stays, its comment loses the name.

### 5. The installers (phase `install`)

`install.sh`, `install.ps1` and their tests and fakes add two marketplaces, not three.

### 6. Instruction text (phase `text`)

- `plugin/skills/memory-routing/SKILL.md`: the Memory home is Claude Code's auto memory (its
  memory folder and `MEMORY.md` index; Claude Code's own instructions say how to write it), or
  the project's memory tool. "Search before you save" reads the index and searches the folder.
- `plugin/skills/{build,code-structure,impact-analysis,subagent-decision}/SKILL.md`: the lines
  that name claude-mem's tools use Grep, Read and `Explore`.
- `.claude/CLAUDE.md`, `.claude/rules/neutrality.md`, `.claude/rules/setup-and-managed-files.md`:
  examples that name claude-mem get another real example, and the retired line gains this one.

### 7. Docs (phase `docs`)

- `README.md`; `docs/design/claude-mem.md` shrinks to the retirement (what an older setup left,
  what setup takes back, what it leaves); a new section for auto memory in `docs/design/setup.md`;
  the index in `docs/design.md`; the other pages' lines; `docs/gateway.md`; `docs/migrate.md`;
  `docs/roadmap.md` (current lines only, and the new step); `docs/claude-code-contract.md` (rows
  only claude-mem needed go; a row for auto memory and one for `claude plugin prune`, each marked
  with how it was proved, or "from the docs, not proved").

### 8. The lead, after the phases

Move `2026-10-29-claude-mem-work-state` to the archive; `CHANGELOG.md`; the version (7.0.0, the
installers' copies too); `bun run build` and `bun run build:portal`; the full check; both
validates; the review; the pull request.

## Files to change

`src/machine/claude-mem.ts`, `src/machine/claude-mem.test.ts`, `src/machine/claude-mem-choices.ts`,
`src/machine/claude-mem-choices.test.ts`, `src/machine/claude-mem-retired.ts`,
`src/machine/claude-mem-retired.test.ts`, `src/machine/companions.ts`, `src/cli/claude-mem.ts`,
`src/cli/claude-mem.test.ts`, `src/cli/setup.ts`, `src/cli/setup.test.ts`,
`src/cli/setup-claude-default.test.ts`, `src/cli/setup-output.test.ts`, `src/cli/setup-tasks.test.ts`,
`src/cli/doctor.ts`, `src/cli/doctor.test.ts`, `src/cli/restore.ts`, `src/cli/restore.test.ts`,
`src/cli/help.ts`, `src/cli/help.test.ts`, `src/cli/paths.ts`, `src/cli/cli.test.ts`,
`src/entries/cli.ts`, `src/setup/auto-memory.ts`, `src/setup/auto-memory.test.ts`,
`src/setup/managed-json.test.ts`, `src/testing/fake-machine.ts`, `src/testing/claude-mem-db.ts`,
`src/update/update.test.ts`, `src/build-info/manifest.test.ts`, `src/gateway/plain-text.ts`,
`src/gateway/proxy.test.ts`, `src/hooks/builder-finish.test.ts`, `src/portal/`, `portal/src/`,
`src/tasks/command.ts`, `src/tasks/command.test.ts`, `src/tasks/work/`,
`.claude-plugin/marketplace.json`, `scripts/install.test.ts`,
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
- Command output: `.claude/rules/command-output.md`. Tests: `.claude/rules/testing.md`.
- Names from `src/build-info/`; paths from `cliPaths()`.

## Edge cases

- **claude-mem's file is gone** (uninstalled, folder deleted) while records remain: the claims
  are dropped, no file is made.
- **A key the person changed since**: theirs; it stays, the claim goes.
- **A taken-over secret the kit replaced**: `putBackTakenOver`'s plans, unchanged (the key must
  belong to the address the file is left with).
- **The put-back fails**: one `!` line, the file is left whole and tracked, setup exits 1, and
  doctor keeps its ✗ line.
- **An old nested claude-mem file**: setup never owned a key there; nothing to do.
- **`restore` on a machine that never ran the new setup**: the same module, the same result.
- **`--dry-run`**: every line, no write, no state folder.
- **A second setup**: "Nothing to change."
- **The person's own `autoMemoryEnabled: false`**: left, a `!` line. **Set by the environment
  variable**: information. **A project's settings turn it off**: not read; the key is the user's.
- **A machine without claude-mem, fresh**: no claude-mem line anywhere.
- **An older installer with the new plugin, or the new installer with an older plugin**: adding
  a marketplace nothing needs is harmless; a missing one is added by `setup` only for a
  dependency the installed version has.
- **Concurrency, money, permissions, data loss**: writes run under setup's lock; nothing is
  charged by the kit; the note-taker's move to the person's login (decision 2) is printed.
- **Performance, UI**: the Machine page loses a card; nothing else.

## What could break

- `ClaudeMemFacts` and `claudeMem` on `/api/machine`: the portal's wire types and mirror test.
- `companions()` readers: `setup`, `doctor`, `update`.
- `cliPaths()` consumers of `claudeMemSettingsFile`: the task command (removed) and the retired
  module.
- `restore`'s two stages and their exit codes.
- The installers' step lines, which three test files quote.
- A project whose own add-on names claude-mem's tools: it keeps working, the add-on wins.

## A simpler approach?

Deleting everything with no retired module is less code. It leaves the kit's values in another
program's file for good and breaks `restore`'s promise (decision 1), so it is not taken.

## Rollback

Revert the pull request and release a higher version with the old behaviour. A machine that ran
7.0.0's setup has claude-mem's file back at its own values; the older setup writes its keys again.
The `autoMemoryEnabled` key goes with `restore`, or by hand.

## How we prove it

- Tests beside the code: the retired module (each edge above), auto memory (each state, dry
  run, restore), setup's and doctor's lines, restore's two stages, the installers' tests.
- `bun run check`, `cd portal && bun run test`, `bun run check:portal`, both validates, CI
  (the Windows smoke job proves `install.ps1`).
- A grep: outside the retired module, its test, its doc section, the CHANGELOG, the archives
  and dated history, no tracked file names claude-mem.
- Two review rounds and the final review (`cc-smart-dev-kit:senior-engineer`, `opus` at `xhigh`:
  managed files, a secret, the installers, a release).
- Only the owner can judge: the 7.0.0 step, and the update on one machine (`update`, `setup`,
  `doctor`, then `/memory` shows auto memory on).

## Homes

- **New:** `src/machine/claude-mem-retired.ts` (everything that still knows claude-mem);
  `src/setup/auto-memory.ts` (the key, its state, its words).
- **Reused:** `applyManagedJson`, `ownedRecords`, `restore()`, `forgetChange`, `listBackups`
  (`src/setup/`); `ownership` and the state shape of `max-subagents.ts`; the `Check` type.
- **Deleted:** the two claude-mem machine modules, the command, the import, the card.

## Phases and waves

| Phase | Area | Agent | Model, effort |
|---|---|---|---|
| `cli` | the CLI, the retired module, the manifests | builder | `sonnet`, `high` |
| `portal` | the portal's server and app | builder | `sonnet`, `high` |
| `tasks` | the task command and store | builder | `sonnet`, `high` |
| `install` | the installers and their tests | builder | `sonnet`, `high` |
| `text` | skills and repo rules | rules-maintainer | `sonnet`, `high` |
| `docs` | README and `docs/` | builder | `sonnet`, `high` |
| `memory` | auto memory in setup and doctor | builder | `sonnet`, `high` |

Wave 1: `cli`, `portal`, `tasks`, `install`, `text`, `docs`. Wave 2: `memory` (it shares
`setup.ts` and `doctor.ts` with `cli`). Then the lead's part.
