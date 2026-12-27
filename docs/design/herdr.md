# Herdr session orchestration

The kit adds coordination to Herdr, not another session engine. Herdr owns terminals,
status, turns, panes and remote connections. The kit supplies checked starts, ownership,
briefs, waiting and the task link. A blocked child is the person's: they answer it in its
own pane, and the lead never relays it (4.10.1). The user workflow is
`plugin/skills/herdr/SKILL.md`; command help comes from `src/herdr/words.ts` (`HERDR_USAGE`).

## Parts

| File under `src/herdr/` | Job |
|---|---|
| `hc.ts` | The argv-only runner, tolerant JSON shapes, errors, the minimum hc version (0.1.20) and the one that resumes (`RESUME_HC_VERSION`, 0.1.23), the core's own status and version (`coreStatus`), and `terminalEnded`, the one test for a terminal that is finished or not listed. |
| `words.ts` | Shared verbs, flags, the accepted permission modes (a list, not a ranking) and parser. |
| `labels.ts` | Label names, core/address identities, child names (and the terminal name made from one), report escaping and the agent prefix with its reader (`herdrAgentOf`). |
| `machines.ts` | The remote approval rules, validated reads and managed writes. |
| `identity.ts` | Live terminal and process-ancestry checks. |
| `brief.ts` | Private brief files and unique report files, and the plan and follow-up trailers a child gets. |
| `waiter.ts` | The one live `herdr wait` for a lead: a lock in `<stateDir>/herdr/waiters/`, and the details a second wait reports (§ Waiting without polling). |
| `start-words.ts` | The `herdr start --plan` line the kit suggests (`planStartCommand`), printed by `herdr plans` and the keep-going hook; it imports only the command name and the shell quoter, so a hook can carry it. |
| `launch-record.ts` | herdr's own record of each worktree it launched a child in, so a plan's binding check trusts only a path it made (`launchedHere`). |
| `plans.ts` | The live side of plan hand-outs: the gates only git, gh and hc can answer, the start's reservation, `herdr plans` (§ Handing out plans). |
| `pane-life.ts` | `paneLife`, the one pane state every verb, `doctor` and `sessions --open` read, with its words and the one "holds a session" test (§ Coming back after a restart). A small module of its own, so the sessions code the portal carries does not pull in `plans.ts`. |
| `resume.ts` | The resume contract, zod-free so a hook can import it: the OSC 7577 report, the resume command, a child's launch facts, the resume record and the lock every change to it goes through (§ Coming back after a restart). |
| `command.ts` | All ten verbs, dialog parsing and the event-stream barrier. |
| `doctor.ts` | Optional hc discovery and conservative diagnostics, and whether this terminal comes back after a restart. |

`src/entries/cli.ts` wires the command; `src/cli/help.ts` shares its grammar.
No hook judges a Herdr line since 6.0.0 (the launch judge in `job-route` is gone,
`docs/design/hooks.md` § Retired in 6.0.0). `prompt-source.ts` and `keep-going.ts` understand
Herdr reports and the `herdr:<core>/<address>` task-agent prefix.

## Identity and the two kinds

A linked lead must have `HC_TERMINAL_ID`. The command reads that terminal, requires it to
be live and local, and checks that its PID is an ancestor of this command's process.
An inherited or forged environment value alone is not identity. Core id plus terminal
address forms the lead id: two cores can have the same short terminal address.

| Label | Meaning |
|---|---|
| `kit.lead` | Linked child's current lead, `<core>/<address>`. |
| `kit.repo` | Repository root, or directory outside git. |
| `kit.task` | Optional same-project task reference. |
| `kit.plan` | A plan child's plan slug (`herdr start --plan`); a terminal that carries it never coordinates. |
| `kit.followup` | `1` for a lead's follow-up child (`herdr start --followup`, § Follow-up children). A terminal that carries it never coordinates: `start --plan`, `plans --reserve` and `adopt` refuse it, as they refuse a plan child. It also carries `kit.lead`, so `start --followup` is refused in it. |
| `kit.base` | The ref a child's worktree was started at (`herdr start --base`); `herdr list` shows it. Absent for a start from the default branch. |
| `kit.independent` | `1` for a session without a lead link. |
| `kit.started-by` | Independent session's initiating identity, when available. |

A **linked child** starts with `--outlive-parent`, reports to its lead and can be adopted
when that lead disappears. Ownership follows labels, not Herdr's immutable parent field.
An **independent session** uses `--no-parent`; no report instruction or ongoing monitoring
is promised. It can start outside Herdr if no terminal identity is supplied. The person
sees it as its own space in Herdr. Neither kind has a kit-imposed session-count cap.

Starts print the kind, address, name, worktree and live/blocked count. `list` shows owned
children; `list --all` includes other kit sessions and independent sessions. `stop` kills
and removes only an owned linked terminal and its resume record, leaving its worktree. `adopt` takes only
same-repository, same-core linked children whose previous lead no longer runs a live Claude.
A live terminal with only a shell counts as gone; a blocked Claude still owns its children.
A foreground `claude` program also counts as live before its first status arrives.
Adopt lists each child's saved report files. It skips independent sessions. It also moves the
plans of a lead that ended (§ Handing out plans).
Identity belongs to the terminal: a new Claude in the old lead terminal receives reports
without adoption. Adopt changes kit labels, not hc's immutable parent, so the child can
remain under the old lead's tab in Herdr's panel. It also updates the child's resume record to
name the new lead, so the new lead can `herdr resume` the child when Herdr no longer lists it.

## Starts, briefs and reports

A start requires explicit model, effort and mode. In git it runs Claude with `-w kit-<name>`;
the normal path is `<repo>/.claude/worktrees/kit-<name>` and branch `worktree-kit-<name>`.
Every child starts through the person's login/interactive shell so hooks and MCP tools
get that shell's PATH. An argv-only `sh -c` wrapper passes the program and its arguments as
positional parameters, never as script text. For sh, bash, zsh, dash and ksh it uses
`$SHELL -lic`; other or unset shells use `sh -lc`. Each level uses `exec`, so hc still sees
Claude's own foreground argv and exit.

Independent sessions, local or remote, add `--keep` plus fresh `herdr.space` and `herdr.tab`
labels. Their machine-local ids are `sp` and `tb` followed by 32 random hex digits. They show
as new spaces in Herdr, in their own machine's block. A linked child, local or remote, gets no
labels: hc records its lead as its parent, even across machines, so it nests under the lead in
the Agents panel and opens as a child pane. (4.3.1 gave remote linked children their own space;
the live run showed they nest without it, and the owner wants them under the lead.)
A kept terminal comes back after a restart, and a linked child is kept too when its core can resume
it (§ Coming back after a restart). Without a resume report, `--keep` leaves only a shell.

After launch, start polls `hc get` for a Claude status or terminal exit for up to 20 seconds.
A finite poll budget derived from that window and the interval also bounds a stationary clock.
A finished child prints its last non-empty screen lines, is removed from hc, and reports
whether its worktree folder exists. An hc finished/not-found result follows the same exit path;
an unreadable ended screen prints a note, and an already-removed terminal needs no cleanup.
Other hc errors still fail normally. Start exits 1 without a created line or task binding.
It does not inspect Claude's private trust settings: Claude's own launch error gives the fix.
A child with no status at the deadline prints its screen and an `hc attach` warning, then
continues successfully, including task binding. A slow first status is not a failed launch.

Terminal, branch or folder reuse is refused with a fresh-name suggestion. A project's own
WorktreeCreate hook can put the worktree anywhere, so where it is comes from `git worktree list`
(through hc's exec for a remote start), never from a path guessed from the name. No
`cc-smart-dev-kit.json` field names the folder.

- **Collision.** A listed worktree whose folder's last part is the launch's name, or whose branch is
  `worktree-<name>`, refuses the start, as does the default path existing.
- **Binding.** After hc reports Claude Code, the start lists again and binds only the worktree
  `listedNamed` finds: its folder's last part equals the name, or its branch equals
  `worktree-<name>`. Equality is exact, never "contains" (`kit-api` never binds `kit-api-2`'s),
  one new worktree is never enough, and a subagent's `worktree-agent-*` is never a candidate. A
  start that records the worktree (`--task`, `--plan`) lists again every `LAUNCH_POLL_MS` up to
  `WORKTREE_BIND_WAIT_MS` (10 s). With no match it records no worktree, binds the pane, prints the
  binding-failed line with the `task_update` fix and exits 1. A hook that renames both the folder
  and the branch is out of scope: herdr says so with that line.
- **The launch record.** A bound local worktree gets `{repo, worktree, branch, at}` (and `base`, when
  the start gave one) in
  `<stateDir>/herdr/launches/`, one private file keyed by the worktree's real path
  (`src/herdr/launch-record.ts`). A remote start writes none, so a remote resume of a worktree
  outside the default folder is refused until the live proof shows otherwise.
- **The exit path** says from the post-exit listing whether a worktree with the launch's name
  exists, and where.

**`--base <ref>`** starts the child's worktree at a branch, a tag or a commit of the lead's choice
(the plan branch's head, say) instead of the default branch. Claude Code still makes the worktree
from the default branch, so the brief carries the move. The start reads the ref once, with
`git rev-parse --verify --quiet <ref>^{commit}` in the project (through hc's exec on a remote
machine), before anything is reserved or launched: a ref that names no commit refuses the start,
as does a folder that is no git project. The child gets the commit, not the name, so a branch that
moves later changes nothing; read a remote branch after a `git fetch`. A plan child's step 2
becomes `git reset --hard <commit>` (no fetch, and never the default branch); a task or plain child
gets one "Your start point" step after its task trailer: `git status --porcelain` must print
nothing, then the reset. The ref also goes in the `kit.base` label (`herdr list` shows it in the
`base` column) and in the launch record. A start without `--base` is as before, except for a
stacked plan's first start (`stacked_on`, not yet reserved): its base defaults to the parent's
recorded branch, read here or on origin, so the child builds on the parent's work; a parent with
no branch recorded, or one git does not know, refuses the start with the fix "give --base
<parent's branch>". `--base` is
refused with `--followup` (that child's trailer uses one base for its reset, its pull request and
its branches: it always starts from the default branch) and refused for a plan that resumes, which
continues its own worktree. `--plan` still judges its gates against the default branch, and still
needs one that can be found, even with `--base`. The ref is read in the lead's own folder (the
worktree it runs in, not the main checkout), so `HEAD`, `HEAD~2`, `@` and `@{-1}` mean the lead's.

**`--brief-file <path>`** reads the brief from a file in place of the words after `--`, so quotes,
`$` and newlines never pass through a shell (`send <terminal> --brief-file <path>` does the same
for a message). The path is read from the lead's folder; a missing, unreadable or empty (blank)
file refuses with exit 1 and starts nothing, and words after `--` beside the option are a usage
error (exit 2). The text loses only its trailing whitespace.

`--task` must name an existing open task in the same project and machine; independent
starts cannot use it. After launch the command records agent, branch and worktree through
the task API. A failed binding warns that the child did start; it is not a launch rollback.

Each child gets `<stateDir>/herdr/briefs/<core>-<name>/brief.md` (`cliPaths().stateDir`).
Its folder is 700 and files are 600, written atomically without the kit-wide lock.
Claude starts with `--settings` holding one rule, `Read(/<that folder>/**)`, so even a default-mode
child reads its brief without a permission prompt (`childClaudeFlags`, `resume.ts`). It is not
`--add-dir`: since 2.1.326 Claude Code asks the person to trust an added folder at every launch, and
the child waited there. The rule gives less than the flag did: no edits, and no skills or agents
loaded from the folder. It is not `--allowedTools` either, which splits a rule at a `)` in a path.
The rule and the first message both name the brief's real path, here (`writeBrief`) and on another
machine (`remoteBrief`): Claude Code applies an allow rule only when the path asked for and the file
it resolves to both match, so a symlinked config folder would bring a prompt back. A gitignore
pattern character in the path is escaped. Its first message points to the file inside a lead
report wrapper; remote starts use the remote absolute folder in both places. Linked briefs add a reporting command and forbid grandchildren
unless the brief allows them. A task brief adds `Your task: #n` and a Report-note instruction;
the child does not take, update or close the task.

`send` and `report` check the receiving terminal first: idle and working use the matching
`hc send --if`; done uses a plain send. Blocked, unknown or missing status is refused;
`--force` is never used. `send` wraps text in `<kit-report from="lead">`; reports escape
embedded hc/report tags and identify their source. These wrappers, and `<hc `, are excluded
from the person's turns by `prompt-source.ts`, after trimming leading whitespace.

A report is sent only to a live Claude Code lead on the same core. If that lead cannot
receive it, including a race to blocked status, a unique timestamp-and-UUID report file
is saved as `report-<UTC>-<uuid>.md` in that child’s brief folder for local children. Remote reports use the file fallback on
their own machine, in a folder keyed by their own core, not the lead core used by the brief.
Reports are child evidence, never the person's approval.

## Handing out plans

A lead with queued plans can give each ready plan to a linked child (5.2.0). The modes and what the
lead does in each are `plugin/skills/build/SKILL.md` § Lead + children and coordinator modes, chosen
by `plans.runMode` (`docs/design/workflow.md`). The store's part (file lists, the reservation, the
take) is `docs/design/tasks.md` § Plans handed to children.

**`start --plan <slug>`** takes the checks of any linked start, and more:

- It excludes `--task`, `--independent` and `--on` (one text, `PLAN_EXCLUSION`): a plan child is
  local and linked.
- It refuses when the caller's own terminal carries `kit.plan` or `kit.followup`: a plan child or
  a follow-up child never coordinates. `plans --reserve` and `adopt` refuse there too. The words:
  "A plan child never coordinates: it builds its own plan only, so it cannot <hand out plans |
  reserve plans | adopt another lead's plans>." and "A follow-up child never coordinates: it works
  its lead's findings only, so it cannot …", each with the fix "Report to your lead with
  cc-smart-dev-kit herdr report; the lead hands plans out." (`refusePlanChild`, `command.ts`).
- It refuses, before any store read, reservation or launch, when the project's
  `.claude/cc-smart-dev-kit.json` is one this kit cannot use (broken, or a `requires` it does not
  meet), with the task tools' own words and fix (`taskWriteRefusal`, `docs/design/tasks.md`
  § Who a call belongs to). `plans`, `plans --reserve`, `plans --release` and `start --task` refuse
  the same way, and `adopt` moves no plan (its `warn` line names the reason, exit 0).
- The slug resolves with the take path's resolver (`planByRef`), so `#n` works as well. The
  plan must be one this session laid and not started.
- It refuses when the default branch is only a guess (no `origin/HEAD`, no `worktrees.base`),
  with the fix `git remote set-head origin --auto`: the child resets onto that branch, and every
  held plan's branch diff is read against it. With a guess those diffs read as empty, so a held
  branch that already changes this plan's files would go unseen. So `--base` does not skip the
  refusal: `start --plan --base` and `plans --reserve` both need a default branch that can be
  found (`locatePlan`). `--base` still works for a task or a plain child.
- The child's name is the slug. When `kit-<slug>` is not a valid child name, `--name` is the fix.

**The order** is: those refusals, then the name check (`kit-<slug>` must be a valid child name),
then the live gates (below) and each held plan's branch diff, then the reservation, and only then
the worktree and terminal collision checks, the brief, the launch and the binding. The diffs are
read first, outside any store write (`git diff --name-only --no-renames
origin/<default>...<branch>` lists both sides of a rename), so no git runs under the write lock.

**The reservation.** `reservePlan` takes the plan in one transaction. It refuses a plan with an
open blocker, no file list or an existing reservation. Files that overlap a **held** plan, and a
held plan with no file list and no branch diff, never refuse (6.7.0): `start --plan` and
`plans --reserve` print a `warn` line for each. An overlap of files also gives both plans an
`Overlap:` note; a held plan with no file list gets an `Overlap unknown with <plan>:` line that names the fix,
and no note, since there are no paths to note (the wording is in `docs/design/tasks.md`, under
"The warning and the note"; the plan that merges
second catches up, `plugin/skills/build/SKILL.md` § 6 "An overlapping plan"). A held plan is any
reserved plan until it is released, and any session's own plan in flight.
`plans.mergeFiles` never counts, inside a `plans.appendOnly` folder only the same file overlaps,
and case folds when `core.ignorecase` is on. All three come from `planFilesCheck`: the two lists
from one read of the committed copy on `origin/<default>` (`resolvePlanFiles`), never the working
copy. A plan's stacked pair (`stacked_on`: its parent while the parent holds its files, or a plan
stacked on it) is left out of the judgment both ways (`rivalsOf`), but only once the stack is
proved for that pair and one lead leads both plans: the stacked plan's start shares the parent's
own work (`judgeStacks`, the rule is in `docs/design/tasks.md`, under "Stacked plans"). `judgePlans`
reads that proof before the transaction, with the commit a start resets the child to and the
default branch it found (a guessed one proves nothing), and passes the proved pairs to
`reservePlan`; a stack it cannot prove leaves the parent a rival, warned about, and the line's fix says why: the
parent records no branch or no start (`base`: the exact commit its branch was created from), the
plan the parent is stacked on is finished and its branch gone (clear the parent's stack on it), the
parent has no commit of its own yet (wait for it), another
session holds one of the two plans, the plan keeps a branch that does not hold its start or is the
parent's own (record the branch built on the parent: `task_update #n branch=<branch>`, since a new
start does not replace a recorded branch), or the plan is not built on the parent's work (start it
with `herdr start --plan` and no `--base`, or rebuild its branch on the parent's branch). `herdr plans`
shows `(stacked on <slug>)` after the plan's name. The reservation
records the lead (session and process), a holder kind (`child`, or `self` for the lead's own plan)
and a **hand-out id**, the key a child takes the plan with. A launch proved failed releases the
reservation. A child that started but cannot be read does not.

The binding writes `agent` (`herdr:<core>/<address>`) and the label `kit.plan=<slug>`; `worktree`
and `branch` go in once, on a first start.

**`plans --reserve <plan>`** is the lead's own hand-out, for lead + children mode. The plan
resolves with `planByRef`, then it runs the same live gates and held-plan diffs as `start --plan`
and `reservePlan` with holder `self`, with `ignore` and `caseFold` from `planFilesCheck`, read
before the write lock. It prints one line naming the plan and the next step: start its first phase
as usual, and a `warn` line for each overlap. It refuses from a plan child or a follow-up child (the terminal carries `kit.plan` or `kit.followup`), when the default branch
is only a guess, and for a plan that is not pending (one already started: park it first, then reserve it), not the
caller's own or already reserved, each with its fix. It stands alone: `--wait`, `--json` and `--release` cannot join it. A reserved plan stays held until
its pull request merges or closes (or the settle proof below holds; an unreserved plan's files are free once its task closes): the classifier reads it as `own`, then `merging` once it is closed, and a
`herdr plans` pass releases it like any other.

**The plan trailer** (`planTrailer` in `brief.ts`) replaces the task trailer:

1. Take the plan with `task_take`, `from` set to the hand-out id.
2. Fetch `origin/<default>` (once more on failure, then stop and report), `git reset --hard` onto
   it, and save `HEAD` as the plan's `base`. A resume skips all of this.
3. Run `/cc-smart-dev-kit:build` on this plan only; builder subagents are allowed, other
   sessions are not.
4. Push, pull request and merge follow `workflow show`; where they are off, ask the person in
   that terminal.
5. `herdr report` with the pull request link, what shipped and what failed, and the report lines the build skill asks of a plan child (its `workflow slop record` status, and a note when the project has no `Reuse signals` heading), so its lead can make the audit and guard-setup offers. Then stop.

**Resume.** A plan whose child is gone comes back with `start --plan <slug>`. "Gone" needs two
proofs. The store's classifier reads `child-gone`: the child's process is gone and no running
session carries its id (`sessionEnded`), so a reopened child that has made no task call yet still
counts as alive. And hc shows its pane gone.

The new child starts in the **recorded** worktree. That worktree may be reused once, and only
when it sits under `<repo>/.claude/worktrees/`, or outside it when git lists it for the repo (not
the main checkout, not prunable) and herdr's launch record names it. A path someone typed into a
task row, or a hand-made `../repo-hotfix`, has no record and is refused. A worktree in the default
folder starts with `claude -w <basename>`; one outside it starts with hc's `--cwd` set to the
recorded folder and no `-w`, so the project's hook never runs again for a folder that exists. The
hand-out id is the same, the brief skips the reset, and an `in_progress` plan is allowed on this
path only. A hand-out its child
never took, with the pane gone, relaunches the same way; with no worktree recorded, `herdr plans`
releases it.

When the plan's last agent terminal left a resume record whose labels name this plan, the new child
continues that conversation instead of a new one, with this call's brief, model, effort and mode
(§ Coming back after a restart).

Two starts must not launch into one worktree. Before a resume or a relaunch launches, the start
claims the plan's `agent` with a `pending:<clock>` marker by compare-and-set (`swapPlanAgent`): a
write that succeeds only if the value is still the one just read, so the second of two starts is
refused. The marker reads as a live child for `HANDOUT_GRACE_MS` (120 s). A live terminal labelled
`kit.plan=<slug>` also stops a start.

**`herdr plans [--json] [--wait] [--timeout <seconds>]`** is the lead's view, with every gate the
status line and the Stop hook may not run. It starts from the store's classifier and adds git,
gh and hc: a blocker's pull request (one reader, `pullRequestState` in `src/worktrees/scan.ts`,
which counts a merge only at exactly this head, so a squash merge is safe), the branch diffs and
each pane. It prints a summary (`Plans: 2 with children · 1 built here · 1 child gone · 1 closing ·
1 waiting · 1 need you · 1 ready`), then one line per plan with its mark, its reason in words and
its fix. In the table, the first column is the `state` of that line in `--json`; the status line
has words of its own (`docs/design/tasks.md`).

| `--json` state | Meaning |
|---|---|
| `ready` | Every blocker is clear. A plan that shares files with a held plan, or sits beside a held plan with no file list, is ready too. Its line reads `ready: nothing blocks it; <overlap> (an overlap warns and never holds a plan back)`, where each overlap is in the note head's words with herdr's own plan names (`overlapSummary`: `#1 a and #2 b share src/x/ (src/x/y.ts)`, plus `(#1 a is finished and holds its files until its pull request merges or closes; cc-smart-dev-kit herdr plans then releases them)` for a finished plan, `finishedWords`) or says `#1 a has no file list, so no overlap with it can be ruled out` (`unlistedWords`), with the fix. With none: `ready: nothing blocks it and no held plan shares its files`. |
| `waiting` | A blocker is open, or its pull request is open or not yet on the default branch. |
| `blocked` | A blocker cannot clear by itself: no branch recorded, no start commit to prove a merge from, an empty branch, a branch not in this repository, or a pull request closed unmerged. The line carries its fix. |
| `no-files` | No file list yet (the line says "has no file list"; the status line says "needs files"): `task_update` with `files`. |
| `own` | Reserved for this session itself with `plans --reserve`: it builds the plan. |
| `with-child` | A child holds it. Drift shows here: its branch reached another held plan's files. |
| `child-gone` | The child's session ended: resume it. |
| `stale` | A hand-out no child took, its pane gone. |
| `merging` | Finished, files still held until its pull request settles. |
| `released` | This pass released a reservation. |

6.7.0 removed the `overlaps` state, since an overlap no longer holds a plan back: a `--json`
reader that looked for it now finds `ready`, with the overlap named in the line.

A blocker clears when its pull request merged; or, with no pull request or no answer from gh, when
its branch holds commits past its recorded `base` and is on `origin/<default>` (`onDefaultBranch`,
the one proof). A dropped blocker is clear, and so is a closed task or phase that is no plan.

The pass **settles** first, so later lines see the files free. A `merging` plan is released when
its pull request merged or closed, or when that proof holds with no pull request. A hand-out that
never started, with no pane and no labelled terminal, is released. A done plan never releases
itself, and a dropped plan always does. A plan whose pull request was merged by hand stays
`merging` until a pass runs. `plans --release <slug>` is the person's way out when nothing can
prove a closed plan merged: it refuses an open plan; since 6.0.0 no hook asks before it runs.

`--wait` returns at once when a plan is ready already or none can change by itself. Otherwise it
looks again every `PLAN_POLL_MS` (15 s) until a plan turns ready, a reservation is released or a
reserved plan's pull request merges, prints the change and exits. At the timeout
(`WAIT_TIMEOUT_MS`) it prints its own command to run again, as `wait` does. With no store, or no
plan led, it says so and exits 0.

**`adopt`** also moves the lead identity of every plan whose lead ended, by the same proof as
`child-gone`, whether or not the plan has a live child: its children's plans, the hand-outs no
child took, and a plan the old lead built itself. The holder kind and the hand-out id stay. A
plan whose maker is the dead lead moves its maker too, so it does not read as `child-gone`. The
new lead takes a plan the old lead built itself with `task_take` before its next phase. A lead
with no recorded process is never adopted: its death cannot be proved.

## Follow-up children

A follow-up is a finding outside the plan being built: the lead's own, or one in a builder's
`Report:`, a reviewer's "Outside this change" or a rules-maintainer's "Follow-ups for the caller".
Before 5.4.0 nothing worked on a filed issue. Now the lead acts at once, and a yes hands a finding
that is outside every plan to the lead's **follow-up child** (5.4.0): one linked session that
collects every such follow-up of this lead and repository into one pull request at a time. The
rule for the lead is `plugin/skills/tasks/SKILL.md` § 1; the command lines and the ship message
are `plugin/skills/herdr/SKILL.md` § Follow-up child. This section is what the command checks and
what the child is told.

**Who gets which finding.**

- **Inside a held plan** (the lead's own plan, or one handed to a plan child, live or gone): it is
  a task in that plan, and nobody is asked. With a live plan child the lead sends it the finding so
  it makes the task; otherwise the lead creates the task. The follow-up child never edits those
  files.
- **Inside a finished held plan** (its plan task closed, its pull request open): the store takes
  no task. The lead asks with two options: a late fix on that pull request (only when it is this
  session's) or filing it for after the merge, with a task note to send it to the follow-up child
  then.
- **Outside every plan:** the lead asks at once, one finding per question. The options: send it to
  the follow-up child, start one, or file only. A blocked follow-up child offers file only.
- **A child that finds one** lists it in `herdr report`; every linked child's brief says it never
  asks, files or starts: the lead decides when it reads the report.

**`start --followup [--issue <n>]…`** is the smaller sibling of `start --plan`. It takes the checks
of any linked start (model, effort and mode, names, brief, binding) and adds these. `--issue` may
repeat (repeats are dropped, the order kept), takes a positive whole number and needs `--followup`.
The refusals, in the command's words:

| Refused when | The command says (and the fix) |
|---|---|
| `--plan`, `--task`, `--independent` or `--on` is also given | "--followup cannot be combined with --plan, --task, --independent or --on." |
| `--issue` is used wrongly | "--issue belongs to --followup." or "Use an issue number such as 12." |
| Not in a git project, or no lead terminal | "A follow-up child needs a git project and the lead's own terminal." Fix: run it in the project's folder, or give `--cwd`, from the lead's terminal. |
| The caller's terminal carries `kit.lead` (any child) | "A child never starts a follow-up child: only a lead does." Fix: put the finding in `cc-smart-dev-kit herdr report`. |
| The default branch is only a guess | The text `start --plan` uses (`UNKNOWN_BASE`): "… so a child would reset to a guess." Fix: `git remote set-head origin --auto`, or set `worktrees.base`. `--base` does not skip it for `--plan`: the held plans' diffs are read against that branch. |
| This lead already has a live follow-up child in this repository | "This lead already has a follow-up child for this repository: `<addr>`." The fix depends on its state (below). |
| A live follow-up child of a lead that has **ended** is here | "A follow-up child of a lead that has ended is still live in this repository: `<addr>`." Fix: take it over with `cc-smart-dev-kit herdr adopt`, then send the finding. |
| An ended follow-up child left unmerged commits | "A follow-up child in this repository ended (`<addr>`) and left commits on `<branch>` that are not on origin/`<base>`, with no merged pull request. Its worktree is `<path>`." Fix: push and merge that work, or remove the worktree and branch once checked (`cc-smart-dev-kit worktrees --clean`), then start again. |

The fix for the live-child refusal depends on the child's state:

- Idle, working or done: `herdr send <addr> "<finding>"`.
- Blocked, or no status yet: "It waits for the person in its pane: hc attach `<addr>`. Send the
  finding once it is free."
- Any other state (error): look at its pane.

A plan child and a follow-up child cannot hand out, reserve or adopt plans either:
`refusePlanChild` (shared with the plan child's refusals) says "A follow-up child never
coordinates: it works its lead's findings only, so it cannot hand out plans | reserve plans |
adopt another lead's plans." Fix: "Report to your lead with cc-smart-dev-kit herdr report; the
lead hands plans out."

The base is `baseBranch()` in `plans.ts`, so `worktrees.base` counts. The live-child gate is per
lead and repository: another repository gets its own child through `--cwd` there, and a second
start made right after the first meets the refusal. The ended-child gate is wider: it covers every
lead of this core in the repository.

The ended-child gate reads the branch the child's worktree has checked out (`worktree-<name>` when
the worktree is gone). It counts a branch as unmerged when its commit count past `origin/<base>`
is not 0 or cannot be read. A pull request state other than merged (open, closed, none or unknown)
does not clear it.

**The follow-up trailer** (`followupTrailer` in `brief.ts`, beside `planTrailer`) tells the child.
It never stops on its own: after each report it waits for the next message, and ends only on
`herdr stop`.

1. **Once, before the first finding:** fetch `origin/<base>` (one retry; a second failure is reported, and no finding is taken until step 1 has run).
   Reset onto it only when its **own** commit count is 0 and the tree is clean. The count is
   `git rev-list --count HEAD --not --exclude=<branch> --branches --exclude=origin/<branch>
   --remotes`: the commits on no other branch, local or remote. (`--exclude` applies only to the
   next `--branches` or `--remotes`, so both are written. A bare count past `origin/<base>` would
   treat the lead's plan branch as the child's work when `claude -w` cuts the worktree from it.)
   Otherwise it never resets: the worktree may hold work.
2. **Before each finding, its pull request's state:** `gh pr list --head <branch> --state all`.
   A failure is reported and the child waits: never read as "none". An empty list is none; with
   several, an OPEN one wins, else the newest by `createdAt`.
   - OPEN: add the commit to the branch; it joins that pull request at the next ship.
   - MERGED and `HEAD` equals the pull request's head commit: the branch is fully merged. It
     fetches and runs `git switch -c followup-<name>-<n> origin/<base>` (`<n>` the first number
     from 2 that `git branch --list` does not show). No reset. The switch carries uncommitted
     changes, or refuses: then it reports and waits.
   - MERGED and `HEAD` is past that commit: it makes the new branch the same way and
     cherry-picks the commits past the pull request's head onto it, so a squash merge loses
     nothing. A conflict is aborted (`git cherry-pick --abort`), the old branch restored, the new
     one deleted, and the conflict reported. The marks come at the ship (step 6), with each
     commit's id on the shipping branch, so a cherry-pick's new ids need no second mark.
   - MERGED and `HEAD` neither equal nor past it: report and wait.
   - CLOSED without a merge: never reset. It keeps its branch, and the next ship opens a new
     pull request from it. It says so in its report.
   - none: go on.
3. Never edit a file a held plan holds. The trailer lists each held plan's slug and files, a
   snapshot taken at the start (`heldPlans`, stored file lists only). The lead names the files of
   a plan held later in its `send` text. A finding in those files goes in the report.
4. A small fix: fix, check, review the diff. Work that needs a kit plan goes back to the lead in
   the report: the child never runs plan-task or build. Other bigger work: plan mode, approved by
   the person in the child's pane.
5. One commit per finding, with its issue in the subject as `(#n)` and no closing keyword, so the
   ship step reads the issue back from `git log`. Beyond a small fix (`/cc-smart-dev-kit:review`
   defines it) the child then starts one second opinion on that commit from
   `cc-smart-dev-kit:senior-engineer`, and the `cc-smart-dev-kit:edge-case-hunter` on a risky
   change as that skill says. The brief allows those agents and no other, because the general
   instructions require the second opinion and a linked child's brief otherwise forbids every
   agent. The review runs on the commit because the review record counts the commit the folder is
   on when the reviewer starts; the child commits nothing while it runs, and its confirmed fixes
   go in one more commit. **It never pushes before `ship`:** its commits stay in its worktree.
   (A push before the pull request opens costs no CI only where CI runs on pull requests and the
   default branch alone; the child cannot know the project's triggers, so it never counts on
   that.)
6. **Ship only when a message from the lead says `ship`.** Then: the project's full check; then,
   before the push, `issue mark-fixed --issue <n> --base <base> --branch <shipping branch> --tip
   <id>` for every commit of its own that is not yet on `origin/<base>` and whose subject names an issue, with
   `<id>` the commit's current id on the shipping branch (a cherry-pick or a new branch gives new
   ids, and `issue fixed` finds an issue by its marker commit). `<base>` is the branch the pull
   request targets, not the child's own branch: the comment would read "merged into" the wrong
   branch. The comment posts before the merge, because the `Fixes` lines need the mark first, so
   it says "merged" a little early. Skipped when issues are off. Marking at the ship, not after
   each commit, means a commit that never ships (an aborted cherry-pick, a finding dropped before
   the ship) never leaves a mark that names a branch which does not carry it. (A commit whose pull
   request was closed was marked at the ship that opened it; the mark stays, and becomes true when
   the branch ships again.) Then one push, then open the pull request or push to the open one, as
   `workflow show` says (where it is off, ask the person in this terminal). The body's `Fixes`
   lines come from `issue fixed --base origin/<base> --head <branch>`, never by hand. When it
   pushes to an open pull request, it replaces the body's `Fixes` lines with what that command
   prints now (`gh pr view <branch> --json body --jq .body`, then `gh pr edit <branch> --body-file -`; a failed read edits nothing), so an issue
   marked at this ship is closed by the merge. A `ship` mid-finding waits until that finding is done. A `ship` with
   nothing to ship is answered "nothing to ship" in the report.
7. `herdr report` after each finding and after each ship.

The trailer also carries the issue numbers given with `--issue`. The label is `kit.followup=1`;
`herdr list` shows "follow-up" in a column now headed "task, plan or follow-up". No issue number is
stored in a label, since it would go stale.

**One home for "never ask, file or start".** `writeBrief` adds it to the linked text every linked
child gets, after "Start no sessions or agents of your own unless this brief says so": "A finding
outside your work goes in your report: never ask the person, file an issue or start a session for
it." `planTrailer` and `followupTrailer` carry no copy of it.

**The ship point.** The lead sends `herdr send <terminal> "ship"` at the session's one ship point
(`docs/design/workflow.md` § Fewer pull requests): the end of the turn that finishes the person's
request, or when the person says to ship now. A blocked child cannot take it: the lead tells the
person where it waits (`hc attach`), saves a task note "send ship to `<terminal>`" and sends it
the next time the child is idle, working or done. A child in the error state: the lead tells the
person to look at its pane. While the person is away, the lead sends it and records a decision.

**Sending to it.** `herdr send` reaches the follow-up child in the states `SEND_STATES` lists
(idle, working, done), one constant read by `send`, `report` and the gate. A blocked child, or
one with no status yet, refuses `send`: it waits for the person in its pane, and the issue stays
filed. In the error state the lead neither sends nor starts. After a new start the lead waits for
the child's first status before the first send.

**`wait --all`** leaves follow-up children out of its barrier, since one never settles. With only
follow-up children live it prints "No live kit children to wait for (a follow-up child never
settles)." (no live child at all keeps "No live kit children."). `wait` without `--all`, `list`
and `stop` see it as any linked child.

**Limits.**

- The held-plan list in the trailer is a snapshot; the lead repeats a new one in a `send`.
- The orphan gate sees only terminals `hc` still lists. `herdr stop` kills and removes the
  terminal, so after a stop the gate cannot see that child's unshipped work: ship first. The
  worktree and branch stay, and `worktrees --clean` may hold an old branch whose commits were
  cherry-picked elsewhere.
- A corner with `baseRef: head`: when the lead's own HEAD is detached, its commits are on no
  branch, so the child's own-commit count includes them and the guard does not reset.
- The child follows its trailer in prose; nothing enforces the steps.
- A review covers only its own branch (`review-cover.ts`). After a cherry-pick onto a new branch,
  the moved commits' reviews do not cover the new head, so the lead sees no review of the new head at
  that pull request's merge, and says so in the pull request. Nothing is lost.
- A merged or closed pull request (by the person or `allowMerge`) is noticed only at the child's
  next finding.
- No `--issue` and no `Fixes` line when issues are refused (a public repository without
  `allowPublic`, no GitHub, issues off).
- The flow is **not yet proved live** (§ Live evidence and work still owed).

## Remote machines

`cliPaths().machinesFile` is `~/.config/cc-smart-dev-kit/machines.json`, independent of
`CLAUDE_CONFIG_DIR`. Its shape is `{ "version": 1, "machines": { "worker": { "allow": true } } }`.
Missing file means no approvals. `allow` means free remote starts, an unknown/unallowed name
asks, and `production` always asks even when `allow` is also true. `forget` removes the entry.
Machine-rule changes use the managed atomic writer under the kit lock (no hook asks first
since 6.0.0). An unreadable or invalid file fails loudly.

Remote starts require `--cwd` on that machine. The command checks `claude --version` first,
then the remote kit's version, through the same login-shell wrapper as launch. Both programs
must be found by that user's login shell, and the kit must not be older than this command.
The parser takes the last semantic version in stdout, allowing shell rc files to print noise.
A missing program names the machine and gives its installation fix. Git, test, mkdir and
chmod stay plain argv calls. The command resolves git there and checks terminal/worktree/branch collisions.
It makes the remote brief directory private, sends the file on stdin through
`hc file write --on <machine> --json <path>`, requires an absolute returned path, and sets
mode 600 before launch. It does not use `hc put`, which would need a terminal already started.

The remote brief states where reports stay. Start and wait print the actual report folder
and the retrieval lines `hc exec --on <machine> find <folder> -type f` and
`hc file read --on <machine> <folder>/<child>/<file>`. The exec line is for the person's shell:
no hook stops Claude from running raw hc exec since 6.0.0. A different remote config override does
not alter the absolute brief path already handed to the child; report retrieval with such
an override still needs live verification.

## A blocked child is the person's

The person answers a child's questions, permission prompts, plan approval and login in the
child's own pane. The lead takes no part: `wait` does not report a blocked child, the skill
tells the lead never to ask or answer for it, so only the person answers. Until 4.10.0 the kit had a relay (`herdr answer`, with a
screen reader that matched the dialog and a hook question for every answer); the person
chose to answer in the pane instead, so 4.10.1 removed it, and its guards with it.
While away, the lead takes the recommended option and records a decision; a child waits in its
pane until the person comes back.

## Waiting without polling

`wait [--any | --all] [--timeout <seconds>] [--seen <addr>:<turn|?>:<state>,…]` follows
label-filtered hc events in a background Bash call. The initial and missed snapshots count
as status evidence. Settled states are error, done and terminal end (`end` in the cursor).
Blocked is not settled: the child waits for the person, and the wait goes on. An old cursor's
`blocked` entry (printed by 4.10.0) is accepted and ignored. A different state at the same turn is news; a backwards turn is stale and reported.
An unknown turn can be printed and carried as `?`. Addresses are percent-encoded.

Default/`--any` returns on news, retaining all news buffered in that chunk. `--all` is a
barrier over initial live children not already settled-and-reported; it waits for each to
give news or leave, or until timeout. An empty all-barrier says there is nothing to wait for;
any keeps listening for a new turn. With no live owned children either mode returns at once.
A follow-up child (`kit.followup`) is left out of the `--all` barrier: it never settles on its own (§ Follow-up children).
The default timeout is `WAIT_TIMEOUT_MS` in the command; timeout is not completion proof. At the
timeout the command reads each child that still lacks news and prints it by its real state: "still
working" (working or idle, with the state), "blocked, waiting for the person" (blocked, or no
status) and "gone since the wait began". A blocked child is never described as working.

**One wait per lead.** A wait follows every child of its lead, so a second one only repeats the
first and wakes the lead twice. The wait holds the kit's own lock (`withLock`, `waiter.ts`) in
`<stateDir>/herdr/waiters/<lead id, percent-encoded>/`, and writes `waiter.json` beside it (its
process, mode, timeout and start). A second `herdr wait` for the same lead finds the lock busy,
says a wait is already running with those details, and exits 0 without waiting. A lock whose
process is gone is stale and taken over, as the lock judges every holder; another lead's wait does
not count. The lock covers the event stream only: a wait with no live child returns at once
without it.

The final continuation keeps the supplied cursor entries for the addresses in the wait's
first snapshot, drops the rest, and then updates entries only from the news actually
printed, with the same mode and timeout. It never consumes an unreported later status read. Copy
that exact next command. A lost event stream is a failure with unknown child outcome,
not a successful completion. Remote news also prints the report retrieval hints.

## Coming back after a restart

A power cut, a reboot or a stopped Herdr core ends every program in every terminal. Herdr's core
(`hc`) can bring a terminal back **in place**, with the same address, name, labels and parent, when
the program told it how (a resume report) and the terminal is kept (`hc keep`, or `--keep` at the
start). The kit supplies the two missing parts: it tells the core how to resume each Claude
session, and it handles the states the core can leave behind. Its live proof so far:
`.claude/research/archive/2026-12-08-herdr-resume.md`.

**The report.** hc gives each terminal a random `OSC7577_TOKEN`. A program that writes an OSC 7577
report to the terminal tells the core the command that brings it back. The `herdr-resume` hook
(`src/hooks/herdr-resume.ts`; `docs/design/hooks.md` § The plugin's hooks) writes that report at
every session start, so a `/clear` or a resumed start reports the new id, when the session's
background work starts or ends (its subagents, and the background tasks of any other kind that a
`Stop` or `SubagentStop` lists), when the session's permission mode changes (seen at the first
prompt, then at each prompt and `Stop`), when its first turn finishes or a `/model` shows in it
(a lead's command drops the model it carried until then), and when the session's folder changes (`CwdChanged`: a lead that reported from a worktree and then removed it must not
leave hc a gone folder, for hc opens a shell there). The frame is
`ESC ] 7577 ; pid=<n>:time=<s>:argv=<base64,…>:cwd=<base64>:mac=<hex> ESC \`
(`osc7577Report` in `src/herdr/resume.ts`, the one home of the contract). The `mac` is a SHA-256 of
the body and the token, made in the hook's own process: the token never reaches a command line, a
log or a file. A hook has no controlling terminal, so the frame goes in one non-blocking `write()`
to Claude's own terminal device, found from `CLAUDE_PID` (`/proc/<pid>/fd/0` on Linux, `ps` on macOS).
Windows has no such device: there the hook attaches to Claude's console and writes the frame to it
(`writeToConsoleOf` in `src/machine/windows-process.ts`).

The hook acts only for its own Claude. The token, the terminal id and the core's socket
(`HC_TERMINAL_SOCKET`) must be set, a person must see the session (not `claude -p`), and
`CLAUDE_PID` must hold an interactive session record with a terminal (a
`CLAUDE_PID` with no record yet is one stderr line, which tells a live proof that the hook ran
before Claude Code wrote its record). Only a session start may change the session the terminal
holds: any other event acts only when its session id is the one Claude's own record names, so a
background agent that outlives a `/clear` cannot undo it. At a session start it also appends plain assignments to `CLAUDE_ENV_FILE` that empty the token and the
resume variables (`export OSC7577_TOKEN=''`; `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` is set to `0`,
its documented off, since an empty value is not documented), so a command Claude runs, such as a
nested `claude`, has no token in its environment and cannot report for the terminal. Each reader
takes the empty value as unset: the hook ends on an empty token, an empty `KIT_HERDR_CHILD` is no
launch facts, and Claude Code uses its default prompt for an empty `CLAUDE_CODE_RESUME_PROMPT`. The
lines are plain assignments, never `unset`, because Claude Code gives the PowerShell tool the file's
variables only when every line of the file is one (the hooks page, "Persisted variables in
PowerShell commands"). The `ps` the hook runs on macOS gets an environment without them too.

**What that stops, and what it does not.** It keeps the token out of the commands Claude runs. It is
not a wall: Claude's own process still holds the token, so a program of the same user that reads
its environment (`/proc/<claude pid>/environ` on Linux) can report for the terminal. A same-user
program is not what the line is for.

The hook writes the record below first, then the report, both under the record's lock: a record
that cannot be written sends no report. The record also says which command hc was last told
(`reported`: `plain`, `background` or `idle`, with `:<mode>` when the command passes a permission mode and
`+model` when it passes the model, such as `background:auto+model`, or empty). The hook writes it
empty, sends, and fills it in only when the send went out, so a send that failed is sent again at
the next event, not lost. A report goes out at a session start, for a new session, when the command
the record wants differs from `reported` (the work's flip, a change of mode, or the first turn
finishing), and when the folder changed. The report's time is read inside the
lock, just before the send, so a long wait for the lock never makes hc drop it as stale.

A prompt (`UserPromptSubmit`) and a `Stop` come at every turn, so the hook stays cheap there: it
reads the record, and only a change (the work, the mode, the folder, a failed earlier send) looks
up the terminal, takes the lock, writes and reports. One that changes nothing ends after the read:
no terminal lookup (a `ps` on macOS), no lock, no write. A prompt adds no context and never blocks.
It starts a turn, which is not background work, so it leaves the agents and tasks as they were.

**A cut turn goes on once (Windows).** There the sign-in task starts the core, so a turn that
freezes or kills the PC would be continued at every sign-in. The record therefore also holds
whether a turn runs, and a prompt and a `Stop` write it (no report goes out for that alone). A
resumed start (`SessionStart` with source `resume`) that finds a turn or background work still in
the record is marked `continued`: the command reported for it has no continue variables and no
background note (`reported` says `idle`), so if this turn never finishes either, the next restart
brings the session back idle. A `Stop` of the session itself clears the mark and the normal command
goes back. So does a new prompt the person typed, since that turn has not been continued yet: one
that holds neither of the kit's two resume notes and did not come from a program (a background task's
event, another session's message: `src/hooks/prompt-source.ts`). A missing or empty prompt keeps the mark, since an idle
session costs less than a turn continued at every sign-in. Whether Claude Code sends
`UserPromptSubmit`, with the note, for a turn it continues by itself was never proved live. A turn
stopped with Esc or ended by an API error has no `Stop`, so the restart right after it is marked
too. A plain session holds the same mark in its open-session record: the sign-in run sets it, and
this hook keeps it, and clears it by the same two events. The hook cannot see that another `Stop`
hook blocked a `Stop`: the record says no turn runs while the turn goes on, so the sign-in run reads
the conversation too. On Linux and macOS the kit starts no core, and the command is as it always
was.

**A crowded start.** After a restart Herdr starts every kept session at once, and hc forgets each
report once it has run it, so each start must report again. In that crowd a hook can take many times
its usual second. Until 7.6.2 it had 5 seconds: of 13 children that came back together, five hooks
were cut off, and at the next power cut those five came back as plain shells. So a session start has
30 seconds, and the report goes out before the plain sessions' records are looked at, since all
sessions share the one lock on those. When a start is cut off all the same, the next event repairs
it: a record of this conversation that names another process means that the start never got to it, so
the hook drops the agents and tasks of the old process and reports. An idle session has no next event
until somebody types in it.

**What it reports.** `claude --resume <session id>` through `env`, with bare names only (`env`,
`claude`), so a plugin update never breaks a saved command. A kit child also carries the launch
facts that `--resume` does not restore: the command adds `--model <model> --effort <effort>`, and a
`KIT_HERDR_CHILD` variable (JSON: those two values, its brief folder, its launch permission mode, the
terminal's name, the kit labels the child was started with, such as its lead, plan and task, and,
when the start knows it, the worktree). It passes the read rule for the brief folder too, as every
start does (§ Starts, briefs and reports), so a child that reads its brief again after a compaction is not
asked.

**The permission mode.** A terminal `claude --resume <id>` restores the mode the session was in,
with exceptions (https://code.claude.com/docs/en/sessions, "Permission mode on resume"): a session
that ended in `bypassPermissions` comes back in the mode a new session would start in; one that
ended in `auto` comes back in `auto` only while the account still meets auto mode's requirements;
and one that ended in Manual comes back in Manual only when a new session would start in `auto`
from the built-in default, else in the `defaultMode` of a settings file, which may be looser. The
live test saw sessions come back in Manual and stop at a permission prompt; Claude Code's
transcript records `permissionMode` `default` whatever the screen shows, so it is no source of the
mode. The kit passes `--permission-mode` anyway: the page says the flag overrides the restored
mode, so the command no longer depends on the account or on the person's settings. The record keeps
the mode the session was last seen in, and the command passes it back as `--permission-mode
<mode>`, so a lead or a child that ran in `auto` comes back in `auto` and does not stop on a
permission prompt. The mode comes from the hook input's `permission_mode` on the session's own
events that carry one: `UserPromptSubmit` and `Stop` (proved live, on Claude Code 2.1.340). A
`SessionStart` names none, so the first prompt is where a new session's mode first shows: the hook
records it and reports it before the first turn runs, and a turn cut before its first `Stop` comes
back in the right mode. An event that names an agent (`agent_id`: a subagent's start or stop, or a
teammate's own event) is not read, since an agent may run in another mode than the session. For a
kit child the mode is its launch mode (`KIT_HERDR_CHILD`) until a hook sees a live value; across a
restart of the same conversation, a `/clear` in the same terminal and a compaction, it is the
record's. The command passes it when it is `acceptEdits`, `auto`, `manual`, `dontAsk` or `plan`.
The hook names Manual `default`, and the command passes it as `manual`, so a session the person put
in Manual comes back in Manual even when the settings' `defaultMode` is looser. It never passes
**`bypassPermissions`**: a resume must not grant that again without the person's yes, so a session
that ran in it comes back in the mode a new session would start in. No flag is passed for a value
this build does not know. A mode the person changes in the middle of a turn is seen at the next
prompt or `Stop`, so a cut before it brings the session back in the mode of the turn before.

**The model.** A resume restores the model the session ran on only after a turn has finished (proved
live, 2026-12-09, Claude Code 2.1.340). A lead started with `claude --model haiku` and cut in its
first turn came back on the default model and effort, with the transcript showing the model change;
a lead cut after one finished turn, idle or mid-turn, came back on its model every time. A kit child
is not affected: its launch facts carry `--model` and `--effort`. So a lead's record keeps what
`SessionStart` reports (its `model` input, e.g. `claude-haiku-5-5`) and whether a turn has finished,
and the command carries `--model <id>` until the session's first `Stop`. After it the command leaves
`--model` out, so Claude Code's own restore wins and follows a `/model` switch. A blocked first `Stop`
counts too: Claude Code saves the model at a `Stop` even when a `Stop` hook blocks it (proved live,
2026-12-09, 2.1.340: a first `Stop` blocked by a hook, cut during the continuation, came back on its
start model with no `--model`). The id comes from a hook's input and reaches an argv, so it must
be a plain token: at most 128 characters, starting with a letter or a digit, then letters, digits,
`.`, `-`, `_`, `[` or `]`. Anything else is dropped, a leading dash (`-p`, `--`) included, which
`claude` could read as a flag. A start of a new process takes the model it reports; a compaction
keeps the record's, since it is the same session; a resume keeps the record's when it is the same
conversation. A `/clear` takes what its `SessionStart` reports, which is no model (proved live,
2026-12-09, 2.1.340), so a cleared session's command names none. Claude Code saves a `/model` choice
as the default for new sessions ("Set model to … and saved as your default for new sessions"), so
after any `/model` a resume without `--model` comes back on the switched model, and a startup model
passed after it would be the wrong one; with no `/model`, Claude Code's own default is the model the
session would have had anyway. A resumed conversation the record does not hold counts as having
finished a turn, because the hook cannot tell: no model is passed. The first `Stop` of the session
itself sets "finished" (a `Stop` that names an agent does not), and a `/clear`'s new session starts
unfinished. A `/model` before that first `Stop` is found at the next prompt: while a lead's turn is
unfinished and its record holds a model, a `UserPromptSubmit` reads the end of the session's
transcript (`transcript_path`, at most 4 MB; a file that cannot be read keeps the model) for a
`/model` command entry (a `user` line whose text starts with `<command-name>/model</command-name>`;
Claude Code writes it with the `<local-command-stdout>Set model to …` line, proved live, 2026-12-09,
2.1.340), and when it finds one the record drops the model and the command is reported again
without it. Every other prompt and event answers without a read. A change in the command is a change
of `reported`, so it sends again, heals after a failed send, and a `Stop` that changes nothing ends
after the read like any other.

**A known limit: effort.** `SessionStart` does not carry the effort, so a lead cut in its first turn
still comes back at its model's default effort. The hook reads no process arguments to find it.
Once a turn has finished, Claude Code restores the effort with the model.

The report's folder is the first of these that exists: the
child's worktree root, the session record's folder (for the session that reports), the event's
`new_cwd`, its `cwd`. A folder that is gone is never reported, since hc opens a shell there; when
none exists the hook sends nothing and prints one stderr line.

**Which sessions continue.** Every session Herdr brings back is the same conversation. Only one
that was **working** continues by itself, the lead too:

- **Cut off mid-turn:** the command sets `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` and
  `CLAUDE_CODE_RESUME_PROMPT`, Claude Code's own variables, and the session sends that note as its
  next turn: continue, check what the restart stopped, start again what is still needed. Cut-off
  tool calls are dropped (calls that wait on a person always are), so Claude may issue them again.
  A turn that had finished does not continue (proved live). A turn the person stopped with Esc: the
  docs say nothing and it was not run (owed live below).
- **Idle:** it comes back idle, with no prompt and nothing re-run.
- **Idle while its background work ran** (a lead during a build, or one that waits on a background
  shell): a finished turn does not continue, and Claude Code starts no turn from its note about lost
  background work. So while the session **works**, the command has no resume variables and carries
  a different note as its prompt: check what the work finished (git, the tasks) and start again what
  is needed, or say so in one line and wait. The session always takes that one turn. It works while
  the hook counts a running subagent (their ids, from SubagentStart and SubagentStop) **or** a
  running background task: `Stop` and `SubagentStop` carry `background_tasks`, a list of `{id, type,
  status, description, command}`, and every task whose `status` is `running` counts, whatever its
  type (a shell, a workflow, a teammate, a subagent). A stopping subagent lists itself, so its own
  entry is not counted. When a task ends, Claude Code runs a turn and its `Stop` lists the rest, so
  the plain command goes back. The tasks are the session's own count: a `SessionStart` of a new
  process (a start, a resume, a `/clear`'s new session) finds none, since they died with it. A
  SubagentStop that never came leaves a stale id: the price is one harmless check turn, and the
  next start of a new process empties the list. A **compaction** does not: it keeps the same process
  and session, and Claude Code keeps background work running through it, so the hook keeps the agents
  and the task count and reports the background command again.
- **How old:** by default there is no age bound (some turns, such as one that ended on an API
  error, resume only within six hours). A person who wants one sets
  `CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` in their login environment, which hc's recovery
  uses.

**Kept terminals.** `herdr start` adds `--keep` to every child whose core can resume: locally, a core
at 0.1.23 or newer, judged by the core's own version (`hc server status --json`, never the `hc`
command line's); with `--on`, that machine's own core status and `uname -s`, read in
the same login shell as its `claude` and kit checks. Each answer is the last line that reads, so a
banner the login shell prints before it does no harm. An hc or a uname it cannot run, or an answer
that cannot be read (noise, no answer), starts the child without `--keep`, with a `warn` line and
its fix (never silently). An answer that is read but is not Linux or Darwin (FreeBSD, say) also
starts it without `--keep`, with its own `warn` line: the machine runs that system, where Herdr does
not bring a child back after a restart. The child's command becomes `env KIT_HERDR_CHILD=<json> claude …`, with the same flags as before;
`loginShellArgv` still `exec`s at every step, so `claude` stays the terminal's first process.
Independent sessions were kept already. hc 0.1.20 stays the minimum for every verb. Resume needs
0.1.23 on the core that runs the session, and `doctor` says `hc update` below it.

**The resume record.** `<stateDir>/herdr/resume/<core key>-<address>.json`, private (mode 600,
written atomically), one for each terminal: the session id, the folder, the time, Claude's pid, the
core's socket, the launch facts, the running subagents' ids, how many background tasks run, the
permission mode last seen, the model `SessionStart` reported, whether a turn has finished and which
command hc was last told (`reported`).
The core key is a short hash of the socket, so two cores on one machine never mix. The hook makes no
hc call, so it cannot know the terminal's name or the labels herdr fills in: a child's launch facts
carry its terminal's name and its kit labels, so the hook's first write already names the terminal
and its lead, plan and task, and `herdr start`, `herdr list`, `herdr resume` and `herdr adopt` copy
the name and any later label from hc into the record (what herdr wrote wins over the facts). The record keeps only the labels the kit writes (the `kit.*` ones, and the space and
tab labels of an independent session): hc's own labels change all the time, and a record that held
them would be rewritten at every `list`. When the hook writes a new session at an address that has a
record, it keeps the old name and labels (over the launch facts' own) only for the same terminal:
the same session, or the same Claude process (a `/clear`). hc counts addresses up and does not reuse one within a state, but a core whose
state was wiped starts again at 1, and then the old name and labels belong to another child.
`herdr resume` and `sessions` need the record because hc drops a finished terminal from its list
after 24 hours. `herdr list` prunes the records of this core's terminals that the core no longer
lists and that are older than seven days. `herdr stop` removes the terminal's record (waiting for
the record's lock), so a stop stays final. Without `HC_TERMINAL_SOCKET` (a session outside Herdr) no record is read or written.

**The record's lock.** Every change goes through `updateResumeRecord`: a lock folder beside the
file (`<core key>-<address>.lock`), held across the read, the change, the write and, in the hook,
the report's send. Removing a record (`herdr stop`, a relaunch) takes the lock too, and keeps the empty lock folder: a
run that waits for the lock creates its lock file in it. `herdr list`'s prune takes the empty lock
folders afterwards: those of the records it removes, and those of this core's terminals that have no
record and that the core does not list (what a stop or a relaunch left). A folder with a lock held
in it is not empty and stays. A run that is already waiting when a sweep removes the folder (two
`herdr list` runs, or a hook of a terminal that has since ended) makes the folder again and goes on
waiting, within its own wait: `withLock` does this for every lock, so the folder is never a reason
to fail. Claude Code runs the matching hooks of one
event in parallel, and a lead starts its builders together, so without it one start would overwrite
another's agent id and the last report would not match the last record. The hook waits at most 2
seconds for another run's hold (cut to what is left of its own timeout: 30 seconds at a session
start, 5 at any other event, `herdrResumeTimeoutMs`). If it cannot have
the lock in that time, it prints one line to stderr and sends no report: never a wrong one.
`herdr` waits up to 5 seconds. A `herdr stop` or a relaunch that cannot have the lock in that time
warns and goes on, since the terminal is already stopped or relaunched: the record stays (a stopped
child's record could bring it back with `herdr resume` until the seven-day prune takes it, and a
relaunch's old record stays the same way). The prune stops at the first busy lock instead of waiting
for each one; the next `herdr list` takes the rest. A lock whose holder process is gone is taken over; where the holder
cannot be judged by its process, a lock older than 30 seconds counts as gone. On macOS the lock
reads a holder's start time with `ps`, which gets only `PATH` and `LC_ALL=C`: never the terminal's
token.

**Pane states.** `herdr` reads one state for every child terminal (`paneLife` in `pane-life.ts`), and
every verb says the same about it:

| State | hc shows | What the kit says |
|---|---|---|
| `claude` | Live, and Claude, or on its way to it: a pane Herdr does not keep, or a kept one whose command line is still a launch step (`env`, hc's `__resume`, a shell given a command string such as `-c` or `-lic`, or PowerShell's `-Command` line with `__resume` and no `-NoExit`: the login-shell start, `herdr resume`'s launch and hc's own recovery) | Normal. |
| `coming back` | Live, kept, and **no process** yet, or a process whose foreground hc has not read yet and whose command line is not a launch step: the core is relaunching it | "Herdr is bringing it back; wait", then `herdr list`. Never `herdr stop`. |
| `shell` | Live, kept, and a process whose foreground hc has read as a plain shell (`zsh -l`, `zsh -li`): the core brought the pane back without Claude | `herdr resume <terminal>` (for a terminal of another machine, its own Herdr brings it back: `hc attach <terminal>`). Never `herdr stop`. |
| `gone` | Finished, or not listed | `herdr resume` when a record exists, else `herdr start`. |

The foreground command line decides, not a time window: hc reads a terminal's foreground twice a
second, and clears it when the terminal is lost. Until hc has read it again, only the terminal's own
command line is left, and after a recovery that is the core's plain shell whatever runs in it. So a
kept pane with a process and no foreground read yet reads `coming back` (or `claude`, when its
command line is a launch step), and the next read, within about half a second, makes it `claude` or
`shell`. hc reads the foreground of every live terminal on Linux and macOS (read from its source, not
run); a pane whose process hc cannot read would stay `coming back`, and a `wait` on it would run to
its timeout. The limit: a program the login shell's rc file runs as a separate foreground job (a
prompt or version-manager hook) reads `shell` for as long as it runs, and the terminal's own command
line cannot tell, because hc sets it to the core's shell on every recovery. PowerShell does not
clear Claude's status when Claude is killed (hc's manual), so that status is not counted while
PowerShell, as the terminal's own process, is in front: `send` and `report` never type into its
prompt.

**hc's recovery line on Windows** is `powershell.exe [-NoExit] -Command "<prompt hook>; & '<hc.exe>'
__resume '<file>'"` (herdr-core 0.1.23, `platform/windows_resume.rs`), and PowerShell is in front
until its child has started. Without `-NoExit` (the first recovery of a program that was the
terminal's own) that shell ends with its program, so it is a launch step. With `-NoExit` the line
is the same before Claude starts and after Claude ends, so the pane reads `shell`. Whoever would act
on that looks again after a few seconds (`maybeRecovering`, `RECOVERY_LOOK_MS`): `herdr resume`
before it clears the pane, and the sign-in run before it names the terminal. `wait` and
`start --plan` do not look again.

The verbs that only
print the word accept this (the word is gone at the next look). `wait` acts on the word, so it asks
for more, as hc does for its own "at a shell prompt": the foreground must be the terminal's own
process (`leftShell`: the foreground's pid is the terminal's pid). An rc job has another pid, and
the shell Herdr leaves after a resume command that ended is the root.
A kept pane still in its launch step, or coming back, holds its Claude session like one that runs
Claude: a lead that hc is recovering keeps its children (`herdr adopt` leaves them to it), and
`sessions` does not offer its session. `list` shows the state in its state column and counts "coming back"
and "without Claude" beside the live sessions. `send` to a child that is coming back or in a shell
is refused with that fix. `wait` prints each shell child as `<terminal>: came back without Claude;`
and its fix, since a shell never settles, puts it aside and **keeps waiting on the others**. It
returns at once only when nothing is left to wait for ("Nothing left to wait for: the children
above came back without Claude"). A child that is coming back is waited for. `wait` reads a kept
child's terminal again on hc's `lost` and `restarted` events, and on its `foreground` events for a
child that is still coming back (hc sends one at each change of what runs in the terminal; the wait
reads only a child coming back, so Claude's own changes cost no call): one that is lost and comes
back running Claude stays in the barrier, and one that comes back as a shell during the wait is
named like a shell at the start, as soon as hc reads the shell as its foreground, and leaves the
barrier. A child whose foreground is an rc job, not the root shell, stays in the barrier and is
read again at its next foreground change, also after a `missed` snapshot. A resumed Claude that
exits to hc's shell is news at the next `status` event, which the wait reads again and judges the
same way; so is a child that is found at a root shell when the wait starts. `hc
schema` does not list `foreground` among its event names; hc's source sends it to `hc events
--label` (read, not run live). A child that is not kept, or cannot be read, is
finished when it is lost. A wait that times out names a child that is coming back, or a shell, in
the pane state's own words, never as blocked and waiting for the person. `start --plan`
refuses while a pane is coming back, and replaces a shell. The follow-up child's gate refuses a
second start while the first is coming back or a shell, with the same fix. `doctor` counts the
three states apart.

**`herdr resume <terminal>`** brings a child back as its conversation, in a new terminal (a new
address, with the same name and labels), when the core left a shell or no longer lists it. The
terminal is an address or a name: the address is resolved through hc first, and the record is read
under it. A terminal hc no longer lists is found by its name among this core's records (the
newest). It works on this machine's core only, and runs in the lead's own session (it needs the
caller's identity in a Herdr terminal, and refuses another lead's child). Every refusal comes before
anything is touched, each with its fix:

- the terminal is on another machine (that machine's hc brings its own terminals back; `hc attach`
  shows it);
- the core no longer lists it and there is no record, or the record does not say whose child it was
  (or, for a child that is not a plan's, what its terminal was called);
- it is not this lead's child;
- it is running ("nothing to resume"), or coming back ("wait"). A pane on hc's `-NoExit` recovery
  line is looked at a second time first (above);
- it has no record ("it started before this version, or never reached Claude"): the fix is
  `herdr start`, or `herdr start --plan <slug>` for a plan child;
- its recorded folder is gone (the refusal names it);
- its session already runs in another terminal (`cc-smart-dev-kit sessions` finds it).

A resume the lead asks for, and `start --plan`, go on with the child's cut turn even when its record
is marked `continued`: somebody is watching, so it is no restart loop. The new terminal's record
starts without the mark.

A plan child takes the `start --plan` path below, so its claim and its labelled-terminal check
apply. Any other child: the kit kills and removes a shell (a finished terminal is only removed),
then runs `hc run --bg --keep --outlive-parent` with the same name, the record's folder and only the
labels a record keeps (the `kit.*` ones, and the space and tab labels), never hc's own (`herdr.seen`,
`where`), and the record's resume command through the login shell, with the permission mode the
record last saw (`--permission-mode`, and never `bypassPermissions`). A lead's
record whose first turn never finished adds `--model <id>`, as hc's recovery does, but only once:
the new terminal has no record, so its first event marks it finished (§ Limits). The launch
facts in that command carry the new terminal's name and the kit labels it has now (the listed ones,
else the record's) and that mode, so its first record names its lead as of this call, not the lead it
was first started under, and starts from the mode it ended in. The launch
check is the one `herdr start` uses (one helper), without the start-only worktree advice. The kit
then rebinds the task's `agent` to the new address and prints `resumed <old> as <new>`. The old
record is removed only if the launch check sees the new child run Claude within its 20 seconds. A
child that has not reported by then leaves it, with a `warn` line, so a relaunch that then fails
still has the conversation, and nothing removes it later except `herdr list`'s seven-day prune (the
old terminal is gone from hc's list). That does no harm: `herdr resume` refuses a second copy while
the new child runs the session, and a name lookup takes the newest record. A failed launch keeps the
record, and the retry works without the old terminal.

**`herdr start --plan <slug>`** on a plan whose child is gone, or came back as a shell, continues the
conversation of the plan's last agent terminal when that terminal has a record whose labels name
this plan (a reused address would hold another conversation) and its session is not running. The
record carries the label once `herdr start` or `herdr list` has copied it from hc. The start is
still a new start, with this call's facts: the child gets this call's model, effort and mode (in its
resume command and its `KIT_HERDR_CHILD`) and the read rule for its brief folder, and the lead's brief goes in as a fresh start's does,
after one line that says the conversation was resumed after its pane ended and that the brief below
is the lead's current one. A child that died idle would otherwise come back with nothing to do.
`herdr resume` of a plan child takes the same path but keeps the recorded launch (with the new
terminal's name and the current kit labels, and the recorded mode, as above) and
sends no new brief. The old record goes by
the same rule: only if the launch check sees the new child run Claude. The start refuses a record whose folder is gone or whose session runs elsewhere, with the
fix. With no record, or one that names another plan, it starts fresh as before (the resume brief of
§ Handing out plans) and says why in a `warn` line.

**`cc-smart-dev-kit sessions --open`** leaves a session to Herdr when the core its record names
lists the terminal as coming back or running that session ("Herdr brings it back"), and when that
core cannot be asked ("Herdr brings it back when its core starts"). It asks each core once, through
the socket the record names, and runs no `hc` when the socket file is gone: that would start a
stopped core. (A Windows core has a named pipe and no file, so there it asks `hc server status`,
which starts nothing.) A session with no record (a machine with no Herdr) is offered as before. The rules:

- A terminal that runs Claude counts only for the session the record names: Claude Code's own record
  of its process (`<config>/sessions/<pid>.json`, by the pid hc gives) must not name another
  session. No such record, an unreadable one, or no pid yet (a launch on its way) still holds it.
- A shell, a finished terminal and one the core does not list hold nothing. A terminal Herdr does
  not keep holds a session only while Claude runs in it: a shell prompt there, or a Claude that
  exited, holds nothing, since Herdr brings back only a kept terminal. A kept terminal on its way
  back (no process yet, no foreground read yet, or still in its launch step) holds it
  (`holdsClaudeSession`).
- A core that cannot be asked holds a session for as long as the session is in the list (used in the
  last `PIN_HOURS`, 48 hours, by its transcript's last write): a core that has not brought it back
  by then is no promise. The record's age is no measure, since a lead's record is written only when
  its session starts or its agents change.
- `hc` missing here while the core's socket file is there counts as a core that cannot be asked, with
  the same words: a core may run and bring the session back, and a plain window beside it would be
  two copies of one conversation.
- A held session still counts in the close groups: a plain session closed at the same moment as a
  held one is still offered.
- A linked child (a lead's child) is never reopened as a plain window, since that would lose its
  link to its lead. It is known by the lead label, from hc's labels for its terminal or the
  record's, and is not independent; the launch facts alone do not count, since an independent
  session has them too. When Herdr does not hold it, its line prints `herdr resume <terminal>` in
  place of the `claude --resume` line, once, for the list and for `--open`, and says to run it in
  its lead's own session: anywhere else it is refused.
- A session Herdr holds prints no resume command at all (neither `claude --resume` nor `herdr
  resume`): a copy run while its core is down is the second one the hold prevents.
- The records of another core's key are never pruned, on purpose: pruning reads only its own core's
  records, and asking another core would start it. What stays is one small private file for each
  terminal address, in that core key's folder of the state folder. It is harmless: `sessions` reads
  a record only for a session used in the last 48 hours and asks a core only when its socket file is
  there.

**Who starts the core after a restart.** Herdr's core starts when something asks for it: the app, or an
`hc` command. On Windows the sign-in task starts it (`docs/design/sessions.md` § Everything back at
sign-in (Windows)). On Linux and macOS the kit starts nothing.

**Who a session is on Windows.** A command finds its Claude session and its Herdr terminal by walking
up its parent processes (`processAncestors` in `src/jobs/ancestry.ts`). Git Bash can cut that chain: a
script started from Claude's Bash tool, the kit's own launcher among them, has a parent that has
already ended. The walk then joins the process `CLAUDE_PID` names, with its ancestors, only when that
process runs, its session record proves its start time, and it is older than the highest process the
chain still reaches. A whole chain ends at the desktop, older than any session, so a value inherited
in another terminal is refused, and so is anything that cannot be read.

**Limits.**

- **Windows** has no `sh` and no `env` to start `claude` through, so hc's command there is `claude`
  itself, and the variables a child or a resume needs travel in one `--settings` JSON (`env`, and the
  brief folder's read permission). `launchArgv` in `src/herdr/launch-argv.ts` picks the form for a
  start, a resume and a relaunch. The JSON writes `%`, `!`, `&`, `;`, `<`, `>`, `^`, `|` and every
  character outside plain ASCII as `\uXXXX`, so no shell on the way can read one. hc resumes there
  only through PowerShell, with a core that does not run as administrator; `doctor` names each. A
  remote Windows machine (`--on`) is still refused.
- **A core started by hand inside a Claude session** gives that session's `CLAUDE*` variables to every
  terminal it opens. On Windows a plain shell in one of them then counts as that session while it
  lives (§ Who a session is on Windows).
- **A lead started with `cc-smart-dev-kit launch --profile` or `--gateway`** comes back as a plain
  `claude --resume`: the person's settings decide its model path. A lead's command has no
  `--effort`, and no `--model` once a turn has finished (Claude Code then restores it). A lead cut
  in its first turn comes back on its model (the command carries it) but at that model's default
  effort: `SessionStart` does not carry the effort, and the hook reads no process arguments.
- **The model of a lead cut in its first turn** is the one its `SessionStart` reported, with two
  misses. A lead started with `--model X`, never switched, then `/clear`ed and cut in the first turn
  of the new session comes back on Claude Code's default model, since a `/clear` reports no model.
  And `herdr resume` of a lead whose first turn never finished passes `--model` once: the new
  terminal has no record, so its first event marks it finished, and a second cut in that same turn
  comes back on the default. A `/model` after the first prompt of a still-unfinished turn is seen at
  the next prompt only.
- **tmux, or an editor started from a Herdr pane,** runs a Claude whose terminal is not the pane's:
  hc ignores its report, and the kit's record may point at it.
- **A child started before this version** has no `--keep` and no record: it is `gone`, and
  `herdr resume` refuses with the fresh-start fix. After a `/clear` under the hook it may get a
  record of the lead's form (no launch facts, so no `--model` or `--effort`).
- **hc's own limits:** a kept program killed by a signal other than TERM or HUP (an out-of-memory
  kill) loses its record and comes back as a shell, as does one lost within ten seconds of a resume
  or one whose folder is gone. A report outside hc's 60-second clock window is ignored; the next
  session start reports again. A pane made before hc 0.1.23, or on a core that runs as root, has no
  token, so the hook does nothing. hc exposes no fact for the token, so `doctor` judges it from the
  hook's own record (the doctor paragraph after the edge table); kept and a core new enough come from hc.
- **The age bound** above is hc's recovery environment, not a kit setting.

## Command boundaries

The command holds ownership, identity, names, task locality, remote version, brief privacy,
report safety and send guards. It requires `--asked` for Fable, Opus/max, and non-free remote
starts. Since 6.0.0 no hook records or checks that approval (the launch judge that did is gone):
the flag is the command's own refusal, and the skills tell Claude to ask the person first when
they are available. A script calling the command directly meets the command's identity,
ownership, name, task-locality, version, privacy and send checks, its explicit
model/effort/mode requirements, its bypassPermissions ban and its `--asked` flag requirements.
These are policy checks, not a sandbox; keep that limit explicit.

## Edge cases

| Trigger | Result |
|---|---|
| Lead dies or becomes a shell | Child stays; new lead adopts it by labels and sees saved report paths. |
| Old lead is a blocked Claude | Adopt skips its children. |
| Claude restarts in the old terminal | It is still the lead by terminal identity. |
| Child exits during launch, including a trust error | Show screen and folder state, remove terminal, exit 1; no task binding. |
| First Claude status takes more than 20 seconds | Show screen, warn with attach command, exit 0 and bind the task. |
| Login shell is unset or not in the supported shell family | Use sh login fallback; user arguments stay positional. |
| Trust screen, booting child or unknown status | No text send; person uses the pane. |
| Child blocked on a question or permission | The person answers in its pane; `wait` keeps waiting, and a timeout names it "blocked, waiting for the person". |
| A second `herdr wait` for one lead | It names the live wait and exits 0; a dead wait's lock is taken over. |
| `--base` names no commit, or is given with `--followup` | The first refuses the start before any reservation; the second is a usage error. |
| `--brief-file` is missing, empty or beside words | The first two refuse with exit 1; the last is a usage error. |
| Lead has become a shell or is blocked | Report falls back to a unique file. |
| Old terminal name still has worktree/branch | Refuse reuse rather than resume old work. A plan's own child is the one exception (§ Handing out plans). |
| A child finds a follow-up | It lists it in `herdr report`; a child cannot start `--followup` (`kit.lead`), so the lead decides. |
| A finding sits in a held plan's files | A task in that plan, no question; never for the follow-up child. A finished held plan: late fix on its pull request, or filed for after its merge. |
| The follow-up child's pull request merges | At its next finding it fetches and switches to a new branch from `origin/<base>` (a cherry-pick when it holds unmerged commits). No reset. The lead still sends to the same child. |
| The follow-up child's pull request is closed unmerged | It never resets: it keeps its branch and the next ship opens a new pull request from it. |
| A follow-up child ended with unmerged commits | The next `start --followup` is refused and names its worktree and branch, if `hc` still lists the terminal; after `herdr stop` it cannot be seen. |
| A follow-up child is live under a lead that ended | The start is refused; `herdr adopt` takes the child over. |
| `ship` arrives at a blocked child | The lead tells the person, notes "send ship to <terminal>" and sends it when the child is free. |
| Two plan hand-outs share a file | Both start (6.7.0). The second `start --plan` prints one `warn` line naming the other plan and the shared files, and both plans get an `Overlap:` note; the plan that merges second catches up (`plugin/skills/build/SKILL.md` § 6). |
| A plan child's pane closes | `child-gone`: `start --plan <slug>` resumes it in its recorded worktree, as its own conversation when a resume record that names the plan exists (with this call's brief, model, effort and mode), else as a new one with the resume brief and a `warn` line. |
| Power cut, reboot or core stop | Each kept terminal comes back at the core's next start, in place, as `claude --resume <id>`. Linux's clean shutdown stops the core first, so terminals park and come back at the next start (owed live). |
| A session was working when the machine went down | It continues by itself, lead and child alike (Claude Code's own mid-turn resume with the kit's note); on Windows once for each cut turn (above). |
| A session was idle | It comes back idle: no prompt, nothing re-run. |
| A lead was idle while its background builders ran | One turn on the kit's note: check what the background work finished and start again what is needed. |
| A lead was idle while a background shell (or another task that is not a subagent) ran | The same one turn: the hook counts every task a `Stop` or `SubagentStop` lists as `running`, not only subagents. When the task ends, its `Stop` lists none, and the plain command goes back. |
| A lead or child ran in `auto` (or `acceptEdits`, `dontAsk`, `plan`, Manual) | It comes back in that mode: the command passes `--permission-mode <mode>`, so it does not stop on a permission prompt. A change of mode is a new report, seen at the next prompt or `Stop`; a new session's first prompt gives its first mode. |
| A lead was cut in its first turn | The command carries `--model <id>` (what `SessionStart` reported) until the session's first `Stop`, since Claude Code restores the model only after a finished turn: it comes back on its model, at the model's default effort (a known limit). After the first `Stop` the command leaves `--model` out, as it does after a `/model` seen in the turn and in a `/clear`ed session (a `/clear` reports no model). |
| A session ran in `bypassPermissions` | It comes back in the mode a new session would start in: a resume never grants that mode again without the person's yes. |
| A kit child starts or resumes | It gets a read rule for its brief folder, never `--add-dir`: Claude Code would stop at its "trust this added folder" prompt. |
| The person's settings refuse every read outside the working folders (`permissions.blockReadsOutsideWorkingDirectories`), or managed settings allow only managed rules (`allowManagedPermissionRulesOnly`) | The rule cannot open the brief folder: the read is refused, or a Manual child asks. The person adds `<stateDir>/herdr/briefs` to their own `permissions.additionalDirectories`, or has the rule allowed there; for a child on another machine, in the user settings of that machine. |
| A sandboxed child's `herdr report` falls back to a file | The sandbox lets a command write in `--add-dir` folders, and a read rule gives no write: the fallback file in the brief folder is refused, or asks. The person adds `<stateDir>/herdr/briefs` to `sandbox.filesystem.allowWrite`. From the docs, not run. |
| The person had stopped the turn (Esc) | Not known: the docs do not say whether Claude Code continues it, and it was not run (owed live). |
| A session came back idle (its turn was continued once already), and the person types a new prompt | The mark goes: if a restart cuts this new turn, it is continued once. |
| A child ran `/clear` | The hook reported the new id at that session start: the post-clear conversation comes back. A background agent of the old session that starts or ends later changes nothing: only a session start moves the session. |
| A `claude -p` or script in a Bash tool | It has no token (`CLAUDE_ENV_FILE` empties it) and `-p` is unattended: no report, no record. A same-user program that reads Claude's own `/proc/<pid>/environ` still finds the token. |
| A compaction, manual or automatic | Same process and session: the running agents and tasks stay in the record, and the hook reports the background command again. |
| Several subagents start at once | One lock for each record: every id is kept, and the last report matches the last record. A lock not had within 2 s is one stderr line and no report. |
| A report cannot be sent (the terminal write fails, or hc would refuse the frame) | The record's `reported` stays empty, so the next event (a subagent's start or stop, a turn's `Stop`, a folder change, a session start) sends again. |
| A lead removes the worktree it reported from, or changes folder | `CwdChanged` re-reports the first folder that exists (the child's worktree, the session record's folder, the event's `new_cwd`, its `cwd`), so hc does not resume in a gone folder. With none that exists, nothing is sent and one stderr line says so, but the record still follows a session start and the running agents (a builder that starts then is not lost), and keeps what hc was last told, so the next event with a folder reports the right command. Whether Claude Code's session record already holds the new folder when the hook runs is owed live. |
| A new session at an address that has an old record, after a wiped core state | The old name and labels are kept only for the same session or the same Claude process; any other session starts with none. |
| Herdr is bringing a child back (live, no process) | Pane state `coming back`: `send` and `resume` refuse with "wait", `start --plan` refuses, nothing says `herdr stop`. |
| A child's Claude is killed (an out-of-memory kill), or dies within 10 s of a resume | hc leaves a shell: pane state `shell` once hc reads its foreground (until then `coming back`); `wait` names it with its fix and goes on with the other children; `herdr resume` or `start --plan` brings it back. |
| A kept pane is still in its login shell, or hc is recovering it | Pane state `claude` (a launch on its way) or `coming back` (a process whose foreground hc has not read yet): `resume`, `start --plan` and `wait` do not act on it, `adopt` leaves a recovering lead's children to it, and `sessions` does not offer its session. A program the login rc runs as a foreground job reads `shell` while it runs. |
| `herdr resume` on a running child, an unknown one, or one with no record | Refused with its fix; nothing is touched. |
| `herdr resume` and the recorded folder is gone, or the session runs in another terminal | Refused: it names the folder, or says to stop the other one. |
| `herdr resume` and the launch fails, or the new child has not reported yet | The record and the task binding stay (a `warn` line says so); the retry works without the old terminal. The old record goes only if the launch check sees the new child run Claude; otherwise it stays until the seven-day prune. |
| `herdr stop` | Final: the terminal and its resume record go. If another run keeps the record's lock for 5 seconds, a `warn` line says the record stays until the seven-day prune. |
| A child started before the hook, or on hc below 0.1.23 | No `--keep` and no record (every verb still works): `gone`, and `herdr resume` refuses with the fresh-start fix. |
| A pane made before hc 0.1.23, or on a root core | No token: the hook does nothing and writes no record. `doctor` says `hc update` for a core below 0.1.23; for a missing token it reads this terminal's record: under a Claude session with no record of its own it warns that this session has not reported yet and says to restart Claude in the pane first, then to open a new Herdr pane if it persists. |
| A Claude session that was open when the kit updated to 7.1.0 | It runs the hooks it started with, so it reports nothing and has no record until Claude restarts in its pane: after the update, restart Claude in every open Herdr pane. A power cut before then brings it back as a shell. |
| A lead's pane is not kept | `doctor` says `hc keep <address>` (and `hc update` first on a core below 0.1.23); after a loss the person starts a lead and runs `herdr adopt`. |
| The lead comes back in its own terminal | Same address and core, so the same lead id: its children stay linked and need no adopt. |
| Two hc cores on one machine | Records are keyed by the socket's hash; the prune reads only its own. |
| `sessions --open` on a session Herdr brings back | It is left to Herdr (named in the list, with no resume command); a linked child that Herdr does not hold prints `herdr resume <terminal>` in place of `claude --resume`, with where to run it, and is never opened as a plain window. A session held by a core that cannot be asked stays held while it is in the 48-hour list; a session in a pane Herdr does not keep, with no Claude running, is offered. |
| A session from before 5.2.0 | It ignores reservations: its take and start do not check them and its drop does not release. Restart it before plans are handed out. |
| New hc fields | Tolerant schemas keep them; unknown dialog kinds stay pane-only. |
| Independent session blocks unseen | Its own Herdr space is visible and Herdr marks it as needing you (proved live, local and remote). |
| No hc installed | Doctor reports optional orchestration, not failure. |

Real doctor checks hc discovery/version. Inside a Herdr terminal it also reads that one terminal
and its core's version, and skips both when the core's socket file is gone (so it does not start a
stopped core; `coreStopped` in `hc.ts` is that rule's one home, which `sessions` uses too), and says
whether the terminal comes back. Kept, and a core at 0.1.23 or newer, come from hc
(`resumeSupported`); on Windows it also names an administrator core, a shell that is not
PowerShell, and a `bun:ffi` that cannot load (no report can be sent then, and `herdr resume` still
works by hand). On Windows `hc server status` never starts a core, so doctor asks it first there
and counts the kit's children while the core runs. The token comes from the resume
hook's record, never from doctor's own environment, which the hook hides from Claude's commands: a
record of this terminal whose Claude pid is one of doctor's ancestors, and whose report went out
(`reported` is set), proves a session reports for it. A record of this session whose report did not
go out gets its own warning: the report is sent again at the next session event, or when Claude
restarts in the pane. Under a Claude session with no such record, doctor warns that this session has
not reported to Herdr yet and says to restart Claude in the pane first (a session started before this
version runs the old hooks), and to open a new Herdr pane only if the warning stays (the pane may
have no token).
Outside Claude it says only what was checked (kept, and its core can resume), never a promise.
Doctor knows it runs under Claude from its own ancestors' session records, not from `CLAUDE_PID`.
When it read the terminal's own core, its last line says **this terminal's core answered; its kit
children were not counted** (hc does not document a no-start status read); **core not checked**
stays for a core it did not read. It does not enumerate children in that path. An injected runner
covers core-down warnings, skipped terminal reads and blocked independent counts in tests;
these are not claims that real doctor already performs those reads.

## Live evidence and work still owed

For 4.3.1, one live check is still owed in #273: adoption from a shell lead with saved
reports listed (the relay checks it also listed went with the relay in 4.10.1). The
release also owes the launch-failure, independent
space and attention, and remote-start checks after the start fixes. Unit fixtures copy
2.1.322 screens; they do not establish these live outcomes.

The initial spike observed a question status `answer: Proof: which letter? (A · B)` and
down/Enter selection; the later phase-B proof could not expose dialogs while user-away
hooks were active. Phase B did prove: a trust screen has null status; plain `hc run --bg`
omits `first_message`; `--no-parent` yields null parent; plain send to done starts a new
turn; `--if idle` against done fails with status_mismatch. Start therefore reads the screen
once when first-message evidence is absent. Fake-runner tests cover the command contracts,
not live UI behavior.

**Not yet proved live** (release proof task #273):

- Actual Bash permission kind/msg and labels; plain send at a blocked prompt types nothing.
- Whether Herdr marks a blocked linked child as needing the person (proved only for
  independent sessions). Since 4.10.1 that mark is the person's only signal: `wait` stays quiet.
- A real child's report to a live lead and a gone lead's report-file fallback.
- Remote version/git/collision checks, private brief transfer and launch on an allowed machine.
- Herdr's toast for an independent session's unseen question.
- Acceptance of the final-check-to-keys race, or upstream `keys --if-turn` support.
- With app and core closed, whether `hc server status --json` starts a core. Until it is
  shown never to start one, doctor does not count the kit's children with the default runner (it
  reads only its own terminal's core, and only when that core's socket file is there).
- The follow-up flow (5.4.0): the lead acts at once, the first yes files the issue and starts the child on `origin/<base>`, a second finding is sent to it, and at the ship point `ship` makes it open one pull request that carries both with `Fixes` lines from `issue fixed`; after a merge the same child switches to a new branch at the next finding. The orphan gate, the cherry-pick path and the closed-pull-request path have fake-runner tests only.

**Resume after a restart** (2026-12-08, Claude Code 2.1.339, hc 0.1.23).

- *Proved live,* by hand in hc terminals, on a small model: a session killed with `kill -9` while
  its request was in flight, then resumed as `env CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1
  CLAUDE_CODE_RESUME_PROMPT=<note> claude --resume <id>`, sent the note as its next turn with no one
  typing and carried on. A session that had answered and sat idle came back idle, with no new message.
  A session killed before its first reply came back on the default model, not its launch model
  (no reply had recorded one), which is why a child's command passes `--model` and `--effort`.
  The docs name SDK mode for these variables; this is the proof for an interactive session.
- *Proved live on a separate core* (2026-12-09, Claude Code 2.1.340): an idle lead, a lead mid-turn,
  a lead with a background subagent, `/clear`, a child and `herdr resume` all came back as the same
  conversation. The live test found three failures, fixed here. The resumed sessions came back in
  Manual mode and blocked on a permission prompt (the transcript records the mode as `default`
  whatever the screen showed, and a terminal resume restores that Manual): the command now passes
  the mode. A lead whose only background work was a shell came
  back idle: a `Stop`'s `background_tasks` (`{type: "shell", status: "running"}`) now counts as
  working. A resumed child stopped at the "Adding a new directory" trust prompt for its `--add-dir`
  brief folder: a resume no longer passes it. The same probe showed that a `SessionStart` input has
  no `permission_mode`, that `UserPromptSubmit` and `Stop` carry it (`auto` was seen), and that a
  `Stop` after the shell ended lists `background_tasks: []`.
- *Proved live on a separate core* (2026-12-12, Claude Code 2.1.346, Manual mode, Haiku): a session
  with `--add-dir <brief folder>` stopped at "Adding a new directory"; one with no flag asked before
  it read the brief; one with the rule in `--settings` read it with no prompt, through Read and
  through `cat`, in a folder named with a space, a comma and parentheses, and again after a
  `--resume`. The same rule in `--allowedTools` was split at the `)` and asked. A rule and a path that
  went through a symlink asked, and the real path in both did not; a folder named with `[b]` asked
  until the brackets were escaped. `herdr start` of this build then started a Manual child in a
  worktree: it read its brief and answered with no prompt of any kind.
- *Proved live on a separate core* (2026-12-09, Claude Code 2.1.340, two runs): a lead started with
  `claude --model haiku` and cut in its first turn came back with `claude --resume <id>
  --permission-mode auto` on the default model and effort (Opus, high), though its own shutdown line
  had printed `claude --model haiku --resume <id>`; its transcript showed haiku turns, then opus
  after the resume. Leads cut after at least one finished turn, idle or mid-turn, came back on haiku
  every time (four runs). A hook probe showed that `SessionStart` carries `model` (for example
  `claude-haiku-5-5`) and no `permission_mode`, that `UserPromptSubmit` carries neither the model
  nor the effort, and that `Stop` carries `effort` and no model. The command now passes `--model`
  until a turn has finished; the effort of a first-turn cut stays a known limit. Then, with the fix:
  a first-turn cut came back on its model (`--model claude-haiku-5-5`). Later probes (2026-12-09,
  2.1.340): a `SessionStart` of a `/clear` carries no `model`; `/model <x>` saves the choice as the
  default for new sessions and writes a `<command-name>/model</command-name>…` and a
  `<local-command-stdout>Set model to …` `user` entry to the transcript; a first `Stop` blocked by a
  `Stop` hook and cut during the continuation came back on its start model with no `--model`, so
  Claude Code saves the model at a `Stop` even when it is blocked.
- *Read from the source, not run:* the OSC 7577 frame and hc's recovery rules (spec revision 0.6;
  herdr-core v0.1.23: the report's limits, who may report, recovery at the next core start, a
  shell for a loss within ten seconds). Neither Claude Code nor Herdr's own Claude integration
  sends the report today.
- *Fake-runner and unit tests only:* the report's bytes against the spec's test vector, the hook
  with fake pid, record, terminal and environment, the pane states in each verb, every branch of
  `herdr resume`, `start --plan` with and without a record, `--keep` by hc version and platform,
  and `sessions --open`.
- *Still owed live, with the person:* a linked child mid-turn, a lead idle with background builders
  and an idle child, then `hc server stop` and start: the working two continue, the idle one waits;
  `/clear` in a child, then stop and start: the post-clear conversation returns; the lead's own pane
  returns as Claude; `claude -p hi` in a child's Bash tool, then stop and start: the child's own
  conversation returns, and `echo ${OSC7577_TOKEN:-none}` in a Bash tool prints `none`;
  on Windows, the `UserPromptSubmit` of a turn Claude Code continues by itself and its `prompt`;
  `CLAUDE_PID` and `CLAUDE_ENV_FILE` in a UserPromptSubmit, SubagentStart, SubagentStop, Stop or CwdChanged hook; the hook
  input's `cwd` and the session record's `cwd` for a `-w` child, and whether the session record
  already holds the new folder when a CwdChanged hook runs (the lead that removes its worktree); `kill -9` a child's Claude, then `herdr resume`;
  `herdr resume` on a child older than the update; a `herdr wait` that follows a recovering child
  through hc's `foreground` events (the source sends them to `hc events --label`); a real reboot and the macOS paths.
  `docs/claude-code-contract.md` carries the Claude Code rows among them.
- *Also owed live, from the round 1 review:* how Claude Code reads the emptied resume variables in a
  real session (an empty `CLAUDE_CODE_RESUME_PROMPT` as its default prompt, and
  `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=0` as off); whether a CwdChanged hook's handling of
  `CLAUDE_ENV_FILE` (the hooks page says Claude Code clears what such a hook wrote at the next
  CwdChanged) drops the lines a SessionStart hook wrote, so a Bash tool gets the token again after a
  `cd`; whether Claude Code's background session supervisor, started from a Herdr pane, hands that
  pane's token to the sessions it supervises; and a turn stopped with Esc, then resumed.

The done-child send result above is established; #273 still calls for its end-to-end
confirmation with the owner. The broader plan also owes integration checks for adoption
and cross-repository coordination. No closed-core or remote live claim follows from unit tests.

## Not in this plan

A Herdr mod panel, hc templates for kit roles, job-queue integration with `hc wait --output`,
and guarded arbitrary remote `hc exec` are deferred. The cross-repo message guard is retired:
messages to another repo’s session no longer ask for approval, following the owner’s decision.
