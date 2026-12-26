/**
 * A folder as a test expects a `Read(//…)` rule to name it: with `/`, and a Windows drive as
 * `/c`. A folder of Linux or macOS is named as it is.
 */
export function ruleFolder(folder: string): string {
  return folder
    .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
    .replaceAll("\\", "/");
}
