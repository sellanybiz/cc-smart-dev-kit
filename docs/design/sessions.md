# Sessions and worktrees


Two commands that read what Claude Code and git already keep, and change only what a person
asked for (`src/sessions/`, `src/worktrees/`):

- **`cc-smart-dev-kit sessions`** reads Claude Code's own session files
  (`<config folder>/projects/<project folder>/*.jsonl`): the name is the last `agent-name` or
  `ai-title` entry, the folder and worktree come from the last `cwd`, `relocated` or
  `worktree-state` entry, and a session that ended cleanly ends with `cost-state`. Two things are
  tracked on the side: which sessions in a plain terminal are open (§ Which plain sessions are
  open), and `--open`'s own marker: one small file per session it just opened (a few minutes, in the state folder), because a
  resumed session takes a moment to write to its file and a quick second run would otherwise
  open a second copy. `--open` reopens what was open
  when the machine last went down or a window closed. A marker holds a session back for five minutes
  at most: it is written before the window opens (and taken back when none opens), and one from
  before the machine started, or older than the record's last write, does not count. The record decides, with one exception: two
  or more sessions closed in the same moment since the machine started closed with their window,
  and come back even when their records say closed. A session without a record
  is judged by its file's times, and why one session alone cannot be told from `/exit` that way is
  in the header of `saved-sessions.ts`. Which terminal does the opening
  is picked from the machine (XFCE Terminal on Linux, Windows Terminal on Windows), and
  a session already running is never opened twice: it asks again right before each window. A running
  session's record that does not read is read a few times; if it still does not, no more windows open
  and each session left is named. A session
  started in a subfolder resumes there, where its conversation is saved. A session belongs to the project when its
  folder is the main checkout, a folder under `<repo>/.claude/worktrees/`, or the exact folder of
  a worktree git lists (`belongsToRepo`): a project's own WorktreeCreate hook may put worktrees
  elsewhere. Each listed path is matched in both separator forms, with either drive-letter case,
  and by its real path, because Claude Code hashes the raw path of a long folder name. The
  folder's parent never counts: worktrees beside the repo would claim every sibling project's
  sessions. The command lists with `listWorktrees` and the portal without blocking; a failed
  listing falls back to the main checkout and the default folder.
- **`cc-smart-dev-kit worktrees`** judges every worktree of the repo against
  `origin/<base>`: the verdict is a pure function of the facts (`verdict.ts`), so every reason
  to keep a worktree is one testable rule, and the facts themselves (git's list, the running
  sessions, Docker's mounts, folder links that lead out, the programs using it) come from
  `machine-facts.ts` and `scan.ts` — reading each process's parent too, so the command that asked about a worktree,
  and the shells that started it, are not taken for programs using it. Whether the work is on
  the base is asked four ways: every commit by ancestry, every commit under another sha
  (`git cherry`), a merge of the branch into the base that changes nothing
  (`git merge-tree --write-tree`, which is what sees a squash merge), and a merged pull
  request that merged this very head. `--clean` and `--remove`
  hold a port as a lock (`ports.ts`), move a worktree
  aside before deleting it, and delete a branch only when the base holds its work.
  The plugin's own leftovers hook uses the same verdict; the dev-server probe the project
  this came from had (one project's `.dev-server.json` and ports) is **not** ported — the
  general rule is a program running from the worktree, or working in it.
  - **One home for Claude Code's names** (`src/worktrees/paths.ts`): the folder
    `<repo>/.claude/worktrees`, one worktree's path, and the subagent's name and branch prefixes
    (`agent-`, `worktree-agent-`). Everything that builds or matches the folder imports them;
    `paths.test.ts` fails a source file that joins the folder by hand.
  - **A folder a removal moved aside** (`<path>-removing-<time>`) is known by that name alone
    (`isParkedWorktree`), and its own deletions are never counted as the person's changes —
    on a branch or detached. The verdict's `parked` fact, which waives the commits test and
    the idle hour, still needs a branch: a detached folder has no branch to hold its commits,
    so one with commits of its own stays.
  - **Rebuildable files:** `next-env.d.ts`, which Next.js writes and says not to edit, counts
    as one at any depth, like a cache (`REBUILDABLE`, `src/hooks/local-files.ts`).
  - **The builder branch sweep** (`branch-sweep.ts`): a builder's branch
    (`worktree-agent-<id>`) outlives its folder, so `--clean` — and only `--clean`, never
    `--remove` or the background clean — also judges the local `worktree-agent-*` branches that
    no worktree has checked out, with the same test as every removal (`tryDeleteBranch`:
    ancestry, replay, cherry-pick, merged pull request). The base holds its work: deleted. It
    does not: kept, and its line says so. The base cannot be read: every branch is kept. The
    plain listing shows which would go (there is no `--dry-run`: the listing is the preview).
    A branch of any other name is never touched.
  - **A branch an open task records stays, in every delete** (`recordedKeepWhy`, in
    `tryDeleteBranch`, the one path of `--clean`'s removals, `--remove`, the background clean,
    the forgetting of a gone folder and the sweep). A phase binds its builder's branch in the
    task's `branch` field and cannot close once the branch is gone (`refuseEmptyHandBack`), so
    the line is `kept branch <b>: task #<n> still records it`; the folder still goes. The
    records are read through the task store (`recordedBranches`, `readWorkStore`) once per
    run, by `worktrees` and by the background clean, and handed down as `DeleteOptions.recorded`
    (`ScanOptions & { recorded }`: required on every delete, which is why `deleteJudgedBranch`
    takes it too and keeps such a branch itself); a store that cannot be read keeps every branch
    and removes the folders.
  - **An operation in progress keeps the worktree** (`in-progress.ts`, the verdict's
    `inProgress` fact): a bisect, a rebase, a merge, a cherry-pick or a revert that git has not
    finished, a `git am` stopped mid-series, or a cherry-pick or revert series left after its
    conflicting commit (the `rebase-apply`, `rebase-merge` and `sequencer` folders). Each reason names the command
    that ends it in that worktree (`git bisect reset`, `--abort`, or `--quit` for a series). The check comes before the idle hour, so a bisect left paused for a day still
    keeps the folder, and with it the branch. When git or the disk cannot say, it keeps too.
    The same file list serves the branch delete below: one `git rev-parse --git-path` call per
    worktree asks for every marker.
  - **The delete names the judged commit.** The judge reads the branch's commit once
    (`judgeBranchOnRef`) and the delete is `git update-ref -d refs/heads/<branch> <that commit>`
    (`deleteJudgedBranch`): git refuses it when the branch moved after the judge, so a commit
    added meanwhile is never lost, and the line says so. `update-ref` does not look at
    worktrees, as `git branch -D` does, so a branch a worktree uses is refused first, by name of
    its folder: one that has it checked out, and one that is bisecting or rebasing it (its HEAD
    is detached then, so the worktree list does not show the branch; git's own files name it:
    `BISECT_START`, `rebase-merge/head-name`, `rebase-apply/head-name`, read with
    `git rev-parse --git-path` in each worktree). `branch -D` also removes the branch's
    `[branch "<name>"]` config section, so the delete does the same (`git config
    --remove-section`). A missing section is fine and says nothing, in any locale: git words
    "no such section" by the locale, so the call runs with `LC_ALL=C`. Any other failure is said
    in the line. The listing (the sweep's `list` mode) applies the same keeps as `--clean`, in
    the same order, so it never says a branch goes that `--clean` keeps.
    A kept branch's line names the ref it was compared with (`origin/<base>`, `comparedWith`).

### Which plain sessions are open

The `herdr-resume` hook keeps one record for each Claude session a person started in a terminal that
is not Herdr's: `<stateDir>/open-sessions/<session id>.json` (`src/sessions/open-records.ts`). It holds
the folder, the main checkout, the name, the permission mode, the model, whether a turn or background
work runs, whether the session was used (a prompt, or a resumed conversation; one that never was has
nothing to bring back), the base URL (never one that may hold a secret) and the Claude process (pid and start
time). The VS Code panel, the desktop app, background sessions and `claude -p` get none, and a start
in Herdr or another app removes the session's record.

The record lives in the state folder of the session's Claude config folder. The sign-in task runs
with the default environment, so only sessions of the config folder it runs with come back: a
session started with another `CLAUDE_CONFIG_DIR` is neither opened nor named.

How the session ended decides what a restart does with it:

| The end | The record | After a restart |
|---|---|---|
| `/exit`, a logout, an in-session `/resume` of another session | removed | stays closed |
| `/clear` | the new session writes over it | the new session comes back |
| Its window closed with the X | the end, with `shutdown: false` | stays closed at sign-in; `--open` brings back two or more that closed together |
| Windows shut down or signed out | the end, with `shutdown: true` | comes back |
| Nothing said so (a power cut, a kill, an end cut off) | no end, or `shutdown: null` | comes back on Windows; on Linux and macOS a missing end comes back and a `null` leaves it to the files' times |
| An end with no answer, and the PC seen still on a minute later | `shutdown: false` (Linux and macOS: only the end of a process that died) | stays closed |

- **SessionEnd is short**: Claude Code gives a plugin's hook 1.5 seconds. The hook writes the end
  first and only then asks Windows whether it is shutting down (`src/machine/windows-shutdown.ts`):
  that call loads `user32.dll`, which may not return during a shutdown.
- **A process that died with no end** while the PC stayed on is closed too, in two sightings a minute
  apart (`sweepOpenRecords`). On Windows the second sighting also closes an end whose shutdown
  question was never answered, such as a window closed with the X whose hook was cut off. One sighting is not enough: a shutdown can kill one session just before
  a hook of another runs. On Windows only a process that still runs proves the PC stayed on, since
  Fast Startup keeps the uptime across a shutdown.
- **When a process counts as gone** (`processGone` in `src/hooks/sessions.ts`, the one rule for a
  task claim, a running session's record and these records): no process has its pid, or the one that
  has it started at another time. A start that cannot be read is unknown on Linux and macOS. On
  Windows, two starts compare only when both are FILETIMEs, so a `procStart` written in another form
  ends nothing. A record written before this boot is gone, whatever has its pid now. A pid
  Windows will not open counts as gone when a start was recorded (a system program took the
  number), unless the program, which a snapshot names without opening it, is one that can be
  Claude: `claude`, `node` or `bun`. A claim carries no time, so the boot says nothing of it.
- **One lock for the folder**, since a `/clear` changes two records. A record is dropped 14 days after
  its end. A damaged one is skipped and `sessions` names it.
- `sessions --open` gives a session its permission mode back, its model when its first turn never
  finished, and its route (`cc-smart-dev-kit launch`) when a plain `claude` would take another. The
  new window gets none of the variables of a Claude session the command runs in
  (`withoutSessionVariables`).

### Everything back at sign-in (Windows)

`cc-smart-dev-kit signin on` registers a per-user Scheduled Task, `cc-smart-dev-kit-signin`: at this
person's logon, with their own rights, no window and normal priority (5; the sessions it opens inherit
it). It has no restart rule. It runs the launcher, so a plugin update never leaves it at an old
version's folder. `setup` asks for it once, with yes as the default (`docs/design/setup.md` § The
sign-in task). The code is `src/signin/`; the driver it shares with the router's task is
`src/machine/windows-task.ts`.

`signin run` is what the task does, in this order. It asks nothing and every wait has an end:

1. **The router**, for at most 60 seconds, only when a session to bring back uses it.
2. **Herdr's core**: `hc server start`, then up to 60 seconds until it answers and none of its
   terminals is still coming back. The core brings its own sessions back.
3. **The plain sessions of every project** whose open record says "comes back" (the table above), in
   one Windows Terminal window with a tab each. They open one second apart, with a longer pause after
   every four.

- **A console window of its own** instead of a tab: with no Windows Terminal; with one whose settings
  restore its last tabs (`firstWindowPreference` starting with `persisted`), since a restored tab
  would run `claude --resume` again beside the run's own; and for a folder with a `%`, which the
  `cmd` that starts Windows Terminal cannot carry. It is started with `start` without `/b`: with
  `/b` and no console to share, the program died as it started (`windowsStart`'s `ownWindow`,
  `src/hooks/detached.ts`).
- **Never two copies.** Right before each tab it asks again which sessions run and reads the record
  again, so one the person closed while the run worked gets none. A session Herdr holds is
  left to Herdr, and one opened a moment ago is left alone; a marker from before this sign-in (the
  age of `explorer.exe`) does not count. Two runs never work at once (a lock). `sessions --open`
  asks the same question before each of its windows (`openElsewhere`), and both mark a session
  before its window opens. An unreadable running session's record is handled as above.
- **When a turn counts as cut off.** The record says a turn, an agent or a background task ran; or
  the conversation ends, in its last 512 KB, in a tool call, a tool result or a Stop hook's
  feedback. The second rule is for a Stop another hook blocked: the record says the turn ended,
  and it went on. A turn the person stopped with Esc is not cut off (no Stop follows it); background
  work still counts.
- **A cut-off turn goes on by itself, once.** The tab starts with the two resume variables, and the
  run writes `continued` into the session's open record first. A turn that still has the mark at the
  next sign-in comes back idle, with one line that says why, so a turn that takes the PC down cannot
  do it at every sign-in. The hook keeps the mark on the resumed start and clears it at the turn's
  Stop and at the person's next prompt. A window that does not open takes the mark back.
- **The settings of a tab travel in a file**, `<stateDir>/signin/settings/<session id>.json`, never as
  JSON on the line: Windows Terminal drops a double quote. The file holds the resume variables and the
  session's model path. It goes when the session's record goes.
- **It types nothing into a Herdr terminal.** A terminal that ran a Claude session and holds only a
  shell now may be one whose saved command Herdr dropped, or one the person left with `/exit`: nothing
  tells them apart. The run names it with the command that brings it back.
- **What it starts gets no session's variables** (`signinEnv`): a core started from inside a Claude
  session would hand that session's `CLAUDE_PID` to every terminal. It drops the names
  `sessions --open` drops (`withoutSessionVariables`); a person's own `CLAUDE_CODE_*` stay.
- **What stays closed is named**: a folder that is gone, a conversation that is not saved, an address
  that cannot be set again, a path of a batch file `cmd` would split (npm's `claude.cmd` is none: its
  program is started itself), a recorded pid that a process has
  or that cannot be checked, and each terminal of a Herdr core that did not answer (those with no
  word for over 7 days are only counted). `signin status` shows the last run's lines, and
  `<stateDir>/signin/signin.log` keeps them all.
- `signin skip` passes over the next run. `signin off` and `restore` remove the task; `restore` also
  removes every file in `<stateDir>/signin/`, the log included. A task the kit registered and could
  not keep a record of is found by its name and its command, and `on` says when that happens.
- `signin status` and `doctor` warn about a task that was turned on and is gone, that is disabled,
  runs something else, whose last result is a failure, or whose last start left no line in the log
  (one function, `taskProblem`). The last is needed because `conhost` ends with 0 whatever the run
  did: Task Scheduler's own start time is compared with the log, after five minutes and only while
  the task is not running. `doctor` has a Sign-in line in its Herdr group. The portal's Machine page has none: that page leaves the whole group
  out, and the task's state is a PowerShell read.

Proved on Windows 11 with Claude Code 2.1.358 (2026-12-26), from a task with this definition that was
started by hand: an idle session, a session cut inside a command, and a Herdr session whose core was
stopped each came back once; the cut-off one went on; the core stayed up after the task ended.
**Not proved yet:** the real logon after a restart, a power cut or a shutdown overnight
(`docs/windows-setup.md` § The owner's checklist, step 6), and the console-window form.

### Finished background sessions

`sessions --finished` uses `src/sessions/finished.ts` for both the command and the Work API. It
accepts only `background` jobs in `done` or `stopped`, older than a day by their matched
job-state end timestamps (`docs/claude-code-contract.md` § Background sessions, transcripts and
messages). Unknown kinds, active or waiting states and damaged records keep a session out.
`--remove` shows the list and asks once, or takes `--yes`; repeated `--id <short-id>` limits the
selection to those exact eligible sessions, and any requested id that is not eligible refuses
the whole selection before anything is removed. Each candidate is read again just before its
`claude rm`; one the person resumed meanwhile is kept, with a line. The portal action uses that
same targeted command. A still-registered or locked worktree refuses `claude rm`: its session
uses `ExitWorktree`, or the project's finished-worktree clean (`worktrees --clean`) removes it
first. One refusal does not block later eligible rows; the final exit is nonzero if any failed.
The portal's child runs from the home folder, not from a session folder that may be gone.
Nothing runs this removal by itself.

### Locks, owners and who may remove what

Claude Code locks a worktree with a reason in one of two forms (both may lack ` start <n>`;
`docs/claude-code-contract.md` § Worktrees): `claude session <name> (pid N start S)` for a
session, and `claude agent agent-<id> (pid N start S)` for a subagent's worktree. One parser,
`src/worktrees/agent-lock.ts`, reads both. A subagent's lock stays while its parent session
lives, so the agent can be resumed.

- **Stale** (the clean may release it, in the initial PID namespace only): a session lock whose
  pid is gone or whose `/proc` start time differs — and it must name a start. A builder lock
  also needs the **finished proof**: the agent's `subagents/agent-<id>.meta.json` says
  `finished: true` and its `worktreePath` is this worktree. A dead pid alone is not enough, and
  a missing or unreadable file keeps the worktree. A nested or unreadable namespace cannot
  prove a host PID dead. A gone-but-unfinished builder gets a line with the manual way out.
- **Owner** (`--remove` only, never `--clean`, the after-merge clean or the leftovers note):
  the caller is the owner of a lock when an ancestor of the `worktrees` process has the lock's
  pid and the same start time. A lock with no start has no owner. An owner may release its own
  session lock, or a builder's lock once the finished proof holds, with no idle wait.
  Everything else in the verdict still applies. A live lock held by someone else stays, and its
  line says who removes it. Owner mode and the skip below work on Linux, in the initial PID
  namespace only (the lock proofs' own limit); anywhere else nothing is skipped and the folder is
  kept.
- **The owner when no lock proves it.** After `ExitWorktree` keep, Claude Code has usually
  released the session's lock, so there is no lock to match. The owner is then the nearest
  process above the `worktrees` command whose listed name is `claude` (argv[0] as `ps` prints it).
  That claims nothing about the worktree: only the children of this command's own session are
  skipped, and any other session, shell or program in the folder still holds it. A launch as
  `node …/cli.js` does not match, and the folder is kept: the safe side.
- **The owner's own children.** In owner mode only, a program is not counted as using the
  folder when its chain up to the owner's `claude` has no shell, its only tie is its working
  folder (its command line does not name the folder), and it is not `claude` itself — these are
  the session's MCP servers. A Bash job (Claude Code runs Bash under a shell child, `zsh -c` here), a dev
  server, a Monitor or a program started from a file inside still holds it; so does another
  `claude` below the owner. Limit: a Bash command that `exec`s a program replaces its shell and
  reads as a non-shell child. Owner mode also ignores the owner's own session record, whose
  `cwd` after `ExitWorktree` keep is not proved. The process list is every process
  (`ps -ww -axo pid=,ppid=,args=`): without a selection flag `ps` shows only the caller's
  terminal, which hid the owner's `claude` and its servers.
- **`--remove`** runs from any checkout of the repo except one that holds the caller's own
  folder; `--clean` runs in the main checkout only. If another clean holds the lock, `--remove`
  waits up to `REMOVAL_TIMEOUT_MS` (10 minutes) and then exits 1 with a busy line; a lock port
  error exits 1 at once. `--clean` still says so and exits 0. Git's own remove runs under the
  same timeout, because a large `node_modules` takes longer than git's default 15 seconds.

A failed move or removal restores the same lock on the retained path and says when restoration
fails. Other lock formats and platforms stay protected. A live lock whose work is on the base
names `ExitWorktree` (keep) with `worktrees --remove`, or closing the session, as its next step.

### Idle time, held work and untouched copies

- **Idle** is measured from the epoch of the last entry in the worktree's `logs/HEAD` (read
  from its tail), or the `index` or `HEAD` file time, whichever is newest — never the log's file
  time. `git gc` runs `git reflog expire --all`, which rewrites every worktree's `logs/HEAD`
  with nothing changed, so that file time would read as fresh activity after each gc. A bad,
  empty or future entry is ignored.
- **Held by a live branch — a finished builder only.** A builder merged into its lead's plan
  branch has commits that are not on the base. When the builder is proved finished and its head is
  an ancestor of the branch checked out in another worktree that is present on disk, attached and
  not prunable, the work is held: the **folder** may go. A finished builder is one whose lock is a
  builder's (a lock that reaches the verdict already needed the finished proof), or one with no
  lock (Claude Code released it itself) whose folder is named `agent-<id>` and whose
  `subagents/agent-<id>.meta.json` says `finished: true` for this folder. Every other worktree — a
  lead's plan worktree, a session's, any folder with another name — needs the base, because a
  builder cut from its head would otherwise make the plan read as finished while its commits are
  nowhere else.
  The **branch** goes only when the base holds it; otherwise the line says "kept branch: its
  work is held by <other>, not yet on <base>". Deleting those kept branches later is an open
  follow-up.
- **Untouched include copies.** Claude Code copies `.worktreeinclude` files with the copy time
  as their modified time. An ignored file that also exists at the same path in the main checkout
  and whose time is not after the worktree's set-up time (the earlier of its first reflog entry
  and its `commondir` time) plus 120 seconds is an untouched copy and does not keep the
  worktree, even when the main copy changed. An edit inside that window counts as untouched.
- **Strays.** A folder a removal parks and git then forgets is found by a second read after the
  removals and finished in the same run, for `--clean` and the automatic clean alike.

The Supabase CLI's `supabase/.temp/cli-latest` version-check cache is disposable. Its parent
folder is not: different project-link or pooler state stays protected. An unchanged copy in
the main checkout remains safe by the existing byte-for-byte comparison. A bounded directory
walk allows that one cache without hiding other local files. A project-declared safe-path
field remains deferred.

### The flow report

`cc-smart-dev-kit report` answers what a week of sessions cost in a person's time, from the
transcripts Claude Code already writes. One reader, `src/sessions/flow.ts`, for the command
(`src/cli/report.ts`) and later for the portal; it counts, and prints counts, times, tool names
and hook names — never a word of a message, the same rule as `usage`.

- **What it reads.** The same files as `usage`: `<config folder>/projects/<project folder>/<session
  id>.jsonl`, and each subagent's own transcript beside it. A session includes its subagents: a
  nested launch is a launch in the session. The fields are undocumented, so their contract rows
  are marked "seen, may change" (`docs/claude-code-contract.md`); a missing or renamed field
  skips that record into "records skipped" instead of guessing.
- **The measures.** Agent launches per reply (`message.id` groups a reply's lines; `Agent` and
  `Task` are launches), the replies with two or more, and the parallel share; "most at once" is
  the overlap of the subagent transcripts' first and last timestamps. A permission prompt is a
  tool result whose `permissionDecision.source` starts with `user`; its wait is the result's time
  minus the tool call's line — an **upper bound**, and the report says so. The asker is the hook
  whose PreToolUse `hook_success` attachment carries the same `toolUseID` and an `ask` answer,
  named from the script in its `command`; with none, Claude Code's own prompt. `AskUserQuestion`
  and `ExitPlanMode` are questions, counted apart. A turn's `turn_duration` plus the next user
  line's `turnOrigin` gives the idle time until the person wrote and the waits on background work
  (grouped by what woke them). Compactions come from `compact_boundary` with its trigger and
  tokens; auto-mode blocks are a `reject` from `config`, labelled by the bracketed rule in the
  result (the label only) or by its `reasonType`; a merge that asked is a `gh pr merge` Bash call
  whose result came after a person's answer.
- **The ask log.** When the hook frame's `guard-asks.jsonl` exists (`{at, hook, kind,
  tool_use_id, session_id}`), it is preferred to the attachment for the asker and the reason kind.
  It is written before the tool's result, so the run that counts a prompt already has it. Without
  it the attachments answer, and the merge's reason is "not recorded".
- **The cache.** `<stateDir>/flow/<project folder>.json`, mode 0600, written atomically: per
  transcript, its inode, size and mtime, the byte offset after the last whole line, the open state
  (pending calls, the last reply, the last turn end), and hourly buckets for eight days. A grown
  file is read from its offset; one that shrank or was replaced starts its session's counts again.
  The cache is derived data — last writer wins, no lock, and a failed write never fails the report.
  Its version changes when the buckets' meaning does.
- **The limits.** The window is at most eight days, because that is what the buckets keep. A
  prompt's wait is an upper bound and includes the person's own reading time. "Waiting on you now"
  lists calls asked and unanswered in the last 24 hours; an older one belongs to a session that is
  gone. A measure the version never wrote — no `turn_duration`, no `permissionDecision`, no hook
  ask — prints "not recorded by this version", never a zero.
