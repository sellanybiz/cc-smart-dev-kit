import { type ResumeFacts, resumeReport } from "../herdr-resume";
import type { HookSpec } from "../run";

/**
 * How a Claude session in a Herdr terminal tells the core to bring it back (`herdr-resume.ts`).
 * **Machine-wide**: the terminal and its core belong to the person, not to a project, so it
 * reports with no `cc-smart-dev-kit.json`, outside git and with a broken file alike (a lead
 * whose pane starts in the home folder must still come back). A project that runs its own copy
 * lists the name in `ownHooks`. It touches no worktree, the one kind of plugin SubagentStart and
 * SubagentStop entry `hooks.md` allows, and it answers nothing on stdout: one stderr line when
 * the record or the report cannot be made, exit 0.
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
    ],
    onConfigProblem: (_message, input, event, _checkout, context) =>
      resumeReport(input, event, context, facts),
    outsideGit: (input, event, _why, context) => resumeReport(input, event, context, facts),
    run: ({ input, event, ...context }) => resumeReport(input, event, context, facts),
  };
}

export const herdrResumeHook: HookSpec = herdrResumeSpec();
