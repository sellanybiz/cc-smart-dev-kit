# claude-mem: retired in 7.0.0

The plugin no longer depends on claude-mem and no longer manages it. There is no setup step for
it, no `claude-mem` command, no portal card and no `task import claude-mem`. Memory is Claude
Code's own auto memory, which setup turns on ([Auto memory](setup.md#auto-memory)). This page records what an older setup left on a machine, what `setup`
takes back once, what it leaves, and what that changes for a person who keeps claude-mem.
`src/machine/claude-mem-retired.ts` is the one home of every sentence that still names it
(`CLAUDE_MEM_RETIRED_IN` is the release number; setup, `restore` and `doctor` only import its
functions and texts, and the 7.0.0 major note in `src/update/major-notes.json` names the
command a person runs first); the pattern is Serena's retirement in
`src/mcp/retired.ts` ([MCP servers](mcp.md)), and the rule is in
`.claude/rules/setup-and-managed-files.md`.

claude-mem stays installed. It is the person's plugin now, and the kit never removes it (see
[What it leaves](#what-it-leaves)).

## What an older setup left

All of it is in claude-mem's own settings file, `~/.claude-mem/settings.json` (or
`$CLAUDE_MEM_DATA_DIR/settings.json` for a person who moved it), and in two places of the kit's
own:

- **Owned keys in that file**, each with a record in `owned.json`:
  - the two start-block switches, `CLAUDE_MEM_WORK_STATE_ENABLED` and
    `CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED`, both `"false"`;
  - the route's five keys, which pointed claude-mem's summaries at a gateway backend:
    `CLAUDE_MEM_PROVIDER`, `CLAUDE_MEM_OPENAI_COMPAT_PRESET`, `…_BASE_URL`, `…_MODEL` and
    `…_API_KEY`;
  - the OpenRouter three of a backend fallback, `CLAUDE_MEM_OPENROUTER_BASE_URL`, `…_MODEL` and
    `…_API_KEY`;
  - the quota fallback's two, `CLAUDE_MEM_QUOTA_FALLBACK_PROVIDER` and `…_MODEL`.
- **The choices file**, `claude-mem-choices.json` in the kit's state folder: a copy of each key
  the person chose in the portal or with the `claude-mem` command.
- **Take-over records**: a value the person set by hand and handed to the kit. The record keeps
  the value it replaced (`taken`, `was`) or, for a key, only that value's hash (`wasSha256`);
  the file itself never changed at the take-over.

`changed.json` need not track the file. On some machines the kit owned two keys in claude-mem's
file while `changed.json` knew nothing of it, so the take-back works from `owned.json`.

## What setup takes back

`cc-smart-dev-kit setup` runs `takeBackClaudeMem` once, beside Serena's clean-up, on its
read-only pass and again on the real one. `restore` runs the same function, in both stages and
with `--now`, before its own pass. It takes no lock of its own. The real pass of setup and
`restore` call it inside their lock; setup's read-only pass calls it outside the lock, as a dry
run, and writes nothing there. It never throws: each file is handled on its own, and a failure is
a line in its result (below).

- **The records choose the file.** It acts on every file in `owned.json` that holds a record
  whose key name starts with `CLAUDE_MEM_`, and on those records only. A moved
  `CLAUDE_MEM_DATA_DIR` and an old nested file are covered the same way, and nothing else in
  the file is touched. `claudeMemLeftovers` is the read-only form: the files, the records and
  whether the choices file exists.
- **One write per file.** Every key goes through one `applyManagedJson` call, so there is one
  backup and one atomic write. The file keeps its own mode; a write that puts a person's own key
  back leaves it at mode 600:
  - a plain value a take-over recorded comes back as the person had it (`release`);
  - a taken-over secret stays as the person set it. Once the kit replaced it, the kit's key
    stays only next to the address it was written for. Where the person's address comes back,
    the person's own key comes back with it, read from the newest readable backup that hashes
    to `wasSha256`; with no such backup the kit's key is withdrawn and the address is left
    with none. A key is never left beside an address it was not made for. The key's value is
    never printed: the line names the backup's path;
  - every other owned key is removed, but only while it still holds what the kit wrote;
  - a key the person changed since is theirs. It stays, and the claim goes.
- **Then it settles the file, if nothing of the kit's is left in it.** That means `owned.json`
  holds no record for it but claude-mem's, and its entry in `changed.json` holds no kind of
  change but keys. A file the kit itself created (`changed.json` says it was not there before
  the kit's first change) that the take-back leaves empty, `{}` or blank, is removed, backup
  first, the way `restore` removes it, with one `-` line. A file the person or claude-mem made
  stays, also when it is empty, and so does a file `changed.json` never tracked. Either way the
  file leaves `changed.json` (`forgetChange`). A file that still holds a key the kit owns (a
  moved data folder that is also a settings file, say) stays tracked, so `restore` reaches that
  key. The choices file is deleted. A claude-mem file that is gone while records remain: the
  claims are dropped and no file is made.
- **The dry run shows the real run.** `setup --dry-run` and setup's read-only first pass print
  the same lines as the real run, and change nothing: not the file, not `owned.json`, not the
  lock; the removal of an empty file is said, not done. Both runs judge "empty" the same way: a
  file with a change to write is judged by what it would hold after the write (`{}`, as the
  writer leaves an empty object), and a file with nothing to write by its text as it is, so a
  kit-created file that already holds `{ }` stays in both. Two lines differ, both about the copy:
  a dry run makes no copy, and says that a real run keeps one, and in which folder.
- **It prints each change**, in the Companion plugins section of setup's report. A line per
  key, naming the key and never a value; a key it leaves as it is carries the writer's own
  reason ("changed since cc-smart-dev-kit set it; left alone"). A taken-over secret has lines
  of its own, because the take-back knows more than the writer does about it (which backup holds
  the key the person set). The line of a secret key the kit wrote names the backup this run made
  (its path); a dry run makes none, so its line says where a real run keeps the copy. Then, for
  each file it wrote, "a copy of the file as it was is in `<path>`", which names the backup this
  run made; then one line that says what changes for a person who keeps claude-mem (below) and
  the way out. A second setup says "Nothing to change."
- **A file it cannot read** (not JSON, not an object, no permission): one `!` line that says to
  repair or delete it, and leaves the reason out: a parse error quotes a piece of the file. The
  same line comes when a file stops reading as JSON between the take-back's read and its write.
  The file stays whole and tracked, and `doctor` keeps its ✗ line until it is fixed.
- **A write that fails**, an `owned.json` that cannot be read, or a choices file that cannot be
  removed: one `!` line each, with the cause made safe to print (`maskedLine`). The managed
  writer's two readers, `parseJsonObject` (claude-mem's file) and the `owned.json` reader, give
  a parse error through `jsonParseReason` (`src/setup/user-json.ts`): the kind of error stays
  (`JSON Parse error: Unexpected identifier …`) and what the error quotes of the file is
  removed, so no line holds a key. What the runtime says without quoting stays: one character of
  a bad escape can remain (`Invalid escape character q`). The other files and the choices file are still handled, and
  the lines of the files already taken back stay.
- **Incomplete means failure, in all three commands.** Any of the above makes the result
  `incomplete`. Setup prints one ✗ line after the `!` lines (`incompleteTakeBack`: only the
  sentence, with no rerun step), carries on with every other step, and exits 1, the way a
  failed companion step does; its closing verdict is the one place that says to run `setup`
  again. A dry run says the same ✗ line in the words "would not all be taken back", and its
  verdict says a real run would not finish (with the change count, when there is one); a dry
  run still exits 0, as every dry run does. `restore` exits 1 too, holds back the files that
  still name records, and ends with one line of its own that says to run `restore` again, also
  when no file is held back. That line is the last one `restore` prints, after the pass, in both
  stages and with `--now`, because the pass can remove the launcher that setup created; it is
  printed also when the pass itself stops on an error (an `owned.json` that cannot be read stops
  it, and the entry point's error line then follows). It names `cc-smart-dev-kit restore` while
  the launcher exists, and otherwise the long form (`bun --no-env-file --config=…
  …/dist/cli.js restore`) with the reason (this run removed the launcher, or there was none),
  the same command stage 1's closing sentence (`stageOneDone`) uses. `doctor` shows its ✗ line
  for the same state.
- **Only a changed claude-mem file asks for a restart, and for a backup.** The choices file is a
  file of the kit's own: removing it alone adds no restart step and no "each changed file has a
  backup" sentence to setup's verdict.

## What it leaves

- **The plugin.** The kit never uninstalls claude-mem. The README names `claude plugin
  uninstall claude-mem@thedotmack` and `claude plugin prune`, and says to read `claude plugin
  prune --dry-run` first: it lists what it would remove and may list claude-mem, which came in
  as the kit's dependency.
- **Its data**, `~/.claude-mem/` and its database. Nothing reads or deletes them.
- **Any value the person set or changed.** The kit only undoes what it still owns.
- **A claude-mem settings file the person or claude-mem made.** It stays when the take-back
  leaves it empty. (A file the kit created is removed then; see
  [What setup takes back](#what-setup-takes-back).)

## What changes on a machine that keeps claude-mem

The file goes back to what it would hold without the kit:

- The two start-block switches are gone, so claude-mem's own to-do list and memory-use block
  come back at session start, beside the kit's task list and Claude Code's auto memory.
- A route or key set through the kit is gone, so claude-mem's summaries run on its own default,
  Claude Haiku on the person's own login, not on the gateway's scout model. That is a change
  of where the summaries go, so setup prints it.

A person who wants the old quiet can set the two switches to `"false"` by hand, or uninstall
claude-mem.

## `restore` and `doctor`

- **`restore`** calls `takeBackClaudeMem` first, in both stages, so a machine that never ran
  the new setup gets the same result. The file is then forgotten (unless something of the kit's
  is left in it), and `restore`'s own pass finds nothing of claude-mem's in it. When the
  take-back is incomplete, whether a file cannot be read or a write fails, it holds every file
  that still names records back from that pass, says to run `restore` again and exits 1: the
  pass would otherwise put an address back and leave the kit's key beside it, and drop the
  records the next run needs. When `owned.json` itself cannot be read, no file can be named, so
  none is held back; `restore`'s own pass then reads `owned.json` at the first settings file it
  tracks, fails on it, and the command ends with that one error line and exit 1 (the entry
  point's own catch, not a stack).
- **`doctor`** shows one ✗ line in the companion plugins' group while anything is left
  (`claudeMemLeftoverCheck`), and nothing on a clean machine or one that never had claude-mem,
  with one exception: an `owned.json` that cannot be read is a ✗ on any machine, because it
  hides whether something is left. Its fix depends on what is wrong:
  - `cc-smart-dev-kit setup` when the files can be read;
  - a claude-mem file that cannot be read: repair or delete that file (it is claude-mem's own
    settings), then run setup. Setup leaves such a file whole, so running it alone would loop;
  - an `owned.json` that cannot be read: repair it by hand, then run setup. Never delete it: it
    lists the keys the kit owns, and with no `owned.json` at all `restore` removes the blocks,
    list entries, whole files and hooks the kit added, but none of its settings keys.

Two older programs can write the keys again: a portal still running from before the update
(through its card), and a second config folder still on 6.x that shares the file. Doctor's ✗
line returns and the next setup takes them back. The kit does not prevent either.

## Tasks

`task import claude-mem` is gone, with the claude-mem state it read. A task row an older
import made is still served, with the reason its history recorded. A person with open claude-mem
lists imports them before updating; the README's 7.0.0 note says so.

## Why

The owner dropped claude-mem support in full (2026-12-04) and chose Claude Code's own auto
memory instead. The take-back is kept, and not a clean break, because a route that points at a
gateway backend, with a copy of its key, would otherwise stop following the gateway and fail
silently later. The cost is the one retired module. What each release changed and why is in
`CHANGELOG.md`, and the dated steps are in the [roadmap](../roadmap.md).
