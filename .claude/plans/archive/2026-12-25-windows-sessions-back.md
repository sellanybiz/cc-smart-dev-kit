# Windows: Herdr and Claude sessions, and everything back at sign-in

> **Status: approved by the owner on 2026-12-26 and built (7.4.0).** The proofs:
> `.claude/research/archive/2026-12-25-claude-code-and-windows.md`.
>
> **Changed while building:** sessions and locks have no PowerShell fallback when `bun:ffi` cannot
> load (they then work as before 7.4.0); the variables in `--settings` are written with JSON escapes, not
> in a file, for a Herdr start; a hook also trusts `CLAUDE_PID` when that process is outside its own
> chain; a cut-off turn is continued once only.
>
> **Still owed, with the owner:** a real restart, a held power button, a shutdown overnight and the
> logon trigger itself (`docs/windows-setup.md` § The owner's checklist, step 6).

**Summary.** On native Windows the kit cannot start or resume a Herdr session today: the start goes
through `sh`, the resume through `env`, and the resume hook is switched off there. This plan makes
both work, gives Windows the process identity that `/clear`, resume and locks need, and adds a
sign-in task that brings every session back. The person can turn that off.

## Goal

After a restart, a power cut or a plain shutdown of a Windows PC, the person signs in and:
- Herdr's sessions are back in their terminals, with their folder, name, links, mode and model;
- the plain Claude sessions that were open are back, one tab each, in one Windows Terminal window;
- a session cut off in the middle of its work goes on by itself;
- each session still owns its plan and its tasks.

## Decisions

| Decision | Why |
|---|---|
| Everything comes back at sign-in, with an off switch | The person's choice. Work cut off mid-turn goes on and uses plan usage |
| Windows' own calls through `bun:ffi`, PowerShell when they fail | Measured on Windows Server 2025: a start time in 0.7 ms with the same value PowerShell gives in 625 ms to 2.2 s. Hooks run at every prompt |
| On Windows, Herdr starts `claude` itself, and the kit's variables travel in `--settings` (`env`) | `env` and `sh` do not exist there. No program of the kit sits above a session: a `.cmd` launcher shares one temp file between starts in the same second, breaks when setup rewrites it, and holds a process in the plugin's version folder. **Proved** on Windows 11 (§ 3) |
| The kit records which plain sessions are open | Guessing from file times fails: Fast Startup does not reset the machine's uptime, and today's 12-hour limit loses a PC that was off overnight |
| Linux and macOS get the record, not the sign-in task | The record makes `sessions --open` exact everywhere. The person asked for the task on Windows |

## Proof so far (real Herdr 0.1.23 on Windows, a user without administrator rights)

- A hidden process, as Claude Code runs hooks, attached to its parent's console and wrote the
  resume report (OSC 7577, the message that tells Herdr how to bring a program back) in 1.7 ms.
- The core was stopped and started twice. Both terminals came back both times with the same address,
  name and folder (with a space in it) and the exact arguments, one of them through a `.cmd`.
- A user without administrator rights may register a sign-in task.
- A task that runs `conhost.exe --headless hc.exe server start` shows no window, and the core it
  started was still up more than three minutes after the task ended.
- On Linux, 2.1.358: a variable in `--settings` `env` reached the SessionStart hook
  (`KIT_HERDR_CHILD`). Claude Code hides its two resume variables from hooks however they are set.
- On the owner's Windows 11 PC, 2.1.358, a real interactive `claude` in a Herdr terminal: killed by
  force in the middle of a tool call, then `claude --resume <id> --settings` with the two resume
  variables in `env` (none in the process) sent the note by itself and answered it. **The two
  variables work from `--settings`.**
- On that PC, Claude Code's `~/.claude/sessions/<pid>.json` holds `procStart` as the process's
  creation time in FILETIME units (100 ns since 1601), a decimal string, the value
  `GetProcessTimes` gives. There is no `procStartFt`.
- Not proved: a power cut, a real sign-in, Windows Terminal tabs opened by a task, `SessionEnd` at a
  shutdown.

## Approach

**1. `base`: Windows facts and one task driver.**
- `src/machine/windows-process.ts`: `startTicks(pid)`, `parentOf(pid)` and
  `writeToConsoleOf(pid, text)` through `bun:ffi`. `null` when a call fails, and the caller falls
  back to today's PowerShell reader. `realWindowsFacts` in `src/jobs/windows.ts` uses it.
- `src/machine/windows-task.ts`: the Scheduled Task code of `src/gateway/service-windows.ts`
  (render, register, query, start, stop, remove, compare), with the name, description, action,
  triggers, priority and restart rule as inputs. The router's driver becomes a caller, and its definition
  stays byte for byte the same in this plan.

**2. `claims`: who a session is.** `processStart` answers on Windows with the creation time from
`GetProcessTimes` as a decimal string: the exact form of Claude Code's `procStart` there (proved), so
`sessionIdentityProved` keeps comparing two strings and nothing converts.
`callerOf` walks the whole parent chain (cheap with `bun:ffi`) and takes `CLAUDE_PID` only when it is
in that chain: a nested `claude` could inherit another live session's value. It asks for a listing only
when a cheaper answer fails. `claimLive`, `claimGone` and `sessionRecordOf` compare start times
on Windows as on Linux. The setup lock and the update's session register use the same reader.
A claim made by an older kit has no start time: it is judged by its pid, as today.

**3. `herdr`: start and resume.**
- hc's command on Windows is `claude --resume <id> --settings <JSON with env>`, and nothing of the
  kit runs above the session. Proved on Windows 11: a session killed in the middle of a turn goes on
  when `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` and `CLAUDE_CODE_RESUME_PROMPT` come from `--settings`.
- `launchArgv(platform, …)` is the one place that picks the form: `sh` and `env` on Linux and
  macOS (unchanged), the direct form on Windows. Start, resume and relaunch use it.
- `resumeSupported` accepts Windows; the hook's `send` uses `writeToConsoleOf`. `coreStopped`
  asks hc for its status on a named pipe, never `existsSync`.
- `src/herdr/pane-life.ts` accepts `claude.exe`, and `runsOtherSession` finds the session through the
  resume record's process: after a resume hc shows `hc.exe __resume` in front, never Claude. `doctor` names what stops a resume on Windows: a core
  run as administrator, a shell that is not PowerShell, an old hc.
- A remote Windows machine stays unsupported for `herdr start --on`, with today's clear message.

**4. `open`: which plain sessions are open.** The `herdr-resume` hook already runs at a start, a
prompt, a Stop and a folder change. For a session in a plain terminal it writes
`<stateDir>/open-sessions/<session id>.json`: folder, main checkout, name, mode, model, whether a
turn or background work runs. A new `SessionEnd` entry marks how it ended:
- ended by the person (`prompt_input_exit`, `logout`, `resume` to another session): the record goes;
- `/clear`: the new session writes over the record;
- anything else (`other`, a killed process, a closed window, a shutdown): the record stays with its time.

Claude Code gives a plugin's `SessionEnd` hook 1.5 seconds. So it writes the record first, before git
or any config, and a hook that is cut off leaves no end: the session comes back, the safe side.

On Windows the hook also asks whether the machine is shutting down or signing out
(`GetSystemMetrics(SM_SHUTTINGDOWN)`, as hc does). **A session comes back when its process is gone and
its end was a shutdown, or it has no end.** Any other end means the person closed it. Prove first that
the call from `bun:ffi` is safe then: hc's source warns that first loading USER32 in a shutdown can
interrupt the exit. Any hook run gives an end to records whose process died while the PC stayed on, so
a window closed with X does not return for days. Linux and macOS keep today's rule beside the record.

The record is keyed by process (pid and start time), so `/clear` and an in-session `/resume` just
write it again. A "plain terminal" is a record with `kind: interactive` and `entrypoint: cli`, attended,
outside Herdr: never the VS Code panel, the desktop app or a background session. A start inside Herdr
removes the plain record of that session. The record also keeps the launch route (`--no-gateway`,
`--profile`) and config folder; a session whose route cannot be rebuilt is named, not opened.
`sessions --open` uses the record first, and today's guess for sessions without one.

**5. `signin`: the sign-in task.**
- `cc-smart-dev-kit signin on | off | status | run [--dry-run]`. `on` registers the task
  `cc-smart-dev-kit-signin`: at this person's logon, their own rights, no console window.
- `run`: start Herdr's core when it is installed (`hc server start`), wait until it answers and has
  brought its terminals back, then open the plain sessions of **every** project in one Windows
  Terminal window, a tab each, so a cut-off turn goes on. Before each tab it checks that no live process
  holds the session. When the settings point at the router, it waits for the router first (bounded).
- **No restart loop:** a turn that was continued once and never finished comes back idle the second
  time, with one line that says why. `signin skip` passes over one sign-in.
- A core once started as administrator drops hc's saved commands: `run` compares the kit's own resume
  records with terminals that came back as a shell, and brings those back with `herdr resume`.
  **Changed while building (2026-12-26, the person was away):** `run` types nothing into a Herdr
  terminal. Nothing tells a dropped saved command from a person who left Claude with `/exit`, so it
  names each such terminal, with the command that brings the session back.
- The task runs at normal priority (5). The router's template says 7, below normal, and its children
  would inherit that. It writes one log file and never asks.
- `setup` asks once on Windows (default yes), keeps the answer, and never asks again. `restore`
  removes the task. `doctor` shows its state and last result.

**6. `docs`.** `docs/windows-setup.md`, `docs/design/herdr.md`, `docs/design/hooks.md`, README,
contract rows, and a page of steps for the person's own PC.

## Files to change

- `src/machine/windows-process.ts`, `src/machine/windows-task.ts`, `src/jobs/windows.ts`, `src/gateway/service-windows.ts`, and their tests
- `src/hooks/sessions.ts`, `src/tasks/work/identity.ts`, `src/tasks/work/queries.ts`, `src/setup/lock.ts`, `src/update/state.ts`, and their tests
- `src/herdr/command.ts`, `src/herdr/resume.ts`, `src/herdr/hc.ts`, `src/herdr/pane-life.ts`, `src/herdr/doctor.ts`, `src/herdr/launch-argv.ts`, `src/hooks/herdr-resume.ts`, and their tests
- `src/sessions/open-records.ts`, `src/sessions/command.ts`, `src/sessions/saved-sessions.ts`, `src/hooks/specs/herdr-resume.ts`, `plugin/hooks/hooks.json`, `src/hooks/entries.test.ts`, `src/hooks/matrix.test.ts`
- `src/signin/`, `src/entries/cli.ts`, `src/cli/setup.ts`, `src/cli/restore.ts`, `src/cli/doctor.ts`
- `.github/workflows/windows.yml`, `scripts/windows-herdr-proof/`, `docs/`, `README.md`, `CHANGELOG.md`, `.claude/rules/hooks.md`, `.claude/rules/session-start.md`, `.claude/rules/setup-commands.md` (its "the default is no" gets this one exception), `.claude/CLAUDE.md` (the layout row), `plugin/dist/`, the version files

## Phases

| Phase | Owner | Waits for |
|---|---|---|
| `base` | builder, `sonnet` high | none |
| `claims` | builder, `sonnet` high | `base` |
| `herdr` | builder, `sonnet` high | `base` |
| `open` | builder, `sonnet` high | `herdr` (the same hook) |
| `signin` | builder, `sonnet` high | `open` |
| `docs` | the lead, with the live proofs and the release | all |

Waves: `base`; then `claims` and `herdr`; then `open`; then `signin`; then `docs`.

## Homes

- **Reused:** `launcherArgv` (`src/setup/launcher-cmd.ts`), `powershellLiteral`, `findClaude`,
  `updateResumeRecord`'s lock and private write, `projectFolderName`, `markOpened`.
- **New:** `windows-process.ts`, `windows-task.ts`, `launch-argv.ts`, `open-records.ts` (one record
  module, shared with the Herdr record), `src/signin/`.
- **Deleted:** the task code left in `service-windows.ts`; `windowsTerminalCommand`'s own
  `cmd /k claude --resume` text.

## Edge cases

| Trigger | What the plan does |
|---|---|
| Fast Startup: uptime counts from days ago | The uptime is read only when Windows cannot be asked about a process |
| The PC was off for a weekend | No 12-hour limit for a session with a record; a record older than 14 days is dropped |
| Two sign-ins, a double reboot within 5 minutes, or `signin run` by hand | The task never runs twice at once; the live check decides, not `openedRecently`'s 5-minute marker |
| The person opens Claude before the task has finished | The live check runs again right before each tab |
| Herdr is not installed, or its core does not answer in 60 s | Plain sessions still open. Sessions of a core that did not answer are left alone and named in the log |
| A folder or worktree is gone | The tab is not opened; `signin status` names the session |
| A session of an account that signed out | `claude` shows its own login screen in that tab |
| Many sessions (more than 12) | All come back, opened a few at a time, so the PC stays usable |
| Windows Terminal is missing | A normal console window for each session |
| Kit updated, rolled back or half updated at a power cut | hc's saved commands name only `claude`, so Herdr's sessions return without the kit. The task itself needs the launcher |
| `bun:ffi` cannot load | Sessions and locks work as before 7.4.0; only the job queue asks PowerShell for a start time. The report cannot be sent: one line in `doctor`, and `herdr resume` still works by hand |
| A path with `%`, `!`, `&`, `;` or non-ASCII letters; JSON quotes in a `wt` command | A settings file in the private state folder replaces the JSON when quoting fails. `wt` splits at `;`: the folder argument escapes it |
| The record of an open session is damaged | It is skipped and named; the others open |

Security: the report's token stays in the hook's
process. The task runs with the person's own rights, never higher.

## What could break

- Linux and macOS resume commands: unchanged, held by today's tests that compare whole commands.
- `bun:ffi` loads only on Windows and only when used, so the hooks' size and time budgets stay.
- Readers of `processStart`, `coreStopped` and `resumeArgv`: traced per phase with the
  impact-analysis skill.
- `SessionEnd` is a new hook event for the kit. It must end in time at a shutdown, so it writes one
  small file and starts nothing.

## Simpler way?

Only starting Herdr's core at sign-in would bring its sessions back, but not the plain ones, and
only after start and resume work on Windows, which is most of this plan.

## Rollback

`cc-smart-dev-kit signin off`, or `restore`. Records are small files that an older version ignores.

## How we prove it

- Tests for each piece, run on Linux with fakes and on the Windows CI job for real.
- `scripts/windows-herdr-proof/` in the Windows CI job: a real Herdr install, the kit's real
  start command and hook with a stand-in for `claude`, two stops and starts, the same sessions back.
- With the person, on their PC: a Herdr session and two plain ones, a restart, a hard power-off, a
  shutdown overnight; then `signin off`.
- Says what of the old Windows proof task (smoke and the Herdr platform install, "needs the person's
  yes") stays owed. The task numbers the drafts used did not survive the move to this PC.
- Review: two rounds by `cc-smart-dev-kit:senior-engineer` (`opus`, xhigh), and a final review.

## Research

- `https://code.claude.com/docs/en/hooks` § SessionEnd: the reasons, and the 1.5 second budget that
  a plugin's own timeout does not raise.
- Herdr's own manual (`hc --skill`, 0.1.23): resume on Windows needs PowerShell, a core that does
  not run as administrator, a state folder in the profile, and an absolute program or a bare name.
- Herdr's core source at v0.1.23: its resume tests run on Unix only, so our CI proof is the first.
- The kit's own research on resume: `.claude/plans/archive/2026-12-08-herdr-resume.md`.
