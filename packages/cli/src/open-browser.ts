import { spawn } from "node:child_process";

/**
 * The command that opens `target` (a file path or URL) in the default browser on `platform`. The
 * target is always one plain argument and nothing runs through a shell: on Windows that rules out
 * `cmd /c start`, which would parse cmd metacharacters in a path built from HOME or --out, so
 * explorer.exe opens it instead.
 */
export function browserOpener(target: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === "darwin") return ["open", [target]];
  if (platform === "win32") return ["explorer.exe", [target]];
  return ["xdg-open", [target]];
}

/**
 * Opens a file or URL in the default browser, detached and with no shell. Best-effort: a missing
 * opener or a failed launch is swallowed, because the caller always prints the path or URL too.
 */
export function openInBrowser(target: string, run: typeof spawn = spawn): void {
  const [cmd, args] = browserOpener(target);
  try {
    const child = run(cmd, args, { detached: true, stdio: "ignore", shell: false });
    child.on("error", () => {});
    child.unref();
  } catch {}
}
