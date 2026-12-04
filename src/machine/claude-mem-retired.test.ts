/**
 * What an older setup left in claude-mem's settings, and taking it back. Every take-over is
 * written into `owned.json` by hand (`writeOwnedRecords`), in the shape the reader still knows:
 * the writer that made them is gone. No test sets a take-over up through `applyManagedJson`.
 */
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { hashOf, type OwnedRecord } from "../setup/managed-json";
import { restore } from "../setup/restore";
import { backupFile, listBackups, readChanged, writeManagedFile } from "../setup/write";
import { takenOverRecord, takenSecretRecord, writeOwnedRecords } from "../testing/owned-records";
import { tempDir } from "../testing/temp";
import {
  CLAUDE_MEM_RETIRED_IN,
  claudeMemLeftoverCheck,
  claudeMemLeftovers,
  incompleteTakeBack,
  takeBackClaudeMem,
} from "./claude-mem-retired";

/** One machine: a temp home, its paths, and the files a test reads and writes. */
function machine() {
  const home = tempDir("claude-mem-retired");
  const configDir = join(home, ".claude");
  const paths = cliPaths({ HOME: home, CLAUDE_CONFIG_DIR: configDir });
  mkdirSync(paths.stateDir, { recursive: true });
  const file = join(home, ".claude-mem", "settings.json");
  const choicesFile = join(paths.stateDir, "claude-mem-choices.json");
  /** Writes a settings file as claude-mem keeps it. */
  const settingsAt = (target: string, settings: unknown) => {
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, `${JSON.stringify(settings, null, 2)}\n`);
  };
  /** The files whose bytes a dry run must not change. */
  const state = (...extra: string[]) =>
    [
      file,
      join(paths.stateDir, "owned.json"),
      join(paths.stateDir, "changed.json"),
      choicesFile,
      ...extra,
    ].map((path) => (existsSync(path) ? readFileSync(path, "utf8") : null));
  const backupFiles = () => {
    const dir = join(paths.stateDir, "backups");
    return existsSync(dir)
      ? readdirSync(dir, { recursive: true })
          .map(String)
          .filter((name) => name.includes(".bak-"))
      : [];
  };
  const settings = (target = file) => JSON.parse(readFileSync(target, "utf8"));
  const owned = () => JSON.parse(readFileSync(join(paths.stateDir, "owned.json"), "utf8"));
  /** A path the way setup prints it. */
  const short = (path: string) => path.replace(home, "~");
  const backups = `${short(paths.stateDir)}/backups/${encodeURIComponent(file)}/`;
  /** The newest backup of `target`, the way setup prints it: the copy a real run just made. */
  const newestBackup = (target = file) => {
    const newest = listBackups(paths.stateDir, target).at(-1)?.path;
    if (newest === undefined) throw new Error("the run made no backup");
    return short(newest);
  };
  /** The line a real run prints about the copy it made. */
  const copyLine = (target = file) =>
    `  ${short(target)}: a copy of the file as it was is in ${newestBackup(target)}`;
  return {
    backupFiles,
    backups,
    newestBackup,
    copyLine,
    choicesFile,
    file,
    home,
    owned,
    paths,
    settings,
    settingsAt,
    short,
    state,
  };
}

const SHORT = "~/.claude-mem/settings.json";
const START_BLOCKS = [
  "CLAUDE_MEM_WORK_STATE_ENABLED",
  "CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED",
] as const;
const API_KEY = "CLAUDE_MEM_OPENAI_COMPAT_API_KEY";
const BASE_URL = "CLAUDE_MEM_OPENAI_COMPAT_BASE_URL";
const OWN_KEY = "sk-own-PLANTED-0001";
const KIT_KEY = "sk-kit-PLANTED-0002";
const THIRD_KEY = "sk-third-PLANTED-0003";
const OWN_URL = "https://own.example/v1";
const KIT_URL = "http://127.0.0.1:18434/v1";

/** What a person who keeps claude-mem is told, once, when a file changed. */
const KEEPER_NOTE =
  "  If you keep claude-mem, its to-do list and memory-use block come back at session start, and its summaries run on its own default, on your Claude login. " +
  'To avoid that, uninstall claude-mem, or set CLAUDE_MEM_WORK_STATE_ENABLED and CLAUDE_MEM_MEMORY_INSTRUCTIONS_ENABLED to "false" by hand in its settings.';

/** A key setup wrote: the record holds the value. */
const wrote = (key: string, value: unknown): OwnedRecord => ({ path: [key], value });
describe("what an older setup left", () => {
  test("a record whose key starts with CLAUDE_MEM_ counts, in each file, and only that record", () => {
    const w = machine();
    const moved = join(w.home, "elsewhere", "settings.json");
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [
        wrote("CLAUDE_MEM_PROVIDER", "openai-compatible"),
        { path: ["model"], value: "opus" },
      ],
      [moved]: [{ path: ["env", "CLAUDE_MEM_MODEL"], value: "m" }],
      [join(w.home, "other.json")]: [{ path: ["theme"], value: "dark" }],
    });
    expect(claudeMemLeftovers(w.paths)).toEqual({
      choicesFile: null,
      files: [
        { file: w.file, records: [wrote("CLAUDE_MEM_PROVIDER", "openai-compatible")] },
        { file: moved, records: [{ path: ["env", "CLAUDE_MEM_MODEL"], value: "m" }] },
      ],
    });
  });

  test("the choices file counts, with no record at all", () => {
    const w = machine();
    writeFileSync(w.choicesFile, "{}\n");
    expect(claudeMemLeftovers(w.paths)).toEqual({ choicesFile: w.choicesFile, files: [] });
  });

  test("a clean machine has nothing: no owned.json, no choices file", () => {
    const w = machine();
    expect(claudeMemLeftovers(w.paths)).toEqual({ choicesFile: null, files: [] });
  });

  test("a record under the older paths-only form is read like the others", () => {
    const w = machine();
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [[START_BLOCKS[0]]] });
    expect(claudeMemLeftovers(w.paths).files).toEqual([
      { file: w.file, records: [{ path: [START_BLOCKS[0]] }] },
    ]);
  });
});

describe("taking back the keys setup wrote", () => {
  test("the two start-block keys of a file changed.json does not track: removed, the claims gone", () => {
    const w = machine();
    w.settingsAt(w.file, {
      CLAUDE_MEM_MODEL: "m",
      [START_BLOCKS[0]]: "false",
      [START_BLOCKS[1]]: "false",
    });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), wrote(START_BLOCKS[1], "false")],
    });
    expect(readChanged(w.paths.stateDir)).toEqual({});

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(back).toEqual({
      changed: true,
      changes: [
        `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
        `- ${SHORT}: ${START_BLOCKS[1]}: removed (cc-smart-dev-kit set it)`,
      ],
      incomplete: false,
      info: [w.copyLine(), KEEPER_NOTE],
    });
    expect(w.settings()).toEqual({ CLAUDE_MEM_MODEL: "m" });
    expect(w.owned()).toEqual({});
    // The write tracked the file for `restore`; the take-back forgets it again.
    expect(readChanged(w.paths.stateDir)).toEqual({});
  });

  test("a file changed.json tracks is forgotten too", () => {
    const w = machine();
    w.settingsAt(w.file, { other: 1 });
    writeManagedFile(w.file, `${JSON.stringify({ other: 1, [START_BLOCKS[0]]: "false" })}\n`, {
      kind: "json-keys",
      stateDir: w.paths.stateDir,
    });
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    expect(Object.keys(readChanged(w.paths.stateDir))).toEqual([w.file]);

    takeBackClaudeMem(w.paths, { dryRun: false });

    expect(w.settings()).toEqual({ other: 1 });
    expect(readChanged(w.paths.stateDir)).toEqual({});
  });

  test("five provider keys with an API key: removed, and the line names the backup this run made, never a value", () => {
    const w = machine();
    w.settingsAt(w.file, {
      CLAUDE_MEM_MODEL: "claude-model",
      CLAUDE_MEM_PROVIDER: "openai-compatible",
      CLAUDE_MEM_OPENAI_COMPAT_PRESET: "custom",
      [BASE_URL]: KIT_URL,
      CLAUDE_MEM_OPENAI_COMPAT_MODEL: "glm/flash",
      [API_KEY]: KIT_KEY,
    });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [
        wrote("CLAUDE_MEM_PROVIDER", "openai-compatible"),
        wrote("CLAUDE_MEM_OPENAI_COMPAT_PRESET", "custom"),
        wrote(BASE_URL, KIT_URL),
        wrote("CLAUDE_MEM_OPENAI_COMPAT_MODEL", "glm/flash"),
        { path: [API_KEY], sha256: hashOf(KIT_KEY) },
      ],
    });

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(back.changes).toEqual([
      `- ${SHORT}: CLAUDE_MEM_PROVIDER: removed (cc-smart-dev-kit set it)`,
      `- ${SHORT}: CLAUDE_MEM_OPENAI_COMPAT_PRESET: removed (cc-smart-dev-kit set it)`,
      `- ${SHORT}: ${BASE_URL}: removed (cc-smart-dev-kit set it)`,
      `- ${SHORT}: CLAUDE_MEM_OPENAI_COMPAT_MODEL: removed (cc-smart-dev-kit set it)`,
      `- ${SHORT}: ${API_KEY}: removed (a key cc-smart-dev-kit wrote; the file with it is backed up at ${w.newestBackup()})`,
    ]);
    const printed = [...back.changes, ...back.info].join("\n");
    for (const value of [KIT_KEY, KIT_URL, "glm/flash", "openai-compatible", "custom"]) {
      expect(printed).not.toContain(value);
    }
    expect(w.settings()).toEqual({ CLAUDE_MEM_MODEL: "claude-model" });
    expect(w.owned()).toEqual({});
  });

  test("a key the person changed since stays theirs: the claim goes, a line says so", () => {
    const w = machine();
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "true", [START_BLOCKS[1]]: "false" });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), wrote(START_BLOCKS[1], "false")],
    });

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(w.settings()).toEqual({ [START_BLOCKS[0]]: "true" });
    expect(back.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[1]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(back.info).toContain(
      `  ${SHORT}: ${START_BLOCKS[0]}: changed since cc-smart-dev-kit set it; left alone`,
    );
    expect(w.owned()).toEqual({});
  });

  test("a key the person removed since needs no line, and its claim goes", () => {
    const w = machine();
    w.settingsAt(w.file, { other: 1 });
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    expect(takeBackClaudeMem(w.paths, { dryRun: false })).toEqual({
      changed: false,
      changes: [],
      incomplete: false,
      info: [],
    });
    expect(w.owned()).toEqual({});
  });

  test("the old nested form: a key under env, found by its last segment", () => {
    const w = machine();
    w.settingsAt(w.file, { env: { CLAUDE_MEM_PROVIDER: "openai-compatible", OTHER: "x" } });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [{ path: ["env", "CLAUDE_MEM_PROVIDER"], value: "openai-compatible" }],
    });
    const back = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(back.changes).toEqual([
      `- ${SHORT}: env.CLAUDE_MEM_PROVIDER: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(w.settings()).toEqual({ env: { OTHER: "x" } });
  });

  test("a record under a second file path is taken back too, in its own write", () => {
    const w = machine();
    const moved = join(w.home, "elsewhere", "settings.json");
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "false" });
    w.settingsAt(moved, { [START_BLOCKS[1]]: "false", keep: true });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false")],
      [moved]: [wrote(START_BLOCKS[1], "false")],
    });
    const back = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(back.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
      `- ${w.short(moved)}: ${START_BLOCKS[1]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(w.settings()).toEqual({});
    expect(w.settings(moved)).toEqual({ keep: true });
    expect(w.owned()).toEqual({});
  });

  test("a record that is not CLAUDE_MEM_ in the same file is left alone, stays owned and tracked, and restore removes it", () => {
    const w = machine();
    w.settingsAt(w.file, { other: 1 });
    writeManagedFile(
      w.file,
      `${JSON.stringify({ other: 1, [START_BLOCKS[0]]: "false", theme: "dark" })}\n`,
      { kind: "json-keys", stateDir: w.paths.stateDir },
    );
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), wrote("theme", "dark")],
    });
    takeBackClaudeMem(w.paths, { dryRun: false });
    expect(w.settings()).toEqual({ other: 1, theme: "dark" });
    expect(w.owned()).toEqual({ [w.file]: [{ path: ["theme"], value: "dark" }] });
    // The file is still tracked, so `restore` reaches the key the kit still owns there.
    expect(Object.keys(readChanged(w.paths.stateDir))).toEqual([w.file]);
    expect(restore(w.paths.stateDir).map((result) => result.file)).toEqual([w.file]);
    expect(w.settings()).toEqual({ other: 1 });
    expect(w.owned()).toEqual({});
  });

  test("a file with another kind of change of the kit's stays tracked too", () => {
    const w = machine();
    w.settingsAt(w.file, { other: 1 });
    writeManagedFile(w.file, `${JSON.stringify({ other: 1, [START_BLOCKS[0]]: "false" })}\n`, {
      kind: "json-keys",
      stateDir: w.paths.stateDir,
    });
    // Another kind of change, tracked on the same file (the text is the same object, spaced differently).
    writeManagedFile(
      w.file,
      `${JSON.stringify({ other: 1, [START_BLOCKS[0]]: "false" }, null, 4)}\n`,
      {
        kind: "whole-file",
        stateDir: w.paths.stateDir,
      },
    );
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    takeBackClaudeMem(w.paths, { dryRun: false });
    expect(readChanged(w.paths.stateDir)[w.file]?.kinds).toContain("whole-file");
  });

  test("the choices file alone: removed, with a line", () => {
    const w = machine();
    writeFileSync(w.choicesFile, "{}\n");
    const back = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(back).toEqual({
      changed: false,
      changes: [
        "- ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: removed (the choices made in claude-mem's card of the portal; cc-smart-dev-kit no longer has it)",
      ],
      incomplete: false,
      info: [],
    });
    expect(existsSync(w.choicesFile)).toBe(false);
  });

  test("a clean machine says nothing", () => {
    const w = machine();
    expect(takeBackClaudeMem(w.paths, { dryRun: false })).toEqual({
      changed: false,
      changes: [],
      incomplete: false,
      info: [],
    });
  });
});

describe("taking back what a take-over recorded", () => {
  test("a plain value comes back; one setup never replaced, or the person changed since, stays", () => {
    const w = machine();
    w.settingsAt(w.file, {
      CLAUDE_MEM_OPENAI_COMPAT_MODEL: "gateway-model",
      CLAUDE_MEM_OPENAI_COMPAT_PRESET: "their-preset",
      CLAUDE_MEM_PROVIDER: "third",
    });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [
        takenOverRecord(["CLAUDE_MEM_OPENAI_COMPAT_MODEL"], "their-model", "gateway-model"),
        takenOverRecord(["CLAUDE_MEM_OPENAI_COMPAT_PRESET"], "their-preset"),
        takenOverRecord(["CLAUDE_MEM_PROVIDER"], "their-provider", "openai-compatible"),
      ],
    });

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(back.changes).toEqual([
      `~ ${SHORT}: CLAUDE_MEM_OPENAI_COMPAT_MODEL: put back as it was before cc-smart-dev-kit took it over`,
    ]);
    expect(back.info).toContain(
      `  ${SHORT}: CLAUDE_MEM_PROVIDER: changed since cc-smart-dev-kit managed it; left alone`,
    );
    expect(w.settings()).toEqual({
      CLAUDE_MEM_OPENAI_COMPAT_MODEL: "their-model",
      CLAUDE_MEM_OPENAI_COMPAT_PRESET: "their-preset",
      CLAUDE_MEM_PROVIDER: "third",
    });
    expect(w.owned()).toEqual({});
  });

  describe("a taken-over secret, by what the file holds now", () => {
    test("gone: the person removed it; only the claim goes", () => {
      const w = machine();
      w.settingsAt(w.file, { other: 1 });
      writeOwnedRecords(w.paths.stateDir, {
        [w.file]: [takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY)],
      });
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back.changes).toEqual([
        `! ${SHORT}: ${API_KEY}: not in the file any more; the take-over's claim on it is dropped.`,
      ]);
      expect(w.settings()).toEqual({ other: 1 });
      expect(w.owned()).toEqual({});
    });

    test("still yours: the key stays as it is, the claim goes, no file change", () => {
      const w = machine();
      w.settingsAt(w.file, { [API_KEY]: OWN_KEY });
      const before = readFileSync(w.file, "utf8");
      writeOwnedRecords(w.paths.stateDir, {
        [w.file]: [takenSecretRecord([API_KEY], OWN_KEY, OWN_KEY)],
      });
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back).toEqual({
        changed: false,
        changes: [`~ ${SHORT}: ${API_KEY}: yours again (still the key you set)`],
        incomplete: false,
        info: [],
      });
      expect(readFileSync(w.file, "utf8")).toBe(before);
      expect(w.owned()).toEqual({});
    });

    test("changed: another key than both; theirs, only the claim goes", () => {
      const w = machine();
      w.settingsAt(w.file, { [API_KEY]: THIRD_KEY });
      writeOwnedRecords(w.paths.stateDir, {
        [w.file]: [takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY)],
      });
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back.changes).toEqual([
        `~ ${SHORT}: ${API_KEY}: changed since the take-over; yours again.`,
      ]);
      expect(w.settings()).toEqual({ [API_KEY]: THIRD_KEY });
      expect(w.owned()).toEqual({});
    });

    test("kit-kept, no backup holds their key: the key stays and the line says earlier copies may exist", () => {
      const w = machine();
      w.settingsAt(w.file, { [API_KEY]: KIT_KEY });
      writeOwnedRecords(w.paths.stateDir, {
        [w.file]: [takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY)],
      });
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back.changes).toEqual([
        `! ${SHORT}: ${API_KEY}: cc-smart-dev-kit replaced it after the take-over, so the key you set before is not in the file any more; earlier copies are in the backups folder.`,
      ]);
      expect(w.settings()).toEqual({ [API_KEY]: KIT_KEY });
      expect(w.owned()).toEqual({});
    });

    test("kit-kept, a backup holds their key: the key stays and the line names that backup, never a key", () => {
      const w = machine();
      w.settingsAt(w.file, { [API_KEY]: OWN_KEY });
      const earlier = backupFile(w.paths.stateDir, w.file);
      w.settingsAt(w.file, { [API_KEY]: KIT_KEY });
      writeOwnedRecords(w.paths.stateDir, {
        [w.file]: [takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY)],
      });
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back.changes).toEqual([
        `! ${SHORT}: ${API_KEY}: cc-smart-dev-kit replaced it after the take-over; the key you set before is in the backup at ${w.short(earlier)}.`,
      ]);
      expect(back.changes.join()).not.toContain(OWN_KEY);
      expect(back.changes.join()).not.toContain(KIT_KEY);
      expect(w.settings()).toEqual({ [API_KEY]: KIT_KEY });
    });

    /** The route moved to another address: setup wrote its address and its key over the person's. */
    function movedAway(w: ReturnType<typeof machine>, withBackup: boolean): void {
      w.settingsAt(w.file, { [BASE_URL]: OWN_URL, [API_KEY]: OWN_KEY });
      if (withBackup) backupFile(w.paths.stateDir, w.file);
      w.settingsAt(w.file, { [BASE_URL]: KIT_URL, [API_KEY]: KIT_KEY });
      chmodSync(w.file, 0o644);
      writeOwnedRecords(w.paths.stateDir, {
        [w.file]: [
          takenOverRecord([BASE_URL], OWN_URL, KIT_URL),
          takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY),
        ],
      });
    }

    test("give-back: the address goes back, so their own key comes back from the backup, mode 600", () => {
      const w = machine();
      movedAway(w, true);
      const earlier = listBackups(w.paths.stateDir, w.file).at(0)?.path;
      if (earlier === undefined) throw new Error("the backup the fixture made is missing");
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back.changes).toEqual([
        `~ ${SHORT}: ${BASE_URL}: put back as it was before cc-smart-dev-kit took it over`,
        `~ ${SHORT}: ${API_KEY}: yours again (the key you set before, put back from the backup at ${w.short(earlier)})`,
      ]);
      expect([...back.changes, ...back.info].join("\n")).not.toContain(OWN_KEY);
      expect([...back.changes, ...back.info].join("\n")).not.toContain(KIT_KEY);
      expect(w.settings()).toEqual({ [BASE_URL]: OWN_URL, [API_KEY]: OWN_KEY });
      expect(statSync(w.file).mode & 0o777).toBe(0o600);
      expect(w.owned()).toEqual({});
    });

    test("withdraw: no backup holds their key, so setup's key goes and their address is left with none", () => {
      const w = machine();
      movedAway(w, false);
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(back.changes).toEqual([
        `~ ${SHORT}: ${BASE_URL}: put back as it was before cc-smart-dev-kit took it over`,
        `! ${SHORT}: ${API_KEY}: removed: cc-smart-dev-kit wrote it for another address than yours, and no backup is known to hold the key you set before (earlier copies, if any, are in the backups folder).`,
      ]);
      expect(w.settings()).toEqual({ [BASE_URL]: OWN_URL });
      expect(w.owned()).toEqual({});
    });

    test("an address the person set to a third one is theirs, and so is the key beside it", () => {
      const w = machine();
      movedAway(w, true);
      w.settingsAt(w.file, { [BASE_URL]: "https://third.example/v1", [API_KEY]: KIT_KEY });
      const back = takeBackClaudeMem(w.paths, { dryRun: false });
      expect(w.settings()).toEqual({ [BASE_URL]: "https://third.example/v1", [API_KEY]: KIT_KEY });
      expect(back.changes.join("\n")).toContain("replaced it after the take-over");
      expect(w.owned()).toEqual({});
    });

    test("another program writes between the read and the write: a key that moved is left as the person's", () => {
      const w = machine();
      movedAway(w, true);
      let played = false;
      const back = takeBackClaudeMem(w.paths, {
        dryRun: false,
        onBeforeWrite: () => {
          if (played) return;
          played = true;
          w.settingsAt(w.file, { [BASE_URL]: KIT_URL, [API_KEY]: THIRD_KEY });
        },
      });
      // The writer read again: the address still goes back, the key is the new one and stays.
      expect(w.settings()).toEqual({ [BASE_URL]: OWN_URL, [API_KEY]: THIRD_KEY });
      expect(back.changes).toEqual([
        `~ ${SHORT}: ${BASE_URL}: put back as it was before cc-smart-dev-kit took it over`,
        `~ ${SHORT}: ${API_KEY}: changed while cc-smart-dev-kit ran; left as it is, and yours.`,
      ]);
      expect(w.owned()).toEqual({});
    });
  });

  test("another program writes between the read and the write: the retry holds, and a moved key is theirs", () => {
    const w = machine();
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "false", [START_BLOCKS[1]]: "false" });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), wrote(START_BLOCKS[1], "false")],
    });
    let plays = 0;
    const back = takeBackClaudeMem(w.paths, {
      dryRun: false,
      onBeforeWrite: () => {
        plays += 1;
        if (plays > 1) return;
        w.settingsAt(w.file, { [START_BLOCKS[0]]: "true", [START_BLOCKS[1]]: "false", added: 1 });
      },
    });
    expect(plays).toBe(2);
    expect(w.settings()).toEqual({ [START_BLOCKS[0]]: "true", added: 1 });
    expect(back.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[1]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(back.info).toContain(
      `  ${SHORT}: ${START_BLOCKS[0]}: changed since cc-smart-dev-kit set it; left alone`,
    );
    expect(w.owned()).toEqual({});
  });
});

describe("a file that is gone, or cannot be read", () => {
  test("gone with records left: no file is made, the claims go, one line says so", () => {
    const w = machine();
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY)],
    });
    const back = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(back).toEqual({
      changed: false,
      changes: [],
      incomplete: false,
      info: [
        `  ${SHORT}: is not there any more; cc-smart-dev-kit's claims on its keys are dropped`,
      ],
    });
    expect(existsSync(w.file)).toBe(false);
    expect(existsSync(join(w.home, ".claude-mem"))).toBe(false);
    expect(w.owned()).toEqual({});
  });

  test("not JSON, or not an object: one ! line with the fix, nothing thrown, the other file still handled", () => {
    const w = machine();
    const moved = join(w.home, "elsewhere", "settings.json");
    const secretLike = "sk-in-a-broken-file-PLANTED-0004";
    w.settingsAt(moved, { [START_BLOCKS[0]]: "false" });
    mkdirSync(join(w.home, ".claude-mem"), { recursive: true });
    writeFileSync(w.file, `{ "${API_KEY}": "${secretLike}",, }`);
    const broken = readFileSync(w.file, "utf8");
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[1], "false")],
      [moved]: [wrote(START_BLOCKS[0], "false")],
    });

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(back.incomplete).toBe(true);
    expect(back.changed).toBe(true);
    expect(back.changes).toEqual([
      `! ${SHORT}: cannot be read (it is not valid JSON, not an object, or not readable), so what an older cc-smart-dev-kit left in it stays. Repair or delete it.`,
      `- ${w.short(moved)}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(back.changes.join()).not.toContain(secretLike);
    expect(readFileSync(w.file, "utf8")).toBe(broken);
    // The unreadable file keeps its claims, so doctor still has its line and a repaired file is taken back later.
    expect(w.owned()).toEqual({ [w.file]: [wrote(START_BLOCKS[1], "false")] });

    writeFileSync(w.file, "[1]\n");
    expect(takeBackClaudeMem(w.paths, { dryRun: false }).incomplete).toBe(true);
  });

  test("a write that fails on the second file: its one ! line, the first file's lines kept, the third file and the choices file still handled", () => {
    const w = machine();
    const second = join(w.home, "second", "settings.json");
    const third = join(w.home, "third", "settings.json");
    const secretLike = "sk-in-a-torn-write-PLANTED-0005";
    for (const target of [w.file, second, third])
      w.settingsAt(target, { [START_BLOCKS[0]]: "false" });
    writeFileSync(w.choicesFile, "{}\n");
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false")],
      [second]: [wrote(START_BLOCKS[0], "false")],
      [third]: [wrote(START_BLOCKS[0], "false")],
    });
    let writes = 0;

    const back = takeBackClaudeMem(w.paths, {
      dryRun: false,
      onBeforeWrite: () => {
        writes += 1;
        // Another program tears the second file between the read and the write.
        if (writes === 2) writeFileSync(second, `{ "${API_KEY}": "${secretLike}",, }`);
      },
    });

    expect(back.incomplete).toBe(true);
    expect(back.changes).toHaveLength(4);
    expect(back.changes[0]).toBe(
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    );
    // The torn text is not JSON any more: the line says so and leaves the parse error out.
    expect(back.changes[1]).toBe(
      `! ${w.short(second)}: cannot be read (it is not valid JSON, not an object, or not readable), so what an older cc-smart-dev-kit left in it stays. Repair or delete it.`,
    );
    expect(back.changes[1]).not.toContain(secretLike);
    expect(back.changes[2]).toBe(
      `- ${w.short(third)}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    );
    expect(
      back.changes[3]?.startsWith("- ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: removed"),
    ).toBe(true);
    expect(w.settings(w.file)).toEqual({});
    expect(w.settings(third)).toEqual({});
    expect(existsSync(w.choicesFile)).toBe(false);
    // The torn file keeps its claim, so a later run takes it back.
    expect(Object.keys(w.owned())).toEqual([second]);
  });

  test("a file that turns into an unquoted short token between the read and the write: the reason-free line, never the token", () => {
    const w = machine();
    const token = "abcd1234efgh5678wxyz";
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "false" });
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });

    const back = takeBackClaudeMem(w.paths, {
      dryRun: false,
      onBeforeWrite: () => writeFileSync(w.file, `{"${API_KEY}": ${token}}`),
    });

    expect(back.incomplete).toBe(true);
    expect(back.changes).toEqual([
      `! ${SHORT}: cannot be read (it is not valid JSON, not an object, or not readable), so what an older cc-smart-dev-kit left in it stays. Repair or delete it.`,
    ]);
    expect([...back.changes, ...back.info].join("\n")).not.toContain(token);
  });

  test("an owned.json that is not JSON: its line names the file and holds no piece of its text", () => {
    const w = machine();
    const token = "abcd1234efgh5678wxyz";
    writeFileSync(join(w.paths.stateDir, "owned.json"), `{"a": ${token}}`);

    const back = takeBackClaudeMem(w.paths, { dryRun: false });
    const check = claudeMemLeftoverCheck(w.paths);

    expect(back.changes[0]).toStartWith(
      "! ~/.claude/cc-smart-dev-kit/owned.json: cannot be read (~/.claude/cc-smart-dev-kit/owned.json is not valid JSON (JSON Parse error: Unexpected identifier …)),",
    );
    expect(back.changes.join("\n")).not.toContain(token);
    expect(check?.text).not.toContain(token);
  });

  test("an owned.json that cannot be read: one ! line that says to repair it, nothing thrown, the choices file still removed", () => {
    const w = machine();
    writeFileSync(join(w.paths.stateDir, "owned.json"), "[1]");
    writeFileSync(w.choicesFile, "{}\n");

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(back.incomplete).toBe(true);
    expect(back.changes).toHaveLength(2);
    const [line, choices] = back.changes;
    expect(line?.startsWith("! ~/.claude/cc-smart-dev-kit/owned.json: cannot be read (")).toBe(
      true,
    );
    expect(
      line?.endsWith(
        "), so what an older cc-smart-dev-kit left in claude-mem's settings stays; repair ~/.claude/cc-smart-dev-kit/owned.json by hand (it lists the keys cc-smart-dev-kit owns; cc-smart-dev-kit restore needs it).",
      ),
    ).toBe(true);
    expect(line).not.toContain(w.home);
    expect(
      choices?.startsWith("- ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: removed"),
    ).toBe(true);
    expect(existsSync(w.choicesFile)).toBe(false);
    expect(readFileSync(join(w.paths.stateDir, "owned.json"), "utf8")).toBe("[1]");
  });

  test("a choices file that cannot be removed: one ! line, and the files are still handled", () => {
    const w = machine();
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "false" });
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    // A folder where the file should be: `rmSync` without `recursive` cannot remove it.
    mkdirSync(w.choicesFile);

    const back = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(back.incomplete).toBe(true);
    expect(back.changes[0]).toBe(
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    );
    expect(
      back.changes[1]?.startsWith(
        "! ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: could not be removed (",
      ),
    ).toBe(true);
    expect(w.settings()).toEqual({});
  });

  test("the sentence setup and restore print when the take-back is incomplete", () => {
    expect(incompleteTakeBack(false)).toBe(
      "what an older cc-smart-dev-kit left in claude-mem's settings was not all taken back",
    );
  });

  test("a dry run takes nothing back, so its sentence says what a real run would not do", () => {
    expect(incompleteTakeBack(true)).toBe(
      "what an older cc-smart-dev-kit left in claude-mem's settings would not all be taken back",
    );
  });
});

describe("a settings file the take-back leaves empty", () => {
  const REMOVED = `- ${SHORT}: removed (cc-smart-dev-kit created it, and nothing is left in it)`;

  /** A tracked file with one of the kit's keys, made by the kit (no file before) or not. */
  function tracked(createdByKit: boolean) {
    const w = machine();
    mkdirSync(join(w.file, ".."), { recursive: true });
    if (!createdByKit) w.settingsAt(w.file, {});
    writeManagedFile(w.file, `${JSON.stringify({ [START_BLOCKS[0]]: "false" })}\n`, {
      kind: "json-keys",
      stateDir: w.paths.stateDir,
    });
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    return w;
  }

  test("a file the kit created is removed, backup first, with one line; it stops being tracked", () => {
    const w = tracked(true);
    const back = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(back.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
      REMOVED,
    ]);
    expect(back.changed).toBe(true);
    expect(existsSync(w.file)).toBe(false);
    expect(readChanged(w.paths.stateDir)).toEqual({});
    // The copy from the key's removal and the one from the file's removal.
    expect(listBackups(w.paths.stateDir, w.file).filter((backup) => !backup.absent)).toHaveLength(
      2,
    );
  });

  test("a dry run says the same line and removes nothing", () => {
    const w = tracked(true);
    const before = w.state();
    const dry = takeBackClaudeMem(w.paths, { dryRun: true });
    expect(w.state()).toEqual(before);
    expect(existsSync(w.file)).toBe(true);
    expect(dry.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
      REMOVED,
    ]);
    expect(dry.changes).toEqual(takeBackClaudeMem(w.paths, { dryRun: false }).changes);
  });

  test("a file the kit created that already holds `{ }`: nothing to write, so the dry run and a real run agree, and the file stays", () => {
    const w = tracked(true);
    // The key is gone already (the person took it out by hand); the record still names it.
    writeFileSync(w.file, "{ }\n");
    const before = w.state();
    const dry = takeBackClaudeMem(w.paths, { dryRun: true });
    expect(w.state()).toEqual(before);
    const real = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(dry.changes).toEqual(real.changes);
    expect(dry.info).toEqual(real.info);
    expect(real.changes).not.toContain(REMOVED);
    expect(existsSync(w.file)).toBe(true);
    expect(readFileSync(w.file, "utf8")).toBe("{ }\n");
  });

  test("a file the person or claude-mem made stays, empty: one the kit tracked, and one it never did", () => {
    const person = tracked(false);
    const back = takeBackClaudeMem(person.paths, { dryRun: false });
    expect(back.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(person.settings()).toEqual({});
    expect(readChanged(person.paths.stateDir)).toEqual({});

    const untracked = machine();
    untracked.settingsAt(untracked.file, { [START_BLOCKS[0]]: "false" });
    writeOwnedRecords(untracked.paths.stateDir, {
      [untracked.file]: [wrote(START_BLOCKS[0], "false")],
    });
    takeBackClaudeMem(untracked.paths, { dryRun: false });
    expect(untracked.settings()).toEqual({});
  });

  test("a file that holds another key stays, and so does one that still holds a record of the kit's", () => {
    const other = tracked(true);
    other.settingsAt(other.file, { [START_BLOCKS[0]]: "false", other: 1 });
    expect(takeBackClaudeMem(other.paths, { dryRun: false }).changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(other.settings()).toEqual({ other: 1 });

    const owns = tracked(true);
    writeOwnedRecords(owns.paths.stateDir, {
      [owns.file]: [wrote(START_BLOCKS[0], "false"), wrote("theme", "dark")],
    });
    owns.settingsAt(owns.file, { [START_BLOCKS[0]]: "false", theme: "dark" });
    takeBackClaudeMem(owns.paths, { dryRun: false });
    expect(owns.settings()).toEqual({ theme: "dark" });
    expect(Object.keys(readChanged(owns.paths.stateDir))).toEqual([owns.file]);
  });
});

describe("the dry run, and a second run", () => {
  /** A machine with a take-over in every kind of record, and a tracked file. */
  function crowded() {
    const w = machine();
    w.settingsAt(w.file, { other: 1 });
    writeManagedFile(
      w.file,
      `${JSON.stringify({
        other: 1,
        [START_BLOCKS[0]]: "false",
        [BASE_URL]: KIT_URL,
        [API_KEY]: KIT_KEY,
      })}\n`,
      { kind: "json-keys", stateDir: w.paths.stateDir },
    );
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [
        wrote(START_BLOCKS[0], "false"),
        takenOverRecord([BASE_URL], OWN_URL, KIT_URL),
        takenSecretRecord([API_KEY], OWN_KEY, KIT_KEY),
      ],
    });
    writeFileSync(w.choicesFile, '{"a":1}\n');
    return w;
  }

  test("the same lines as the real run that follows, but the copy's; files, owned.json, changed.json and choices byte for byte", () => {
    const w = crowded();
    const before = w.state();
    const backupsBefore = w.backupFiles();
    expect(backupsBefore).toHaveLength(1);
    const dry = takeBackClaudeMem(w.paths, { dryRun: true });
    expect(w.state()).toEqual(before);
    expect(w.backupFiles()).toEqual(backupsBefore);
    // A dry run makes no copy: it says that a real run keeps one, and where.
    expect(dry.info).toContain(
      `  ${SHORT}: a real run keeps a copy of the file as it is now in ${w.backups}`,
    );

    const real = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(real.info).toContain(w.copyLine());
    expect(real.info).not.toContain(
      `  ${SHORT}: a real run keeps a copy of the file as it is now in ${w.backups}`,
    );
    expect({ ...dry, info: [] }).toEqual({ ...real, info: [] });
    expect(dry.info).toHaveLength(real.info.length);
    expect(real.changed).toBe(true);
    expect(real.changes).toEqual([
      `- ${SHORT}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
      `~ ${SHORT}: ${BASE_URL}: put back as it was before cc-smart-dev-kit took it over`,
      `! ${SHORT}: ${API_KEY}: removed: cc-smart-dev-kit wrote it for another address than yours, and no backup is known to hold the key you set before (earlier copies, if any, are in the backups folder).`,
      "- ~/.claude/cc-smart-dev-kit/claude-mem-choices.json: removed (the choices made in claude-mem's card of the portal; cc-smart-dev-kit no longer has it)",
    ]);
    expect(w.state()).not.toEqual(before);
    expect(w.backupFiles()).toHaveLength(2);
  });

  test("the line of a key the kit wrote: a dry run says where a real run keeps the copy, a real run names the copy it made", () => {
    const w = machine();
    w.settingsAt(w.file, { other: 1, [API_KEY]: KIT_KEY });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [{ path: [API_KEY], sha256: hashOf(KIT_KEY) }],
    });

    const dry = takeBackClaudeMem(w.paths, { dryRun: true });
    expect(dry.changes).toEqual([
      `- ${SHORT}: ${API_KEY}: removed (a key cc-smart-dev-kit wrote; a real run keeps a copy of the file with it in ${w.backups})`,
    ]);

    const real = takeBackClaudeMem(w.paths, { dryRun: false });
    expect(real.changes).toEqual([
      `- ${SHORT}: ${API_KEY}: removed (a key cc-smart-dev-kit wrote; the file with it is backed up at ${w.newestBackup()})`,
    ]);
  });

  test("the dry run of a file that is gone, and of the choices file alone, changes nothing", () => {
    const w = machine();
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    writeFileSync(w.choicesFile, "{}\n");
    const before = w.state();
    const dry = takeBackClaudeMem(w.paths, { dryRun: true });
    expect(w.state()).toEqual(before);
    expect(existsSync(w.file)).toBe(false);
    expect(dry).toEqual(takeBackClaudeMem(w.paths, { dryRun: false }));
  });

  test("a second run finds nothing", () => {
    const w = crowded();
    takeBackClaudeMem(w.paths, { dryRun: false });
    expect(takeBackClaudeMem(w.paths, { dryRun: false })).toEqual({
      changed: false,
      changes: [],
      incomplete: false,
      info: [],
    });
    expect(claudeMemLeftovers(w.paths)).toEqual({ choicesFile: null, files: [] });
    expect(claudeMemLeftoverCheck(w.paths)).toBeNull();
  });
});

describe("doctor's line", () => {
  test("a failed check with the fix while records exist, and the number of keys", () => {
    const w = machine();
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), wrote(START_BLOCKS[1], "false")],
    });
    expect(claudeMemLeftoverCheck(w.paths)).toEqual({
      fix: "cc-smart-dev-kit setup",
      ok: false,
      text: `cc-smart-dev-kit no longer manages claude-mem (${CLAUDE_MEM_RETIRED_IN}), and setup has not taken back 2 keys in ${SHORT} yet`,
    });
  });

  test("the choices file alone is enough, and a file with one key says one key", () => {
    const w = machine();
    writeFileSync(w.choicesFile, "{}\n");
    expect(claudeMemLeftoverCheck(w.paths)).toEqual({
      fix: "cc-smart-dev-kit setup",
      ok: false,
      text: "cc-smart-dev-kit no longer manages claude-mem (7.0.0), and setup has not taken back the choices file ~/.claude/cc-smart-dev-kit/claude-mem-choices.json yet",
    });
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    expect(claudeMemLeftoverCheck(w.paths)?.text).toContain(
      `one key in ${SHORT}, the choices file`,
    );
  });

  test("nothing on a clean machine, and nothing for a record that is not claude-mem's", () => {
    const w = machine();
    expect(claudeMemLeftoverCheck(w.paths)).toBeNull();
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote("theme", "dark")] });
    expect(claudeMemLeftoverCheck(w.paths)).toBeNull();
  });

  test("an owned.json that cannot be read is a failed check, with a fix, never a throw", () => {
    const w = machine();
    writeFileSync(join(w.paths.stateDir, "owned.json"), "[1]");
    const check = claudeMemLeftoverCheck(w.paths);
    expect(check?.ok).toBe(false);
    // Deleting owned.json would drop the kit's claim on every key it owns, and restore with it.
    expect(check?.ok === false && check.fix).toBe(
      "repair ~/.claude/cc-smart-dev-kit/owned.json by hand (it lists the keys cc-smart-dev-kit owns; cc-smart-dev-kit restore needs it), then run cc-smart-dev-kit setup",
    );
    expect(check?.ok === false && check.text).not.toContain(w.home);
  });

  test("a claude-mem file that cannot be read: the fix names that file, not setup alone", () => {
    const w = machine();
    mkdirSync(join(w.home, ".claude-mem"), { recursive: true });
    writeFileSync(w.file, "{not json");
    writeOwnedRecords(w.paths.stateDir, { [w.file]: [wrote(START_BLOCKS[0], "false")] });
    expect(claudeMemLeftoverCheck(w.paths)).toEqual({
      fix: `repair or delete ${SHORT} (claude-mem's own settings, which setup cannot read), then run cc-smart-dev-kit setup`,
      ok: false,
      text: `cc-smart-dev-kit no longer manages claude-mem (${CLAUDE_MEM_RETIRED_IN}), and setup has not taken back one key in ${SHORT} yet`,
    });
    // Repaired, setup is the fix again.
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "false" });
    const repaired = claudeMemLeftoverCheck(w.paths);
    expect(repaired?.ok === false && repaired.fix).toBe("cc-smart-dev-kit setup");
  });
});
