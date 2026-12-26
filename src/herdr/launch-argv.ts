/**
 * The one place that picks how `claude` is started on a platform, for a start, a resume and a
 * relaunch alike. Linux and macOS give Claude its variables as words of `env`, and a start goes
 * through the person's login shell. Windows has no `env` and no `sh`: hc starts `claude` itself,
 * and the variables travel in `--settings` (`env`), so nothing of the kit runs above the session.
 * Pure and zod-free: the `herdr-resume` hook imports it through `resume.ts`.
 */

export const LOGIN_SHELL_SCRIPT = `case "\${SHELL##*/}" in sh|bash|zsh|dash|ksh) exec "$SHELL" -lic 'exec "$0" "$@"' "$@";; *) exec sh -lc 'exec "$0" "$@"' "$@";; esac`;

/** `argv` run by the login shell of a Linux or macOS machine, whose `PATH` then finds it. */
export function loginShellArgv(...argv: string[]): string[] {
  return ["sh", "-c", LOGIN_SHELL_SCRIPT, "kit", ...argv];
}

/** A command as hc is given it to start a terminal: through the login shell where there is one. */
export function terminalArgv(platform: NodeJS.Platform, argv: readonly string[]): string[] {
  return platform === "win32" ? [...argv] : loginShellArgv(...argv);
}

/** What one launch of `claude` carries. */
export interface ClaudeLaunch {
  /**
   * The variables of Claude's process, or null for a launch that sets none. Linux and macOS write
   * them as words of `env` (an empty set is a bare `env`), Windows in `--settings`.
   */
  env: Readonly<Record<string, string>> | null;
  /** The arguments that stand before the settings (`--resume <id>`). */
  head: readonly string[];
  /** A folder the session reads with no prompt, and does nothing else there; null for none. */
  readFolder: string | null;
  /** The arguments after the settings. */
  args: readonly string[];
}

/**
 * The permissions that let a session read one folder with no prompt. A rule names an absolute
 * path with two slashes, and a Windows drive as `//c/`; it is a gitignore pattern, so a pattern
 * character in the folder's name is escaped. It goes in `--settings` and not in `--allowedTools`,
 * which splits a rule at a `)` in the folder's name.
 */
function readPermissions(folder: string): { allow: string[] } {
  const path = /^[A-Za-z]:[\\/]/.test(folder)
    ? `/${folder.charAt(0).toLowerCase()}${folder.slice(2).replaceAll("\\", "/")}`
    : folder;
  const literal = path.replace(/[\\[\]*?]/g, "\\$&");
  return { allow: [`Read(/${literal}/**)`] };
}

/**
 * Settings as JSON that a Windows command line carries whole: each character that `cmd`, a `.cmd`
 * file or PowerShell could act on, and each one outside printable ASCII, is written as a JSON
 * `\uXXXX` escape. Such a character stands only inside a string, so Claude Code reads the same
 * value back.
 */
function commandLineJson(settings: object): string {
  return JSON.stringify(settings).replace(
    /[^\x20-\x7e]|[!%&;<>^|]/g,
    (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** The command that starts `claude` on `platform`, as hc runs it. */
export function launchArgv(platform: NodeJS.Platform, launch: ClaudeLaunch): string[] {
  const { env, head, readFolder, args } = launch;
  const permissions = readFolder === null ? null : { permissions: readPermissions(readFolder) };
  if (platform === "win32") {
    const settings = {
      ...(env !== null && Object.keys(env).length > 0 ? { env } : {}),
      ...permissions,
    };
    const flags = Object.keys(settings).length > 0 ? ["--settings", commandLineJson(settings)] : [];
    return ["claude", ...head, ...flags, ...args];
  }
  const words =
    env === null ? [] : ["env", ...Object.entries(env).map(([name, value]) => `${name}=${value}`)];
  const flags = permissions === null ? [] : ["--settings", JSON.stringify(permissions)];
  return [...words, "claude", ...head, ...flags, ...args];
}
