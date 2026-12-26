/**
 * The router's health page and port, asked on this machine: `gateway status`, `gateway on`,
 * `gateway setup` (before it writes anything, and after the restart), `doctor`, and `restore`
 * (until the stopped router lets go of its port).
 *
 * Every caller takes the `fetch` (and, to wait, the clock) from outside, so a test passes
 * fakes and never reaches a real port: a router may be running on the default one.
 */

import { messageOf } from "./config";
import { directIfLoopback } from "./hosts";
import { HEALTH_PATH, type ROUTER_FEATURES } from "./router";

/** A feature a reader may rely on from a running router (`ROUTER_FEATURES`). */
export type RouterFeature = (typeof ROUTER_FEATURES)[number];

/**
 * The part of `fetch` every injectable check takes — the health page, a backend's model list,
 * the model probe, the npm registry and the portal. One type, so a test hands the same fake to
 * all of them, and none of them can reach the network behind its back.
 */
export type HealthFetch = (url: string, init: RequestInit) => Promise<Response>;

/** What `gateway setup` needs to ask the port and wait for the router; a test passes fakes. */
export interface HealthProbe {
  fetch: HealthFetch;
  /** Milliseconds since the epoch. */
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/**
 * The real `fetch` for every probe of a service on this machine — the router, the portal,
 * OmniRoute: straight, never through a proxy from the environment (`directIfLoopback`). Bun sends
 * a loopback request to `HTTP_PROXY` unless `NO_PROXY` names the host, and a service that runs
 * would then look down to `launch`, `setup` and `doctor`. A host that is not this machine keeps
 * the environment's proxy settings, so a remote address reaches the same way as a plain `fetch`.
 */
export const loopbackFetch: HealthFetch = (url, init) =>
  fetch(url, { ...init, ...directIfLoopback(url) });

/** The real network and clock. */
export function realProbe(): HealthProbe {
  return {
    fetch: loopbackFetch,
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
  };
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function healthUrl(port: number, path: string = HEALTH_PATH): string {
  return `http://127.0.0.1:${port}${path}`;
}

/** The router's own health answer, with a short timeout; the reason in words when there is none. */
export async function routerHealth(
  port: number,
  fetchImpl: HealthFetch = loopbackFetch,
): Promise<{ body: unknown } | { error: string }> {
  try {
    const response = await fetchImpl(healthUrl(port), { signal: AbortSignal.timeout(3_000) });
    if (!response.ok) {
      await response.body?.cancel();
      return { error: `HTTP ${response.status}` };
    }
    return { body: await response.json() };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/**
 * Whether a health answer lists `feature` in its `features`. A router from before the list
 * (1.1.x) answers with no `features`, so it has none of them; an answer of another shape lists
 * nothing either.
 */
export function healthHasFeature(body: unknown, feature: RouterFeature): boolean {
  return isJsonObject(body) && Array.isArray(body.features) && body.features.includes(feature);
}

/**
 * Does the router running on `port` have `feature`? The one reader every command asks before it
 * writes or starts something that needs one (a profile's `…/p/<name>` URL: `gateway project on
 * --profile`, the portal's Gateway card through it, `launch --profile`, `doctor`). The router
 * carries no version, so its health answer's `features` is the only way to tell: after the
 * background self-update the CLI is new while the router that runs stays the old copy until
 * `gateway setup` puts the new one in place. No answer is said in words, never guessed.
 */
export async function routerFeature(
  port: number,
  feature: RouterFeature,
  fetchImpl: HealthFetch,
): Promise<{ has: boolean } | { error: string }> {
  const health = await routerHealth(port, fetchImpl);
  return "error" in health ? health : { has: healthHasFeature(health.body, feature) };
}

/**
 * Why a profile's URL would fail on the router running on `port`: it answers, but from before
 * profiles. A 1.1.x router sends every path but `/v1/messages` to Anthropic unchanged, so each
 * request to `…/p/<name>/v1/messages` fails. One text for every command that refuses it; each
 * adds `gateway setup` as its fix, in its own form.
 */
export function routerLacksProfiles(port: number): string {
  return `the router running on 127.0.0.1:${port} is an older copy that does not know profiles, so every request through a profile's address would fail`;
}

/**
 * Why the router running on `port` matters when it answers but lacks `message-paths`: it sends
 * every path under `/v1/messages/` but the token count to Anthropic as it is, so no slot sees it.
 * One text for `doctor`, `gateway status` and the session's line; each adds `gateway setup` as
 * its fix, in its own form.
 */
export function routerLacksMessagePaths(port: number): string {
  return `the router running on 127.0.0.1:${port} is an older copy without the new message paths (/v1/messages/…). Claude Code already uses them in some sessions with a custom certificate, and may use them on all paid plans behind a proxy or a custom certificate from 5 January 2027: they would pass your slots by`;
}

/**
 * Why a config with an alias at a slot in Claude mode would be ignored by the router running
 * on `port`: it answers, but from before `claude-slot-aliases`. A 1.1.x router refuses the
 * whole file for such an alias, keeps its last good config, and ignores every later change.
 * `alias` is the first one `aliasesAtClaudeSlots` found.
 */
export function routerLacksClaudeSlotAliases(
  port: number,
  alias: readonly [string, string],
): string {
  return `the router running on 127.0.0.1:${port} is an older copy that refuses an alias to a slot that is Claude (alias "${alias[0]}" → ${alias[1]}), so it would keep its old config and ignore this change`;
}

/**
 * True when nothing listens on the port: the connection was refused. Bun's `fetch` says so
 * with `code: "ConnectionRefused"`; Node's with `ECONNREFUSED`. One home, also read by the
 * portal's probe (`src/portal/health.ts`).
 */
export function isConnectionRefused(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ConnectionRefused" || error.code === "ECONNREFUSED";
}

/**
 * Who holds the port:
 *   - `free`: the connection was refused, nothing listens;
 *   - `ours`: the health page answered 200 with `ok: true`, this router;
 *   - `other`: anything else (another program, an older router, no answer in time).
 *
 * `path` is the health page asked: the default is this version's. `migrate` asks the old
 * router's page (`/__anymodel/health`), which is the only one an old router answers.
 */
export async function probeRouterPort(
  port: number,
  fetchImpl: HealthFetch,
  timeoutMs = 2_000,
  path: string = HEALTH_PATH,
): Promise<{ state: "free" } | { state: "ours" } | { detail: string; state: "other" }> {
  let response: Response;
  try {
    response = await fetchImpl(healthUrl(port, path), { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (isConnectionRefused(error)) return { state: "free" };
    return { detail: messageOf(error), state: "other" };
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return { detail: `HTTP ${response.status}`, state: "other" };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // Not JSON: some other program answers on this port.
    return { detail: `not a health answer (${messageOf(error)})`, state: "other" };
  }
  return isJsonObject(body) && body.ok === true
    ? { state: "ours" }
    : { detail: "not this router's health answer", state: "other" };
}

/**
 * Waits while this router still answers on `port`, for up to `waitMs` by the probe's
 * clock, asking `path` (the default: this version's health page). How it ends:
 *   - `free`: nothing listens any more (a connection is refused). A stopping router closes
 *     its port at once and drains the answers in flight after that, so a free port means
 *     it takes no new request;
 *   - `other`: something that is not this router answers there (another program, or no
 *     answer in time): nothing of ours to wait for, so it stops asking;
 *   - `held`: this router still answered when the time ran out.
 */
export async function waitWhileRouterAnswers(
  port: number,
  probe: HealthProbe,
  waitMs: number,
  path: string = HEALTH_PATH,
): Promise<{ state: "free" } | { detail: string; state: "other" } | { state: "held" }> {
  const deadline = probe.now() + waitMs;
  for (;;) {
    const result = await probeRouterPort(port, probe.fetch, 1_000, path);
    if (result.state !== "ours") return result;
    if (probe.now() >= deadline) return { state: "held" };
    await probe.sleep(200);
  }
}

/**
 * Waits until the router answers its health page on `port`, for up to `waitMs` by the
 * probe's clock. True once it does; false when the time ran out first.
 */
export async function waitForRouter(
  port: number,
  probe: HealthProbe,
  waitMs = 5_000,
): Promise<boolean> {
  const deadline = probe.now() + waitMs;
  for (;;) {
    const result = await probeRouterPort(port, probe.fetch, 1_000);
    if (result.state === "ours") return true;
    if (probe.now() >= deadline) return false;
    await probe.sleep(200);
  }
}
