/**
 * The real readers behind `runWeight` (`classify.ts`): the folder's `package.json` scripts, its
 * files and the script files a line hands words to. The route hook and `job run` both weigh a
 * line against the disk this way, so the readers are wired in one place and a line is judged the
 * same where it is routed and where it runs.
 */

import { homedir } from "node:os";
import { resolve } from "node:path";
import type { WeightSource } from "./classify";
import { fileExistsIn, packageScripts } from "./package-scripts";
import { readScriptIn } from "./script-file";

/**
 * A `WeightSource` that reads the disk, for a line that runs in `folder`. `home` is the folder a
 * script path that starts with `~/` is read from (the machine's own by default). A script file is
 * read once for the life of the source: the route asks about one line up to four times, and each
 * question reads the same wrapper.
 */
export function diskWeightSource(folder: string, home: string = homedir()): WeightSource {
  const texts = new Map<string, string | null>();
  return {
    folder,
    isFile: fileExistsIn,
    scriptsIn: packageScripts,
    scriptText: (from, path) => {
      const key = path.startsWith("~/") ? `${home}\0${path}` : resolve(from, path);
      if (!texts.has(key)) texts.set(key, readScriptIn(from, path, home));
      return texts.get(key) ?? null;
    },
  };
}
