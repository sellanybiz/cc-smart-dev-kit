# The AI Gateway on native Windows

The gateway is the local router between Claude Code and every model
(`docs/gateway.md`): each Claude model's work goes to the models the person chose (a chain per
model family, a slot), and every model whose slot has no chain stays real Claude, on the
person's own login. On Windows the
router is the same program and the same bundle (`plugin/dist/router.js`); what differs is
**how it is kept running** and **what a restart costs**.

Owner (2026-10-16): **native Windows, not WSL**. The service is a per-user **Scheduled
Task**, never a Windows service, and nothing in this path needs an administrator.

- Code: `src/machine/windows-task.ts` (any Scheduled Task of the kit: its definition, the
  PowerShell commands, its facts), `src/gateway/service-windows.ts` (the router's task), `src/gateway/service.ts` (`RouterService`, `installRouter`),
  `src/gateway/commands.ts` (`routerService`, the choice), `src/gateway/doctor.ts`.
- The router itself did not change: with no socket inherited it binds `127.0.0.1:<port>`
  itself (the `gateway serve` path), so its health page, its port, and its `Host` / `Origin`
  checks are the same as on Linux.

## The task

`cc-smart-dev-kit-router`, registered by `cc-smart-dev-kit gateway setup`:

| Part | What it is | Why |
|---|---|---|
| Triggers | logon of this user (`LogonTrigger`, `UserId`), and every minute (`TimeTrigger`, `PT1M`) | the logon one is the systemd unit's `WantedBy=default.target`: the first request does not wait for the router. The minute one brings back a router that ended, as systemd's `Restart=always` does; a task that runs ignores it, and a task someone switched off never starts |
| Principal | this user, `InteractiveToken`, `LeastPrivilege` | a per-user, no-elevation task: no password is stored, nothing runs as another account |
| Action | `conhost.exe --headless "<bun.exe>" --no-env-file "<router copy>"`, working folder the home folder | the unit's `ExecStart`: the bun that ran setup, never a file in the plugin's version folder, and no `.env` file is loaded. `conhost.exe --headless` runs it with no window: a task that runs `bun.exe` itself opens one, and closing it stops the router |
| `MultipleInstancesPolicy` | `IgnoreNew` | one router, as one unit |
| `DisallowStartIfOnBatteries`, `StopIfGoingOnBatteries` | `false` | a laptop would otherwise never run the router |
| `StartWhenAvailable` | `true` | a logon trigger missed while the machine was off still starts it |
| `IdleSettings` | `StopOnIdleEnd` / `RestartOnIdle` `false` | the machine going idle must not stop the router |
| `ExecutionTimeLimit` | `PT0S` | Task Scheduler's default is three days; the router runs until it is stopped |
| `RestartOnFailure` | none | measured: it did not start a killed router again in 3 minutes, and `conhost` ends with 0 whatever the router did. The minute trigger does this work |

The definition is a file, `~/.local/share/cc-smart-dev-kit/router-task.xml` (mode 644), and
`Register-ScheduledTask -Xml` registers the task **from it** — `gateway setup`,
`doctor` and `restore` all read that one file, as they read the unit files on Linux. The
port is written into the task's description: the router reads its port from `gateway.json`,
so nothing else in the definition would change when the port does and setup would never
restart the router on a moved port (on Linux the socket unit changes there).

The file's XML declaration names **no encoding** (`<?xml version="1.0"?>`). `-Xml` takes the
file's text as a string, which reaches Task Scheduler as UTF-16, and Task Scheduler refuses a
string whose declaration names another encoding. Up to 1.4.1 the declaration said
`encoding="UTF-8"`, and on a Windows 11 PC every registration failed with
`(1,40)::ERROR: unable to switch the encoding` (2026-10-26). With no encoding named the
string parses, and the file on disk is still valid XML, because UTF-8 is XML's default.

**Switched off** means the task's own setting says so (`Settings.Enabled`), never its state:
a disable ends nothing, so Windows answers `Running` for a disabled task whose program still
runs. `switchedOff` (`src/machine/windows-task.ts`) is the one reading of it, for every task of
the kit.

Work that needs a task's program gone (a router restart, an OmniRoute update) has one order,
`whileTaskIsOff`: switch the task off, stop it, end its program, wait for the port, do the work,
switch it on, start it. The task is switched on again even when the work fails.

Everything is PowerShell, never `schtasks`: `schtasks` prints localized words (a task is
"Ready" in one Windows language and "Bereit" in another), while `Get-ScheduledTask` answers
with Task Scheduler's own state names (`Running`, `Ready`, `Disabled`, `Queued`, `Unknown`)
and its result codes, which are the same on every Windows language. A `'` in a path is
quoted; a `"` or a control character is refused, as `checkUnitPath` refuses one for a unit
file.

The account the task runs as comes from `USERDOMAIN` / `USERNAME` in the environment; when
they are not there, Windows itself is asked once
(`[System.Security.Principal.WindowsIdentity]::GetCurrent().Name`) and the answer is kept.

## What Windows loses

The Linux design leans on the socket unit: systemd, not the router, holds
`127.0.0.1:<port>`, so a restart of the router refuses **no** request (proved live:
0 of 66 requests failed across a restart, `docs/gateway.md` § What was proved). There is no
per-user socket activation on Windows, so:

- **A restart refuses requests for a moment.** The task is stopped and started again; until
  the new router answers, a request gets "connection refused", which Claude Code retries.
  `TASK_RESTART_WARNING` says exactly that before the question — never the Linux sentence.
- **A stop cuts the answers in flight.** `Stop-ScheduledTask` ends `conhost` and leaves the router
  running (measured), so the kit ends the router's own process: matched by its command line, proved
  by its start time, never by who holds the port. A process it cannot prove is left alone and named.
  Windows has no SIGTERM, so the router's drain never runs: an answer being streamed ends there, and
  Claude Code retries. The limit state
  file is written atomically, so a cut never leaves it half-written.
- **A state file another program holds open** (a virus scanner) refuses the rename that ends a
  write. The router's one thread relays every answer, so it never sleeps there: it tries again by
  timers, for under a second, then logs one line and writes at the next change. Hooks and commands
  wait and try again in place (`atomicWrite`, `src/setup/write.ts`).
- **There is no journal.** A task has no console, so the router's log goes nowhere;
  `doctor`'s hint is to switch the task off (`Disable-ScheduledTask`; a stopped one starts again
  within a minute), end the router's own process if it still runs (`Stop-Process -Id <pid>`, with
  the pid that holds the router's port), and run `cc-smart-dev-kit gateway serve` in a terminal.
  The task's last result
  says nothing: `conhost` always ends with 0.
- **The router is not restarted at boot, only at logon.** That matches the Linux unit
  (`WantedBy=default.target`, which needs `loginctl enable-linger` to run at boot).
- **File modes do not exist.** The definition file is mode 644 like the units; the profile's
  ACL is what protects a file on Windows (`.claude/rules/setup-and-managed-files.md`).

This is the honest scope of the guarantee: on Windows "the gateway is up" means the task
is `Running` or the router's own process is there, a router that ended is back within a minute or so,
and a restart is a short outage, not a wait in a queue.

**A task you switched off stays off.** Only `gateway setup` switches it on again, and says so.
`gateway off` never touches it: a session that started with the gateway on keeps its address.
`doctor` marks a router task that is switched off as a failure, with `gateway setup` as the fix.

## OmniRoute's task

When `gateway.json` names an OmniRoute on this PC, `gateway setup` asks (yes by default) whether to
make a second task, `cc-smart-dev-kit-omniroute`. It has the router task's shape: no window, at
sign-in, and every minute. `--yes` takes the yes; with no terminal and no `--yes` it is not made, and
one line says so. `doctor` shows its state, and `restore` removes it together with the router, never
earlier: until then sessions may still get answers from it. When the task runs OmniRoute,
`restore`'s question names it (and asks when only OmniRoute runs), and afterwards says that it was
ended and how to start it again (`omniroute serve`). What it runs, and when the kit leaves an
OmniRoute alone: `docs/design/omniroute.md` § On Windows.

## Commands

`gateway setup`, `on`, `off`, `status`, `serve`, `slot`, `models` are the same commands and
the same words; `setup` installs the task instead of the units. On a machine with neither
systemd nor PowerShell, `setup` still refuses with the existing message.

| Command | On Windows |
|---|---|
| `gateway setup [--yes]` | writes the copy and the task's definition, registers the task, then starts it (`Start-ScheduledTask`) and waits up to 5 s for the health page. A running router is restarted only after the yes, says `TASK_RESTART_WARNING` first, and the restart switches the task off, ends the router, waits up to 5 s for its port to close, switches the task on and starts it. A task of an older version (with a window) is replaced once |
| `gateway on` / `off` | unchanged: they change Claude Code's settings, which is the same on every platform |
| `gateway status` | unchanged: the health page over HTTP, the backends, the slots, the settings |
| `gateway serve` | unchanged: the router in a terminal. Switch the task off first, and end the router's own process if it still runs (`Stop-Process -Id <pid>`), or the port is taken |
| `doctor` | the task's state (`Running` / `Ready` / `Disabled` / `not registered`), a task that is switched off, the definition file, whether the registered task runs the router's copy and runs it with no window, the health page, and the program that holds the port when it is not the router. When the router does not answer, the hint is `gateway serve`, not `journalctl` |
| `restore` | the task is stopped (`Stop-ScheduledTask`) and removed (`Unregister-ScheduledTask`) — an entry left behind would start the router again — then the router itself is ended and the port is waited for, exactly as the two systemd units are stopped and disabled. A task someone removed by hand is said, and the router it left running is found by its copy's path and ended. The two stages (env keys first, then the router) are the same |
| `migrate` | unchanged: it only replaces a 0.2.x machine's **systemd units**, so on Windows it says to remove those files by hand, then run `gateway setup` |

`installRouter` is one flow for both platforms: refuse an old bun, ask the port
(another program there stops setup before anything is written), write the copy and the
service's definition, register/enable, start or restart, wait for the health page, and keep
the restart-pending marker when that never answers. `RouterService` is the driver — the
systemd one in `src/gateway/service.ts`, the Scheduled Task one in
`src/gateway/service-windows.ts` — and no other code branches on the platform.

The task is registered again only when it must be: `filesUnchanged` also asks whether the
**registered** task runs what setup writes (case-insensitively: Windows paths differ in case
between programs), so a task someone re-pointed by hand is repaired by the next `setup`
instead of being left stale.

## What the live proofs check, and what is owed

Three scripts run the built CLI against the real Task Scheduler. Each changes the machine, so it
refuses to run anywhere but on GitHub's Windows, in the Windows CI job
(`.github/workflows/windows.yml`). This section says what they check; a job's result says whether
a change passes.

`scripts/windows-router-proof.ts`, the router's task, checks that:

1. `gateway setup` registers the task, the router answers, and no window opens.
2. A second setup with nothing changed leaves the running router alone.
3. A router that ended answers again after the next minute's start.
4. A stopped task leaves the router running, and the next start makes no second one.
5. A changed copy: the old router is gone, one new router answers.
6. A task disabled while the router runs is read as switched off.
7. A task switched off starts nothing and stays off.
8. Another program on the port: no router stays, `doctor` names that program, and the router is back
   once the port is free.
9. `restore`: the task is gone, the router is ended, nothing starts it again.

`scripts/windows-omniroute-proof.ts`, OmniRoute's task, uses a stand-in that has OmniRoute's two
processes (a supervisor, and the server it starts) and checks that:

1. `gateway setup` makes the task, no window opens, and a second setup leaves it alone.
2. `omniroute update` installs the newer version and ends the old processes, and only those: another
   Node program keeps running.
3. A task disabled while OmniRoute runs is read as switched off.
4. A task switched off starts nothing, and a rollback then starts nothing either.
5. An OmniRoute started another way is left alone: no task is made, and an update beside it refuses.
6. `restore`: the task and its processes are gone, and nothing starts them again.

`scripts/windows-signin-proof.ts`, the sign-in task, checks that:

1. `signin on` registers the task, switched on, as this version writes it.
2. A run with nothing to bring back opens no window, ends well and keeps its record.
3. `signin off` removes the task.

Still owed, on a person's own PC (GitHub's user is an administrator and never signs in again):

1. Registering, switching off and on without an elevation prompt.
2. The router starts at the next sign-in, and on a laptop that runs on its battery.
3. A program that listens on `0.0.0.0` with the router's port number: Windows may let both listen.
4. A machine where the account cannot be read from the environment (the PowerShell fallback).
5. A machine with **no PowerShell**: setup refuses (it is on PATH of every Windows 10/11).
6. The real OmniRoute under its task: the proof above runs a stand-in.
7. A sign-in run that brings sessions back: the sign-in proof has none to bring back.

## The tests

Beside the live proof above, most of them use a fake machine. The fake Task Scheduler never parses
the XML, so one test runs on Windows only, with the real one:

- `src/gateway/service-windows.test.ts`: the declaration names no encoding (on every
  platform), and on Windows, Task Scheduler's own parser (`Schedule.Service`, `NewTask(0)`,
  `XmlText`) reads the definition from a string, as `-Xml` hands it over. It gives back the
  action setup wrote and registers nothing. The Windows CI job runs it. Both cases were seen
  to fail with the old `encoding="UTF-8"` declaration, the second with Task Scheduler's own
  "unable to switch the encoding".

- `src/machine/windows-task.test.ts`: the triggers, the action with no window and how it is read back,
  which processes are a task's program, and how one is proved and ended.
- `src/gateway/commands.test.ts` § "the router as a Windows Scheduled Task": a fake
  `powershell` answers the task queries, logs each call, and reads the definition file back
  on `register` — so the action the driver sees is the one setup wrote. The first install
  (copy, definition, registration, start, health), nothing changed, a task that runs
  another program, the restart with and without a yes, the port still held after the stop,
  a router that never answers, `stop` for restore (running, ready, and no task at all), the
  definition text by hand, `renderTask`'s escapes and refusals, `parseTaskFacts`,
  `taskRunsCopy`, `routerServiceKind`, `windowsAccount`, and the account fallback.
- `src/cli/gateway-cli.test.ts` § "… gateway on Windows": `machine({ windows: true })` runs
  the real `gateway setup`, `gateway on`, `restore --yes` and `doctor` **in process**, with
  `service: "scheduled-task"` injected and the fake Task Scheduler as the runner — the
  printed lines, the definition file, the registration, the restore, and doctor's three
  Windows lines.
- Each of these was seen to fail before its change: with the platform mapping removed
  (`win32` → `none`), with the factory returning the systemd driver, and with the
  stop-and-wait before a restart removed.
