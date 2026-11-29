// `membral up` with no server build on this machine: download the prebuilt server for this platform from the
// project's own GitHub release (tag v<cli version>), check it against the release's SHA256SUMS, and unpack it under
// ~/.membral/server/<version>. One command then takes a new machine from nothing to a running server.
//
// Why a GitHub release and not npm: the server is 270 MB unpacked with platform-native binaries, the `@membral` npm
// scope is not claimed, and a name anyone can register must never be fetched and run. Only the repository's
// maintainers can publish a release on it, and a release starts as a draft that a person publishes.
//
// The tarballs are the ones `scripts/local/build-server.mjs --pack` writes (an npm pack, so its files sit under
// `package/`), built per platform by .github/workflows/server-release.yml.
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { defaultExec, type ExecFn, SERVER_RELATIVE } from "./server-launch.js";

/** The repository whose releases carry the server tarballs. */
export const RELEASE_REPO = "surajtripathy07/membral";
/** Platforms a release carries a server for (os-arch); anything else builds from a checkout. */
export const RELEASE_PLATFORMS = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"] as const;
/** Rough download size, said before asking. */
export const SERVER_DOWNLOAD_HINT = "70 to 90 MB";

/** Where downloaded servers live: one folder per version. */
export function downloadedServerRoot(home: string = homedir()): string {
  return join(home, ".membral", "server");
}

/** The server dir a download of `version` unpacks to (the npm-pack `package/` folder). */
export function downloadedServerDir(version: string, home: string = homedir()): string {
  return join(downloadedServerRoot(home), version, "package");
}

/** The tarball name build-server.mjs --pack writes for this platform. */
export function serverAssetName(version: string, platform: string, arch: string): string {
  return `membral-server-${version}-${platform}-${arch}.tgz`;
}

export function releaseAssetUrl(version: string, file: string): string {
  return `https://github.com/${RELEASE_REPO}/releases/download/v${version}/${file}`;
}

/** The sha256 for `file` in a SHA256SUMS text (`<hex>  <name>` lines, as sha256sum writes); undefined when absent. */
export function checksumFor(sums: string, file: string): string | undefined {
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line.trim());
    if (m && m[2] === file) return m[1].toLowerCase();
  }
  return undefined;
}

/** Why this platform has no prebuilt server, or null when it has one. */
export function unsupportedPlatform(platform: string, arch: string, libc?: string): string | null {
  if (libc === "musl") return "There is no prebuilt server for musl Linux (Alpine).";
  if (!(RELEASE_PLATFORMS as readonly string[]).includes(`${platform}-${arch}`)) {
    return `There is no prebuilt server for ${platform}-${arch}.`;
  }
  return null;
}

export interface DownloadServerArgs {
  version: string;
  platform?: string;
  arch?: string;
  libc?: string;
  home?: string;
  fetchImpl?: typeof fetch;
  /** Runs `tar`; injected in tests. */
  exec?: ExecFn;
  log?: (line: string) => void;
}

/**
 * Downloads, checks and unpacks the server for `version`. Returns the server dir, or an error that says what failed.
 * Nothing is left behind on failure; a finished download is reused by findServerDir on the next `up`.
 */
export async function downloadServer(a: DownloadServerArgs): Promise<{ dir: string } | { error: string }> {
  const platform = a.platform ?? process.platform;
  const arch = a.arch ?? process.arch;
  const fetchImpl = a.fetchImpl ?? fetch;
  const log = a.log ?? ((l: string) => console.log(l));
  const unsupported = unsupportedPlatform(platform, arch, a.libc);
  if (unsupported) return { error: unsupported };

  const root = downloadedServerRoot(a.home);
  const finalDir = join(root, a.version);
  const serverDir = downloadedServerDir(a.version, a.home);
  if (existsSync(join(serverDir, SERVER_RELATIVE))) return { dir: serverDir };

  const asset = serverAssetName(a.version, platform, arch);
  const sumsRes = await fetchImpl(releaseAssetUrl(a.version, "SHA256SUMS")).catch((e: unknown) => e as Error);
  if (sumsRes instanceof Error) return { error: `Could not reach GitHub to download the server: ${sumsRes.message}` };
  if (!sumsRes.ok) {
    return {
      error:
        sumsRes.status === 404
          ? `Release v${a.version} has no prebuilt server yet.`
          : `Downloading the server's checksums failed (HTTP ${sumsRes.status}).`,
    };
  }
  const expected = checksumFor(await sumsRes.text(), asset);
  if (!expected) return { error: `Release v${a.version} has no server for ${platform}-${arch}.` };

  mkdirSync(root, { recursive: true, mode: 0o700 });
  const partial = join(root, `${a.version}.partial`);
  const tarball = join(root, `${asset}.partial`);
  rmSync(partial, { recursive: true, force: true });
  rmSync(tarball, { force: true });
  try {
    log(`Downloading ${asset} (${SERVER_DOWNLOAD_HINT}) from the v${a.version} release…`);
    const res = await fetchImpl(releaseAssetUrl(a.version, asset));
    if (!res.ok || !res.body) return { error: `Downloading the server failed (HTTP ${res.status}).` };
    const hash = createHash("sha256");
    const body = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
    body.on("data", (chunk: Buffer) => hash.update(chunk));
    await pipeline(body, createWriteStream(tarball, { mode: 0o600 }));
    const got = hash.digest("hex");
    if (got !== expected) {
      return {
        error: `The downloaded server does not match the release checksum (got ${got}); nothing was installed.`,
      };
    }
    mkdirSync(partial, { recursive: true });
    const tar = (a.exec ?? defaultExec)("tar", ["-xzf", tarball, "-C", partial], { env: process.env, cwd: root });
    if (tar.status !== 0) return { error: `Unpacking the server failed: ${tar.output || `tar exited ${tar.status}`}` };
    if (!existsSync(join(partial, "package", SERVER_RELATIVE))) {
      return { error: `The downloaded server has no ${SERVER_RELATIVE}; nothing was installed.` };
    }
    rmSync(finalDir, { recursive: true, force: true });
    renameSync(partial, finalDir);
    log(`Server unpacked to ${serverDir}`);
    return { dir: serverDir };
  } catch (err) {
    return { error: `Downloading the server failed: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    rmSync(tarball, { force: true });
    rmSync(partial, { recursive: true, force: true });
  }
}
