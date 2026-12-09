// The herdr-resume hook: plugin/dist/herdr-resume.js. Its logic and tests live in src/hooks/.
import { runHookEntry } from "../hooks/run";
import { herdrResumeHook } from "../hooks/specs/herdr-resume";

await runHookEntry(herdrResumeHook);
