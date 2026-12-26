/**
 * Where OmniRoute is installed on this machine, the systemd user unit that runs it (on Windows
 * the kit's own task does, `service-windows.ts`), and the gateway backend that talks to it.
 *
 * OmniRoute is not part of the plugin. A person installs it themselves, globally, and runs
 * it as a user service; the gateway talks to it as an ordinary backend. So nothing about one
 * machine is written here: the unit is found by looking for the user unit whose `ExecStart`
 * runs it, and the install is found from that unit's own command line — walking up from the
 * script systemd runs until a folder holds the package's manifest. With no unit, the global
 * install folders of Bun and npm are looked in, and the `omniroute` on PATH. npm on Windows has
 * no `lib` folder: its global packages are in `%APPDATA%\npm\node_modules` by default.
 *
 * Read only. Nothing here writes, restarts or installs anything.
 */

import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type CliPaths, tildify } from "../cli/paths";
import { type GatewayConfig, loadConfigFile } from "../gateway/config";
import { isLoopbackHost } from "../gateway/hosts";

/** The npm package name of the router the gateway's `omniroute` backend talks to. */
export const PACKAGE = "omniroute";

/** The same thing as a name in a sentence: `OmniRoute`. `PACKAGE` is for a command or a path. */
export const NAME = "OmniRoute";

/** One systemd user unit that runs a program. */
export interface UserUnit {
  /** `omniroute.service`. */
  name: string;
  /** Its file, under `~/.config/systemd/user/`. */
  file: string;
  /** The words of its `ExecStart`, quotes and backslashes undone. */
  argv: string[];
}

/** A package installed globally, and the package manager that owns it. */
export interface GlobalInstall {
  /** The package manager that put it there. */
  kind: "bun" | "npm";
  /** The folder holding the package: `…/node_modules/omniroute`. */
  folder: string;
  /** The program that updates it (the bun or npm owning that global root), or its name. */
  manager: string;
  /** The version in the package's own manifest. */
  version: string;
}

/** What was found; either side may be missing. */
export interface OmnirouteLookup {
  install: GlobalInstall | null;
  unit: UserUnit | null;
}

function tokenize(text: string): string[] {
  const words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let started = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "\\" && index + 1 < text.length) {
      word += text[index + 1] ?? "";
      index += 1;
      started = true;
      continue;
    }
    if (quote !== null) {
      if (char === quote) quote = null;
      else word += char;
      started = true;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) words.push(word);
      word = "";
      started = false;
      continue;
    }
    word += char;
    started = true;
  }
  if (started) words.push(word);
  return words;
}

/**
 * The words of an `ExecStart=` line. systemd allows a leading `-` (ignore failure), a
 * `@`/`+`/`!`/`:` prefix, and a leading `{ … }` object form; the plain line is what a unit
 * written by hand holds, and the object form is read for its `argv[]=` instead.
 */
export function execStartArgv(line: string): string[] {
  const value = line.slice(line.indexOf("=") + 1).trim();
  if (value.startsWith("{")) {
    const argv = /argv\[\]=(.*?)(?:;|}$)/.exec(value)?.[1]?.trim();
    return argv === undefined ? [] : tokenize(argv);
  }
  const stripped = value.replace(/^[-@+!:]+/, "");
  return tokenize(stripped);
}

/**
 * The `ExecStart=` words of a unit file, or null when it has none **or more than one**. Two
 * `ExecStart=` lines make the command line ambiguous (systemd runs both, and which one is
 * the program is not ours to guess), so the unit is left alone: `userUnits` skips it, and
 * `status` then says no unit runs OmniRoute instead of picking one at random.
 */
export function unitExecStart(text: string): string[] | null {
  const lines = text.split("\n").filter((line) => /^ExecStart=/.test(line.trim()));
  if (lines.length !== 1) return null;
  const first = lines[0];
  return first === undefined ? null : execStartArgv(first.trim());
}

/** True when an `ExecStart` word names a file inside the OmniRoute package. */
function namesOmniroute(word: string): boolean {
  return word.split(/[\\/]/).includes(PACKAGE) && /\.(mjs|cjs|js|ts)$/.test(word);
}

/** Every systemd user unit in `dir`, read; unreadable ones are skipped. */
export function userUnits(dir: string): UserUnit[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const units: UserUnit[] = [];
  for (const name of names.filter((entry) => entry.endsWith(".service")).sort()) {
    const file = join(dir, name);
    let argv: string[] | null;
    try {
      argv = unitExecStart(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (argv !== null) units.push({ argv, file, name });
  }
  return units;
}

/** The version in a package's manifest; null when the folder is not that package's. */
function versionOf(folder: string, name: string): null | string {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    const wanted = manifest as { name?: unknown; version?: unknown };
    if (wanted.name !== name || typeof wanted.version !== "string") return null;
    return wanted.version;
  } catch {
    return null;
  }
}

/**
 * The package folder a script belongs to: walk up from the script until a folder holds a
 * `package.json` naming this package. Null when nothing on the way does.
 */
export function packageFolderOf(script: string, name: string): null | string {
  let dir = dirname(script);
  for (let step = 0; step < 8; step += 1) {
    // `join` writes the folder with this system's own slashes.
    if (versionOf(dir, name) !== null) return join(dir);
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/**
 * Which package manager owns a global install folder, and the program that updates it. Either
 * slash is read.
 *
 *   - `<prefix>/install/global/node_modules/<name>` — Bun's global folder; the bun is
 *     `<prefix>/bin/bun` (`bun.exe` on Windows).
 *   - `<prefix>/lib/node_modules/<name>` — npm's global folder; the npm is
 *     `<prefix>/bin/npm`.
 *   - `<prefix>\node_modules\<name>` with `<prefix>\<name>.cmd` beside it — npm's global folder
 *     on Windows, where the commands sit in the prefix itself; the npm is `<prefix>\npm.cmd`.
 *
 * Null for any other shape: a package under a project's own `node_modules` is not a global
 * install, and updating it would change the wrong thing.
 */
export function globalRootOf(
  folder: string,
  which: (command: string) => null | string,
): { kind: "bun" | "npm"; manager: string } | null {
  const bun = /^(.*)[\\/]install[\\/]global[\\/]node_modules[\\/][^\\/]+$/.exec(folder);
  if (bun !== null) {
    const prefix = bun[1] ?? "";
    const own = ["bun", "bun.exe"].map((name) => join(prefix, "bin", name)).find(existsSync);
    return { kind: "bun", manager: own ?? which("bun") ?? "bun" };
  }
  const npm = /^(.*)[\\/]lib[\\/]node_modules[\\/][^\\/]+$/.exec(folder);
  if (npm !== null) {
    const prefix = npm[1] ?? "";
    const own = join(prefix, "bin", "npm");
    return { kind: "npm", manager: existsSync(own) ? own : (which("npm") ?? "npm") };
  }
  const [, prefix, name] = /^(.*)[\\/]node_modules[\\/]([^\\/]+)$/.exec(folder) ?? [];
  if (prefix !== undefined && name !== undefined && existsSync(join(prefix, `${name}.cmd`))) {
    const own = join(prefix, "npm.cmd");
    return { kind: "npm", manager: existsSync(own) ? own : (which("npm") ?? "npm") };
  }
  return null;
}

/** The folders outside the home a global install may sit in, without the package's own folder. */
export const SYSTEM_PACKAGE_FOLDERS: readonly string[] = [
  join("/usr", "local", "lib", "node_modules"),
  join("/usr", "lib", "node_modules"),
];

/** The folders a global install of `name` may be in when no unit says where it is. */
function guessFolders(
  env: Record<string, string | undefined>,
  home: string,
  systemFolders: readonly string[],
): string[] {
  const bunInstall = env.BUN_INSTALL ?? join(home, ".bun");
  return [
    join(bunInstall, "install", "global", "node_modules", PACKAGE),
    join(home, ".local", "share", "bun", "install", "global", "node_modules", PACKAGE),
    // npm's global folder on Windows; only Windows sets `APPDATA`.
    ...(env.APPDATA ? [join(env.APPDATA, "npm", "node_modules", PACKAGE)] : []),
    ...systemFolders.map((folder) => join(folder, PACKAGE)),
  ];
}

/**
 * The folder the `omniroute` on PATH belongs to, when there is one: its link target's own
 * folder (a Bun global install links into `…/install/global/node_modules/omniroute`), or the
 * package beside it (npm on Windows puts `omniroute.cmd` next to `node_modules`).
 */
function fromPath(which: (command: string) => null | string): null | string {
  const found = which(PACKAGE);
  if (found === null) return null;
  try {
    const real = realpathSync(found);
    const beside = join(dirname(real), "node_modules", PACKAGE);
    return versionOf(beside, PACKAGE) === null ? packageFolderOf(real, PACKAGE) : beside;
  } catch {
    return null;
  }
}

/** Where OmniRoute is installed, and the user unit that runs it. Reads; changes nothing. */
export function findOmniroute(options: {
  paths: CliPaths;
  env: Record<string, string | undefined>;
  which: (command: string) => null | string;
  /**
   * The folders outside the home a global install may sit in (`SYSTEM_PACKAGE_FOLDERS` by
   * default). A test passes none, so it never reads the machine's own `/usr` folders and
   * finds an OmniRoute that has nothing to do with it.
   */
  systemFolders?: readonly string[] | undefined;
}): OmnirouteLookup {
  const { paths, env } = options;
  const units = userUnits(dirname(paths.routerUnitFile));
  const unit =
    units.find((entry) => entry.argv.some(namesOmniroute)) ??
    units.find((entry) => entry.argv.some((word) => word.includes(PACKAGE))) ??
    null;

  const script = unit?.argv.find(namesOmniroute) ?? null;
  const fromUnit = script === null ? null : packageFolderOf(script, PACKAGE);
  const candidates = [
    fromUnit,
    fromPath(options.which),
    ...guessFolders(env, paths.home, options.systemFolders ?? SYSTEM_PACKAGE_FOLDERS),
  ].filter((folder): folder is string => folder !== null);

  for (const folder of candidates) {
    const version = versionOf(folder, PACKAGE);
    if (version === null) continue;
    const root = globalRootOf(folder, options.which);
    if (root === null) continue;
    return { install: { ...root, folder, version }, unit };
  }
  return { install: null, unit };
}

/** The port of an address on this machine; null for an address elsewhere, or none at all. */
export function localPort(baseUrl: string): null | number {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  if (!isLoopbackHost(url.hostname)) return null;
  return url.port === "" ? 80 : Number(url.port);
}

/**
 * The gateway backend that talks to this OmniRoute: the one whose name is the package name,
 * else one on this machine whose port the unit mentions (`PORT=` in its own text or in an
 * `EnvironmentFile=`). Null when the config has none: `status` still works, and the update
 * skips its health check with a line saying so.
 */
export function omnirouteBackend(
  config: { backends: Record<string, { apiKey: string; baseUrl: string }> },
  unit: null | UserUnit,
  readFile: (path: string) => null | string,
): null | { apiKey: string; baseUrl: string; name: string } {
  const named = Object.entries(config.backends)
    .filter(([name]) => name === PACKAGE)
    .map(([name, backend]) => ({ ...backend, name }));
  const first = named[0];
  if (first !== undefined) return first;

  const text = unit === null ? "" : (readFile(unit.file) ?? "");
  const ports = new Set<number>();
  for (const match of text.matchAll(/(?:^|[^A-Z_])(?:PORT|OMNIROUTE_PORT)=["']?(\d{2,5})/g)) {
    ports.add(Number(match[1]));
  }
  for (const match of text.matchAll(/^EnvironmentFile=-?(.+)$/gm)) {
    const path = (match[1] ?? "").trim().replace(/^["']|["']$/g, "");
    const fromFile = readFile(path) ?? "";
    for (const port of fromFile.matchAll(/^(?:PORT|OMNIROUTE_PORT)=(\d{2,5})/gm)) {
      ports.add(Number(port[1]));
    }
  }
  for (const [name, backend] of Object.entries(config.backends).sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const port = localPort(backend.baseUrl);
    if (port !== null && ports.has(port)) return { ...backend, name };
  }
  return null;
}

/** A file's text, or null: used for the unit and its `EnvironmentFile`, which may be gone. */
function readOrNull(path: string): null | string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The gateway's config and the backend in it that talks to OmniRoute. Null with no config, and
 * with one that cannot be read: that is `gateway status`'s to report.
 */
export function configuredBackend(
  paths: CliPaths,
  unit: null | UserUnit,
): null | { backend: ReturnType<typeof omnirouteBackend>; config: GatewayConfig } {
  if (!existsSync(paths.gatewayConfigFile)) return null;
  try {
    const config = loadConfigFile(paths.gatewayConfigFile);
    return { backend: omnirouteBackend(config, unit, readOrNull), config };
  } catch {
    return null;
  }
}

/** One line describing where it is, for `status` and the portal. */
export function installLine(install: GlobalInstall, home: string): string {
  return `${PACKAGE} ${install.version} installed at ${tildify(install.folder, home)} (a global ${install.kind} install)`;
}

/** True when this user may write in `dir`. */
function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * True when this user can really replace the package in that folder. Checked **before** a
 * version is recorded or installed: a global install under a root-owned prefix (`npm i -g`
 * as root, a package under `/usr/lib/node_modules`) fails with EACCES halfway through, and
 * the put-back of a "failed" update fails the same way, which reads as a broken update
 * though nothing ever changed. The folder and the one holding it both have to be writable:
 * the manager writes the package's files and replaces the folder itself.
 */
export function installIsWritable(install: GlobalInstall): boolean {
  return writable(install.folder) && writable(dirname(install.folder));
}
