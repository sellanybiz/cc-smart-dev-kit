/** `slowGitEnv` waits on the calls it is told to and no other; `hookEnv` names one home. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { hookEnv, makeRepo, slowGitEnv } from "./hooks";
import { cleanGitEnv } from "./temp";
import { PROCESS_TEST_TIMEOUT_MS } from "./timeouts";

setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

describe("slowGitEnv", () => {
  const run = (env: Record<string, string>, cwd: string, args: string[], timeout: number) =>
    Bun.spawnSync(["git", ...args], { cwd, env, timeout, stdout: "pipe", windowsHide: true });

  test("a call that starts as named hangs until its time limit, and another runs", () => {
    const repo = makeRepo();
    const env = slowGitEnv(cleanGitEnv(), "rev-parse", "exec sleep 30");
    expect(run(env, repo, ["rev-parse", "HEAD"], 2_000).exitedDueToTimeout).toBe(true);
    expect(run(env, repo, ["log", "--format=%s"], 30_000).stdout.toString()).toBe("first\n");
  });
});

describe("hookEnv", () => {
  test("every name of the home and the temp folder points into the test's own", () => {
    const env = hookEnv();
    expect(env.USERPROFILE).toBe(env.HOME);
    expect([env.TEMP, env.TMP]).toEqual([env.TMPDIR, env.TMPDIR]);
    expect(env.TMPDIR?.startsWith(env.HOME ?? "no home")).toBe(true);
  });
});
