import { describe, expect, test } from "bun:test";
import { plainVersionAtLeast } from "./semver";

describe("plainVersionAtLeast", () => {
  test("a plain x.y.z at or above the minimum, and nothing else", () => {
    expect(plainVersionAtLeast("0.1.23", "0.1.23")).toBe(true);
    expect(plainVersionAtLeast("0.2.0", "0.1.23")).toBe(true);
    expect(plainVersionAtLeast("0.1.22", "0.1.23")).toBe(false);
    for (const bad of ["", "unknown", "0.1.23-beta", "v0.1.23", "0.1"])
      expect(plainVersionAtLeast(bad, "0.1.20")).toBe(false);
  });
});
