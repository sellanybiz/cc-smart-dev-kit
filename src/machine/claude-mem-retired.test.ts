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
import { backupFile, listBackups, readChanged, writeManagedFile } from "../setup/write";
import { takenOverRecord, takenSecretRecord, writeOwnedRecords } from "../testing/owned-records";
import { tempDir } from "../testing/temp";
import {
  CLAUDE_MEM_RETIRED_IN,
  claudeMemLeftoverCheck,
  claudeMemLeftovers,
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
  return {
    backupFiles,
    backups,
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
      info: [
        `  ${SHORT}: a copy of the file as it was is in ${w.backups} (the newest one)`,
        KEEPER_NOTE,
      ],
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

  test("five provider keys with an API key: removed, and the line names the backups, never a value", () => {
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
      `- ${SHORT}: ${API_KEY}: removed (a key cc-smart-dev-kit wrote; the file with it is backed up in ${w.backups})`,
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
      `  ${SHORT}: ${START_BLOCKS[0]}: left as it is: it changed after cc-smart-dev-kit set it, so it is yours; only cc-smart-dev-kit's claim is dropped`,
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

  test("a record that is not CLAUDE_MEM_ in the same file is left alone, and stays owned", () => {
    const w = machine();
    w.settingsAt(w.file, { [START_BLOCKS[0]]: "false", theme: "dark" });
    writeOwnedRecords(w.paths.stateDir, {
      [w.file]: [wrote(START_BLOCKS[0], "false"), wrote("theme", "dark")],
    });
    takeBackClaudeMem(w.paths, { dryRun: false });
    expect(w.settings()).toEqual({ theme: "dark" });
    expect(w.owned()).toEqual({ [w.file]: [{ path: ["theme"], value: "dark" }] });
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
      `  ${SHORT}: CLAUDE_MEM_PROVIDER: left as it is: it changed after cc-smart-dev-kit set it, so it is yours; only cc-smart-dev-kit's claim is dropped`,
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
      `  ${SHORT}: ${START_BLOCKS[0]}: left as it is: it changed after cc-smart-dev-kit set it, so it is yours; only cc-smart-dev-kit's claim is dropped`,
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
      `! ${SHORT}: cannot be read (it is not valid JSON, not an object, or not readable), so what an older cc-smart-dev-kit left in it stays. Repair or delete it, then run cc-smart-dev-kit setup again.`,
      `- ${w.short(moved)}: ${START_BLOCKS[0]}: removed (cc-smart-dev-kit set it)`,
    ]);
    expect(back.changes.join()).not.toContain(secretLike);
    expect(readFileSync(w.file, "utf8")).toBe(broken);
    // The unreadable file keeps its claims, so doctor still has its line and a repaired file is taken back later.
    expect(w.owned()).toEqual({ [w.file]: [wrote(START_BLOCKS[1], "false")] });

    writeFileSync(w.file, "[1]\n");
    expect(takeBackClaudeMem(w.paths, { dryRun: false }).incomplete).toBe(true);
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

  test("the same lines as the real run that follows; files, owned.json, changed.json and choices byte for byte", () => {
    const w = crowded();
    const before = w.state();
    const backupsBefore = w.backupFiles();
    expect(backupsBefore).toHaveLength(1);
    const dry = takeBackClaudeMem(w.paths, { dryRun: true });
    expect(w.state()).toEqual(before);
    expect(w.backupFiles()).toEqual(backupsBefore);

    const real = takeBackClaudeMem(w.paths, { dryRun: false });

    expect(dry).toEqual(real);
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
    expect(check?.ok === false && check.fix).toBe(
      `repair or delete ${join(w.paths.stateDir, "owned.json")} by hand, then run cc-smart-dev-kit setup`,
    );
  });
});
