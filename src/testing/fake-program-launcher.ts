/**
 * What a fake program's `.exe` is on Windows (`fake-program.ts` compiles it): it runs the `sh`
 * script of its own name, without `.exe`, through Git Bash's `sh`, with the same streams and
 * exit code. Killing it kills everything the script started: Windows has no process group, so
 * it puts itself in a job object that closes with it. A script that ends by itself leaves what
 * it started running, as on Linux.
 */
import { win32 } from "node:path";
import { windowsLibrary } from "../machine/windows-ffi";
import { shellQuote } from "../shell/quote";
import { FAKE_ARGS_VARIABLE } from "./fake-program";

/** Git Bash's `sh.exe`, written in by the build (`--define`). */
declare const FAKE_SH: string;

/** `JobObjectExtendedLimitInformation`, its size, and where `LimitFlags` sits in it. */
const EXTENDED_LIMITS = 9;
const LIMITS_BYTES = 144;
const FLAGS_AT = 16;
const KILL_ON_JOB_CLOSE = 0x2000;

const kernel32 = windowsLibrary(
  process.platform,
  ({ dlopen }) =>
    dlopen("kernel32.dll", {
      CreateJobObjectW: { args: ["ptr", "ptr"], returns: "i64" },
      SetInformationJobObject: { args: ["i64", "i32", "ptr", "u32"], returns: "i32" },
      GetCurrentProcess: { args: [], returns: "i64" },
      AssignProcessToJobObject: { args: ["i64", "i64"], returns: "i32" },
    }).symbols,
)();
if (kernel32 === null) throw new Error("fake program: kernel32 is not there");
const job = kernel32.CreateJobObjectW(null, null);

function limitJob(flags: number): void {
  const limits = new Uint8Array(LIMITS_BYTES);
  new DataView(limits.buffer).setUint32(FLAGS_AT, flags, true);
  if (!kernel32?.SetInformationJobObject(job, EXTENDED_LIMITS, limits, LIMITS_BYTES)) {
    throw new Error("fake program: cannot set the job's limits");
  }
}

limitJob(KILL_ON_JOB_CLOSE);
if (!kernel32.AssignProcessToJobObject(job, kernel32.GetCurrentProcess())) {
  throw new Error("fake program: cannot join the job");
}

const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
const child = Bun.spawn([FAKE_SH, process.execPath.replace(/\.exe$/i, "")], {
  env: {
    ...process.env,
    // Git's own tools last, so a script finds `cat` even on a PATH that holds only fakes.
    [pathKey]: [process.env[pathKey], win32.dirname(FAKE_SH)].filter(Boolean).join(win32.delimiter),
    // The script hands its arguments on as they are: Git Bash would rewrite `/x` to a path.
    MSYS_NO_PATHCONV: "1",
    [FAKE_ARGS_VARIABLE]: process.argv.slice(2).map(shellQuote).join(" "),
  },
  stdio: ["inherit", "inherit", "inherit"],
  windowsHide: true,
});
const code = await child.exited;
limitJob(0);
process.exit(code);
