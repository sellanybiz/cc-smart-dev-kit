import { type ResumeFacts, resumeReport } from "../herdr-resume";
import type { HookSpec } from "../run";

/**
 * What a restart needs to bring a Claude session back (`herdr-resume.ts`): a session in a Herdr
 * terminal tells the core how, and one in a plain terminal keeps a record, its end marked at
 * SessionEnd. **Machine-wide**: the terminal and its core belong to the person, not to a project,
 * so it works with no `cc-smart-dev-kit.json`, outside git and with a broken file alike (a lead
 * whose pane starts in the home folder must still come back). A project that runs its own copy
 * lists the name in `ownHooks`. It touches no worktree, the one kind of plugin SubagentStart and
 * SubagentStop entry `hooks.md` allows, and it answers nothing on stdout: one stderr line when
 * the record or the report cannot be made, exit 0. SessionEnd runs before the frame's git and
 * project steps, so its end is written whatever `ownHooks` says (it only marks a record that is
 * already there).
 */
export function herdrResumeSpec(facts?: ResumeFacts): HookSpec {
  return {
    name: "herdr-resume",
    events: [
      "SessionStart",
      "UserPromptSubmit",
      "SubagentStart",
      "SubagentStop",
      "Stop",
      "CwdChanged",
      "SessionEnd",
    ],
    beforeProject: (input, event, context) =>
      event === "SessionEnd" ? resumeReport(input, event, context, facts) : null,
    onConfigProblem: (_message, input, event, checkout, context) =>
      resumeReport(input, event, context, facts, checkout),
    outsideGit: (input, event, _why, context) => resumeReport(input, event, context, facts),
    run: ({ input, event, project, ...context }) =>
      resumeReport(input, event, context, facts, project),
  };
}

export const herdrResumeHook: HookSpec = herdrResumeSpec();
