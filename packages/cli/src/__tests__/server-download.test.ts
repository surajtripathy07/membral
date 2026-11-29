// `membral up`'s prebuilt-server download: checksum first, then the tarball, unpacked only when its sha256 matches.
// A real tarball is built in a temp dir; fetch is injected, so nothing touches the network or ~/.membral.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checksumFor,
  downloadedServerDir,
  downloadedServerRoot,
  downloadServer,
  RELEASE_REPO,
  releaseAssetUrl,
  serverAssetName,
  unsupportedPlatform,
} from "../server-download.js";
import { SERVER_RELATIVE } from "../server-launch.js";

let home: string;
let tarball: Buffer;
const VERSION = "9.9.9";
const ASSET = serverAssetName(VERSION, "linux", "x64");

function packTarball(withServer = true): Buffer {
  const src = mkdtempSync(join(tmpdir(), "membral-pack-src-"));
  mkdirSync(join(src, "package", "apps", "cloud"), { recursive: true });
  if (withServer) writeFileSync(join(src, "package", SERVER_RELATIVE), "// server");
  else writeFileSync(join(src, "package", "README"), "x");
  const out = join(src, "out.tgz");
  const r = spawnSync("tar", ["-czf", out, "-C", src, "package"]);
  if (r.status !== 0) throw new Error("tar failed");
  const buf = readFileSync(out);
  rmSync(src, { recursive: true, force: true });
  return buf;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function fetchOf(files: Record<string, Buffer | string | number>) {
  const urls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    const u = String(url);
    urls.push(u);
    for (const [name, body] of Object.entries(files)) {
      if (u === releaseAssetUrl(VERSION, name)) {
        if (typeof body === "number") return new Response("no", { status: body });
        return new Response(body, { status: 200 });
      }
    }
    return new Response("missing", { status: 404 });
  }) as typeof fetch;
  return { impl, urls };
}

const run = (files: Record<string, Buffer | string | number>, over: Record<string, unknown> = {}) => {
  const f = fetchOf(files);
  return downloadServer({
    version: VERSION,
    platform: "linux",
    arch: "x64",
    home,
    fetchImpl: f.impl,
    log: () => {},
    ...over,
  }).then((r) => ({ r, urls: f.urls }));
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "membral-dl-home-"));
  tarball = packTarball();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("server download helpers", () => {
  it("names the asset, the release URL and the folders the way the release workflow writes them", () => {
    expect(ASSET).toBe("membral-server-9.9.9-linux-x64.tgz");
    expect(releaseAssetUrl(VERSION, ASSET)).toBe(
      `https://github.com/${RELEASE_REPO}/releases/download/v9.9.9/membral-server-9.9.9-linux-x64.tgz`,
    );
    expect(downloadedServerDir(VERSION, "/h")).toBe(join("/h", ".membral", "server", "9.9.9", "package"));
  });

  it("reads sha256sum output, binary-mode star included, and ignores other files", () => {
    const a = "a".repeat(64);
    const b = "B".repeat(64);
    const sums = `${a}  other.tgz\n${b} *${ASSET}\n`;
    expect(checksumFor(sums, ASSET)).toBe("b".repeat(64));
    expect(checksumFor(sums, "nope.tgz")).toBeUndefined();
    expect(checksumFor("not a sum line", ASSET)).toBeUndefined();
  });

  it("knows which platforms have a prebuilt server", () => {
    expect(unsupportedPlatform("darwin", "arm64")).toBeNull();
    expect(unsupportedPlatform("linux", "x64")).toBeNull();
    expect(unsupportedPlatform("win32", "x64")).toMatch(/win32-x64/);
    expect(unsupportedPlatform("linux", "x64", "musl")).toMatch(/musl/);
  });
});

describe("downloadServer", () => {
  it("checks the sum, unpacks to ~/.membral/server/<version>/package and leaves no partial files", async () => {
    const { r } = await run({ SHA256SUMS: `${sha(tarball)}  ${ASSET}\n`, [ASSET]: tarball });
    expect(r).toEqual({ dir: downloadedServerDir(VERSION, home) });
    expect(existsSync(join(downloadedServerDir(VERSION, home), SERVER_RELATIVE))).toBe(true);
    expect(readdirSync(downloadedServerRoot(home))).toEqual([VERSION]);
  });

  it("reuses a finished download without fetching", async () => {
    await run({ SHA256SUMS: `${sha(tarball)}  ${ASSET}\n`, [ASSET]: tarball });
    const { r, urls } = await run({});
    expect("dir" in r).toBe(true);
    expect(urls).toEqual([]);
  });

  it("refuses a tarball whose sha256 does not match, and installs nothing", async () => {
    const { r } = await run({ SHA256SUMS: `${"0".repeat(64)}  ${ASSET}\n`, [ASSET]: tarball });
    expect(r).toMatchObject({ error: expect.stringMatching(/does not match the release checksum/) });
    expect(readdirSync(downloadedServerRoot(home))).toEqual([]);
  });

  it("says when the release has no build yet, or none for this platform, before downloading anything big", async () => {
    let got = await run({ SHA256SUMS: 404 });
    expect(got.r).toMatchObject({ error: expect.stringMatching(/v9\.9\.9 has no prebuilt server yet/) });
    got = await run({ SHA256SUMS: `${sha(tarball)}  membral-server-9.9.9-darwin-arm64.tgz\n` });
    expect(got.r).toMatchObject({ error: expect.stringMatching(/no server for linux-x64/) });
    expect(got.urls).toEqual([releaseAssetUrl(VERSION, "SHA256SUMS")]);
  });

  it("refuses an unsupported platform without any request", async () => {
    const { r, urls } = await run({}, { platform: "win32" });
    expect(r).toMatchObject({ error: expect.stringMatching(/win32-x64/) });
    expect(urls).toEqual([]);
  });

  it("refuses a tarball without the server entry point", async () => {
    const bad = packTarball(false);
    const { r } = await run({ SHA256SUMS: `${sha(bad)}  ${ASSET}\n`, [ASSET]: bad });
    expect(r).toMatchObject({ error: expect.stringMatching(/has no apps/) });
    expect(readdirSync(downloadedServerRoot(home))).toEqual([]);
  });

  it("reports a network failure as an error, never a throw", async () => {
    const boom = (async () => {
      throw new Error("ENOTFOUND");
    }) as unknown as typeof fetch;
    const r = await downloadServer({ version: VERSION, platform: "linux", arch: "x64", home, fetchImpl: boom });
    expect(r).toMatchObject({ error: expect.stringMatching(/Could not reach GitHub.*ENOTFOUND/) });
  });
});
