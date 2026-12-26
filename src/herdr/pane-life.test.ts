import { expect, test } from "bun:test";
import { COMMAND } from "../build-info/names";
import { TerminalSchema } from "./hc";
import {
  holdsClaudeSession,
  holdsSession,
  isLiveClaude,
  leftShell,
  maybeRecovering,
  notRunningCounts,
  paneIs,
  paneLife,
  paneLives,
  paneNotRunning,
  paneStateWord,
  resumeFix,
} from "./pane-life";

function terminal(over: Record<string, unknown>) {
  return TerminalSchema.parse({ address: "t2", state: "live", labels: {}, ...over });
}

const LOGIN = ["/usr/bin/zsh", "-l"];

test("paneLife reads one state from what hc says of a terminal", () => {
  const claude = { status: { app: "claude-code", state: "idle" } };
  const shell = { pid: 77, argv: LOGIN, foreground: { name: "zsh", argv: LOGIN } };
  expect(paneLife(null)).toBe("gone");
  expect(paneLife(terminal({ state: "finished", keep: true }))).toBe("gone");
  expect(paneLife(terminal({ ...claude, pid: 5 }))).toBe("claude");
  expect(paneLife(terminal({ ...claude, keep: true, pid: 5 }))).toBe("claude");
  // Kept and live with no process: Herdr is relaunching it.
  expect(paneLife(terminal({ keep: true, pid: null }))).toBe("coming-back");
  expect(paneLife(terminal({ keep: true }))).toBe("coming-back");
  // Kept, with a shell at its prompt: Herdr brought the pane back without Claude.
  expect(paneLife(terminal({ keep: true, ...shell }))).toBe("shell");
  // Not kept, not Claude: a launch on its way to Claude, or a program of the person's. Never a shell to resume.
  expect(paneLife(terminal({ ...shell }))).toBe("claude");
  expect(paneLife(terminal({ keep: false, ...shell }))).toBe("claude");
  // hc's `keep` is read tolerantly: an unexpected value is no `keep`, and never an invalid terminal.
  expect(paneLife(terminal({ keep: "yes", ...shell }))).toBe("claude");
});

test("a kept pane whose shell is still launching Claude is not a shell", () => {
  const launching = (foreground: Record<string, unknown> | null, argv: string[] = LOGIN) =>
    paneLife(terminal({ keep: true, pid: 77, argv, foreground }));
  // A fresh --keep start, and `herdr resume`: the login shell runs the command, then execs env, then Claude.
  const start = ["sh", "-c", 'case "$SHELL" in …', "kit", "env", "KIT_HERDR_CHILD={}", "claude"];
  expect(launching({ name: "sh", argv: start }, start)).toBe("claude");
  expect(
    launching({ name: "zsh", argv: ["/usr/bin/zsh", "-lic", 'exec "$0" "$@"', "env", "claude"] }),
  ).toBe("claude");
  expect(
    launching({ name: "env", argv: ["env", "KIT_HERDR_CHILD={}", "claude", "--resume"] }),
  ).toBe("claude");
  // Every shell the kit's own shell reader knows runs a launch, mksh too.
  expect(launching({ name: "mksh", argv: ["/bin/mksh", "-c", 'exec "$0" "$@"', "claude"] })).toBe(
    "claude",
  );
  // hc's own recovery of a session with a saved resume command: `<shell> -lic '… __resume …'`.
  expect(
    launching({
      name: "zsh",
      argv: ["/usr/bin/zsh", "-lic", 'exec "$1" __resume "$2" --first', "zsh", "/hc", "/s/r.json"],
    }),
  ).toBe("claude");
  expect(
    launching({ name: "herdr-core", argv: ["/opt/herdr-core", "__resume", "/s/r.json"] }),
  ).toBe("claude");
  // Before hc has read the foreground, the terminal's own command line is what there is.
  expect(launching(null, start)).toBe("claude");
});

test("a shell Herdr left behind, or a program of the person's, is a shell", () => {
  const at = (argv: string[], foreground: Record<string, unknown> | null = null) =>
    paneLife(terminal({ keep: true, pid: 77, argv: LOGIN, foreground: foreground ?? { argv } }));
  expect(at(LOGIN)).toBe("shell");
  // hc's fallback shell after a resume command that ended: `exec zsh -li`.
  expect(at(["/usr/bin/zsh", "-li"])).toBe("shell");
  expect(at(["bash"])).toBe("shell");
  expect(at(["vim", "notes.md"])).toBe("shell");
  // A program that runs a command string is no shell of ours.
  expect(at(["python3", "-c", "print(1)"])).toBe("shell");
});

test("only a shell that is the root process in front is one Herdr left behind", () => {
  const at = (argv: string[], pid: number, keep = true) =>
    terminal({ keep, pid: 7, argv: LOGIN, foreground: { pid, argv } });
  // hc's fallback shell is the terminal's own process.
  expect(leftShell(at(["/usr/bin/zsh", "-li"], 7))).toBe(true);
  // A program the login shell's rc file runs, or a person's program, has another pid: paneLife
  // still says shell for it, the wait does not.
  expect(paneLife(at(["fastfetch"], 12))).toBe("shell");
  expect(leftShell(at(["fastfetch"], 12))).toBe(false);
  // A foreground that names no pid cannot be the root.
  expect(leftShell(terminal({ keep: true, pid: 7, foreground: { argv: ["zsh", "-li"] } }))).toBe(
    false,
  );
  // Whatever is not a shell by paneLife is none by this rule either.
  expect(leftShell(at(["claude"], 7))).toBe(false);
  expect(leftShell(at(["/usr/bin/zsh", "-li"], 7, false))).toBe(false);
  expect(leftShell(null)).toBe(false);
});

test("a kept pane with a process and no foreground read yet is coming back, unless its command is a launch", () => {
  // hc clears the foreground at a loss and sets the terminal's command to its plain shell on
  // every recovery: at its `restarted` event this is all there is, and it may be resuming Claude.
  expect(
    paneLife(
      terminal({ keep: true, pid: 7, argv: ["/usr/bin/zsh"], foreground: null, status: null }),
    ),
  ).toBe("coming-back");
  expect(paneLife(terminal({ keep: true, pid: 77, argv: LOGIN }))).toBe("coming-back");
  expect(paneLife(terminal({ keep: true, pid: 77 }))).toBe("coming-back");
  // The same pane once hc has read a plain shell as its foreground: Herdr left it a shell.
  expect(
    paneLife(
      terminal({
        keep: true,
        pid: 7,
        argv: ["/usr/bin/zsh"],
        foreground: { argv: ["/usr/bin/zsh"] },
      }),
    ),
  ).toBe("shell");
  // A pane Herdr does not keep never reads coming-back from this.
  expect(paneLife(terminal({ keep: false, pid: 7, argv: ["/usr/bin/zsh"] }))).toBe("claude");
});

test("only Claude, or a pane Herdr is bringing back, holds a session", () => {
  expect(holdsSession("claude")).toBe(true);
  expect(holdsSession("coming-back")).toBe(true);
  expect(holdsSession("shell")).toBe(false);
  expect(holdsSession("gone")).toBe(false);
});

test("the lives are counted and worded in one place", () => {
  const rows = [
    terminal({ address: "a", status: { app: "claude-code", state: "idle" } }),
    terminal({ address: "b", keep: true }),
    terminal({ address: "c", keep: true, pid: 3, argv: LOGIN, foreground: { argv: LOGIN } }),
    terminal({ address: "d", keep: true, pid: 4, argv: LOGIN, foreground: { argv: LOGIN } }),
  ];
  const found = paneLives(rows);
  expect(found.claude.map((t) => t.address)).toEqual(["a"]);
  expect(found["coming-back"].map((t) => t.address)).toEqual(["b"]);
  expect(found.shell.map((t) => t.address)).toEqual(["c", "d"]);
  expect(notRunningCounts(found)).toEqual(["1 coming back", "2 without Claude"]);
  expect(notRunningCounts(paneLives(rows.slice(0, 1)))).toEqual([]);
  expect(paneStateWord("coming-back")).toBe("coming back");
  expect(paneStateWord("shell")).toBe("shell");
  expect(paneStateWord("claude")).toBeNull();
  expect(paneIs("shell")).toBe("is a shell: Claude is not running in it");
  expect(paneIs("live")).toBeNull();
});

test("a pane that is coming back or a shell says so, with a fix that never closes it", () => {
  expect(paneNotRunning("claude", "t2")).toBeNull();
  expect(paneNotRunning("gone", "t2")).toBeNull();
  const back = paneNotRunning("coming-back", "t2");
  expect(back?.why).toBe("t2 is coming back after a restart.");
  expect(back?.fix).toContain("Herdr is bringing it back; wait");
  const shell = paneNotRunning("shell", "t2");
  expect(shell?.why).toBe("t2 is a shell: Claude is not running in it.");
  expect(shell?.fix).toBe(`bring its conversation back: ${COMMAND} herdr resume t2`);
  for (const words of [back, shell]) expect(JSON.stringify(words)).not.toContain("herdr stop");
});

test("a shell on another machine is looked at there: herdr resume refuses its address", () => {
  expect(resumeFix("m/t2")).toBe(
    "Herdr on that machine brings its own terminals back; look at it with: hc attach m/t2",
  );
  expect(paneNotRunning("shell", "m/t2")?.fix).toBe(resumeFix("m/t2"));
});

test("a lead shell holds no session, even in a pane Herdr does not keep", () => {
  const claude = { status: { app: "claude-code", state: "idle" } };
  expect(holdsClaudeSession(terminal(claude))).toBe(true);
  expect(holdsClaudeSession(terminal({ keep: true, pid: null }))).toBe(true);
  expect(holdsClaudeSession(terminal({ agent: "zsh" }))).toBe(false);
  expect(
    holdsClaudeSession(terminal({ keep: true, pid: 77, argv: LOGIN, foreground: { argv: LOGIN } })),
  ).toBe(false);
  // Before hc has read the foreground of a recovered pane it may be resuming Claude.
  expect(holdsClaudeSession(terminal({ keep: true, pid: 77, argv: LOGIN }))).toBe(true);
  expect(holdsClaudeSession(terminal({ ...claude, state: "finished" }))).toBe(false);
  expect(holdsClaudeSession(null)).toBe(false);
});

test("a kept pane in Herdr's own recovery step holds its session, so no lead takes its children meanwhile", () => {
  const recovery = [
    "/usr/bin/zsh",
    "-lic",
    'exec "$1" __resume "$2" --first',
    "zsh",
    "/hc",
    "/s/r.json",
  ];
  expect(
    holdsClaudeSession(
      terminal({ keep: true, pid: 77, argv: LOGIN, foreground: { name: "zsh", argv: recovery } }),
    ),
  ).toBe(true);
  // The same command line in a pane Herdr does not keep is no known way back to Claude.
  expect(
    holdsClaudeSession(
      terminal({ pid: 77, argv: LOGIN, foreground: { name: "zsh", argv: recovery } }),
    ),
  ).toBe(false);
});

test("claude.exe is Claude, by the name hc gives it or by its Windows path", () => {
  const running = (foreground: Record<string, unknown>) =>
    paneLife(terminal({ keep: true, pid: 77, foreground }));
  expect(running({ name: "claude.exe", argv: ["claude.exe"] })).toBe("claude");
  expect(running({ argv: ["C:\\Users\\a b\\.local\\bin\\claude.exe", "--resume", "x"] })).toBe(
    "claude",
  );
  // A Windows start runs claude as the terminal's own program, before hc has read the foreground.
  expect(
    paneLife(terminal({ keep: true, pid: 77, argv: ["C:\\bin\\claude.exe"], foreground: null })),
  ).toBe("claude");
});

test("on Windows hc's resume helper in front is a launch step, and PowerShell at its prompt is a shell", () => {
  const prompt = ["powershell.exe", "-NoExit", "-Command", "function global:prompt { }"];
  const at = (foreground: Record<string, unknown>) =>
    terminal({ keep: true, pid: 6052, argv: prompt, foreground });
  const resumed = at({
    name: "hc.exe",
    argv: ["C:\\hc.exe", "__resume", "C:\\state\\resume-3.json", "--first"],
    pid: 9112,
  });
  expect(paneLife(resumed)).toBe("claude");
  expect(holdsClaudeSession(resumed)).toBe(true);
  expect(paneLife(at({ name: "powershell.exe", argv: prompt, pid: 6052 }))).toBe("shell");
});

test("Claude's status left on a PowerShell prompt, after Claude was killed, is no running Claude", () => {
  const prompt = ["powershell.exe", "-NoExit", "-Command", "function global:prompt { }"];
  const left = { app: "claude-code", state: "idle" };
  for (const argv of [prompt, ["C:\\Program Files\\PowerShell\\7\\pwsh.exe"]]) {
    const at = terminal({
      keep: true,
      pid: 6052,
      argv,
      status: left,
      foreground: { argv, pid: 6052 },
    });
    expect(isLiveClaude(at)).toBe(false);
    expect(paneLife(at)).toBe("shell");
    expect(leftShell(at)).toBe(true);
    expect(holdsClaudeSession(at)).toBe(false);
  }
  // A pane Herdr does not keep takes no text either.
  const lead = terminal({ pid: 7, status: left, foreground: { name: "pwsh.exe", pid: 7 } });
  expect(isLiveClaude(lead)).toBe(false);
});

test("Claude's status counts while another process than the PowerShell at the root is in front", () => {
  const left = { app: "claude-code", state: "working" };
  const running = (foreground: Record<string, unknown>) =>
    isLiveClaude(terminal({ keep: true, pid: 6052, status: left, foreground }));
  // Claude started from the prompt: its tool runs in front, under another pid.
  expect(running({ argv: ["powershell.exe", "-Command", "ls"], pid: 9112 })).toBe(true);
  // A program that is no PowerShell, as the terminal's own process.
  expect(running({ argv: ["node", "cli.js"], pid: 6052 })).toBe(true);
  // No foreground read: the status is all there is.
  expect(isLiveClaude(terminal({ pid: 6052, status: left }))).toBe(true);
});

test("hc's Windows recovery line is a launch without -NoExit, and with it a shell worth a second look", () => {
  const line = "function global:prompt { }; & 'C:\\hc.exe' __resume 'C:\\state\\resume-3.json'";
  const at = (argv: string[]) =>
    terminal({
      keep: true,
      pid: 9112,
      argv: ["powershell.exe"],
      foreground: { name: "powershell.exe", argv, pid: 9112 },
    });
  // The first form ends with its program: it is never a prompt that was left behind.
  const first = at(["powershell.exe", "-Command", `${line} --first; exit $LASTEXITCODE`]);
  expect(paneLife(first)).toBe("claude");
  expect(leftShell(first)).toBe(false);
  expect(maybeRecovering(first)).toBe(false);
  const later = at(["powershell.exe", "-NoExit", "-Command", line]);
  expect(paneLife(later)).toBe("shell");
  expect(maybeRecovering(later)).toBe(true);
  // A plain prompt is no recovery.
  expect(maybeRecovering(at(["powershell.exe", "-NoExit", "-Command", "function f { }"]))).toBe(
    false,
  );
  expect(maybeRecovering(null)).toBe(false);
});
