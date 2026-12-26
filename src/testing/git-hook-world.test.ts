/** The fake launcher of the git hook tests: a git hook starts it by its path, on every system. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { shellQuote } from "../shell/quote";
import { gitHookWorld, stageFile, writeFileIn } from "./git-hook-world";
import { cleanGitEnv } from "./temp";
import { PROCESS_TEST_TIMEOUT_MS } from "./timeouts";

setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

describe("gitHookWorld.fakeLauncher", () => {
  for (const strict of [false, true]) {
    test(`a hook's \`sh\` gets the answer and runs a command through it (strict: ${strict})`, () => {
      const world = gitHookWorld();
      world.fakeLauncher({ answer: "queue test:run", strict });
      const launcher = shellQuote(join(world.paths.binDir, "cc-smart-dev-kit"));
      writeFileIn(
        join(world.repo, ".git", "hooks", "pre-commit"),
        `#!/bin/sh
${launcher} job hook pre-commit </dev/null
${launcher} job run --kind test:run -- git --version
`,
        0o755,
      );
      stageFile(world.repo);
      const commit = world.run(world.repo, ["commit", "-q", "-m", "two"], cleanGitEnv());
      expect(commit.code).toBe(0);
      expect(commit.out + commit.err).toContain("queue test:run\ngit version ");
      expect(world.calls()).toEqual([
        "job hook pre-commit",
        "job run --kind test:run -- git --version",
      ]);
    });
  }
});
