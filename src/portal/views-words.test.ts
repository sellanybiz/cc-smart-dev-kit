/**
 * The portal has two renderers of the Machine and Health pages: the server's (`views.ts`) and the
 * app's (`portal/src/views/`), which imports nothing from `src/`. The sentences they share are
 * written in both. This reads both sources, so a sentence changed in one alone fails here.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = (...path: string[]): string =>
  readFileSync(join(import.meta.dir, "..", "..", ...path), "utf8");

const server = source("src", "portal", "views.ts");

function inBoth(app: string, sentences: readonly string[]): void {
  for (const sentence of sentences) {
    expect(app).toContain(sentence);
    expect(server).toContain(sentence);
  }
}

test("the OmniRoute card says the same on both Machine pages", () => {
  const app = source("portal", "src", "views", "machine.tsx");
  inBoth(app, [
    "While it restarts, a request to an OmniRoute target fails: a slot with its fallback on moves to its next target, if it has one; any other slot answers with that error. A version that does not answer is put back. Installing can take some minutes.",
    "The kit found no service or task that runs OmniRoute here, so an update installs the new version but cannot restart it or check it: restart OmniRoute the way this machine runs it, then run ",
    "The update restarts ",
    "It installs the newest release that is three days old or more, and restarts the model path. ",
    "It installs the version the last update replaced, and restarts the model path. ",
  ]);
  // The row that names what runs it: never "unit", which Windows has none of.
  expect(app).toContain(">Service</dt>");
  expect(server).toContain('<span class="label">Service</span>');
  expect(server).not.toContain('<span class="label">Unit</span>');
});

test("what a router restart costs says the same on both Health pages", () => {
  inBoth(source("portal", "src", "views", "health.tsx"), [
    "A restart lets the answers in flight finish first (up to 120 s). New requests wait in its socket meanwhile; none fails.",
    "Nothing holds the router's port while it restarts, so a request fails until it answers again.",
  ]);
});
