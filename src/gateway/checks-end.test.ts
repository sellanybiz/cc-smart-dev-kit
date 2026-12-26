/**
 * The end of Claude Code's own safety check (16 February 2027, 18:00 UTC) and its words. The
 * expected sentences are written out by hand.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { reachableFiles } from "../build-info/import-walk";
import {
  backendCheckWarning,
  checkEndWords,
  claudeSessionWords,
  clientCheckEnded,
  judgeEndWords,
  judgeInUse,
} from "./checks-end";
import { emptyConfig, type GatewayConfig } from "./config";

const BEFORE = Date.UTC(2027, 1, 16, 17, 59, 59);
const AT = Date.UTC(2027, 1, 16, 18, 0, 0);

/** A config with one backend and these chains. */
function config(more: Partial<GatewayConfig>): GatewayConfig {
  return {
    ...emptyConfig(),
    backends: { omniroute: { apiKey: "k", baseUrl: "http://127.0.0.1:9" } },
    ...more,
  };
}

describe("the date", () => {
  test("ends on before 18:00 UTC on 16 February 2027, ended on from then", () => {
    expect(clientCheckEnded(BEFORE)).toBe(false);
    expect(clientCheckEnded(AT)).toBe(true);
    expect(checkEndWords(BEFORE)).toBe(
      "Claude Code's own safety check for auto mode ends on 16 February 2027 at the latest",
    );
    expect(checkEndWords(AT)).toBe(
      "Claude Code's own safety check for auto mode ended on 16 February 2027",
    );
  });

  test("a session on Claude needs the version from the date, and no variable is named", () => {
    expect(claudeSessionWords(BEFORE)).toBe(
      "Claude Code's own safety check for auto mode ends on 16 February 2027 at the latest. From that date a session on Claude needs Claude Code 2.1.345 or newer",
    );
    expect(claudeSessionWords(AT)).toBe(
      "Claude Code's own safety check for auto mode ended on 16 February 2027. A session on Claude needs Claude Code 2.1.345 or newer",
    );
  });

  test("the judge slot", () => {
    expect(judgeEndWords(BEFORE)).toBe(
      "Claude Code's own safety check for auto mode ends on 16 February 2027 at the latest, and only that check reaches the judge slot and its stand-ins: without it they judge nothing",
    );
    expect(judgeEndWords(AT)).toBe(
      "Claude Code's own safety check for auto mode ended on 16 February 2027, and only that check reached the judge slot and its stand-ins: they judge nothing now",
    );
  });
});

describe("the slots whose sessions lose the check", () => {
  test("every slot on Claude: nothing to say", () => {
    expect(backendCheckWarning(emptyConfig(), BEFORE)).toBeNull();
    expect(
      backendCheckWarning(config({ slots: { "cc-smart-dev-kit-opus": ["claude-opus-5-5"] } }), AT),
    ).toBeNull();
  });

  test("a judge chain is no session's model", () => {
    expect(
      backendCheckWarning(config({ slots: { "cc-smart-dev-kit-judge": ["omniroute:a"] } }), BEFORE),
    ).toBeNull();
  });

  test("the slots on a backend are named, with the ways out", () => {
    const warning = backendCheckWarning(
      config({
        slots: {
          "cc-smart-dev-kit-worker": ["omniroute:a"],
          "cc-smart-dev-kit-opus": ["omniroute:b"],
        },
      }),
      BEFORE,
    );
    expect(warning).toEqual({
      fix: "use Claude for that slot (cc-smart-dev-kit gateway slot <slot> claude), or another permission mode",
      text: "Claude Code's own safety check for auto mode ends on 16 February 2027 at the latest. Behind a gateway Anthropic can already refuse it for an organization, and with telemetry or feature flags off there may be none now. Without it, a session on a model that is not Claude has no check: auto mode asks you before each action it would check, or refuses it where nobody can answer. On a backend: opus, worker",
    });
    expect(
      backendCheckWarning(config({ slots: { "cc-smart-dev-kit-worker": ["omniroute:a"] } }), AT)
        ?.text,
    ).toBe(
      "Claude Code's own safety check for auto mode ended on 16 February 2027. A session on a model that is not Claude has no check: auto mode asks you before each action it would check, or refuses it where nobody can answer. On a backend: worker",
    );
  });

  test("a backend behind Claude counts only while the fallback is on", () => {
    const chain = { "cc-smart-dev-kit-scout": ["claude-haiku-5-5", "omniroute:a"] };
    expect(backendCheckWarning(config({ slots: chain }), BEFORE)).toBeNull();
    expect(
      backendCheckWarning(
        config({ fallback: { "cc-smart-dev-kit-scout": true }, slots: chain }),
        BEFORE,
      )?.text,
    ).toEndWith("On a backend: scout");
  });

  test("a profile's own chain is named with the profile, and its command", () => {
    const warning = backendCheckWarning(
      config({
        profiles: {
          team: { slots: { "cc-smart-dev-kit-fable": ["omniroute:a"] } },
          plain: { slots: {} },
        },
        slots: { "cc-smart-dev-kit-worker": ["omniroute:a"] },
      }),
      BEFORE,
    );
    expect(warning?.text).toEndWith("On a backend: worker; profile team: fable");
    expect(warning?.fix).toBe(
      "use Claude for that slot (cc-smart-dev-kit gateway slot <slot> claude; in a profile: cc-smart-dev-kit gateway profile <name> slot <slot> claude), or another permission mode",
    );
  });
});

describe("is anything judging in the judge slot?", () => {
  const worker = { "cc-smart-dev-kit-worker": ["omniroute:a"] };

  test("Claude alone: no", () => {
    expect(judgeInUse(emptyConfig())).toBe(false);
    // A worker on a backend that never passed the judge test stands in for nothing.
    expect(judgeInUse(config({ slots: worker }))).toBe(false);
  });

  test("a judge chain, the machine's or a profile's: yes", () => {
    expect(judgeInUse(config({ slots: { "cc-smart-dev-kit-judge": ["omniroute:a"] } }))).toBe(true);
    expect(
      judgeInUse(
        config({ profiles: { team: { slots: { "cc-smart-dev-kit-judge": ["omniroute:a"] } } } }),
      ),
    ).toBe(true);
  });
});

test("the router bundle never reaches this module, so it does not change for the date", () => {
  const router = reachableFiles(join(import.meta.dir, "..", "entries", "router.ts"));
  expect(router.has(join(import.meta.dir, "checks-down.ts"))).toBe(true);
  expect(router.has(join(import.meta.dir, "checks-end.ts"))).toBe(false);
});
