/**
 * The real readers behind `runWeight` (`classify.ts`): the folder's `package.json` scripts, its
 * files and the script files a line hands words to. The route hook and `job run` both weigh a
 * line against the disk this way, so the readers are wired in one place and a line is judged the
 * same where it is routed and where it runs.
 */

import type { WeightSource } from "./classify";
import { fileExistsIn, packageScripts } from "./package-scripts";
import { readScriptIn } from "./script-file";

/** A `WeightSource` that reads the disk, for a line that runs in `folder`. */
export function diskWeightSource(folder: string): WeightSource {
  return { folder, isFile: fileExistsIn, scriptsIn: packageScripts, scriptText: readScriptIn };
}
