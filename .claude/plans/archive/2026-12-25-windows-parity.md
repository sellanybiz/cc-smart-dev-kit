# Windows: the rest of the kit works there

> **Status: approved by the owner on 2026-12-26 and built, not released yet: the Windows CI run,
> the live proofs and the release (7.6.0) are open.** Two second reads are worked in
> (2026-12-25). It is stacked on `claude-code-2-1-358`. What was proved and what was not: `.claude/research/archive/2026-12-25-claude-code-and-windows.md`.

**Summary.** Two audits and a full test run on Windows found where the kit still behaves as if it
ran on Linux: the portal, OmniRoute, the router's task, worktree cleaning and heavy jobs. This plan
fixes them and makes the Windows CI job run the whole test suite, so it stays true.

## Goal

- Everything the kit does on Linux works on native Windows, or `docs/windows-setup.md` says plainly
  that it does not and why.
- A change that breaks Windows fails its pull request.

## Decisions

| Decision | Why |
|---|---|
| OmniRoute gets a sign-in task of the kit's on Windows | Nothing starts it there, so the affordable slots fail after each sign-in. On Linux a systemd unit does it |
| Background programs run with no window (`conhost.exe --headless`) and are checked each minute | A task that runs as the person opens a console window, and closing it stops the router. Measured on Windows Server 2025: the plain task showed a window, the headless one none; a crash was not restarted in 3 minutes; a trigger that repeats each minute did restart it |
| A command that moves kit data between machines is left out | The owner moved by hand on 2026-12-25. If they want one, it is its own plan; the second reads list its traps |
| The whole test suite runs on Windows CI | The small job there proves 14 files. A test that needs Linux says why in the file |

## Approach

**1. `worktrees`.** `mountPoints` answers for Windows: a folder mounted inside a worktree is a
reparse point, found by walking the folder's own links; a volume mount or a junction that leads
outside keeps the worktree. `lockPlatform` accepts Windows: a lock whose process is gone, or whose
pid now belongs to a process that started after the lock was written (`windows-process.ts`; the lock
itself holds only the pid there, proved), is released, and `--remove` works for the
session that owns the worktree. `src/worktrees/agent-lock.ts` builds `proc:<start>` itself and reads
parents from `/proc`: it takes the platform's reader too, and `claude.exe` counts as `claude`.

**2. `jobs`.** A job starts without its own console window on Windows (`detached` off,
`windowsHide` on; the tree is still ended with `taskkill`). On Windows a nested `job run` is known by its
parent chain (`windows-process.ts`). A variable is not used: `src/jobs/ancestry.ts` rejects one on
purpose, because a program the job leaves running would carry it and skip the queue. Queued git hooks work: the Windows gates go, the real
hook runs through Git Bash's `sh`, and paths compare with either slash. The classifier takes `.\`
and drive paths for a targeted test.

**3. `gateway`.** The router's task runs under `conhost.exe --headless`, with a check every minute
that starts it when it is down (a time trigger, not a repeat on the logon trigger). `gateway off` never
touches the task: a running session keeps its old address and would fail. A restart in `gateway setup`
switches the task off around it, and only `restore` removes it. Both **end the program itself**:
stopping a headless task ends `conhost` and leaves the program running (measured), so the old router
would keep its port. The driver ends the task's own process, proved by its command and start time,
and never another program that holds the port. The
portal and its actions ask `routerServiceKind` like the CLI. An existing task is replaced by
`gateway setup`.

**4. `omniroute`.** Its folder is found with either slash, and in npm's Windows place. A task,
`cc-smart-dev-kit-omniroute`, starts it at sign-in with Node. `omniroute status`, `update` and
`rollback` use the task as they use the unit on Linux: stop, install, start, check. An OmniRoute
the person starts their own way is left alone.

**5. `cli`.** `restore` no longer deletes the `.cmd` that runs it before it ends. `install.ps1`
reads JSON as UTF-8. The status line's path is written with forward slashes. An npm-installed
`claude.cmd` is started through `claudeArgv` everywhere. `doctor` warns when the `git` on PATH is
not Git for Windows.

**6. `suite`.** The shared test helpers get Windows forms: a fake program is its `sh` script with a
small compiled `.exe` beside it that runs the script through Git Bash (changed while building: Bun
hands a `.cmd` no argument that holds `%`, `&`, `|`, a quote or a line break). `windows.yml` runs all of `bun test` split into parts,
only when a changed file can reach it (the CI-cost rules of 7.3.0 stay). A test that needs Linux
(systemd, `/proc`) is skipped with its reason in the file.

**7. `docs`.** The four Windows pages and the README.

## Files to change

- `src/worktrees/machine-facts.ts`, `src/worktrees/scan.ts`, `src/worktrees/scan-parked.ts`, `src/worktrees/agent-lock.ts`, and their tests
- `src/jobs/launch.ts`, `src/jobs/commands.ts`, `src/jobs/kind-defaults.ts`, `src/jobs/hook-folder.ts`, `src/jobs/doctor.ts`, `src/hooks/job-route.ts`, and their tests
- `src/gateway/service-windows.ts`, `src/gateway/doctor.ts`, `src/entries/portal.ts`, `src/portal/actions.ts`, and their tests
- `src/omniroute/`
- `src/setup/launcher-cmd.ts`, `src/cli/setup.ts`, `src/cli/doctor.ts`, `src/update/apply.ts`, `src/portal/facts.ts`, `src/mcp/register.ts`, `install.ps1`, `scripts/install-windows-smoke.ps1`
- `.claude/rules/gateway.md`, `.claude/rules/portal.md`
- `src/testing/`, `.github/workflows/windows.yml`, `docs/`, `README.md`, `CHANGELOG.md`, `plugin/dist/`, the version files

## Phases

| Phase | Owner | Waits for |
|---|---|---|
| `suite-helpers` (the shared fakes) | builder, `sonnet` high | none |
| `worktrees` | builder, `sonnet` high | `suite-helpers` |
| `jobs` | builder, `sonnet` high | `suite-helpers` |
| `gateway` | builder, `sonnet` high | `suite-helpers` |
| `omniroute` | builder, `sonnet` high | `gateway` |
| `cli` | builder, `sonnet` high | `gateway` (portal files) |
| `suite` (the rest of the tests, the CI job) | builder, `sonnet` high | all above |
| `docs` | the lead, with the proofs and the release | all |

This plan starts after `windows-sessions-back` merges: it uses its `windows-process.ts` and
`windows-task.ts`.

## Homes

- **Reused:** `windows-process.ts`, `windows-task.ts`, `routerServiceKind`, `claudeArgv`,
  the managed writers of `src/setup/`.
- **New:** `src/omniroute/service-windows.ts`.
- **Deleted:** the portal's own `systemd ? … : "none"` choice, in two places.

## Edge cases

| Trigger | What the plan does |
|---|---|
| A `node_modules` junction inside a worktree | The walk does not follow it; removal removes the link, never its target |
| A file in a worktree is open in an editor | Windows refuses the delete: the worktree stays whole, and the program is named when it can be |
| The port is held by another program when the minute check runs | The router ends with its message; the check does not start a second copy, and `doctor` names the holder |
| Line endings: Git on Windows writes CRLF | The kit's own readers accept both; the suite on Windows proves it |
| Paths longer than 260 characters, OneDrive folders, non-ASCII names | Each has a test in the Windows job; what fails is fixed or named in the docs |

Security: the tasks run with the person's own rights, never higher.

## What could break

- Linux: `jobs` touches the shared path; the Linux suite and the live-systemd
  tests hold it.
- Machines that already run the router's task: replaced by `gateway setup`, which restarts it once.

## Simpler way?

Running the kit inside WSL would reuse the Linux paths, but Claude Code, Herdr, Chrome and the
person's terminals would then live in two systems. The person asked for Windows itself.

## Rollback

`restore` removes the tasks; a new version brings old behaviour back.

## How we prove it

- The whole suite green on Windows and Linux; tests that fail first for each finding.
- On Windows CI: the router's task registered, killed, back within the minute, with no window; the
  same for OmniRoute with a stand-in.
- With the person: their first day on Windows.
- Review: two rounds by `cc-smart-dev-kit:senior-engineer` (`opus`, xhigh), and a final review.

## Research

- Two code audits (hooks, jobs, tasks, worktrees; setup, gateway, OmniRoute, portal, browser,
  update), each main claim checked in the code.
- Measured on Windows Server 2025 (GitHub's machine, a signed-in desktop session, Bun 1.4.3): the
  window, crash, minute-trigger and stop behaviour above.
