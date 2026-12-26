/**
 * Finding the person's Chrome, its profile folder, the `claude-code` profile, and what is in it —
 * the file checks Playwright itself makes before it connects, and the one Chrome-only switch
 * ("Allow access to file URLs"). No Chrome is started anywhere in this file.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../testing/temp";
import {
  allowsFileUrls,
  type ChromeDeps,
  CLAUDE_CODE_PROFILE,
  chromeCandidates,
  chromeMayBeRunning,
  chromeUserDataDir,
  extensionVersion,
  findChrome,
  findClaudeCodeProfile,
  installedExtensionVersion,
  isExtensionInstalledInProfile,
  otherExtensions,
  PLAYWRIGHT_EXTENSION_ID,
} from "./chrome";

/** A profile folder with the Playwright extension unpacked into it. */
function profileWithExtension(root: string, name = CLAUDE_CODE_PROFILE, version = "0.4.0"): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "Extensions", PLAYWRIGHT_EXTENSION_ID, version), { recursive: true });
  return dir;
}

/** Preferences as Chrome writes them for an installed extension. */
function preferences(record: Record<string, unknown>): string {
  return JSON.stringify({ extensions: { settings: { [PLAYWRIGHT_EXTENSION_ID]: record } } });
}

/** One extension as Chrome has it in the profile: a folder, a version and a manifest. */
function writeExtension(dir: string, how: { id: string; name: string }): void {
  const version = join(dir, "Extensions", how.id, "1.0.0");
  mkdirSync(version, { recursive: true });
  writeFileSync(
    join(version, "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: how.name, version: "1.0.0" }),
  );
}

describe("findChrome", () => {
  test("the platform's own places, in order; null when none is there", () => {
    expect(chromeCandidates("linux", "/home/user")).toEqual([
      "/opt/google/chrome/chrome",
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
    ]);
    expect(findChrome({ exists: () => false, home: "/home/user", platform: "linux" })).toBeNull();
    expect(
      findChrome({
        exists: (path) => path === "/usr/bin/google-chrome-stable",
        home: "/home/user",
        platform: "linux",
      }),
    ).toBe("/usr/bin/google-chrome-stable");
    // macOS: the machine-wide app, then one dragged into the person's own Applications folder.
    expect(chromeCandidates("darwin", "/Users/user")).toEqual([
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Users/user/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ]);
    // Windows: the two machine-wide installs, then a Chrome installed for one user.
    expect(chromeCandidates("win32", "C:\\Users\\user")).toEqual([
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Users\\user\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe",
    ]);
  });
});

describe("PB-6: Google Chrome only", () => {
  test("PB-6: a Chromium is never reported as Chrome", () => {
    // The MCP runs with `--browser=chrome`, which drives Google Chrome and its own profile
    // folder (`~/.config/google-chrome`). A Chromium keeps its profiles elsewhere, so a doctor
    // line that called it "Google Chrome" was a ✓ for a browser the MCP never uses.
    const chromiums = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
    expect(
      findChrome({
        exists: (path) => chromiums.includes(path),
        home: "/home/user",
        platform: "linux",
      }),
    ).toBeNull();
  });
});

describe("chromeUserDataDir", () => {
  test("the folder each OS keeps every profile in", () => {
    // Joined with the separator of the system the test runs on; only Windows names its own.
    expect(chromeUserDataDir("linux", "/home/user")).toBe(
      join("/home/user", ".config", "google-chrome"),
    );
    expect(chromeUserDataDir("darwin", "/Users/user")).toBe(
      join("/Users/user", "Library", "Application Support", "Google", "Chrome"),
    );
    expect(chromeUserDataDir("win32", "C:\\Users\\user")).toBe(
      "C:\\Users\\user\\AppData\\Local\\Google\\Chrome\\User Data",
    );
  });
});

describe("findClaudeCodeProfile", () => {
  test("the folder named claude-code wins, and its display name comes from Local State", () => {
    const root = tempDir("chrome");
    profileWithExtension(root);
    writeFileSync(
      join(root, "Local State"),
      JSON.stringify({ profile: { info_cache: { [CLAUDE_CODE_PROFILE]: { name: "Person 1" } } } }),
    );
    const found = findClaudeCodeProfile(root);
    expect(found).toEqual({
      dir: join(root, CLAUDE_CODE_PROFILE),
      dirName: CLAUDE_CODE_PROFILE,
      displayName: "Person 1",
      found: "directory",
    });
  });

  test("a profile NAMED claude-code is used by its own directory name", () => {
    const root = tempDir("chrome");
    const dir = join(root, "Profile 1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(root, "Local State"),
      JSON.stringify({ profile: { info_cache: { "Profile 1": { name: CLAUDE_CODE_PROFILE } } } }),
    );
    const found = findClaudeCodeProfile(root);
    expect(found).toEqual({
      dir,
      dirName: "Profile 1",
      displayName: CLAUDE_CODE_PROFILE,
      found: "local-state",
    });
  });

  test("nothing there, or a name whose folder is gone: null", () => {
    const root = tempDir("chrome");
    expect(findClaudeCodeProfile(root)).toBeNull();
    writeFileSync(
      join(root, "Local State"),
      JSON.stringify({ profile: { info_cache: { "Profile 2": { name: CLAUDE_CODE_PROFILE } } } }),
    );
    expect(findClaudeCodeProfile(root)).toBeNull();
  });

  test("a Local State that does not parse is not fatal: the folder still answers", () => {
    const root = tempDir("chrome");
    profileWithExtension(root);
    writeFileSync(join(root, "Local State"), "{not json");
    expect(findClaudeCodeProfile(root)?.dirName).toBe(CLAUDE_CODE_PROFILE);
  });
});

describe("the extension in a profile", () => {
  test("the unpacked folder counts, and its version is the newest one there", () => {
    const root = tempDir("chrome");
    const dir = profileWithExtension(root, CLAUDE_CODE_PROFILE, "0.3.0");
    mkdirSync(join(dir, "Extensions", PLAYWRIGHT_EXTENSION_ID, "0.4.0"), { recursive: true });
    expect(isExtensionInstalledInProfile(dir)).toBe(true);
    expect(extensionVersion(dir)).toBe("0.4.0");
  });

  test("a populated Preferences record counts; an empty one (an uninstall) does not", () => {
    const dir = tempDir("chrome");
    writeFileSync(join(dir, "Preferences"), preferences({ state: 1 }));
    expect(isExtensionInstalledInProfile(dir)).toBe(true);
    writeFileSync(join(dir, "Preferences"), preferences({}));
    expect(isExtensionInstalledInProfile(dir)).toBe(false);
  });

  test("every other extension is named, and the Playwright one is not", () => {
    const dir = tempDir("chrome");
    mkdirSync(join(dir, "Extensions", PLAYWRIGHT_EXTENSION_ID), { recursive: true });
    writeExtension(dir, { id: "aaaaaaaabbbbbbbbccccccccdddddddd", name: "Some Page Helper" });
    expect(otherExtensions(dir)).toEqual([
      { id: "aaaaaaaabbbbbbbbccccccccdddddddd", name: "Some Page Helper" },
    ]);
  });
});

describe("otherExtensions: Chrome's own record decides, never the folders", () => {
  // The false alarm of 2026-10-17, in one place: `doctor` named Chrome's `Temp` folder and
  // Chrome Web Store Payments, and the person found neither in chrome://extensions — `Temp` is
  // Chrome's own folder while an install runs (no manifest), and Payments is an external
  // component (`location: 10`) with `was_installed_by_default: true`, hidden and unremovable.
  test("the Playwright extension alone: nothing else is there", () => {
    const dir = tempDir("chrome");
    mkdirSync(join(dir, "Extensions", PLAYWRIGHT_EXTENSION_ID), { recursive: true });
    writeFileSync(
      join(dir, "Preferences"),
      JSON.stringify({
        extensions: { settings: { [PLAYWRIGHT_EXTENSION_ID]: { newAllowFileAccess: true } } },
      }),
    );
    expect(otherExtensions(dir)).toEqual([]);
  });

  test("Chrome's Temp folder is not an extension: it has no manifest", () => {
    const dir = tempDir("chrome");
    mkdirSync(join(dir, "Extensions", "Temp"), { recursive: true });
    expect(otherExtensions(dir)).toEqual([]);
  });

  test("a folder without a manifest, whatever its name, is not an extension", () => {
    const dir = tempDir("chrome");
    mkdirSync(join(dir, "Extensions", "aaaaaaaabbbbbbbbccccccccdddddddd", "1.0.0"), {
      recursive: true,
    });
    expect(otherExtensions(dir)).toEqual([]);
  });

  test("a folder whose name is not an id is not an extension, manifest or not", () => {
    // Chrome's own working folders under `Extensions/`: `Temp` while an install runs, and
    // `scoped_dir…` (premium review, 2026-10-17: `Temp` was named as another extension).
    for (const name of ["Temp", "scoped_dir1234_5678"]) {
      const dir = tempDir("chrome");
      const version = join(dir, "Extensions", name, "1.0.0");
      mkdirSync(version, { recursive: true });
      writeFileSync(
        join(version, "manifest.json"),
        JSON.stringify({ manifest_version: 3, name: "Half an install", version: "1.0.0" }),
      );
      expect(otherExtensions(dir)).toEqual([]);
      expect(installedExtensionVersion(dir, name)).toBeNull();
    }
  });

  test("Chrome's own: a component (5), an external component (10), and installed by default", () => {
    for (const record of [
      { location: 5 },
      { location: 10 },
      { was_installed_by_default: true },
      { installed_by_default: true, location: 1, was_installed_by_default: true },
    ]) {
      const dir = tempDir("chrome");
      writeExtension(dir, { id: "aaaaaaaabbbbbbbbccccccccdddddddd", name: "Chrome's own" });
      writeFileSync(
        join(dir, "Preferences"),
        JSON.stringify({ extensions: { settings: { aaaaaaaabbbbbbbbccccccccdddddddd: record } } }),
      );
      expect(otherExtensions(dir)).toEqual([]);
    }
  });

  test("a record with no folder is left out: Chrome keeps one after an extension is gone", () => {
    const dir = tempDir("chrome");
    writeFileSync(
      join(dir, "Preferences"),
      JSON.stringify({
        extensions: { settings: { aaaaaaaabbbbbbbbccccccccdddddddd: { location: 1 } } },
      }),
    );
    expect(otherExtensions(dir)).toEqual([]);
  });

  test("a real extension is named, resolving `__MSG_…__` from its own locales", () => {
    const dir = tempDir("chrome");
    // A Web Store install: a folder, a manifest whose name is a message, the message file, and
    // the record Chrome writes for an install a person made (`location: 1`).
    const version = join(dir, "Extensions", "aaaaaaaabbbbbbbbccccccccdddddddd", "1.2.3");
    mkdirSync(join(version, "_locales", "en"), { recursive: true });
    writeFileSync(
      join(version, "manifest.json"),
      JSON.stringify({ manifest_version: 3, name: "__MSG_appName__", version: "1.2.3" }),
    );
    writeFileSync(
      join(version, "_locales", "en", "messages.json"),
      JSON.stringify({ appName: { message: "Some Page Helper" } }),
    );
    writeFileSync(
      join(dir, "Preferences"),
      JSON.stringify({
        extensions: { settings: { aaaaaaaabbbbbbbbccccccccdddddddd: { location: 1 } } },
      }),
    );
    expect(otherExtensions(dir)).toEqual([
      { id: "aaaaaaaabbbbbbbbccccccccdddddddd", name: "Some Page Helper" },
    ]);
  });

  test("a manifest name that cannot be resolved falls back to the id, never to a placeholder", () => {
    const dir = tempDir("chrome");
    writeExtension(dir, { id: "aaaaaaaabbbbbbbbccccccccdddddddd", name: "__MSG_missing__" });
    expect(otherExtensions(dir)).toEqual([
      { id: "aaaaaaaabbbbbbbbccccccccdddddddd", name: "aaaaaaaabbbbbbbbccccccccdddddddd" },
    ]);
  });
});

describe("allowsFileUrls", () => {
  test("on: the flag Chrome keeps for the extension", () => {
    const dir = tempDir("chrome");
    writeFileSync(join(dir, "Preferences"), preferences({ newAllowFileAccess: true }));
    expect(allowsFileUrls(dir)).toBe(true);
  });

  test("off: the record is there and the flag is not", () => {
    const dir = tempDir("chrome");
    writeFileSync(join(dir, "Preferences"), preferences({ newAllowFileAccess: false }));
    expect(allowsFileUrls(dir)).toBe(false);
  });

  test("the pre-rename key is read too, and Secure Preferences is read as well", () => {
    const dir = tempDir("chrome");
    writeFileSync(join(dir, "Preferences"), preferences({ state: 1 }));
    writeFileSync(join(dir, "Secure Preferences"), preferences({ allowFileAccess: true }));
    expect(allowsFileUrls(dir)).toBe(true);
  });

  test("no Preferences file at all: null, so nothing is claimed", () => {
    expect(allowsFileUrls(tempDir("chrome"))).toBeNull();
  });
});

describe("chromeMayBeRunning", () => {
  test("no lock: no Chrome", () => {
    const root = tempDir("chrome");
    expect(chromeMayBeRunning(root, "linux")).toBe(false);
    expect(chromeMayBeRunning(root, "darwin")).toBe(false);
  });

  test("a lock naming this machine and a pid that is gone is a leftover: not running", () => {
    const root = tempDir("chrome");
    const deps: ChromeDeps = {
      hostname: () => "this-host",
      isAlive: () => false,
      readlink: () => "this-host-999999",
    };
    expect(chromeMayBeRunning(root, "linux", deps)).toBe(false);
  });

  test("a live holder, and a lock from another machine: both read as running", () => {
    const root = tempDir("chrome");
    expect(
      chromeMayBeRunning(root, "linux", {
        hostname: () => "this-host",
        isAlive: () => true,
        readlink: () => "this-host-1234",
      }),
    ).toBe(true);
    expect(
      chromeMayBeRunning(root, "linux", {
        hostname: () => "this-host",
        isAlive: () => false,
        readlink: () => "another-host-1234",
      }),
    ).toBe(true);
  });

  test("Windows: the profile's lockfile, open or gone", () => {
    const root = tempDir("chrome");
    expect(
      chromeMayBeRunning(root, "win32", {
        openLockfile: () => undefined,
      }),
    ).toBe(false);
    const busy = new Error("busy") as Error & { code: string };
    busy.code = "EBUSY";
    expect(
      chromeMayBeRunning(root, "win32", {
        openLockfile: () => {
          throw busy;
        },
      }),
    ).toBe(true);
    const gone = new Error("gone") as Error & { code: string };
    gone.code = "ENOENT";
    expect(
      chromeMayBeRunning(root, "win32", {
        openLockfile: () => {
          throw gone;
        },
      }),
    ).toBe(false);
  });
});

describe("the real checks against a real temp profile", () => {
  test("a folder with the extension and the flag is read end to end", () => {
    const root = tempDir("chrome");
    const dir = profileWithExtension(root);
    writeFileSync(join(dir, "Preferences"), preferences({ newAllowFileAccess: true }));
    chmodSync(join(dir, "Preferences"), 0o600);
    expect(isExtensionInstalledInProfile(dir)).toBe(true);
    expect(allowsFileUrls(dir)).toBe(true);
    expect(findClaudeCodeProfile(root)?.dir).toBe(dir);
  });
});
