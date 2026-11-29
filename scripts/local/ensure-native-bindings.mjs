#!/usr/bin/env node
// Fetches the platform-native packages (Tailwind's oxide, sharp, lightningcss, ...) that `npm ci` left out on this
// machine. package-lock.json was written on darwin-arm64 with the linux-x64 bindings pinned at the root, so on
// linux-arm64 and darwin-x64 some bindings have no lock entry and `next build` fails with "Cannot find native
// binding" (npm's optional-dependency bug, npm/cli#4828). The server-release workflow runs this after `npm ci`.
//
// For every installed package whose optionalDependencies name a binding for this platform, the binding is looked up
// the way Node resolves it (the package's own node_modules, then each parent node_modules). When it is not on disk,
// `npm pack` downloads that exact version from the registry and it is unpacked into the package's own node_modules.
// It never touches package-lock.json and does nothing on a platform whose bindings are all present.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = process.cwd();
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const dryRun = process.argv.includes("--dry-run");

// Name suffixes a binding for this platform ends with, e.g. @tailwindcss/oxide-linux-arm64-gnu, @img/sharp-linux-arm64.
const platform = `${process.platform}-${process.arch}`;
const suffixes = {
  "linux-x64": ["linux-x64-gnu", "linux-x64"],
  "linux-arm64": ["linux-arm64-gnu", "linux-arm64"],
  "darwin-x64": ["darwin-x64"],
  "darwin-arm64": ["darwin-arm64"],
}[platform];
if (!suffixes) {
  console.log(`ensure-native-bindings: nothing to do on ${platform}`);
  process.exit(0);
}
const matches = (name) => suffixes.some((s) => new RegExp(`(^|[-/])${s}$`).test(name));

// Node's lookup from inside <pkgDir>: <pkgDir>/node_modules/<dep>, then every parent node_modules up to the root.
function resolvable(pkgDir, dep) {
  let dir = pkgDir;
  for (;;) {
    if (existsSync(join(root, dir, "node_modules", dep, "package.json"))) return true;
    if (dir === "" || dir === ".") return false;
    const idx = dir.lastIndexOf("node_modules");
    if (idx < 0) return existsSync(join(root, "node_modules", dep, "package.json"));
    dir = dir.slice(0, idx).replace(/\/$/, "");
  }
}

const work = mkdtempSync(join(tmpdir(), "native-bindings-"));
let fetched = 0;
try {
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!entry.optionalDependencies) continue;
    if (path !== "" && !existsSync(join(root, path, "package.json"))) continue; // not installed on this platform
    for (const [dep, spec] of Object.entries(entry.optionalDependencies)) {
      if (!matches(dep) || resolvable(path, dep)) continue;
      const dest = join(root, path, "node_modules", dep);
      console.log(`ensure-native-bindings: ${dep}@${spec} -> ${join(path || ".", "node_modules", dep)}`);
      fetched++;
      if (dryRun) continue;
      const pack = spawnSync("npm", ["pack", `${dep}@${spec}`, "--json", "--pack-destination", work], {
        encoding: "utf8",
      });
      if (pack.status !== 0) throw new Error(`npm pack ${dep}@${spec} failed:\n${pack.stderr}`);
      const [{ filename }] = JSON.parse(pack.stdout);
      mkdirSync(dirname(dest), { recursive: true });
      mkdirSync(dest, { recursive: true });
      const tar = spawnSync("tar", ["-xzf", join(work, filename), "-C", dest, "--strip-components=1"], {
        stdio: "inherit",
      });
      if (tar.status !== 0) throw new Error(`unpacking ${filename} failed`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`ensure-native-bindings: ${fetched} binding(s) ${dryRun ? "missing" : "fetched"} on ${platform}`);
