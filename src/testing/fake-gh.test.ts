/** `fakeGhEnv`: the kit's two real `gh` runners start the fake, on every system. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { runGhSync } from "../hooks/gh";
import { runGh } from "../workflow/merge-check";
import { fakeGhEnv } from "./fake-gh";
import { tempDir } from "./temp";
import { PROCESS_TEST_TIMEOUT_MS } from "./timeouts";

setDefaultTimeout(PROCESS_TEST_TIMEOUT_MS);

const call = (script: string, timeoutMs = 20_000) => ({
  env: fakeGhEnv(script),
  folder: tempDir(),
  timeoutMs,
});

describe("fakeGhEnv", () => {
  test("the awaited runner gets the script's answer, with its stdin and arguments", async () => {
    const result = await runGh(["pr", "view", "--jq", '.[] | "%s"'], {
      ...call('cat; echo " $*"'),
      input: "body",
    });
    expect(result).toMatchObject({ code: 0, kind: "ok", out: 'body pr view --jq .[] | "%s"\n' });
  });

  test("the blocking runner sees a failure and its words", () => {
    const result = runGhSync(["auth", "status"], call('echo "no login" >&2; exit 4'));
    expect(result).toMatchObject({ code: 4, kind: "failed", err: "no login" });
  });

  test("a gh that hangs is stopped at the time limit", async () => {
    const result = await runGh(["issue", "create"], call("exec sleep 30", 2_000));
    expect(result.kind).toBe("timeout");
  });
});
