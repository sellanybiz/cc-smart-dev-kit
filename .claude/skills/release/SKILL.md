---
name: release
description: Ship a new version of the cc-smart-dev-kit plugin — pick the semver step, bump plugin.json, build, run every check and both validates, open the pull request, merge as `allowMerge` says, then update one machine and run doctor. Also covers a rollback. Use for "release", "bump the version", "ship the plugin", "roll back".
---

# Release the `cc-smart-dev-kit` plugin

The kit's own background update installs a new patch or minor version on every machine
within the hour (a major version waits for each person's `cc-smart-dev-kit update`). So a
release reaches everyone without a further step: check it well before the merge.

## 1. Pick the version step (semver)

The version is `version` in `plugin/.claude-plugin/plugin.json`, `MAJOR.MINOR.PATCH`.

| Step | When |
|---|---|
| **patch** | A fix. No new field, command or behaviour a project must know about. |
| **minor** | Something new that breaks nothing: a command, a hook, a skill, an optional `cc-smart-dev-kit.json` field (`.claude/rules/cc-smart-dev-kit-json.md`). |
| **major** | Something that breaks a project or a machine: a `cc-smart-dev-kit.json` field removed, renamed or narrowed; a command removed; a managed file's format changed. Only with the owner's yes. |

A project that needs the new version raises `requires` in its own `cc-smart-dev-kit.json`. Say in
the pull request which version a project should require for the new part.

## 2. Bump and build

1. Change `version` in `plugin/.claude-plugin/plugin.json`. Change nothing else there.
   Then the installers' own copy: `INSTALLER_VERSION` in `install.sh` and `$InstallerVersion`
   in `install.ps1`. Each installer is fetched alone from `main` and refuses an installed CLI
   older than its number, so it cannot read `plugin.json`; `scripts/install.test.ts` fails
   until the three match.
2. `bun run build`. The version is baked into `plugin/dist/cli.js`, so the bundle
   changes even when no code did.

CI enforces the bump: a pull request that changes anything under `plugin/` (a rebuilt
bundle counts) must raise `version` (`scripts/check-version-bump.ts`). Claude Code keys
installs and updates by the version, so a change without a bump never reaches a user.

## 3. Check

```sh
bun run check
claude plugin validate plugin --strict
claude plugin validate . --strict
```

All three must pass. `bun run check` runs the type check, Biome, the neutrality check
(`check:neutral`), the duplicate-sentence check (`check:duplicates`), the general
instructions' line budget (`check:core-lines`), the tests and the bundle check
(`build:check`), in CI's order (`package.json`, the `check` script). Fix a failure at its
cause; never skip a check.

The docs stay true in the same change (`.claude/CLAUDE.md` § Docs): a release that changes a
command or a `cc-smart-dev-kit.json` field updates `README.md`, one that changes how a part works
updates `docs/design.md`, and one that relies on a new Claude Code behaviour adds its row to
`docs/claude-code-contract.md` — before the pull request, never after it.

The second opinion, once, before the first push (`plugin/instructions/core.md` § Review): the
read-only `cc-smart-dev-kit:senior-engineer` agent, for anything beyond a small fix. A release is a risky
change set there, so the reviewer runs on `opus` at `xhigh`. A release that only raises the
version and rebuilds the bundle counts as a small fix.

## 4. Pull request

1. Commit `plugin.json` and `plugin/dist/` with the change that needs them.
2. Run `cc-smart-dev-kit issue fixed --base main --head <the release branch>` before opening
   the pull request. Paste its `Fixes #<n>` lines into the body. No output and exit 0 means
   nothing waits; exit 1 means the list could not be read, so record the reason under
   "Still owed". Never treat a failed read as an empty list.

   The command's contract is in `README.md` (the `issue fixed` row) and
   `docs/design/issues.md` § Resolved when it ships.
3. Open a pull request into `main`. In its body: what changed for a user, the version
   step and why, the `Fixes #<n>` lines from step 2, and anything a user must run
   (`cc-smart-dev-kit setup`, a restart).
   The router changed (`plugin/dist/router.js` differs from the last release, which is
   `main`: `git diff origin/main -- plugin/dist/router.js`)? Say so in the body: each
   machine with the gateway runs `cc-smart-dev-kit gateway setup`, which asks before it restarts
   the router (a restart cuts the answers in flight). A version bump alone does not
   change `router.js`: the router takes no baked version (`src/build-info/names.ts`).
4. Wait for CI to go green.
5. **The merge follows `allowMerge`** (`cc-smart-dev-kit workflow show`). On,
   every CI job is green and `cc-smart-dev-kit workflow merge-check <pr>` exits 0: merge, with no
   question. Look at the jobs yourself (`gh pr checks <pr>`): `merge-check` reads only the required
   ones, not the Windows `suite` and `tasks`. Any other result: leave it open and say why. Off: ask
   the owner once, and merge on their yes. **A major version always waits for the owner's yes**, also
   while they are away. A merge is a release (the top of this page).

## 5. After the merge, on one machine

```sh
claude plugin marketplace update cc-smart-dev-kit
claude plugin update cc-smart-dev-kit@cc-smart-dev-kit
cc-smart-dev-kit doctor
```

A machine still on 0.2.x (the version before the name change) takes a different path:
add this marketplace, install this plugin, then run the new plugin's `dist/cli.js` with
`bun --no-env-file --config=<that version's bunfig.toml>` - `cc-smart-dev-kit` does not
exist there yet, the old launcher is the only one, and without the flags bun would load the
working folder's `.env` files and run its `bunfig.toml`:

```sh
plugin="$HOME/.claude/plugins/cache/cc-smart-dev-kit/cc-smart-dev-kit/<version>"
claude plugin marketplace add <owner>/cc-smart-dev-kit
claude plugin install cc-smart-dev-kit@cc-smart-dev-kit
bun --no-env-file --config="$plugin/bunfig.toml" "$plugin/dist/cli.js" migrate
```

That moves everything the old version wrote (`README.md` § Moving from anymodel).

Then restart Claude Code: an update makes a new version folder, and a running session
keeps the old one. After the restart:

- `cc-smart-dev-kit version` prints the new version;
- `cc-smart-dev-kit doctor` is all `✓`;
- when the release changed what `setup` manages, run `cc-smart-dev-kit setup --dry-run`, read
  the change, then `cc-smart-dev-kit setup`;
- when the release changed the router, and this machine runs the gateway: `doctor` says
  the router copy is not this version's; run `cc-smart-dev-kit gateway setup` (it asks before the
  restart).

Something wrong? Roll back (below) before other machines start.

## Rollback

Release a **new, higher** version with the old behaviour: revert the change, bump
`patch`, and follow this skill from step 2. Never publish a lower version number, never
force-push `main`, and never edit a version folder on a machine. Claude Code moves every
machine forward to the new version, which is the one path they all take.

A revert must not drop the code that removes a key the kit wrote into a person's settings
(`gateway off`'s, `setup`'s, a `RETIRED_…` list): keep it as a retirement, or the reverted
version leaves that key behind with no command that takes it out but `restore`.
