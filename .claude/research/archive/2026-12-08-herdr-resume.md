# Research: Herdr sessions resume as the same conversation (2026-12-08)

The plan: `.claude/plans/archive/2026-12-08-herdr-resume.md`. Each claim says how it was checked.

## hc's OSC 7577 resume report

Sources: the spec (superlogical.com/rex/docs/build/program-resume, revision 0.6, 2026-12-01) and
herdr-core's source at tag v0.1.23 (`crates/herdr-core/src/resume/protocol.rs`, `resume.rs`,
`resume/launch.rs`, `platform/unix_resume.rs`, `kept.rs`, `api/run.rs`, `terminals.rs`,
`runtime.rs`), read by the researcher and spot-checked by the lead.

- Frame `ESC ] 7577 ; body ST` (ST is `ESC \` or BEL). Body: `key=value` pairs joined by `:`,
  ending `:mac=<64 lowercase hex>`. Values use `[A-Za-z0-9_.,+/=-]`. A repeated key or a bad pair
  rejects the report. (`protocol.rs`: `OPEN = b"\x1b]7577;"`, `parse()`.)
- Keys: `pid` and `time` (Unix seconds; refused when more than 60 s off) required; `argv` (each
  element standard base64, joined by `,`, at most 64, argv[0] a bare name or an absolute path);
  `cwd` (absolute, base64); `clear=1`; `need`. No environment can be sent.
- `mac = sha256(<body before ":mac="> + ":" + token)`, a plain hash. The token is the terminal's
  `OSC7577_TOKEN`; a recovery gets a new token and no records.
- Any process may write the bytes; `pid` must be live, same user, and be or descend from the
  terminal's first process. A later report from the same pid replaces the earlier; an ancestor's
  record wins over a descendant's. Hooks cannot open `/dev/tty` (ENXIO; herdr-core issue #510).
- Parser limit 8192 bytes; decoded text may hold no control character.
- A record goes about 2 s after its owner exits (not while the core stops or the host shuts down),
  is saved at once (atomic write, fsync), is cleared by a death from a signal other than SIGHUP or
  SIGTERM, and all records clear when a resumed program is lost within 10 s.
- Resume needs an unelevated core and a private state folder.
- `hc schema` shows no protocol fields; hc never exposes its records.

## Recovery

- Automatic at the next core start for every kept terminal (`--keep` or `hc keep`), retried with
  backoff; `hc server stop` parks kept terminals and the next start resumes them; `hc server
  restart` and `hc update` keep programs running. A power cut or reboot: recovered when the core
  next starts (on this machine a transient systemd user unit, started by the first `hc` command or
  the Herdr app).
- Recovery changes the same terminal in place: address, name, labels, parent stay; `argv` and `cwd`
  change. The working folder is the report's `cwd`; if it is gone, hc opens a shell.
- A first-process owner runs again through `<shell> -lic 'exec herdr-core __resume …'`; the
  terminal finishes when it exits. A descendant owner runs inside a shell that stays.
- Finished terminals leave `hc ls --all` after 24 h.
- The lead's Herdr pane on this machine reports `keep: true` (`hc get $HC_TERMINAL_ID`).
- OSC 7577 resume is new in herdr-core 0.1.23 (its CHANGELOG).

## Who sends it today

- Claude Code 2.1.339: no (0 matches for `OSC7577` or `7577;` in the binary; none in the changelog).
- Herdr's Claude integration: not in herdr-core terminals (it needs `HERDR_*` variables those do not
  set); issue #510 open.

## Claude Code

Sources: `claude --help` (2.1.339), code.claude.com docs (sessions, worktrees, cli-reference,
model-config, env-vars, changelog), `docs/claude-code-contract.md`.

- `--session-id <uuid>`, `-r/--resume`, `--fork-session`, `-w/--worktree`, `-n/--name` exist.
- `--resume <id>` keeps the id without `--fork-session`; it finds the session from the current
  project, its worktrees, then every project. Model and permission mode are restored; `--add-dir`,
  `--settings`, `--mcp-config`, `--tools` are not. `--effort` is not stated.
- A prompt after `--resume` is sent as the next turn.
- Hooks get `CLAUDE_PID` (contract, proved 2.1.300) and `CLAUDE_CODE_SESSION_ATTENDED=0` in `-p`.
- `<config>/sessions/<pid>.json` holds `sessionId`, `cwd`, `kind` (`interactive`), and more.
- `CLAUDE_ENV_FILE`: lines a SessionStart hook writes there reach the Bash tool (changelog).
- `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` resumes a session that ended mid-turn;
  `CLAUDE_CODE_RESUME_PROMPT` is the message sent then (default "Continue from where you left
  off."); `CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` bounds the age (unset: no bound, except
  six hours for a turn that ended on an API error); cut-off tool calls are dropped
  (`CLAUDE_CODE_RESUME_SHOWS_CUT_OFF_CALLS` keeps them). Docs: env-vars page.
- Background work that ended with the old process shows as a note in the resumed transcript; Claude
  Code does not start a turn from those notes (sessions docs).

## Live proof (lead, 2026-12-08, Claude Code 2.1.339, hc 0.1.23)

In hc terminals, in a throwaway folder, on Haiku:

1. A session asked to count to 600, killed with `kill -9` while its request was in flight (the
   transcript held the prompt and no reply). Resumed with
   `env CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1 CLAUDE_CODE_RESUME_PROMPT='PROBE-CONTINUE: carry on.'
   claude --resume <id>`: the transcript gained the user message `PROBE-CONTINUE: carry on.` with
   no one typing, and the screen streamed numbers again. It came back on the default model, not
   Haiku: no reply had recorded a model.
2. A session that answered `DONE` and sat idle, killed with `kill -9`, resumed the same way: no new
   message; it stayed idle.

## Not proved yet

- `CLAUDE_PID` and `CLAUDE_ENV_FILE` in SubagentStart and SubagentStop hooks.
- That an `unset` line in `CLAUDE_ENV_FILE` takes a variable out of the Bash tool's environment.
- `input.cwd` and the session record's `cwd` for a `-w` start and after `/clear`.
- A real power cut or reboot end to end; the macOS paths.
