import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ClipboardCommand,
  clipboardImageCommands,
  copyImageToClipboard,
  shouldCopyImage,
  spawnClipboard,
  spawnWithin,
} from "../clipboard.js";

describe("shouldCopyImage", () => {
  const at = (over: Partial<Parameters<typeof shouldCopyImage>[1]> = {}) => ({
    stdoutIsTTY: true,
    env: {},
    platform: "darwin" as NodeJS.Platform,
    ...over,
  });

  it("copies at a terminal on a Mac, on Windows and on a Linux desktop", () => {
    expect(shouldCopyImage({}, at())).toBe(true);
    expect(shouldCopyImage({}, at({ platform: "win32" }))).toBe(true);
    expect(shouldCopyImage({}, at({ platform: "linux", env: { DISPLAY: ":0" } }))).toBe(true);
    expect(shouldCopyImage({}, at({ platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }))).toBe(true);
  });

  it("never with --no-copy, --json, when piped, in CI, over SSH (even with a display) or with no display", () => {
    expect(shouldCopyImage({ copy: false }, at())).toBe(false);
    expect(shouldCopyImage({ json: true }, at())).toBe(false);
    expect(shouldCopyImage({}, at({ stdoutIsTTY: false }))).toBe(false);
    expect(shouldCopyImage({}, at({ env: { CI: "true" } }))).toBe(false);
    expect(shouldCopyImage({}, at({ env: { SSH_TTY: "/dev/pts/1" } }))).toBe(false);
    expect(shouldCopyImage({}, at({ platform: "linux", env: { SSH_CLIENT: "x", DISPLAY: "localhost:10.0" } }))).toBe(
      false,
    );
    expect(shouldCopyImage({}, at({ platform: "linux" }))).toBe(false);
  });
});

describe("clipboardImageCommands", () => {
  const file = '/Users/a b/it\'s "here" $(rm -rf ~)/card.png';

  it("on a Mac hands the path to AppleScript as its own argument, outside the script", () => {
    const [c] = clipboardImageCommands(file, "darwin", {});
    expect(c.cmd).toBe("osascript");
    expect(c.args.at(-1)).toBe(file);
    expect(c.args.slice(0, -1).join(" ")).not.toContain(file);
    expect(c.args.slice(0, -1).join(" ")).toContain("«class PNGf»");
  });

  it("on Windows passes the path in the environment, never in the PowerShell command", () => {
    const [c] = clipboardImageCommands(file, "win32", {});
    expect(c.cmd).toBe("powershell.exe");
    expect(c.env).toEqual({ MEMBRAL_CLIPBOARD_FILE: file });
    expect(c.args.join(" ")).not.toContain(file);
    expect(c.args.join(" ")).toContain("$env:MEMBRAL_CLIPBOARD_FILE");
  });

  it("on Linux uses wl-copy on Wayland (bytes on stdin), xclip on X, both when both are set, none with no display", () => {
    expect(clipboardImageCommands(file, "linux", { WAYLAND_DISPLAY: "w" })).toEqual([
      { cmd: "wl-copy", args: ["--type", "image/png"], stdin: true },
    ]);
    expect(clipboardImageCommands(file, "linux", { DISPLAY: ":0" })).toEqual([
      { cmd: "xclip", args: ["-selection", "clipboard", "-t", "image/png", "-i", file] },
    ]);
    expect(clipboardImageCommands(file, "linux", { WAYLAND_DISPLAY: "w", DISPLAY: ":0" }).map((c) => c.cmd)).toEqual([
      "wl-copy",
      "xclip",
    ]);
    expect(clipboardImageCommands(file, "linux", {})).toEqual([]);
  });
});

describe("copyImageToClipboard", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "membral-clip-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("tries each command in turn until one works, feeding the PNG to the ones that read stdin", async () => {
    const file = join(dir, "card.png");
    writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const tried: { cmd: string; input?: string }[] = [];
    const run = async (c: ClipboardCommand, input: Buffer | undefined) => {
      tried.push({ cmd: c.cmd, input: input?.toString("hex") });
      return c.cmd === "xclip";
    };
    const env = { WAYLAND_DISPLAY: "w", DISPLAY: ":0" };
    expect(await copyImageToClipboard(file, { platform: "linux", env }, run)).toBe(true);
    expect(tried).toEqual([
      { cmd: "wl-copy", input: "89504e47" },
      { cmd: "xclip", input: undefined },
    ]);
  });

  it("is false, quietly, when nothing works, nothing fits or the file is gone", async () => {
    const file = join(dir, "card.png");
    writeFileSync(file, "x");
    expect(await copyImageToClipboard(file, { platform: "darwin", env: {} }, async () => false)).toBe(false);
    expect(await copyImageToClipboard(file, { platform: "linux", env: {} }, async () => true)).toBe(false);
    const gone = join(dir, "gone.png");
    expect(
      await copyImageToClipboard(gone, { platform: "linux", env: { WAYLAND_DISPLAY: "w" } }, async () => true),
    ).toBe(false);
  });
});

describe("spawnClipboard", () => {
  it("is true when the program exits 0, with stdin fed and closed", async () => {
    expect(
      await spawnClipboard({ cmd: process.execPath, args: ["-e", "process.stdin.resume()"] }, Buffer.from("x")),
    ).toBe(true);
  });

  it("is false when the program fails or is not installed, and never throws", async () => {
    expect(await spawnClipboard({ cmd: process.execPath, args: ["-e", "process.exit(3)"] }, undefined)).toBe(false);
    expect(await spawnClipboard({ cmd: "membral-no-such-clipboard-tool", args: [] }, undefined)).toBe(false);
  });

  it("is false past its time limit, and kills the program so it can't hold membral open", async () => {
    const started = Date.now();
    const hang = {
      cmd: process.execPath,
      args: ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"],
    };
    expect(await spawnWithin(hang, Buffer.from("x"), 300)).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it.skipIf(process.platform === "win32")(
    "is true as soon as a program that leaves a child behind exits, as xclip and wl-copy do",
    async () => {
      const started = Date.now();
      expect(await spawnClipboard({ cmd: "sh", args: ["-c", "sleep 30 & exit 0"] }, Buffer.from("x"))).toBe(true);
      expect(Date.now() - started).toBeLessThan(3000);
    },
  );
});
