/**
 * A Windows library's calls through `bun:ffi`, bound on the first use and only on Windows: a
 * module that declares calls costs a caller that makes none nothing, and Linux never loads them.
 */

/** Required by the loader, not imported at the top: only a caller that asks pays for it. */
export type Ffi = typeof import("bun:ffi");

/**
 * The calls `bind` makes, asked for the first time they are needed and kept; `null` off Windows
 * and where they cannot be bound. A failure is not tried again.
 */
export function windowsLibrary<Calls>(
  platform: NodeJS.Platform,
  bind: (ffi: Ffi) => Calls,
): () => Calls | null {
  let loaded: Calls | null | undefined;
  return () => {
    if (loaded === undefined) {
      try {
        loaded = platform === "win32" ? bind(require("bun:ffi")) : null;
      } catch {
        // `bun:ffi` cannot bind (Bun throws when its JIT is off), or there is no such library.
        loaded = null;
      }
    }
    return loaded;
  };
}
