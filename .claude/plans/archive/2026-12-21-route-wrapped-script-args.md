# Route a heavy command handed to a wrapper script

**Summary.** `bash scripts/ci/peak-memory.sh bun run lint:typed` runs a 30 GB lint raw: the
classifier never reads the words a script file is given, so the route sees no heavy work. The
classifier will read those words as the command they form; the route then refuses the line and
names the queued line to send; a script whose own body already runs `job run` stays queued once.

## Context

On 2026-12-21 two Claude sessions on a 31 GB Linux machine were killed by systemd-oomd while a
whole-repo type-aware lint (about 30 GB) ran inside them. The line was
`/usr/bin/time … bash scripts/ci/peak-memory.sh bun run lint:typed`. Running the real
classifier (origin/main, 7.1.1) on the project's kinds proved the gap:

| Line | kind | route |
|---|---|---|
| `bun run lint:typed` | lint:typed | queued |
| `/usr/bin/time -v bun run lint:typed` | lint:typed | queued |
| `bash scripts/ci/peak-memory.sh bun run lint:typed` | null | raw |
| `/usr/bin/time -v bash scripts/ci/peak-memory.sh bun run lint:typed` | null | raw |

Queued, the job would have run under the slice's memory cap (80% here) and been the only thing
killed. The person chose (2026-12-21): read a script file's arguments as a command, and for
the route, **refuse the line and name the queued line** rather than rewrite it, so the
person's own Bash rules and auto mode's reviewer see the whole line, script included.

This reverses one pinned rule on purpose: "the classifier reads the tool a command runs, never
a script file a shell is given" (`src/jobs/classify.test.ts`, the group "the tool reader reads
a script file"). Its quoted-word cases stay as they are (see Approach, 1).

## Research

- **Code exploration.**
  - `scan` (`src/jobs/classify.ts:483`) walks each step; a shell with `-c`, a here-string or a
    pipe gives `nestedCommand` (`src/shell/command.ts:2431`) a line it reads as `inner`. A shell
    given a script file gives no `inner` (`shellCommandString` undefined, `shellTakesStdin`
    false), so its arguments are never read. A program written as a path (`./x.sh`) is
    `programName`'d to `x.sh` and matches nothing.
  - `nestedCommand` is shared by every reader of a line (the merge reader, `kitArguments`, the
    job route); it must not change. The new reading lives in the classifier only.
  - The route's rule (`docs/jobs.md` § The route): a line is queued whole only when every
    command is heavy, a `cd`, an assignment or glue; a mixed line is refused by
    `mixedLineDenial` (`src/hooks/job-route.ts:624`) through `mixedHeavyLine`
    (`classify.ts:1543`), which needs a `stray` the person can split off. A wrapper cannot be
    split from the heavy work it runs, so it needs its own refusal text.
  - A script's body that runs `job run` marks the walk `queued` (package scripts already do
    this, `expandScript`). Nested `job run` on Linux runs straight through (`src/jobs/ancestry.ts`
    walks the parent chain); off Linux it is not detected and may wait for its own parent's slot.
    So a wrapper whose body queues itself (`scripts/ci/run-queued.sh <kind> -- <cmd>` in the
    reporting project) must stay unqueued by the route and by the git-hook decision.
  - `hookDecision` (`src/jobs/git-hooks.ts:196`) reads a hook file with `hookText`
    (`git-hooks.ts:158`: size cap `MAX_HOOK_BYTES`, NUL means binary) and asks
    `classifyUnqueuedHeavy`. A hook that runs `bash wrap.sh bun run tsc` is heavy after this
    change, so the same body reader must reach it.
  - Readers are injected (`ScriptSource`, `WeightSource`, `diskWeightSource` in
    `src/jobs/weight-source.ts`); the classifier reads no file itself.
- **No library.** This is the kit's own shell reader; nothing outside fits.

## Approach

1. **Which steps run a script file** (classifier only): (a) a shell of `SHELLS` with no `-c`,
   no stdin script, whose first operand after its own options (`-o x`, `-O x`, `--rcfile x`,
   `--init-file x` take a value; `--` ends them) is the file; (b) a program written with a `/`
   in its word (`./x.sh`, `scripts/x.sh`, `/abs/x`), read from the raw word, not from
   `programName`. Only when the step matched no heavy rule first, so `node_modules/.bin/tsc`,
   `bash scripts/e2e.sh` under a project's `{ tool: "bash", sub: [...] }` rule, and every
   existing answer keep their kind. Not `source`/`.`, not `node`/`python`/`bun <file>` (follow-up).
2. **Its arguments are read as a command, word for word.** Each argument is quoted back with
   `shellQuote` and the words joined, then scanned at `depth + 1`, so a quoted word stays one
   word, as `"$@"` runs it: `bash x.sh "npx tsc --noEmit"` still runs no heavy kind (the pinned
   cases stand), and `bash x.sh npx tsc --noEmit` is a tsc run. A found run from there is marked
   `compound: true`: the script may do more than the run it is given, so such a line is never
   light. **Only when the script runs its arguments** (review round 1, the person's choice,
   2026-12-22): its text, read with `scriptText` and scanned with the shell reader, has a step
   whose command word, past the prefixes `invocationOf` strips, is `"$@"`, `$@`, `"${@}"`, `$*`
   or `"$*"`. A script that does not (it takes mode words: `./release.sh vitest`), a binary
   (`/usr/bin/pkill vitest`), or a file that cannot be read gives null, as in 7.1.1: its words
   are not a command.
3. **A script that queues itself.** A new injected reader `scriptText(folder, path)` on
   `ScriptSource` gives the file's text, or null. Its body is scanned without `all`; when it runs
   `job run` (`isJobRun`), the walk is `queued` and the arguments are not read. Unreadable (null)
   means not queued. The body is read before the arguments, whatever they hold, so a script that
   forwards `"$@"` to a second script that queues itself is queued too (depth-limited, as the
   reader's nesting is), and a computed program followed by `job run` (`"$KIT" job run …`)
   counts as queued. The file reader is `hookText`'s logic moved to one home
   (`src/jobs/script-file.ts`: `readScriptText(file)`), used by `git-hooks.ts` and by
   `diskWeightSource`; `hookDecision` passes it to the classifier with its `scriptsIn`.
4. **The route's every-command walk** (`all`) gets a `Run.wrapperOk` flag. Off (as
   `routableLine` asks): a wrapper step is a command like any other that is not glue, so the line
   is never queued whole by a rewrite. On: a wrapper step whose arguments pass the same `all`
   rule counts as heavy and sets a new `Scan.wrapper` (its text). Every other command of the line
   is still judged as today.
5. **The refusal**, a new `wrappedHeavyLine(line, kinds, source)`: `cutAtFilters` first (as
   `routableLine` does), then the `all` walk with `wrapperOk` on. It gives the kind, the heavy
   part and the filters only when the walk passes, a wrapper was seen, and `runWeight` says heavy.
   `jobRoute` asks it **before** `mixedLineDenial`: the hook then denies in every mode, naming the
   heavy run, the script, the exact line to send, and the timeout line `routeDenial` gives.
   **The named line keeps the script in front** (review round 1, the person's choice,
   2026-12-22): the line as written, with the kit's `job run --kind <kind> --` words put before
   the script's first argument, so `bash peak.sh bun run lint:typed | tail` becomes
   `bash peak.sh "$HOME/.local/bin/cc-smart-dev-kit" job run --kind lint:typed -- bun run lint:typed | tail`.
   The script stays the line's own program, so the person's deny, ask and allow rules match it
   exactly as they matched the raw line; only the heavy words wait for a slot. (Naming
   `job run -- bash peak.sh …` instead, the rewrite's own form, would hide the script from those
   rules: Claude Code matches a rule against the line's first command, past assignments and its
   own short list of wrappers only.) The script's step then has a `job run` line as its
   arguments, so the route leaves the named line alone. `mixedHeavyLine` walks with `wrapperOk` on too, so its
   `stray` is the real other command (`bash x.sh tsc && git status` is refused as a mix naming
   `git status`, never queued whole, never blamed on the wrapper). The queued line the session
   then sends runs `job run`, so the route leaves it alone (`isJobRun`).
6. **`runWeight`** sees the wrapped run as heavy (any-heavy walk), so `job run` gives such a line
   a slot (`src/jobs/commands.ts:81` only skips a light line).

## Part B: a job's process that leaves the memory cap (added 2026-12-21, the person's yes)

The same night, a queued test ran `systemd-run --user --scope -p Delegate=yes <wrapper>` inside
its job. That made a new scope under `app.slice`, outside `cc_smart_dev_kit_jobs.slice`, so its
processes ran with no `MemoryMax`, no CPU quota and no kill mark (journal, 21:50 and 22:44).
The project has fixed its wrapper (`--slice=<the caller's slice>`, `-p BindsTo=`, `-p After=`);
the kit should catch the next one. The person chose **detect and warn**, never kill or move.

7. **The check** (Linux, limits on, a scope in use): while the job runs, `spawnAndWait`
   (`src/jobs/launch.ts`) looks every `ESCAPE_CHECK_MS` (2 s, one named constant) at the job's
   process group: the members are the processes whose `/proc/<pid>/stat` names the job's pgid
   (the `stat` parser in `src/jobs/ancestry.ts` gains the group field: one home), and each
   member's cgroup comes from `/proc/<pid>/cgroup`. A member whose cgroup is not inside
   `JOBS_SLICE` (`src/jobs/limits.ts`) is an escape. The readers are injected, as `LimitFacts`
   is, so unit tests fake `/proc`.
8. **The warning**, once per job, through `say` (stderr, the job's `[cc-smart-dev-kit job]`
   voice): the pid, its program name, the unit it runs in, why it matters (no memory cap, no CPU
   quota) and the fix: a wrapper that starts its own scope passes
   `--slice=<JOBS_SLICE>` (built from the constant), or runs without a scope of its own.
9. **Nothing is killed or moved while the job runs.** At the job's end the leftover stop already
   signals the whole group (`sendAll`), which reaches a member outside the scope; a test proves
   it with fakes, and the opt-in live test proves both the warning and the stop on real systemd.
10. **Docs:** `docs/jobs.md` § Limits (what escapes: a process that starts its own scope outside
    the slice; one that leaves the group with `setsid` is not seen) and § The job's own process
    group (the check and its warning).

## Files to change

- `src/jobs/classify.ts` — steps 1, 2, 4; `wrappedHeavyLine`; `ScriptSource.scriptText`.
- `src/jobs/classify.test.ts` — new group; the pinned group's comment updated (cases unchanged).
- `src/jobs/script-file.ts` — new home of the script/hook file reader.
- `src/jobs/git-hooks.ts` — use `readScriptText`; pass `scriptText` to the classifier.
- `src/jobs/git-hooks.test.ts` — a hook that runs a wrapper; one whose wrapper queues itself.
- `src/jobs/weight-source.ts` — `scriptText` in `diskWeightSource`.
- `src/hooks/job-route.ts` — the wrapper refusal and its order in `jobRoute`.
- `src/hooks/job-route.test.ts` — the refusal, auto and manual mode, exact stdout.
- `docs/jobs.md` — § The classifier, § The route (the refusal list), § Git hooks, § Limits.
- `docs/design/hooks.md` — § The job route, if it lists the route's answers.
- Part B: `src/jobs/launch.ts`, `src/jobs/launch.test.ts`, `src/jobs/ancestry.ts`,
  `src/jobs/ancestry.test.ts`, `src/jobs/live-systemd.test.ts`, `src/jobs/limits.ts` (only if
  the cgroup reader belongs beside the scope code), `docs/jobs.md`.

Main session (`plans.mergeFiles`): `plugin/.claude-plugin/plugin.json` (7.1.1 → 7.2.0, new
behaviour), `CHANGELOG.md`, `plugin/dist/`.

## Patterns to follow

- One shell reader: no new lexer; `wordsOf`, `invocationOf`, `shellQuote`, `SHELLS` and
  `isJobRun` from `src/shell/command.ts` (export what is needed there, no copy).
- Readers injected, as `scriptsIn` and `isFile` are; the classifier stays pure.
- Refusal text in the route's voice (`mixedLineDenial`, `routeDenial`); the queued line built by
  `jobRunCommand`, never by hand.
- Tests: expected values by hand, temp folders for the file reader, each new check seen red once.

## Edge cases

- **Quoted command word** (`bash x.sh "npx tsc"`): one word, no tool — null, as pinned.
- **Shell options before the file** (`bash -e -o pipefail x.sh tsc`): the valued options are
  stepped over; `bash -O extglob x.sh tsc` too. An unknown option starting with `-` is a flag.
- **No arguments** (`bash x.sh`, `./x.sh`): nothing to read; unchanged.
- **Arguments that are not a command** (`./deploy.sh build prod`, `./release.sh vitest`): the
  script does not run `"$@"`, so its words are not read — null. A script that changes its words
  before running them (`shift`, `set` with words, `getopts`, `${@:2}`, `args=("$@")`), runs them only in a function of its own (`run() { "$@"; }`) or hands `"$@"` to
  another program (`sudo "$@"`, `"$dir/other.sh" "$@"`) is no plain wrapper: null, a miss written
  in `docs/jobs.md` § Limits (review round 2: the named line would hand the kit's words to it).
- **Wrapper that queues itself** (`bash scripts/ci/run-queued.sh tsc -- bun run tsc`): its body's
  `job run` holds `"$@"` → that step is queued → no refusal, no hook queue, no nesting off Linux.
  The mark is the step's, never the line's: other heavy work beside it is refused as a mix.
- **Script file missing or unreadable, binary, or larger than the cap**: not a plain wrapper;
  its words are not read — null, as in 7.1.1.
- **Wrapper in a package script's body** (`"lint:mem": "bash peak.sh bun run lint:typed"`): the
  body walk finds the run; the call is heavy work the person cannot split (existing rule), so
  `bun run lint:mem` is queued whole as today's package scripts are.
- **Wrapper beside another command** (`bash x.sh tsc && git status`, `tsc && ./x.sh vitest
  run`): mixed refusal naming the other command; split, then the wrapper alone gets the wrapped
  refusal. The wrapped refusal needs every heavy run of the line in the one wrapper step.
- **Wrapper piped into a filter** (`bash x.sh tsc 2>&1 | tail -40`): the filter stays where it
  was, after the heavy words.
- **The session sends the named line**: the script's words are a `job run` line, so the route
  is silent. A wrapper step written across lines (`\` then a newline) is named on one line.
- **The person's Bash rules**: a rule on the script (`Bash(bash x.sh *)`) matches the named line
  as it matched the raw one; a rule that spells out the script's words does not.
- **Wrapper that queues a command of its own, then runs `"$@"`** (`./build-first.sh bun test`): in
  a hook or a package script the text is queued already, so no second queue goes around it; on the
  person's line the script-first line is named (final review).
- **A backslash and a blank at a line's end**: Bash ends the command there, so the next line is a
  command of its own and the line is a mix (final review).
- **Wrapper inside `bash -c '…'` or behind `time`/`nice`**: the inner line is scanned as before,
  so the same rule applies one level down; depth stays under `MAX_NESTING`.
- **Wrapper run as another user** (`sudo ./x.sh tsc`): the other-user rule comes first; raw.
- **Runner wrapping a wrapper** (`watch ./x.sh tsc`): the runner refusal comes first; unchanged.
- **Runner in a wrapper's words** (`./x.sh watch tsc`): raw. It cannot be split, so a mix refusal
  there could not be followed (review round 2).
- **PowerShell**: `powerShellDenial` reads the Bash line; a wrapper there is heavy and refused as
  any heavy PowerShell line is. Windows paths with `\` are no `/` word; `.\x.ps1` is out of scope.
- **Light judgement** (review round 2): the named line hands only the words to `job run`, which
  starts light or print-only words at once, so the route stays silent for them too
  (`./x.sh tsc --version`): both judge the same words the same way.
- **Performance**: one file read per script per call (a per-call cache), capped in size; the
  64 KB line budget in `job-route.test.ts` still holds.
- **Security / secrets**: the file is read, never run; nothing is printed from it.
- **Data, money, permissions, schema, UI, concurrency**: none touched.

## What could break

`classifyHeavyCommand`, `classifyUnqueuedHeavy`, `runWeight`, `routableLine`, `mixedHeavyLine`
have these callers: `src/hooks/job-route.ts`, `src/jobs/git-hooks.ts`, `src/jobs/commands.ts`.
A hook in a person's repo that calls a wrapper with heavy arguments now waits for a slot
(intended). `hookText`'s callers move to `readScriptText`.

## A simpler approach?

A project could add `{ "tool": "bash", "argIncludes": "lint:typed" }` today — but every project
would need one per wrapper, and the next wrapper gets past. Rejected for the general rule the
person chose.

## Rollback

Revert the pull request and release a patch with the old behaviour (`release` skill: a rollback
is a new version). No stored state, no setting, no migration.

## How we prove it

- **The failing test first:** `bash scripts/ci/peak-memory.sh bun run lint:typed` (with a
  project `lint:typed` kind and the script's real text, which runs `"$@"`) gives kind
  `lint:typed` and a route refusal naming `bash scripts/ci/peak-memory.sh
  "$HOME/.local/bin/cc-smart-dev-kit" job run --kind lint:typed -- bun run lint:typed`; red on
  origin/main, green after.
- Classifier unit tests for every edge case above; the pinned group passes unchanged.
- `job-route.test.ts`: exact stdout in auto and manual mode; the self-queued wrapper is silent.
- `git-hooks.test.ts`: a hook running a wrapper is `{ queue: "tsc" }`; a self-queued one `direct`.
- The scratch probe from the investigation run again on the built code against the reporting
  project's kinds (read-only: it classifies, runs nothing).
- The main session's full `bun run check`, `bun run build:check`, both `claude plugin validate`.
- Reviews (`/cc-smart-dev-kit:build` § 6): round 1 and round 2 of the plan's review by
  `cc-smart-dev-kit:senior-engineer` (opus, xhigh: the router of heavy work is the machine's
  memory guard), and the final review when that section calls for it.
- The person: after release, one live line in a session —
  `bash scripts/ci/peak-memory.sh bunx tsc --noEmit` in the reporting project is refused with the
  line that keeps the script in front. The refusal runs nothing; do not send the named line.

## Homes

- Reused: `scan`, `matchCall`, `isJobRun`, `shellQuote`, `SHELLS` (exported if not yet),
  `jobRunCommand`, `routedShell`, `routedTimeoutMs`, `toolDecision`.
- New home: `src/jobs/script-file.ts` (`readScriptText`), taking `hookText`'s body; `hookText`
  is deleted, its caller imports the new home.
- No other open plan touches these files (checked against the task list at approval).

## Phases

One plan, one phase: the change is one area (the classifier and its two callers) with one file
set, and the route test depends on the classifier.

- **`route`: Route: read a wrapper script's arguments, refuse with the queued line.** Builder:
  `cc-smart-dev-kit:builder`, `sonnet`, `high`. Steps: the file reader home and git-hooks move;
  the script-file step detection; arguments read word for word, compound; self-queued body;
  `wrappedHeavyLine` and the `all` rule; the route refusal; docs. The main session then bumps the
  version, writes the changelog, builds `plugin/dist`, runs the full check and the reviews.
