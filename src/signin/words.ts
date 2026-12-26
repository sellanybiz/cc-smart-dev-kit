/** `signin`'s usage text: the help table and the command read it. */
import { COMMAND } from "../build-info/names";
import { SIGNIN_TASK_NAME } from "./task";

export const SIGNIN_USAGE_LINE = `Usage: ${COMMAND} signin on | off | status | skip
       ${COMMAND} signin run [--dry-run]`;

export const SIGNIN_USAGE = `${SIGNIN_USAGE_LINE}

Windows only. At your sign-in, Herdr's sessions and the Claude sessions that were open in
a terminal come back by themselves. A turn that was cut off goes on.

  on       turn it on (a Scheduled Task named ${SIGNIN_TASK_NAME})
  off      turn it off
  status   whether it is on, and what the last run did
  skip     pass over the next run
  run      what the task does now; --dry-run says what it would open and opens nothing`;
