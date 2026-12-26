/** True when `a` is lower than `b` as versions; none (null) counts as lower, and one that cannot be read does not. */
export function isOlder(a: null | string, b: null | string): boolean {
  if (b === null) return false;
  if (a === null) return true;
  try {
    return Bun.semver.order(a, b) < 0;
  } catch {
    return false;
  }
}

/** Whether `version` is a plain `x.y.z` that is `minimum` or newer: false for any other text. */
export function plainVersionAtLeast(version: string, minimum: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(version) && !isOlder(version, minimum);
}
