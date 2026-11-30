#!/usr/bin/env node
// scripts/pr-screenshots.mjs — desktop and phone screenshots of the pages a PR changes.
//
//   node scripts/pr-screenshots.mjs routes <base-sha> <head-sha>
//     Prints {"routes": [...], "skipped": [...]} for the apps/cloud pages the diff renders on. It follows
//     imports from each changed file under apps/cloud/src up to the page files that use it; a changed layout
//     counts for every page under its folder. Changes that render somewhere a page capture can't show (the
//     middleware, the share image, the error page) are listed in "skipped" instead.
//   node scripts/pr-screenshots.mjs capture <server-url> <out-dir> <route> [<route> ...]
//     Full-page JPEGs of each route: <slug>-desktop.jpg (1440 wide) and <slug>-phone.jpg (390 wide, 2x).
//     <out-dir>/result.json lists what was captured, redirected (needs sign-in), missing (404) or failed. It is
//     rewritten after every route, so a run that dies part way still reports what it got.
//   node scripts/pr-screenshots.mjs report <before-dir> <after-dir> <publish-dir> <image-url-prefix> <routes-json>
//     Copies the images that differ between before and after into <publish-dir>/{before,after}/ and prints the
//     PR comment (markdown) that shows them. Pages that look the same or were not captured get a line each.
//
// Used by .github/workflows/pr-screenshots.yml, which captures the base and the head of a PR and posts both.
// Motion is reduced, so the landing's scroll-reveal states render visible in a single full-page capture.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = "apps/cloud/src";
const APP = `${SRC}/app`;
// Files every page renders with: a change here gets the landing and the sign-in page, not all of them.
const SHARED_APP_FILES = new Set([`${APP}/globals.css`, `${APP}/layout.tsx`, `${APP}/not-found.tsx`]);
const SHARED_ROUTES = ["/", "/login"];
// Files that change what a visitor sees, but not in a page capture. Reported so the reviewer checks them by hand.
const NOTED = [
  [new RegExp(`^${SRC}/middleware\\.ts$`), "middleware (redirects may differ)"],
  [/\/opengraph-image\.tsx$/, "share image"],
  [/\/global-error\.tsx$/, "error page"],
];
const IGNORED = /(^|\/)(__tests__|__golden__)\/|\.test\.[cm]?[jt]sx?$|\.md$/;
const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".css"];
const PAGE_FILE = /\/(page|loading|error|not-found|default)\.tsx$/;
const LAYOUT_FILE = /\/(layout|template)\.tsx$/;

/** URL path for a directory under the app router, or null when it is not a page (an api route). */
export function routeOfDir(segments) {
  const parts = [];
  for (const s of segments) {
    if (s.startsWith("(") && s.endsWith(")")) continue; // route group
    if (s === "api") return null;
    parts.push(s);
  }
  return `/${parts.join("/")}`;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (EXTS.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

function resolveImport(from, spec, srcDir) {
  let base;
  if (spec.startsWith("@/")) base = join(srcDir, spec.slice(2));
  else if (spec.startsWith(".")) base = join(dirname(from), spec);
  else return null;
  for (const cand of [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => join(base, `index${e}`))]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

const rel = (repo, p) => relative(repo, p).split(sep).join("/");

// Block comments, and line comments that don't follow a colon or a quote (so "https://..." survives).
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const IMPORT_SPEC = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"']+)["']/g;

/** Imported file (repo-relative) -> the files under apps/cloud/src that import it, and the list of files. */
function importersGraph(repo) {
  const srcDir = join(repo, SRC);
  const graph = new Map();
  const files = [];
  if (!existsSync(srcDir)) return { graph, files };
  for (const file of walk(srcDir)) {
    files.push(rel(repo, file));
    const text = stripComments(readFileSync(file, "utf8"));
    for (const m of text.matchAll(IMPORT_SPEC)) {
      const target = resolveImport(file, m[1], srcDir);
      if (!target) continue;
      const key = rel(repo, target);
      if (!graph.has(key)) graph.set(key, new Set());
      graph.get(key).add(rel(repo, file));
    }
  }
  return { graph, files };
}

/** Maps changed file paths (repo-relative) to the routes they render on. */
export function routesFor(changed, { repo = root } = {}) {
  const routes = new Set();
  const skipped = new Set();
  const { graph, files } = importersGraph(repo);
  const addShared = () => {
    for (const r of SHARED_ROUTES) routes.add(r);
  };
  const addPage = (pageFile) => {
    const r = routeOfDir(pageFile.slice(APP.length + 1).split("/").slice(0, -1));
    if (r === null) return;
    if (r.includes("[")) skipped.add(`${r} (needs a real id)`);
    else routes.add(r);
  };
  const reached = (file) => {
    for (const [re, label] of NOTED) if (re.test(file)) skipped.add(label);
    if (SHARED_APP_FILES.has(file)) return addShared();
    if (!file.startsWith(`${APP}/`)) return;
    if (PAGE_FILE.test(`/${file}`)) return addPage(file);
    if (LAYOUT_FILE.test(`/${file}`)) {
      // A layout wraps every page under its folder, route groups included.
      const dir = file.slice(0, file.lastIndexOf("/") + 1);
      for (const f of files) if (f.startsWith(dir) && /\/page\.tsx$/.test(f) && !IGNORED.test(f)) addPage(f);
    }
  };
  for (const f of changed) {
    if (IGNORED.test(f)) continue;
    if (f.startsWith("apps/cloud/public/")) {
      addShared();
      continue;
    }
    if (!f.startsWith(`${SRC}/`)) continue;
    // Walk up the importers from the changed file; every page or layout reached renders it.
    const seen = new Set([f]);
    const queue = [f];
    while (queue.length) {
      const cur = queue.shift();
      reached(cur);
      for (const imp of graph.get(cur) ?? []) {
        if (IGNORED.test(imp) || seen.has(imp)) continue;
        seen.add(imp);
        queue.push(imp);
      }
    }
  }
  return { routes: [...routes].sort(), skipped: [...skipped].sort() };
}

// "/" -> "home", "/a/b" -> "a--b"; any other character becomes "_", so distinct routes keep distinct names.
export const slug = (route) =>
  route === "/" ? "home" : route.slice(1).replace(/\//g, "--").replace(/[^a-z0-9-]+/gi, "_");

export const MARKER = "<!-- pr-screenshots -->";

const EMPTY_RESULT = { captured: [], redirected: [], missing: [], failed: [] };
const hashOf = (p) => (existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : null);
const readResult = (dir) => {
  const p = join(dir, "result.json");
  return { ...EMPTY_RESULT, ...(existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {}) };
};
const codeList = (routes) => routes.map((r) => `\`${r}\``).join(", ");

/** Builds the PR comment and copies the changed images into publishDir. Returns the markdown. */
export function report(beforeDir, afterDir, publishDir, prefix, { routes = [], skipped = [] } = {}) {
  const before = readResult(beforeDir);
  const after = readResult(afterDir);
  const lines = [MARKER, "## Screenshots of changed pages", ""];
  const same = [];
  const signIn = after.redirected.map((r) => r.route);
  const beforeSignIn = new Set(before.redirected.map((r) => r.route));
  const beforeMissing = new Set(before.missing);
  const truncated = new Set(
    [...before.captured, ...after.captured].filter((c) => c.truncated).map((c) => `${c.route} ${c.view}`),
  );
  const failed = [...new Set([...before.failed, ...after.failed].map((f) => f.route))];
  let shown = 0;
  for (const route of routes) {
    if (signIn.includes(route)) continue;
    const views = ["desktop", "phone"].map((view) => {
      const file = `${slug(route)}-${view}.jpg`;
      const b = hashOf(join(beforeDir, file));
      const a = hashOf(join(afterDir, file));
      return { view, file, b, a, changed: a !== b };
    });
    if (views.every((v) => v.a === null && v.b === null)) continue; // nothing captured either time
    if (!views.some((v) => v.changed)) {
      same.push(route);
      continue;
    }
    shown++;
    lines.push(`### \`${route}\``, "", "| | Before | After |", "| --- | --- | --- |");
    for (const v of views) {
      const cell = (side, present) => {
        if (!present) {
          if (side === "after") return after.missing.includes(route) ? "page removed" : "not captured";
          if (beforeSignIn.has(route)) return "needed sign-in";
          return beforeMissing.has(route) ? "new page" : "not captured";
        }
        const src = join(side === "before" ? beforeDir : afterDir, v.file);
        mkdirSync(join(publishDir, side), { recursive: true });
        copyFileSync(src, join(publishDir, side, v.file));
        const url = `${prefix}/${side}/${v.file}`;
        const width = v.view === "phone" ? 220 : 440;
        return `<a href="${url}"><img src="${url}" width="${width}" alt="${route} ${v.view} ${side}"></a>`;
      };
      let label = v.view === "phone" ? "Phone (390 px)" : "Desktop (1440 px)";
      if (truncated.has(`${route} ${v.view}`)) label += "<br>(cut at Chromium's image limit)";
      lines.push(`| ${label} | ${cell("before", v.b !== null)} | ${cell("after", v.a !== null)} |`);
    }
    lines.push("");
  }
  if (routes.length === 0) lines.push("This PR changes no page that can be captured.", "");
  else if (shown === 0) lines.push("No page looks different at this commit.", "");
  if (same.length) lines.push(`Look the same: ${codeList(same)}.`);
  if (signIn.length) lines.push(`Need sign-in, not captured: ${codeList(signIn)}.`);
  if (failed.length) lines.push(`Failed to capture (see the workflow log): ${codeList(failed)}.`);
  if (skipped.length) lines.push(`Check by hand: ${skipped.join(", ")}.`);
  lines.push("", "Full-page captures, reduced motion. Tap an image for full size.");
  return `${lines.join("\n")}\n`;
}

// Chromium can't make a screenshot taller than about 16384 device pixels.
const MAX_DEVICE_PX = 16000;
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

async function shoot(browser, url, route, view, opts, out) {
  const context = await browser.newContext({ ...opts, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    const res = await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    if (res && res.status() === 404) return { kind: "missing" };
    const landed = new URL(page.url()).pathname;
    if (landed !== route) return { kind: "redirected", to: landed };
    if (res && res.status() >= 400) throw new Error(`HTTP ${res.status()}`);
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    // Lazy media loads once scrolled to: walk the page, then return to the top.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 50));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    const dpr = opts.deviceScaleFactor ?? 1;
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    if (height * dpr > MAX_DEVICE_PX && dpr > 1) {
      // Too tall at 2x: retake at 1x, which may still need cutting below.
      return shoot(browser, url, route, view, { ...opts, deviceScaleFactor: 1 }, out);
    }
    const file = `${slug(route)}-${view}.jpg`;
    const truncated = height > MAX_DEVICE_PX;
    const clip = truncated ? { x: 0, y: 0, width: opts.viewport.width, height: MAX_DEVICE_PX } : undefined;
    await page.screenshot({ path: join(out, file), fullPage: true, clip, type: "jpeg", quality: 70 });
    return { kind: "captured", file, truncated };
  } finally {
    await context.close();
  }
}

async function capture(server, out, routes) {
  const { chromium } = await import("@playwright/test");
  mkdirSync(out, { recursive: true });
  const result = structuredClone(EMPTY_RESULT);
  const save = () => writeFileSync(join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  save();
  const browser = await chromium.launch();
  try {
    for (const route of routes) {
      for (const [view, opts] of Object.entries(VIEWS)) {
        try {
          const r = await shoot(browser, new URL(route, server).toString(), route, view, opts, out);
          if (r.kind === "captured") result.captured.push({ route, view, file: r.file, truncated: r.truncated });
          else if (r.kind === "missing") {
            if (!result.missing.includes(route)) result.missing.push(route);
          } else if (!result.redirected.some((x) => x.route === route)) result.redirected.push({ route, to: r.to });
          if (r.kind !== "captured") break; // the other view lands the same way
        } catch (err) {
          console.error(`capture ${route} (${view}) failed: ${err.message}`);
          result.failed.push({ route, view, error: String(err.message).slice(0, 200) });
        }
      }
      save();
    }
  } finally {
    await browser.close();
  }
}

// Run as a command only when executed directly, so tests can import routesFor and report.
const direct = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const [cmd, ...args] = direct ? process.argv.slice(2) : [];
if (cmd === "routes") {
  const [base, head] = args;
  const names = execFileSync("git", ["diff", "--name-only", `${base}...${head}`], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  process.stdout.write(`${JSON.stringify(routesFor(names))}\n`);
} else if (cmd === "capture") {
  const [server, out, ...routes] = args;
  await capture(server, out, routes);
} else if (cmd === "report") {
  const [beforeDir, afterDir, publishDir, prefix, routesJson] = args;
  process.stdout.write(report(beforeDir, afterDir, publishDir, prefix, JSON.parse(readFileSync(routesJson, "utf8"))));
} else if (cmd !== undefined) {
  console.error("usage: pr-screenshots.mjs routes <base> <head> | capture <url> <out> <route...> | report ...");
  process.exit(2);
}
