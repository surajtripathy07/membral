import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

/** Whether someone is at this machine's own screen: what decides opening the page and copying the card. */
export interface ScreenContext {
  stdoutIsTTY: boolean;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
}

/** One way to put a PNG on the clipboard: a program, its arguments, and what it reads on stdin or from the env. */
export interface ClipboardCommand {
  cmd: string;
  args: string[];
  /** The file's bytes go to the program's stdin. */
  stdin?: boolean;
  /** Extra environment for the program; the path travels here on Windows so it is never parsed as script. */
  env?: Record<string, string>;
}

/**
 * Whether to try the clipboard at all. --no-copy says no. Otherwise only when a person is at this machine's own
 * screen: not with --json, not when stdout is piped or redirected, not in CI, never over SSH (the clipboard would be
 * the remote machine's, or a forwarded one the person did not ask to fill), and on Linux only with a display.
 */
export function shouldCopyImage(opts: { copy?: boolean; json?: boolean }, ctx: ScreenContext): boolean {
  if (opts.copy === false || opts.json || !ctx.stdoutIsTTY) return false;
  const env = ctx.env;
  if (env.CI || env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return false;
  if (ctx.platform === "darwin" || ctx.platform === "win32") return true;
  return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

/**
 * The commands that put the PNG at `file` on the clipboard on `platform`, to try in order. The path is always its
 * own argument, stdin or environment value and never part of a script or shell line: on a Mac it is AppleScript's
 * `argv`, on Windows an environment variable that PowerShell reads.
 */
export function clipboardImageCommands(
  file: string,
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
): ClipboardCommand[] {
  if (platform === "darwin") {
    return [
      {
        cmd: "osascript",
        args: [
          "-e",
          "on run argv",
          "-e",
          "set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)",
          "-e",
          "end run",
          file,
        ],
      },
    ];
  }
  if (platform === "win32") {
    return [
      {
        cmd: "powershell.exe",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-STA",
          "-Command",
          "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i = [System.Drawing.Image]::FromFile($env:MEMBRAL_CLIPBOARD_FILE); [System.Windows.Forms.Clipboard]::SetImage($i); $i.Dispose()",
        ],
        env: { MEMBRAL_CLIPBOARD_FILE: file },
      },
    ];
  }
  const wayland = { cmd: "wl-copy", args: ["--type", "image/png"], stdin: true };
  const x11 = { cmd: "xclip", args: ["-selection", "clipboard", "-t", "image/png", "-i", file] };
  if (env.WAYLAND_DISPLAY) return env.DISPLAY ? [wayland, x11] : [wayland];
  return env.DISPLAY ? [x11] : [];
}

/** Runs one command; resolves true only when it starts and exits 0 within the time limit. Never throws. */
export type ClipboardRunner = (c: ClipboardCommand, input: Buffer | undefined) => Promise<boolean>;

/** How long one clipboard program gets; a cold PowerShell start can take a few seconds. */
export const TIME_LIMIT_MS = 8000;

/**
 * Spawns with no shell and no output, feeding stdin when asked. Waits for "exit", not "close": xclip and wl-copy
 * leave a child behind to serve the clipboard, and that child holds no pipe of ours because stdout and stderr are
 * ignored, so "exit" comes as soon as the copy is handed over.
 */
export const spawnClipboard: ClipboardRunner = (c, input) => spawnWithin(c, input, TIME_LIMIT_MS);

/**
 * `spawnClipboard` with its time limit given. Past the limit the program is killed (SIGKILL), its stdin closed and
 * it is let go, so one that hangs can't keep membral from exiting.
 */
export function spawnWithin(c: ClipboardCommand, input: Buffer | undefined, limitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    let timer: NodeJS.Timeout | undefined;
    try {
      const child = spawn(c.cmd, c.args, {
        shell: false,
        stdio: [input ? "pipe" : "ignore", "ignore", "ignore"],
        env: c.env ? { ...process.env, ...c.env } : process.env,
        windowsHide: true,
      });
      timer = setTimeout(() => {
        child.stdin?.destroy();
        child.kill("SIGKILL");
        child.unref();
        finish(false);
      }, limitMs);
      timer.unref();
      child.on("error", () => finish(false));
      child.on("exit", (code) => finish(code === 0));
      if (input && child.stdin) {
        child.stdin.on("error", () => {});
        child.stdin.end(input);
      }
    } catch {
      finish(false);
    }
  });
}

/**
 * Puts the PNG at `file` on the clipboard, trying each command for the platform until one works. True when one did;
 * false, quietly, when none is installed or all fail, because the image is on disk and the page either way.
 */
export async function copyImageToClipboard(
  file: string,
  ctx: Pick<ScreenContext, "platform" | "env">,
  run: ClipboardRunner = spawnClipboard,
): Promise<boolean> {
  const commands = clipboardImageCommands(file, ctx.platform, ctx.env);
  let bytes: Buffer | undefined;
  for (const c of commands) {
    if (c.stdin && !bytes) {
      try {
        bytes = readFileSync(file);
      } catch {
        return false;
      }
    }
    if (await run(c, c.stdin ? bytes : undefined)) return true;
  }
  return false;
}
