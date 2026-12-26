/**
 * The Windows process facts (`windows-process.ts`) against a fake kernel32, on any system:
 * the answers, the handles closed, and what a failure gives. The tests that ask the real
 * kernel32 run on Windows only.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildEntry, ENTRIES_DIR } from "../../scripts/build-entry";
import { tempDir } from "../testing/temp";
import { windowsLibrary } from "./windows-ffi";
import {
  type Kernel32,
  parentReader,
  refusedProgram,
  startedAfter,
  startTicks,
  writeToConsoleOf,
} from "./windows-process";

interface FakeProcess {
  created: bigint;
  parent: number;
  /** The exit code of a process that has ended; a running one has none. */
  exited?: number;
  /** Windows will not open it: another user's, or a protected one. */
  closed?: boolean;
  /** The program's file name, as a snapshot lists it. */
  program?: string;
}

const STILL_ACTIVE = 259;
const VT_MODE = 0x4;
const PROCESSED_MODE = 0x1;
const CONSOLE = 900n;
const SNAPSHOT = 800n;

interface FakeOptions {
  processes?: Record<number, FakeProcess>;
  /** The console's mode before the write. */
  mode?: number;
  attach?: boolean;
  open?: boolean;
  /** How many characters a write takes; all of them unless said. */
  takes?: number;
}

/** A fake kernel32: a few processes, one console, and a log of what was asked. */
function fake(options: FakeOptions = {}) {
  const processes = options.processes ?? {};
  const log: string[] = [];
  const console = { mode: options.mode ?? PROCESSED_MODE, text: "" };
  const open = new Set<bigint>();
  let listed: [string, FakeProcess][] = [];
  const processOf = (handle: bigint): FakeProcess => {
    const found = processes[Number(handle) - 100];
    if (found === undefined) throw new Error(`no process behind handle ${handle}`);
    return found;
  };
  const nextEntry = (bytes: Uint8Array): number => {
    const next = listed.shift();
    if (next === undefined) return 0;
    const entry = new DataView(bytes.buffer);
    entry.setUint32(8, Number(next[0]), true);
    entry.setUint32(32, next[1].parent, true);
    // The name field: UTF-16, ended by a zero, with an older longer name left behind it.
    bytes.fill(0x41, 44, 564);
    bytes.set(Buffer.from(`${next[1].program ?? "program.exe"}\0`, "utf16le"), 44);
    return 1;
  };
  const kernel: Kernel32 = {
    OpenProcess: (access, _inherit, pid) => {
      log.push(`open ${pid} ${access}`);
      const found = processes[pid];
      if (found === undefined || found.closed === true) return 0n;
      const handle = BigInt(100 + pid);
      open.add(handle);
      return handle;
    },
    GetExitCodeProcess: (handle, code) => {
      code[0] = processOf(handle).exited ?? STILL_ACTIVE;
      return 1;
    },
    GetProcessTimes: (handle, creation) => {
      creation[0] = processOf(handle).created;
      return 1;
    },
    CloseHandle: (handle) => {
      open.delete(handle);
      return 1;
    },
    CreateToolhelp32Snapshot: () => {
      listed = Object.entries(processes);
      open.add(SNAPSHOT);
      return SNAPSHOT;
    },
    Process32FirstW: (_snapshot, bytes) => {
      expect(new DataView(bytes.buffer).getUint32(0, true)).toBe(568);
      return nextEntry(bytes);
    },
    Process32NextW: (_snapshot, bytes) => nextEntry(bytes),
    FreeConsole: () => {
      log.push("free");
      return 1;
    },
    AttachConsole: (pid) => {
      log.push(`attach ${pid}`);
      return options.attach === false ? 0 : 1;
    },
    CreateFileW: (name) => {
      log.push(`file ${Buffer.from(name).toString("utf16le")}`);
      if (options.open === false) return -1n;
      open.add(CONSOLE);
      return CONSOLE;
    },
    GetConsoleMode: (_console, mode) => {
      mode[0] = console.mode;
      return 1;
    },
    SetConsoleMode: (_console, mode) => {
      log.push(`mode ${mode}`);
      console.mode = mode;
      return 1;
    },
    WriteConsoleW: (_console, text, length, written) => {
      log.push("write");
      console.text = Buffer.from(text).toString("utf16le");
      written[0] = options.takes ?? length;
      return 1;
    },
  };
  return { load: () => kernel, kernel, log, console, open };
}

/** Binds nothing: what a machine with no `bun:ffi` gives. */
const none = () => null;

/** One process's parent, from a snapshot of its own. */
const parentOf = (pid: number, load?: Parameters<typeof parentReader>[0]) =>
  parentReader(load)?.(pid) ?? null;

describe("when a process started", () => {
  test("the creation time as decimal text, asked with the least access, and the handle closed", () => {
    const windows = fake({ processes: { 42: { created: 134426892523052508n, parent: 1 } } });
    expect(startTicks(42, windows.load)).toBe("134426892523052508");
    expect(windows.log).toEqual(["open 42 4096"]);
    expect(windows.open.size).toBe(0);
  });

  test("null for a process that is not there, or that Windows will not open", () => {
    const windows = fake({ processes: { 7: { created: 1n, parent: 1, closed: true } } });
    expect(startTicks(42, windows.load)).toBeNull();
    expect(startTicks(7, windows.load)).toBeNull();
  });

  test("null for one that has ended, though Windows still holds it", () => {
    const windows = fake({ processes: { 42: { created: 5n, parent: 1, exited: 0 } } });
    expect(startTicks(42, windows.load)).toBeNull();
    expect(windows.open.size).toBe(0);
  });

  test("null when Windows gives no times, and the handle is still closed", () => {
    const windows = fake({ processes: { 42: { created: 5n, parent: 1 } } });
    windows.kernel.GetProcessTimes = () => 0;
    expect(startTicks(42, windows.load)).toBeNull();
    expect(windows.open.size).toBe(0);
  });

  test("never throws: no kernel32, and a call that does, give null", () => {
    expect(startTicks(42, none)).toBeNull();
    const windows = fake();
    windows.kernel.OpenProcess = () => {
      throw new Error("bad pid");
    };
    expect(startTicks(42, windows.load)).toBeNull();
  });
});

describe("the process that made a process", () => {
  test("the parent the snapshot names, and the snapshot closed", () => {
    const windows = fake({
      processes: { 10: { created: 1n, parent: 4 }, 20: { created: 2n, parent: 10 } },
    });
    expect(parentOf(20, windows.load)).toBe(10);
    expect(windows.open.size).toBe(0);
  });

  test("null for a process the snapshot does not hold, and for no parent at all", () => {
    const windows = fake({ processes: { 4: { created: 1n, parent: 0 } } });
    expect(parentOf(99, windows.load)).toBeNull();
    expect(parentOf(4, windows.load)).toBeNull();
  });

  test("a parent that started after its child took the number over: no parent", () => {
    const windows = fake({
      processes: { 10: { created: 9n, parent: 1 }, 20: { created: 2n, parent: 10 } },
    });
    expect(parentOf(20, windows.load)).toBeNull();
  });

  test("a parent whose start cannot be read is kept", () => {
    const windows = fake({
      processes: { 10: { created: 9n, parent: 1, closed: true }, 20: { created: 2n, parent: 10 } },
    });
    expect(parentOf(20, windows.load)).toBe(10);
  });

  test("one snapshot answers a whole chain", () => {
    const windows = fake({
      processes: { 10: { created: 1n, parent: 0 }, 20: { created: 2n, parent: 10 } },
    });
    let snapshots = 0;
    const take = windows.kernel.CreateToolhelp32Snapshot;
    windows.kernel.CreateToolhelp32Snapshot = (flags, pid) => {
      snapshots += 1;
      return take(flags, pid);
    };
    const parents = parentReader(windows.load);
    expect([parents?.(20), parents?.(10)]).toEqual([10, null]);
    expect(snapshots).toBe(1);
    expect(windows.open.size).toBe(0);
  });

  test("no reader at all with no kernel32, or when no snapshot can be taken", () => {
    expect(parentReader(none)).toBeNull();
    const windows = fake({ processes: { 20: { created: 2n, parent: 10 } } });
    windows.kernel.CreateToolhelp32Snapshot = () => -1n;
    expect(parentReader(windows.load)).toBeNull();
    // A snapshot that lists nothing tells nothing either.
    expect(parentReader(fake().load)).toBeNull();
  });
});

describe("a process Windows will not open", () => {
  test("is named from the snapshot, and the handles are closed", () => {
    const windows = fake({
      processes: {
        7: { created: 1n, parent: 1, closed: true, program: "claude.exe" },
        8: { created: 1n, parent: 1, closed: true, program: "spoolsv.exe" },
      },
    });
    expect(refusedProgram(7, windows.load)).toBe("claude.exe");
    expect(refusedProgram(8, windows.load)).toBe("spoolsv.exe");
    expect(windows.open.size).toBe(0);
  });

  test("null for one that opens, and no snapshot is taken for it", () => {
    const windows = fake({ processes: { 42: { created: 5n, parent: 1 } } });
    windows.kernel.CreateToolhelp32Snapshot = () => {
      throw new Error("no snapshot was needed");
    };
    expect(refusedProgram(42, windows.load)).toBeNull();
    expect(windows.open.size).toBe(0);
  });

  test("null where nothing can be told: no such process, no kernel32, no snapshot", () => {
    const windows = fake({ processes: { 7: { created: 1n, parent: 1, closed: true } } });
    expect(refusedProgram(99, windows.load)).toBeNull();
    expect(refusedProgram(7, none)).toBeNull();
    windows.kernel.CreateToolhelp32Snapshot = () => -1n;
    expect(refusedProgram(7, windows.load)).toBeNull();
  });
});

test("a parent that started after its child is a newer process; an unreadable start proves nothing", () => {
  const started = (times: Record<number, string>) => (pid: number) => times[pid] ?? null;
  expect(startedAfter(10, 20, started({ 10: "9", 20: "2" }))).toBe(true);
  expect(startedAfter(10, 20, started({ 10: "2", 20: "9" }))).toBe(false);
  expect(startedAfter(10, 20, started({ 20: "2" }))).toBe(false);
  expect(startedAfter(10, 20, started({ 10: "9" }))).toBe(false);
});

describe("writing to another process's console", () => {
  test("attaches to it, turns escape sequences on for the write, and puts all back", () => {
    const windows = fake();
    expect(writeToConsoleOf(42, "\x1b]7577;é\x1b\\", windows.load)).toBe(true);
    expect(windows.console.text).toBe("\x1b]7577;é\x1b\\");
    expect(windows.log).toEqual([
      "free",
      "attach 42",
      "file CONOUT$\0",
      `mode ${PROCESSED_MODE | VT_MODE}`,
      "write",
      `mode ${PROCESSED_MODE}`,
      "free",
    ]);
    expect(windows.open.size).toBe(0);
  });

  test("a console that already acts on escape sequences keeps its mode", () => {
    const windows = fake({ mode: PROCESSED_MODE | VT_MODE });
    expect(writeToConsoleOf(42, "x", windows.load)).toBe(true);
    expect(windows.log).toEqual(["free", "attach 42", "file CONOUT$\0", "write", "free"]);
  });

  test("no console to attach to: false, and nothing written", () => {
    const windows = fake({ attach: false });
    expect(writeToConsoleOf(42, "x", windows.load)).toBe(false);
    expect(windows.log).toEqual(["free", "attach 42"]);
  });

  test("no console output: false, and this process detaches again", () => {
    const windows = fake({ open: false });
    expect(writeToConsoleOf(42, "x", windows.load)).toBe(false);
    expect(windows.log.at(-1)).toBe("free");
    expect(windows.console.text).toBe("");
  });

  test("a write that takes only part of the text is false", () => {
    const windows = fake({ takes: 1 });
    expect(writeToConsoleOf(42, "xy", windows.load)).toBe(false);
    expect(windows.open.size).toBe(0);
  });

  test("never throws: no kernel32, and a call that does, give false", () => {
    expect(writeToConsoleOf(42, "x", none)).toBe(false);
    const windows = fake();
    windows.kernel.WriteConsoleW = () => {
      throw new Error("no");
    };
    expect(writeToConsoleOf(42, "x", windows.load)).toBe(false);
    expect(windows.log.at(-1)).toBe("free");
    expect(windows.open.size).toBe(0);
  });
});

describe("when bun:ffi is loaded", () => {
  /** A bind that counts how often it was asked to load. */
  function counted(answer: () => Kernel32) {
    const asked = { times: 0 };
    const bind = () => {
      asked.times += 1;
      return answer();
    };
    return { asked, bind };
  }

  test("never off Windows", () => {
    const { asked, bind } = counted(() => fake().kernel);
    for (const platform of ["linux", "darwin"] as const) {
      expect(windowsLibrary(platform, bind)()).toBeNull();
    }
    expect(asked.times).toBe(0);
  });

  test("on Windows on the first call only, and kept", () => {
    const { kernel } = fake();
    const { asked, bind } = counted(() => kernel);
    const source = windowsLibrary("win32", bind);
    expect(asked.times).toBe(0);
    expect(source()).toBe(kernel);
    expect(source()).toBe(kernel);
    expect(asked.times).toBe(1);
  });

  test("a load that fails answers null, and is not tried again", () => {
    const { asked, bind } = counted(() => {
      throw new Error("no bun:ffi here");
    });
    const source = windowsLibrary("win32", bind);
    expect(source()).toBeNull();
    expect(source()).toBeNull();
    expect(asked.times).toBe(1);
  });

  // A hook that reaches this module (through `jobs/windows.ts`) must not load bun:ffi by
  // being imported: the bundle holds no import of it, only the require inside the loader.
  test("a bundle that reaches the module never imports bun:ffi at its top", async () => {
    const dist = tempDir("ffi-bundle");
    await buildEntry(join(ENTRIES_DIR, "worktrees-clean.ts"), dist);
    const bundle = readFileSync(join(dist, "worktrees-clean.js"), "utf8");
    // Booleans: a failure would otherwise print the whole bundle.
    expect(bundle.includes('__require("bun:ffi")')).toBe(true);
    expect(/^import .*"bun:ffi"/m.test(bundle)).toBe(false);
  });
});

/** Runs a short Bun program with its output on a pipe, as Claude Code runs a hook. */
function bunProgram(code: string, ...args: string[]): string {
  const run = Bun.spawnSync([process.execPath, "-e", code, ...args], { stderr: "pipe" });
  return `${run.stdout.toString()}${run.stderr.toString()}`;
}

describe.skipIf(process.platform !== "win32")("the real kernel32", () => {
  test("this process started when PowerShell says it did", () => {
    const shell = Bun.spawnSync([
      "powershell",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Process -Id ${process.pid}).StartTime.ToFileTimeUtc()`,
    ]);
    expect(startTicks(process.pid)).toBe(shell.stdout.toString().trim());
  });

  test("this process's parent is the one Node names", () => {
    expect(parentOf(process.pid)).toBe(process.ppid);
  });

  // The System process (pid 4) refuses a user's own rights; an elevated run may open it.
  test("a process this user may not open is named from the snapshot", () => {
    expect([null, "System"]).toContain(refusedProgram(4));
    expect(refusedProgram(process.pid)).toBeNull();
  });

  test("a process that has ended has no start time", async () => {
    const child = Bun.spawn(["cmd", "/c", "exit"]);
    await child.exited;
    expect(startTicks(child.pid)).toBeNull();
  });

  // The console written to is a hidden one of the test's own child, so nothing shows.
  test("writes to another process's console from a process with no console of its own", async () => {
    const target = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30000)"], {
      windowsHide: true,
    });
    try {
      const module = JSON.stringify(join(import.meta.dir, "windows-process.ts"));
      const code = `const { writeToConsoleOf } = await import(${module}); process.stdout.write(String(writeToConsoleOf(Number(process.argv[1]), "\\x1b]0;x\\x07")));`;
      expect(bunProgram(code, String(target.pid))).toBe("true");
    } finally {
      target.kill();
      await target.exited;
    }
  });
});
