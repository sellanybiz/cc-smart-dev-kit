/**
 * The merge check's async path (B8, Part A): every child it starts is awaited, through an
 * injected `gh` runner, so the portal can make the same check inside its own process without
 * freezing a page or the live stream. The judgment itself is proved by the guard's and the
 * command's own tests; these prove the shape of the path.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cliPaths } from "../cli/paths";
import { locateCheckout } from "../project/resolve";
import { fakeGhEnv } from "../testing/fake-gh";
import { commitConfig, makeRepo } from "../testing/hooks";
import { requiredAnswer } from "../testing/required-checks";
import { cleanGitEnv, tempDir } from "../testing/temp";
import {
  checkBranch,
  checkPullRequest,
  type GhCall,
  type GhRunner,
  type MergeWorld,
  runGh,
  viewPullRequest,
} from "./merge-check";

/**
 * A world over a real temp checkout, with no deadline unless a test gives one. `prepare` gives
 * the repo its committed policy (and its `origin/<base>`), which the check reads with git.
 */
function world(
  run: GhRunner,
  timeFor: (limitMs: number) => number = (limit) => limit,
  prepare?: (repo: string) => void,
): MergeWorld {
  const repo = makeRepo("merge-check");
  prepare?.(repo);
  const checkout = locateCheckout(repo, { env: cleanGitEnv() });
  if (checkout === null) throw new Error(`${repo} is not in git`);
  return {
    checkout,
    env: cleanGitEnv(),
    folder: repo,
    gh: run,
    paths: cliPaths({ HOME: repo, CLAUDE_CONFIG_DIR: `${repo}/.claude` }),
    timeFor,
  };
}

describe("the merge check never blocks its caller (B8)", () => {
  test("a slow gh runner is awaited: the call does not settle, and other work runs", async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gh: GhRunner = async () => {
      await slow;
      return null;
    };
    const verdict = checkPullRequest(world(gh), { ref: "7", repo: null }, new Map());
    let settled = false;
    void verdict.then(() => {
      settled = true;
    });
    // The caller goes on while gh is still answering (a blocking spawn could not).
    let ran = false;
    await Bun.sleep(10).then(() => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(settled).toBe(false);
    release();
    expect(await verdict).toEqual({
      kind: "unread",
      number: null,
      what: "the pull request this command names",
    });
  });

  test("every gh read goes through the injected runner: the view, the default branch, the checks", async () => {
    const asked: string[][] = [];
    const gh: GhRunner = async (args) => {
      asked.push(args);
      if (args[0] === "pr" && args[1] === "list") return "[]";
      if (args[0] === "pr" && args[1] === "view") {
        return JSON.stringify({
          baseRefName: "integration",
          headRefName: "feat",
          headRefOid: "a".repeat(40),
          isDraft: false,
          mergeStateStatus: "CLEAN",
          number: 7,
          state: "OPEN",
        });
      }
      if (args[0] === "repo" && args[1] === "view") {
        return JSON.stringify({ defaultBranchRef: { name: "main" } });
      }
      if (args[0] === "pr" && args[1] === "checks") {
        return JSON.stringify([{ bucket: "pass", name: "ci" }]);
      }
      return requiredAnswer(args) ?? null;
    };
    // The policy committed on the pull request's base, so the check gets past it and asks the
    // other two gh questions: a plain integration base, green checks, no review gate.
    const verdict = await checkPullRequest(
      world(gh, undefined, (repo) =>
        commitConfig(
          repo,
          {
            workflow: { allowMerge: true, reviewBeforePush: false },
            worktrees: { base: "integration" },
          },
          ["main", "integration"],
        ),
      ),
      { ref: "7", repo: null },
      new Map(),
    );
    // The stacked questions sit after the base rule and before the checks, in that order.
    expect(asked).toEqual([
      ["pr", "view", "7", "--json", "number,baseRefName,headRefName,headRefOid,mergeStateStatus"],
      ["repo", "view", "--json", "defaultBranchRef"],
      [
        "pr",
        "list",
        "--state",
        "open",
        "--limit",
        "500",
        "--json",
        "number,headRefOid,headRefName,baseRefName,isCrossRepository",
      ],
      ["pr", "checks", "7", "--required", "--json", "name,bucket"],
      // Read again, now beside the checks: the first view only made GitHub work it out.
      ["pr", "view", "7", "--json", "headRefOid,isDraft,mergeStateStatus,state"],
      [
        "api",
        "repos/{owner}/{repo}/rules/branches/integration?per_page=100",
        "--jq",
        expect.any(String),
      ],
      ["api", "repos/{owner}/{repo}/branches/integration", "--jq", expect.any(String)],
    ]);
    expect(verdict).toEqual({
      detail: {
        allowance: null,
        delta: null,
        limits: { files: 10, lines: 200, percent: 20 },
        review: null,
        reviewed: null,
      },
      kind: "allowed",
      reason: "its required checks are green, and reviewBeforePush is off",
    });
  });

  test("each open pull request's own commits are read once, by its own base, and compared as sets", async () => {
    // The pull request's head is "a…" into main; #5 is at "9…" into main and shares nothing;
    // #6 is at "c…" into `release`, and its commits include "a…", which main lacks.
    const asked: string[][] = [];
    const head = "a".repeat(40);
    const nine = "9".repeat(40);
    const see = "c".repeat(40);
    const gh: GhRunner = async (args) => {
      asked.push(args);
      if (args[0] === "pr" && args[1] === "view") {
        return JSON.stringify({
          baseRefName: "main",
          headRefName: "feat",
          headRefOid: head,
          isDraft: false,
          mergeStateStatus: "CLEAN",
          number: 7,
          state: "OPEN",
        });
      }
      if (args[0] === "repo" && args[1] === "view") {
        return JSON.stringify({ defaultBranchRef: { name: "main" } });
      }
      if (args[0] === "pr" && args[1] === "list") {
        const row = (number: number, headRefOid: string, baseRefName: string) => ({
          baseRefName,
          headRefName: `head-${number}`,
          headRefOid,
          isCrossRepository: false,
          number,
        });
        return JSON.stringify([row(5, nine, "main"), row(6, see, "release"), row(7, head, "main")]);
      }
      if (args[0] === "api") {
        const basehead = args[1]?.split("/compare/")[1]?.split("?")[0];
        if (basehead === `main...${head}`) return `1\n${head}`;
        if (basehead === `main...${nine}`) return `1\n${nine}`;
        if (basehead === `release...${see}`) return `2\n${head}\n${see}`;
      }
      return null;
    };
    const verdict = await checkPullRequest(
      world(gh, undefined, (repo) =>
        commitConfig(repo, { workflow: { allowMerge: true, reviewBeforePush: false } }, ["main"]),
      ),
      { ref: "7", repo: null },
      new Map(),
    );
    expect(verdict).toMatchObject({
      kind: "refused",
      reason:
        "pull request #7 shares commits with open pull request #6 that main does not hold yet: merge the lower one first (open the upper one against the lower one's branch), then check again",
    });
    const compares = asked
      .filter((one) => one[0] === "api")
      .map((one) => one.slice(1))
      .sort();
    const at = (basehead: string) => [
      `repos/{owner}/{repo}/compare/${basehead}?per_page=100&page=1`,
      "--jq",
      ".total_commits, .commits[].sha",
    ];
    expect(compares).toEqual(
      [at(`main...${head}`), at(`main...${nine}`), at(`release...${see}`)].sort(),
    );
  });

  /** gh as a pull request into `base` meets it: the view, the default branch, the checks. */
  const ghFor =
    (base: string, bucket: string): GhRunner =>
    async (args) => {
      if (args[0] === "pr" && args[1] === "list") return "[]";
      if (args[0] === "pr" && args[1] === "view") {
        return JSON.stringify({
          baseRefName: base,
          headRefName: "feat",
          headRefOid: "a".repeat(40),
          isDraft: false,
          mergeStateStatus: "CLEAN",
          number: 7,
          state: "OPEN",
        });
      }
      if (args[0] === "repo" && args[1] === "view") {
        return JSON.stringify({ defaultBranchRef: { name: "main" } });
      }
      if (args[0] === "pr" && args[1] === "checks") return JSON.stringify([{ bucket, name: "ci" }]);
      return requiredAnswer(args) ?? null;
    };
  const checkInto = (base: string, bucket: string, workflow: Record<string, unknown>) =>
    checkPullRequest(
      world(ghFor(base, bucket), undefined, (repo) =>
        commitConfig(repo, { workflow, worktrees: { base: "integration" } }, [
          "main",
          "integration",
        ]),
      ),
      { ref: "7", repo: null },
      new Map(),
    );

  test("allowMerge on, a pull request into the default branch (main), green checks, no review gate: allowed", async () => {
    const verdict = await checkInto("main", "pass", { allowMerge: true, reviewBeforePush: false });
    expect(verdict.kind).toBe("allowed");
    expect(verdict).toMatchObject({
      reason: "its required checks are green, and reviewBeforePush is off",
    });
  });

  test("into main it explains why not: allowMerge off, a red check, or no recorded review", async () => {
    const off = await checkInto("main", "pass", { allowMerge: false, reviewBeforePush: false });
    expect(off).toMatchObject({ kind: "refused" });
    expect(JSON.stringify(off)).toContain("allowMerge is off");
    const red = await checkInto("main", "fail", { allowMerge: true, reviewBeforePush: false });
    expect(red).toMatchObject({
      kind: "refused",
      reason: "its required checks are not all green: ci (fail)",
    });
    // The review gate stays on: no review is recorded for the head, so it is refused.
    const unreviewed = await checkInto("main", "pass", { allowMerge: true });
    expect(unreviewed).toMatchObject({ kind: "refused" });
    expect(JSON.stringify(unreviewed)).toContain("review");
  });

  test("a pull request into a branch that is neither the integration base nor main is refused", async () => {
    const verdict = await checkInto("release/1.0", "pass", {
      allowMerge: true,
      reviewBeforePush: false,
    });
    expect(verdict).toMatchObject({ kind: "refused" });
  });

  test("past the caller's deadline a verdict is late, and no gh call is made", async () => {
    const asked: string[][] = [];
    const gh: GhRunner = async (args) => {
      asked.push(args);
      return null;
    };
    expect(
      await checkPullRequest(
        world(gh, () => 0),
        { ref: "7", repo: null },
      ),
    ).toEqual({
      kind: "late",
      number: null,
      what: "the pull request this command names",
    });
    expect(
      await checkBranch(
        world(gh, () => 0),
        { branch: "feat", base: "main" },
      ),
    ).toEqual({
      kind: "late",
      number: null,
      what: "branch feat",
    });
    expect(asked).toEqual([]);
  });

  test("viewPullRequest reads gh's JSON through the runner, or says it could not", async () => {
    const facts = await viewPullRequest({ ref: "7", repo: null }, "/tmp", {}, 1_000, async () =>
      JSON.stringify({
        baseRefName: "main",
        headRefName: "feat",
        headRefOid: "b".repeat(40),
        isDraft: false,
        mergeStateStatus: "CLEAN",
        number: 7,
        state: "OPEN",
      }),
    );
    expect(facts).toEqual({
      base: "main",
      headRef: "feat",
      headOid: "b".repeat(40),
      number: 7,
    });
    expect(
      await viewPullRequest({ ref: "7", repo: null }, "/tmp", {}, 1_000, async () => null),
    ).toBeNull();
  });
});

describe.skipIf(process.platform === "win32")("runGh: how a gh call ended", () => {
  /** A call to a fake `gh` that runs `script`, with the system's own basics on PATH. */
  function call(script: string, timeoutMs = 5_000): GhCall {
    return { env: fakeGhEnv(script), folder: tempDir("run-gh-folder"), timeoutMs };
  }

  test("a signal is named: SIGTERM is the time running out, any other one is gh dying", async () => {
    expect(await runGh(["pr", "create"], call("exec sleep 30", 300))).toMatchObject({
      code: null,
      kind: "timeout",
      signal: "SIGTERM",
    });
    expect(await runGh(["pr", "create"], call("kill -9 $$"))).toMatchObject({
      code: null,
      kind: "failed",
      signal: "SIGKILL",
    });
  });

  test("an exit or a spawn that failed names no signal", async () => {
    const exited = await runGh(["pr", "create"], call('echo "refused" >&2; exit 1'));
    expect(exited).toMatchObject({ code: 1, err: "refused", kind: "failed" });
    expect(exited.signal).toBeUndefined();
    const notStarted = await runGh(["pr", "create"], {
      ...call("exit 0"),
      folder: join(tempDir("run-gh-gone"), "gone"),
    });
    expect(notStarted).toMatchObject({ code: null, kind: "failed" });
    expect(notStarted.signal).toBeUndefined();
  });
});
