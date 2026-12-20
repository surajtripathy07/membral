#!/usr/bin/env node
// Builds the public pages of this app as a static site for GitHub Pages (membral.me), into .pages-build/site.
//
// `output: "export"` refuses an app that has middleware, route handlers that read the request, or pages that read
// cookies, and Next has no config switch to leave route folders out of a build. So this copies the app into
// .pages-build/cloud with the server-only routes removed and builds the copy with MEMBRAL_STATIC_EXPORT=1
// (next.config.ts). The pages themselves are not copied by hand or edited: they are the same files.
//
// The copy sits two levels under the repo root, the same depth as apps/cloud, so its relative paths and the root
// node_modules resolve as they do for the real app. npm installs some of the app's packages (next among them) in
// apps/cloud/node_modules instead of the root, so the copy links to that folder too.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CLOUD_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(CLOUD_ROOT, "../..");
const BUILD_ROOT = join(REPO_ROOT, ".pages-build");
const APP_COPY = join(BUILD_ROOT, "cloud");
const SITE_OUT = join(BUILD_ROOT, "site");
const DOMAIN = "membral.me";

const COPIED = ["src", "public", "next.config.ts", "postcss.config.mjs", "tsconfig.json", "next-env.d.ts", "package.json"];

// Everything that needs a server: sign-in, the dashboard, the API, the auth callback and the request hooks.
const SERVER_ONLY = [
  "src/middleware.ts",
  "src/instrumentation.ts",
  "src/app/api",
  "src/app/auth",
  "src/app/(auth)",
  "src/app/(dashboard)",
  // The CLI tarball and the extension zip are both built against the hosted service, which no longer runs.
  "public/membral-cli.tgz",
  "public/downloads",
];

function removeTests(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "__golden__" || name === "__db__") rmSync(path, { recursive: true, force: true });
      else removeTests(path);
    } else if (/\.test\.tsx?$/.test(name)) {
      rmSync(path);
    }
  }
}

rmSync(BUILD_ROOT, { recursive: true, force: true });
mkdirSync(APP_COPY, { recursive: true });
for (const entry of COPIED) cpSync(join(CLOUD_ROOT, entry), join(APP_COPY, entry), { recursive: true });
for (const entry of SERVER_ONLY) rmSync(join(APP_COPY, entry), { recursive: true, force: true });
// Tests import the server routes removed above, and `next build` type-checks every file in the copy.
removeTests(join(APP_COPY, "src"));
const appModules = join(CLOUD_ROOT, "node_modules");
if (existsSync(appModules)) symlinkSync(appModules, join(APP_COPY, "node_modules"), "dir");

const env = { ...process.env, MEMBRAL_STATIC_EXPORT: "1", NODE_ENV: "production", NEXT_PUBLIC_APP_URL: `https://${DOMAIN}` };
// A developer shell or CI runner may carry these; any of them would switch on local-stack or hosted-only markup.
for (const name of ["MEMBRAL_LOCAL", "MEMBRAL_STANDALONE", "VERCEL", "VERCEL_ENV"]) delete env[name];

const nextBin = createRequire(join(APP_COPY, "package.json")).resolve("next/dist/bin/next");
execFileSync(process.execPath, [nextBin, "build"], { cwd: APP_COPY, env, stdio: "inherit" });

const exported = join(APP_COPY, "out");
if (!existsSync(join(exported, "index.html"))) throw new Error(`static export produced no index.html in ${exported}`);
cpSync(exported, SITE_OUT, { recursive: true });
writeFileSync(join(SITE_OUT, "CNAME"), `${DOMAIN}\n`);
// GitHub Pages runs Jekyll by default, which drops every path starting with an underscore: all of _next/.
writeFileSync(join(SITE_OUT, ".nojekyll"), "");
console.log(`static site written to ${SITE_OUT}`);
