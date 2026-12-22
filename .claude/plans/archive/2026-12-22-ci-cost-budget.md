# Spend CI by design: one push per plan, drafts, no paid red runs

**Summary.** Every CI run now costs money per vCPU-minute, and the cost is pushes × runs. The
kit's shipped instructions will make Claude push a plan once, after the local full check; keep a
pull request a draft while work is still coming; never push past a failing or skipped local check;
re-run a flake on the same commit; start no costly tier without a reason; and say what a run
costs when the project names its prices. Instruction text only: no hook, no config field.

## Context

The owner asked (2026-12-22, relayed by another session, confirmed by the person in this session)
that Claude keep CI cost down by design. Facts from one project's move to a paid runner:

- About $0.16 to $0.58 a run by tier. Before the redesign, 10,885 jobs for 296 merged pull
  requests in 19 days; 22 branches made 41% of the runs.
- Every push to a pull request reruns the whole fast set, with no result cache: the number of
  pushes is the lever.
- 125 of 213 red runs failed a check the local pre-push hook catches. A push past the hook, or a
  hook missing a check, becomes a paid red run.
- Runs Claude starts without noticing: "Update branch" or a merge or rebase from main then a push,
  one push per review fix, a pull request opened before the work is done, a stacked pull request
  whose base moved, a ready mark, a label, a retarget.

The person chose (2026-12-22): plan it now; a project writes its CI prices and costly triggers in
its own add-on text (`.claude/cc-smart-dev-kit/commit.md`), not a config field.

## What the kit says today (code exploration)

- `plugin/skills/commit/SKILL.md` § Pushing is **the one home** for push timing ("Pushes cost CI,
  so time them"): it already batches a round's fixes into one push after the local full check and
  keeps one ship point per session. This plan sharpens it there.
- **Contradiction 1:** `commit` § Steps' table (`allowPush = true` row) and `build` § 5 ("After each
  merged phase, push the plan branch when `allowPush` is on") push a plan branch once per phase.
- **Contradiction 2:** `verify-change` § 4 lets a push skip the hook with `--no-verify` on a busy
  machine. Its three conditions already require a green full check on the exact commit, so it is
  no red push, but it reads as permission to skip, and it names one flag only.
- `openPr` already offers `off`, `draft` and `ready` (`src/workflow/schema.ts`); the person's own
  value here is `ready`. Nothing says a pull request opened before its work is complete stays a draft.
- Nothing says how to treat a flake, a costly tier or label, a branch update from the base, or a
  stacked pull request whose base moves, and nothing reports a run's cost.
- `plugin/instructions/core.md` is at 130 of its 140-line budget: it gets no new line.
- The one guard is `job-route` (owner, 6.0.0): this plan adds no hook. A rule for Claude is an
  instruction in `plugin/` (`.claude/rules/hooks-guards.md`).

## Approach

All rules land in their one home, `commit` § Pushing, unless named otherwise; the other skills
point there.

1. **One push per plan.** A planned build pushes the plan branch once: after round 2 of its review,
   its fixes and the full check, right before the pull request opens. Phases merge locally; no push
   per phase. Earlier only when the person asks. (`build` § 5 and the `allowPush` row change to
   point at § Pushing.)
2. **Batch after it opens.** Kept and sharpened: every fix of a round (review findings, a CI
   failure, a late finding) is committed locally, the full check runs, one push. Never one push per
   finding.
3. **Drafts while work is still coming.** A pull request that opens before its work is complete
   (the person asks to see it, a stack needs it) opens as a draft whatever `openPr` says, and is
   marked ready once, when the work is done and checked. `openPr` still decides the end state.
   (`commit` § Pushing, and `pull-request` one line.)
4. **No paid red run.** Never push a commit whose local check has not passed on that exact commit;
   never skip the push hook to get a failing push out (`--no-verify`, a hook runner's own skip
   variable such as `LEFTHOOK=0` or `HUSKY=0`, `SKIP=`). The busy-machine skip in `verify-change`
   § 4 stays, reworded as the one exception: the same full check passed on that exact commit. A
   check CI runs that the hook does not is a finding for the person (the hook is missing it), not a
   reason to let CI find it.
5. **Starts nobody notices.** Update a branch from its base (GitHub's "Update branch", a merge or
   rebase then a push) only when its pull request is about to merge, a conflict or a required check
   asks for it, or the person says so; never across many open pull requests at once. A stacked pull
   request reruns when its base moves: push its update once, after the base settled. A retarget, a
   ready mark and a label start runs too.
6. **Flakes.** A red run whose failure does not touch the change and passes locally: re-run the
   failed jobs on the same commit (`gh run rerun <run-id> --failed`), never a new push or an empty
   commit. Once. Red again: it is a failure; fix it like one.
7. **Costly tiers.** Never dispatch a bigger CI tier or add a label that widens CI without a reason
   the person would accept (the change touches what only that tier tests, or the person asks); a
   scheduled run covers the rest. The project's add-on names its tiers and labels.
8. **Cost, when it matters.** When the project's `commit.md` add-on gives CI prices, say what a
   run you start costs (one line, with the pushes so far), and save a CI-cost decision (a skipped
   full tier, a deferred branch update, a re-run) as a `Ruling:` note on its task (`tasks` skill,
   one line).
9. **Docs.** `docs/design/workflow.md` (the push and pull request flow), and the CHANGELOG through
   the lead.

## Files to change

- `plugin/skills/commit/SKILL.md` — § Pushing (rules 1 to 8, the one home), the `allowPush` row.
- `plugin/skills/build/SKILL.md` — § 5 (no push per phase; § 6 points at § Pushing).
- `plugin/skills/verify-change/SKILL.md` — § 4 (the skip rule reworded as the one exception).
- `plugin/skills/pull-request/SKILL.md` — one line: draft until the work is done.
- `plugin/skills/tasks/SKILL.md` — one line: a CI-cost decision is a `Ruling:` note.
- `plugin/skills/plan-task/SKILL.md` — § 5 stacked plans: a moved base reruns the stack's CI.
- `docs/design/workflow.md` — the push section.

Main session (`plans.mergeFiles`): version (minor, above whatever main holds then), `CHANGELOG.md`,
`plugin/dist/` (the version is baked into `cli.js`).

## Patterns to follow

- One home per rule (`check:duplicates` fails a 12-word sentence repeated across `plugin/`); other
  skills point at `commit` § Pushing by name.
- Neutral: no project, vendor or price of a real project in `plugin/`; examples are generic
  (`a full tier`, `ci:full` only as an example label in a project's add-on, never in a rule).
- Plain words, short sentences; the size budgets of `cc-smart-dev-kit:rules-maintainer`.

## Edge cases

- **A project whose CI runs on branch pushes too** (not only pull requests): rule 1 already pushes
  once; § Pushing's "read the CI triggers" stays.
- **A project with no CI**: nothing costs; the rules still hold (they cost nothing).
- **A plan child** (herdr): it pushes its plan once, the same rule; its lead's report is unchanged.
- **A follow-up child**: already ships at the one ship point; unchanged.
- **The person asks for an early push or an early pull request**: allowed; the pull request is a
  draft (rule 3).
- **The busy-machine skip**: still allowed only on the exact green commit; reworded, not removed.
- **A flake that is a real failure**: one re-run only; rule 6 makes the second red a failure.
- **No prices in the add-on**: no cost line; rules 1 to 7 still hold.
- **Away mode**: rules only reduce pushes; nothing asks the person.
- **Contradictions left elsewhere**: the rules-maintainer greps `plugin/` for "push" before and
  after, and lists every line that still pushes per phase or skips a hook.

## What could break

Readers of `commit` § Pushing: `build`, `review`, `herdr` (follow-up child, plan child),
`verify-change`, `pull-request`. Their pointers must still name a heading that exists
(`check:docs`). No code reads these files.

## A simpler approach?

A hook that refuses a push. Refused: the owner's ruling keeps one guard (`job-route`), and a push
rule needs judgment (is the work complete, did the check run on this commit) that a hook cannot see.

## Rollback

Revert the pull request; release a new version with the old text (`release` skill).

## How we prove it

- `bun run check:duplicates`, `check:docs`, `check:neutral`, `check:core-lines` (unchanged at 130).
- A grep of `plugin/` before and after for per-phase pushes and hook skips: the after list is
  empty or each line is the one exception.
- The plan's two review rounds (`cc-smart-dev-kit:review-split`, `risky: true`: instructions every
  session loads), tracks: accuracy against the kit's real settings and commands; one home and
  contradictions across `plugin/skills`; neutrality and plain words.
- The full check (`bun run check`) and both `claude plugin validate` in the main session.
- The person: on the next plan, CI runs once per plan and once per fix round.

## Homes

- `commit` § Pushing stays the one home of push timing; every other skill points to it.
- No new code, no new export.

## Phases

- **`push`: Push: one push per plan, drafts, no paid red run.** `cc-smart-dev-kit:rules-maintainer`,
  `sonnet`, `high` (instruction text in many skills; the review rounds are the last check). Steps:
  § Pushing and the `allowPush` row; `build` § 5; `verify-change` § 4; `pull-request`, `tasks` and
  `plan-task` lines; `docs/design/workflow.md`; the before-and-after grep and the checks.
