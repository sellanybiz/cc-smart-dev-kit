# Herdr sessions come back as the same conversation after a restart (`herdr-resume`)

## Summary

- A new SessionStart hook tells Herdr's core how to resume each Claude session in a Herdr terminal
  (`claude --resume <session id>`, hc's OSC 7577 report). After a power cut, a reboot or a core
  stop, hc brings every kept terminal back in place: the lead and its children return as their own
  conversations, in the same terminal, name, labels and parent.
- A session that was **working** when the machine went down continues by itself; an idle one comes
  back idle. Mid-turn is Claude Code's own call (`CLAUDE_CODE_RESUME_INTERRUPTED_TURN`); a session
  whose background agents were cut off gets a continue note from the kit. Lead and children alike.
- Children start with `--keep` where the core can resume. The kit learns the new "kept, but Claude
  is not back" state; `herdr resume <terminal>` and `herdr start --plan` bring such a child back as
  its conversation.
- `sessions --open` leaves sessions Herdr really brings back to Herdr. hc 0.1.20 stays the minimum
  for the verbs; resume needs 0.1.23 on the core that runs the session. One minor release.

## Context

The person: after a restart or a power cut, Claude cannot check a Herdr child and resume it; it
always creates a new session.

What the code does today:

- `herdr start` (`src/herdr/command.ts` `startChild`) runs
  `hc run --bg --outlive-parent … -- sh -c <login shell> claude --add-dir … --model … --effort …
  --permission-mode … -n <name> -w <wt> "Read your brief …"`. Linked children have no `--keep`
  (only independent sessions do). Nothing records the child's Claude session id.
- A gone plan child (`child-gone`, `src/herdr/plans.ts` `prepareStart`) relaunches a **new**
  conversation in the recorded worktree with a "this is a resume" brief (`brief.ts`). A `--task`
  child or a plain child has no way back at all.
- The lead's own Herdr pane is already kept (`hc get $HC_TERMINAL_ID` → `keep: true`), but Claude
  never reports how to resume, so after a loss hc gives back a bare shell.
- `LOGIN_SHELL_SCRIPT` `exec`s at every step, so a child's `claude` is the terminal's first process.

Rulings (the person, 2026-12-08): the report comes from a **session-start hook** (it follows
`/clear`), **lead and children** both come back, a returning child **continues its brief**, and
the kit adds **`herdr resume`** for children that do not come back by themselves. Added after
approval, same day: every session Herdr remembers comes back by itself, and **only the sessions
that were working get a continue prompt** — the lead too.

## Research

Full notes move to `.claude/research/archive/2026-12-08-herdr-resume.md` on approval. Sources: the
OSC 7577 spec (superlogical.com/rex/docs/build/program-resume, rev. 0.6) and herdr-core v0.1.23
source, read and checked (`resume/protocol.rs`, `resume.rs`, `kept.rs`, `resume/launch.rs`,
`terminals.rs`, `runtime.rs`); Claude Code 2.1.339 `--help`, docs (sessions, worktrees,
cli-reference, model-config, changelog) and `docs/claude-code-contract.md`.

- **Frame:** `ESC ] 7577 ; <body> ESC \`. Body: `pid=<n>:time=<unix s>:argv=<b64>,<b64>…:cwd=<b64>`
  then `:mac=<sha256(body + ":" + $OSC7577_TOKEN), 64 lowercase hex>`. Each argv element standard
  base64 on its own; at most 64 elements; argv[0] a bare name (looked up on the recovered login
  PATH) or an absolute path. hc reads at most 8192 bytes, refuses a `time` more than 60 s off and
  decoded values holding a control character. No environment can be sent. The spec's example
  (token `dummy-token-replace-me`, mac `9dbb99bf…909b`) is the test vector.
- **Who may report:** any holder of the token may write the bytes to the pty, naming any live pid
  of the same user that is or descends from the terminal's first process. A later report for the
  same pid replaces the earlier; an ancestor's record beats a descendant's. hc never exposes its
  records. Hooks cannot open `/dev/tty` (ENXIO, herdr-core issue #510): write to Claude's own
  terminal device. The spec: a program with restricted children SHOULD take the token from them.
- **Token:** hc gives each terminal a random `OSC7577_TOKEN`; a recovery gets a **new** token and no
  records, so the resumed program must report again. Panes made before hc 0.1.23, or on a core that
  runs as root or with a non-private state folder, have none.
- **Recovery:** automatic at the next core start for every kept terminal (`--keep` or `hc keep`),
  retried with backoff; also after `hc server stop`/start. Ordinary exits and `hc kill` are final.
  A kept program killed by a signal other than TERM/HUP (OOM kill, SIGSEGV) loses its record and
  comes back as a shell; so does a loss within 10 s of a resume, or a reported `cwd` that is gone.
  Until hc relaunches, a kept terminal is `live` with no pid. The terminal keeps address, name,
  labels and parent. Finished terminals leave `hc ls --all` after 24 h.
- **Neither Claude Code nor Herdr's Claude integration sends OSC 7577 today** (0 matches in the
  2.1.339 binary and changelog; issue #510 open). OSC 7577 resume is new in herdr-core **0.1.23**.
- **Claude Code:** a hook gets `CLAUDE_PID`, its own Claude process (contract, proved 2.1.300), and
  `CLAUDE_CODE_SESSION_ATTENDED=0` in `claude -p`. `<config>/sessions/<pid>.json` holds
  `sessionId`, `cwd` and `kind` (`interactive`). A SessionStart hook may write lines to
  `CLAUDE_ENV_FILE`, which the Bash tool applies before each command (changelog). `--resume <id>`
  keeps the session id, finds it from any folder, restores model and permission mode, not
  `--add-dir`; `--effort` is not stated, so it is passed. A prompt after `--resume` is the next turn.
- **Claude Code continues a cut-off turn itself** (code.claude.com/docs/en/env-vars):
  `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` "automatically resume[s] if the previous session ended
  mid-turn"; `CLAUDE_CODE_RESUME_PROMPT` is the message it sends then (default "Continue from where
  you left off."); `CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` bounds the age (unset: no bound,
  except six hours for a turn that ended on an API error). Cut-off tool calls are dropped before it
  continues; subagent calls stay dropped. A turn the person stopped, or one that finished, does not
  continue. The docs name SDK mode; **proved live for an interactive `claude --resume`** on 2.1.339
  (2026-12-08, an hc terminal): a session killed with `kill -9` mid-turn, resumed with the two
  variables, sent the custom prompt by itself and carried on; a session killed after its turn
  finished came back idle, with no new message. Also seen: a session killed before its first reply
  came back on the default model, not its launch model (no reply had recorded one).
- **Background agents are not a turn:** a lead idle while its builders run has finished its turn,
  so nothing continues it. The resumed transcript notes unfinished background work, and "Claude
  Code doesn't start a turn from those notes" (sessions docs).

## Approach

### 1. One home for the resume contract: `src/herdr/resume.ts` (new)

Pure and zod-free (a hook imports it):

- `osc7577Report({ pid, time, argv, cwd, token })` → the exact bytes, mac computed in process
  (`node:crypto`), so the token never reaches a command line or a log. Returns null for an argv
  past 64 elements, a value with a control character, or a frame past 8192 bytes.
- `KIT_HERDR_CHILD` (env var name) and `HerdrChildLaunch` `{ v: 1, addDir, model, effort,
  worktree? }`, with `encodeChildLaunch` / `parseChildLaunch` (compact JSON; a bad value parses to
  null). The launch model is passed again: a child killed before its first reply has no recorded
  model and would come back on the default (seen live). Permission mode is left to Claude, which
  restores it.
- `resumeArgv(sessionId, child | null, background: boolean)` — always
  `env [KIT_HERDR_CHILD=<json>] <resume env> claude --resume <id> [--add-dir <dir> --model <m> --effort <e>]`,
  the bracketed parts for a kit session only:
  - `background` false: the resume env is `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` and
    `CLAUDE_CODE_RESUME_PROMPT=<RESUME_NOTE>`, and no prompt: a session cut off mid-turn continues,
    an idle one comes back idle.
  - `background` true (subagents were running): no resume env, and `<BACKGROUND_NOTE>` as the
    prompt, so the session always takes one turn to check what its agents left.
  Bare names only (`env`, `claude`): a plugin update never breaks a saved command.
- The notes, one line each, no control character:
  - `RESUME_NOTE`: "Continue from where you left off. This session was resumed after a restart or
    power cut: commands and agents it had running stopped; check their state and start again what
    is still needed."
  - `BACKGROUND_NOTE`: "This session was resumed after a restart or power cut while its background
    agents were running; they stopped. Check what they finished (git, your tasks) and start again
    what is still needed. If nothing was left, say so in one line and wait."
- The resume record: `<stateDir>/herdr/resume/<coreKey>-<address>.json`
  `{ sessionId, cwd, at, pid, socket, name, labels, child, agents }` (`agents`: the ids of the
  session's running subagents), private (`writePrivate`, `brief.ts`).
  `coreKey` is a short hash of `HC_TERMINAL_SOCKET`, so the hook needs no `hc` call; `socket` lets a
  reader outside Herdr ask the right core. `readResumeRecord`, `listResumeRecords`, and
  `pruneResumeRecords` (only records with the caller's own `coreKey`, whose terminal that core no
  longer lists, older than 7 days; run by the `herdr` command, never by the hook).
- `processAncestors` moves from `src/herdr/identity.ts` to a zod-free home beside `ancestorPids`
  (`src/jobs/ancestry.ts`); `identity.ts` imports it. The hook must not pull `hc.ts`'s zod.
- `resumeSupported(platform, hcVersion)`: not Windows and hc ≥ `RESUME_HC_VERSION` (`0.1.23`, in
  `src/herdr/hc.ts` beside `MIN_HC_VERSION`, which stays `0.1.20`).

### 2. The hook: `herdr-resume` (SessionStart, SubagentStart, SubagentStop; machine-wide)

`src/hooks/herdr-resume.ts`, `src/hooks/specs/herdr-resume.ts`, `src/entries/herdr-resume.ts`,
wired in `plugin/hooks/hooks.json` (shell form through the bun shim, timeout 5), listed in
`specs.ts`, a row in `src/hooks/matrix.test.ts`, inside the budgets of `entries.test.ts`.

- **SessionStart** (every source, so `/clear` and a resumed start report again): empties `agents`
  (agents from before a restart are gone) and reports.
- **SubagentStart / SubagentStop:** adds or removes the agent's id in `agents`, and reports again
  only when `agents` turns non-empty or empty (the argv changes then; nothing else is written).
  It touches no worktree, the one kind of SubagentStart/SubagentStop entry `hooks.md` allows: its
  list and `entries.test.ts`'s check name it. A stop that never came leaves a stale id; the price
  is one harmless check turn after a restart, and the next SessionStart empties the list.
- It also writes `unset CLAUDE_CODE_RESUME_INTERRUPTED_TURN CLAUDE_CODE_RESUME_PROMPT
  KIT_HERDR_CHILD` to `CLAUDE_ENV_FILE`, so a `claude` started from a Bash tool does not inherit
  them.

- **Where it runs:** machine-wide, like `specs/agent-usage.ts`: `run`, `outsideGit` and
  `onConfigProblem` all make the same report, so a lead whose pane starts in `$HOME` or in a
  project with a broken file still comes back. A project that lists it in `ownHooks` turns it off.
- **When it acts:** `OSC7577_TOKEN` and `HC_TERMINAL_ID` set, `isAttended(env)`
  (`src/hooks/attended.ts`), not Windows. Else a silent no-op. Never prints to stdout; a failure is
  one stderr line (debug log only), exit 0.
- **Takes the token from Claude's tools first:** it appends `unset OSC7577_TOKEN` to
  `CLAUDE_ENV_FILE` (when set), so no Bash-tool command — a nested `claude -p`, a prompt-injected
  script — can report for this terminal. Live proof below; a contract row.
- **Its own Claude, never another:** the owner is `CLAUDE_PID`. It reports only when that pid has a
  session record (`sessionRecordOf`, `src/hooks/sessions.ts`) of `kind: interactive` and a terminal
  device: Linux `/proc/<pid>/fd/0` → `/dev/pts/*`; macOS one `ps -o tty= -p <pid>`.
- **What it reports:** `resumeArgv(input.session_id, parseChildLaunch(env.KIT_HERDR_CHILD),
  agents.length > 0)`;
  `cwd`: for a kit child the launch's `worktree` when given, else the session record's `cwd` when
  its `sessionId` matches, else `input.cwd` (which follows `cd`). A kit child must report its
  worktree root, never a subfolder or the launch folder: a gone worktree then stops hc's resume
  instead of resuming in the lead's checkout.
- **Order:** the resume record first, then the report, opened non-blocking and sent in one
  `write()`, no newline. A failed record write sends no report.

### 3. `herdr` command (`src/herdr/command.ts`, `words.ts`, `hc.ts`, `plans.ts`, `doctor.ts`)

- **One pane state** (new `paneLife` in the herdr layer, `plans.ts` beside `paneProbe`):
  `claude` (live, `isLiveClaude`), `coming-back` (live, kept, no pid), `shell` (live, kept, not
  Claude), `gone` (finished or not listed). `list`, `show`/`count`, `paneWords`, `prepareStart`'s
  refusals, `followupGate`'s words and doctor's child count all read it. `coming-back` says "Herdr
  is bringing it back; wait"; `shell` says `herdr resume <t>`; neither ever says `herdr stop`.
  `herdr wait` reports a child in `shell` as news ("came back without Claude: herdr resume <t>").
- **Start:** `--keep` for every child whose core `resumeSupported` (local: `hcVersion`; `--on`:
  the remote `hc --version` read in the same loop as its `claude` and kit checks). The launch
  becomes `loginShellArgv("env", "KIT_HERDR_CHILD=<json>", "claude", …today's flags…)`, the json
  carrying the worktree path when the start knows it.
- **`herdr resume <terminal>`** (new verb in `HERDR_USAGE`), local only:
  - Finds the child by hc's terminal, or by its resume record when hc no longer lists it (24 h);
    ownership by `kit.lead` = this lead (from hc's labels or the record's).
  - Every refusal before anything is touched: `claude` → "it is running"; `coming-back` → "Herdr is
    bringing it back; wait"; no record → "it started before this version or never reached Claude",
    fix `herdr start` (a plan: `herdr start --plan <slug>`); recorded `cwd` gone → names it; the
    session id is in `liveSessions()` → "it already runs in another terminal"; remote → refused,
    naming `hc attach` (hc's own recovery covers it there).
  - A plan child takes the `start --plan` path (§ below): one path, with its claim
    (`swapPlanAgent`/`confirmClaim`) and labelled-terminal check.
  - Else: `hc kill` + `hc rm` a `shell` (`hc rm` a finished one), then
    `hc run --bg --keep --outlive-parent --no-notify --name <same> --cwd <record.cwd>` with the
    record's `kit.*` labels, `-- loginShellArgv(...resumeArgv(record))` (its `agents` decide the note, as in the hook), through the launch-check
    helper shared with `startChild` (its poll loop moves into one helper; a resume's failure words
    leave out the start-only worktree advice), then rebinds the task's `agent` to the new address.
    A failed launch keeps the record and says the retry works without the old terminal.
- **`herdr start --plan <slug>` on `child-gone` or `shell`:** when the plan's last agent terminal
  has a resume record and its session is not running, it resumes that conversation through the
  same helper; with none it starts fresh as today and says why in a `warn` line. The resume brief
  text stays for that fresh case.
- **`herdr stop`:** also removes the terminal's resume record, so stop stays final.
- **`herdr list`:** shows each child's pane state; prunes records (§ 1).
- **Doctor** (`src/herdr/doctor.ts`), placed before the real-runner early return, gated on
  `HC_TERMINAL_ID`: kept with a token → ok ("comes back after a restart"); kept without a token →
  warn, fix "open a new Herdr pane" (or `hc update` when hc is below 0.1.23); not kept → warn, fix
  `hc keep <address>`.

### 4. `sessions --open` (`src/sessions/`)

A session with a resume record is skipped only when hc lists its terminal (the record's `socket`)
as `coming-back` or `claude` running that session, or when that core cannot be reached ("Herdr
brings it back when its core starts"). Otherwise it is offered as usual; for a linked child the
line names `herdr resume <t>`.

### 5. Docs and the skill

`docs/design/herdr.md` (new section "Coming back after a restart"; the edge-case table; the
live-proof list), `docs/design/hooks.md` § The plugin's hooks, `.claude/rules/session-start.md`
(what this hook may do at a session start), `.claude/rules/hooks.md` (`paths:`), `.claude/CLAUDE.md`
(the `src/herdr/` layout row names `resume.ts`), `README.md` (herdr verbs, hooks table, `sessions`,
hc 0.1.23 for resume), `docs/claude-code-contract.md` (rows: `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`
continues an interactive `--resume`; `CLAUDE_PID` in SubagentStart/SubagentStop hooks;
`CLAUDE_ENV_FILE` unset reaches the Bash tool; `--resume <id>` with `--add-dir --effort` and a prompt keeps the id; the session record's
`cwd` for a `-w` start), `plugin/skills/herdr/SKILL.md` (after a restart: `herdr list`, then
`herdr resume`; never a fresh start for a resumable child; never `herdr stop` one coming back).

## Files to change

- `src/herdr/resume.ts`, `src/herdr/resume.test.ts` (new); `src/jobs/ancestry.ts`,
  `src/herdr/identity.ts` (the `processAncestors` move); `src/herdr/hc.ts` (`RESUME_HC_VERSION`)
- `src/hooks/herdr-resume.ts`, `src/hooks/herdr-resume.test.ts`, `src/hooks/specs/herdr-resume.ts`,
  `src/hooks/specs.ts`, `src/entries/herdr-resume.ts`, `plugin/hooks/hooks.json`,
  `src/hooks/entries.test.ts`, `src/hooks/matrix.test.ts` (`.claude/rules/hooks.md`'s
  SubagentStart/SubagentStop list is edited in the docs phase)
- `src/herdr/command.ts`, `src/herdr/words.ts`, `src/herdr/plans.ts`, `src/herdr/doctor.ts`, and
  their tests (`command.test.ts`, `command-scenarios.test.ts`, `plans.test.ts`, `doctor.test.ts`,
  `words.test.ts`)
- `src/sessions/saved-sessions.ts`, `src/sessions/command.ts`, `src/sessions/sessions.test.ts`
- `docs/design/herdr.md`, `docs/design/hooks.md`, `README.md`, `docs/claude-code-contract.md`,
  `plugin/skills/herdr/SKILL.md`, `.claude/rules/session-start.md`, `.claude/rules/hooks.md`,
  `.claude/CLAUDE.md`
- Main session: `plugin/.claude-plugin/plugin.json` (version), `plugin/dist/`, `CHANGELOG.md`

## Patterns to follow

- Hook frame and a machine-wide spec: `src/hooks/run.ts`, `specs/agent-usage.ts`; the session pid:
  `sessionPid()` in `src/entries/update-check.ts`; zod-free hit path and budgets
  (`.claude/rules/hooks.md`).
- Private files: `writePrivate` (`src/herdr/brief.ts`); keyed record: `src/herdr/launch-record.ts`.
- hc calls through the `HcRunner` fakes (`src/herdr/hc.ts`); launch and binding: `startChild`;
  plan claims: `swapPlanAgent`/`confirmClaim`.
- Plain-word output with a fix on every refusal (`.claude/rules/command-output.md`).

## Edge cases

| Trigger | What happens |
|---|---|
| Power cut, reboot, core crash | Next core start recovers each kept terminal: `claude --resume <id>` in its folder. |
| Clean Linux shutdown | systemd stops the core first: terminals park and come back at the next start (live proof). |
| Child ran `/clear` | The hook reported the new id (source `clear`): the right conversation returns. |
| A `claude -p` or script in a Bash tool | It has no token (`CLAUDE_ENV_FILE` unset), and `-p` is unattended: no report, no record. |
| tmux or an editor started from a Herdr pane (outside Claude) | Its Claude's tty is not the pane's: hc ignores the report; the kit record may point at it. Documented limit. |
| Session (lead or child) cut off mid-turn | Claude Code continues the turn with `RESUME_NOTE`; the lead's `wait` sees the child's turn. |
| Session idle, nothing running | Comes back idle: no prompt, nothing re-run. |
| Session idle while its background agents ran (the lead during a build) | `BACKGROUND_NOTE` as its next turn: it checks what the agents finished and starts again what is needed. |
| Person had stopped the turn (Esc) | Claude Code does not continue a turn the person stopped; no prompt. |
| Session waiting on a permission prompt or a question | Mid-turn: it continues; the tool call that waited is dropped, so it asks again. |
| Restart days later | It still continues (no age bound by default). A person who wants a bound sets `CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` in their login environment, which hc's recovery uses. Documented. |
| A SubagentStop never came | A stale id: one harmless check turn after a restart; the next SessionStart empties the list. |
| Child's Claude OOM-killed or segfaults | hc gives a shell: pane state `shell`; `wait` reports it; `herdr resume` or `start --plan` brings it back. |
| hc relaunching (live, no pid) | `coming-back`: every command says wait; `herdr resume` refuses; nothing says `herdr stop`. |
| Resumed program dies within 10 s | hc leaves a shell: `shell`, as above. |
| Report outside hc's 60 s window, or the core down | hc ignores it; the next SessionStart reports again; `sessions --open` offers the session since hc does not list Claude. |
| Worktree gone | hc gives a shell; `herdr resume` refuses and names the folder. |
| Child started before this version | No `--keep`, no record: `gone`; `herdr resume` refuses with the fresh-start fix. After a `/clear` under the new hook it may get a lead-form record (no `--add-dir`, no note). Documented. |
| Pane made before hc 0.1.23, or a root core | No token: doctor warns; the hook does nothing. |
| hc 0.1.20–0.1.22 | Every verb works as today; children get no `--keep`; doctor says `hc update` for resume. |
| Remote child on an older hc | No `--keep` (the remote version is read); hc's recovery covers newer remotes. |
| Windows | No `--keep`, the hook does nothing; docs say resume is Linux and macOS. |
| Lead comes back in its own terminal | Same address and core: the same lead id; children stay linked, no adopt. |
| Lead pane not kept | doctor says `hc keep <address>`; after a loss the person starts a lead and runs `herdr adopt`. |
| Lead started with `launch --profile`/`--gateway` | Comes back as plain `claude --resume`; the settings decide its model path. The lead also gets no `--effort`, and no `--model` (a lead killed before its first reply comes back on the default model). Documented. |
| `herdr resume` while the session already runs elsewhere | Refused (`liveSessions`). |
| `herdr resume` launch fails | Record and binding kept; retry works from the record without the old terminal. |
| `herdr stop` | Final: the terminal and its record go. |
| Two hc sessions on one machine | Records keyed by the socket hash; pruning reads only its own. |
| Token secrecy | Read from the environment only, hashed in process, never written; records mode 600. |
| hc stops reading the pty | Non-blocking open: the write fails at once, one stderr line. |
| Data, money, permissions, schema | No schema change; one private file per terminal, written atomically; the child's launched permission mode is restored by Claude. |
| Performance | The hook: one session-record read, one tty read, two small writes; far inside 5 s and the hook budget. |

## What could break

- `startChild`'s argv: tests asserting the launch (`command.test.ts`, `command-scenarios.test.ts`)
  change to the `env … claude` form and conditional `--keep`.
- `paneProbe`/`paneWords`/`prepareStart`/`followupGate`/`show`/`count`/doctor read the new pane
  state: `plans.test.ts`, `command*.test.ts`, `doctor.test.ts`.
- `processAncestors` moves: `identity.ts` and its tests.
- `sessionsToReopen`'s inputs: its caller in `src/sessions/command.ts`.
- `HOOKS`/`hooks.json`: `entries.test.ts`, `matrix.test.ts`, `hooks.md` `paths:`.

## A simpler approach?

A launcher wrapper with a fixed `--session-id` was set aside by the person (it brings back the
pre-`/clear` conversation, kit children only). hc does the bringing back; the kit only reports,
records, and handles the states hc can leave behind.

## Rollback

A new version with the hook unwired and no `--keep` on children; records are inert files.

## How we prove it

- **Tests (each seen failing first):** `resume.ts` against the spec's vector and its limits; the
  hook with fake pid/record/tty/env: no token, unattended, Windows, no session record, non-interactive
  record → nothing; each source → record then report, `CLAUDE_ENV_FILE` gets the unset line;
  outside git and a broken project file still report; record write fails → no report; the pane
  states in `list`, `wait`, `prepareStart`, `followupGate`, doctor; `herdr resume` each branch
  (running, coming back, shell, finished, unlisted after 24 h, no record, gone cwd, running
  elsewhere, remote, plan child, failed launch) with the fake runner; `start --plan` with and
  without a record; `--keep` only on 0.1.23+ (local and remote) and not on Windows; verbs still
  work on 0.1.22; `sessions --open` skips only sessions hc lists as Claude or coming back.
- **Checks:** `bun run check`, `bun run build` with `git diff --stat plugin/dist` (no `router.js`
  line), both validates.
- **Done before the build (main session, live, 2026-12-08):** the interrupted-turn resume works for
  an interactive `claude --resume` (Research). Still owed live: `CLAUDE_PID` and `CLAUDE_ENV_FILE`
  in a SubagentStart/SubagentStop hook (the hook phase's builder states it from the docs; the live
  proof below settles it).
- **Live, with the person:** a linked child mid-turn, a lead idle with background builders and an
  idle child, then `hc server stop`/start: the working two continue, the idle one waits; then `hc server stop`/start: it returns in
  the same terminal as the same conversation and carries on; `/clear` in a child, then stop/start:
  the post-clear conversation returns; the lead pane returns as Claude; `claude -p hi` in a child's
  Bash, then stop/start: the child's own conversation returns (and `echo ${OSC7577_TOKEN:-none}` in
  a Bash tool prints `none`); `input.cwd` and the record `cwd` of a `-w` child; `kill -9` a child's
  Claude: `shell`, then `herdr resume`; a real reboot; `herdr resume` on a child older than the
  update.
- **Reviews:** the build skill's two plan-review rounds and its final review, on the senior
  engineer at `opus`/`xhigh` (hooks and launch plumbing).

## Homes

- New: `src/herdr/resume.ts` (report bytes, resume argv, child-launch env, the record,
  `resumeSupported`); `paneLife` in `src/herdr/plans.ts`; `RESUME_HC_VERSION` in `src/herdr/hc.ts`.
- Moved: `processAncestors` → `src/jobs/ancestry.ts`.
- Reused: `writePrivate`, `sessionRecordOf`, `liveSessions`, `isAttended`, `sessionPid`'s rule,
  `loginShellArgv`, `own()`, `swapPlanAgent`/`confirmClaim`, the task binding, `HcRunner` fakes.
- Unified: `startChild`'s launch poll loop becomes one helper that `herdr resume` also uses.

## Phases

| Phase | Area and files | Agent | Blocked by |
|---|---|---|---|
| `contract` | `resume.ts` + test, `ancestry.ts`, `identity.ts`, `hc.ts` | builder, `sonnet`/`high` | — |
| `hook` | the hook files, `hooks.json`, `specs.ts`, `entries.test.ts`, `matrix.test.ts` | builder, `sonnet`/`high` | contract |
| `herdr` | `command.ts`, `words.ts`, `plans.ts`, `doctor.ts`, their tests | builder, `sonnet`/`high` | contract |
| `sessions` | `src/sessions/` | builder, `sonnet`/`high` | contract |
| `docs` | the docs, rules, `CLAUDE.md` row, `plugin/skills/herdr/SKILL.md` | builder, `sonnet`/`high` | hook, herdr, sessions |

Waves: `contract` → `hook`, `herdr`, `sessions` in parallel worktrees → `docs` → main session:
version bump, build, `CHANGELOG.md`, full check, reviews, live proof with the person.
