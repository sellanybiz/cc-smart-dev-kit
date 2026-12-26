// Preloaded before every test file (bunfig.toml): hooks here apply to every test.
import { afterAll, afterEach } from "bun:test";
import { bunTooOld } from "../build-info/bun";
import { prepareFakePrograms } from "./fake-program";
import { installPortGuard, removeSubprocessLog, takeViolations } from "./port-guard";
import { removeTempDirs } from "./temp";
import { installTestHome, removeTestHome } from "./test-home";

// The tests need the Bun cc-smart-dev-kit needs: on an older one the proxy tests fail, and the CLI
// they start refuses to run. One clear line instead of a page of failures: exit, because
// a throw here is reported once per test file.
const tooOld = bunTooOld(Bun.version, process.execPath);
if (tooOld !== null) {
  console.error(`${tooOld} The tests need it too. Run them with a newer Bun.`);
  process.exit(1);
}

// bun test runs in UTC but leaves TZ unset. A test that sets TZ and deletes it again to restore
// it would drop every later test into the machine's own zone. With bun's zone written into TZ,
// a save and restore puts UTC back. A TZ the person set stays.
process.env.TZ ||= Intl.DateTimeFormat().resolvedOptions().timeZone;

// No test may reach the live router's port (port-guard.ts). A call fails the test that made
// it, even when the code under test caught the error.
installPortGuard();

// No test may write to the real home. A path that falls back to the home folder (`cliPaths({})`,
// `os.homedir()`, a child started with an env that has no HOME) lands in a temp folder that
// lives for the whole run. The folder is removed once, after the last test.
installTestHome();

// On Windows a fake program needs a compiled launcher (fake-program.ts).
prepareFakePrograms();

afterEach(() => {
  removeTempDirs();
  const violations = takeViolations();
  if (violations.length > 0) {
    throw new Error(`port guard:\n${violations.join("\n")}`);
  }
});

afterAll(() => {
  removeSubprocessLog();
  removeTestHome();
});
