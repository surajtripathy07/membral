import { AI_TYPES } from "@membral/core";
import { HARNESSES } from "./(harness)/[harness]/harnesses";
import { typePath } from "./types/content";

// The public, signed-out pages that crawlers should find: the ones middleware.ts lets through without a session
// (publicExactPaths and publicPrefixPaths). app/sitemap.ts lists them; sitemap.test.ts checks each against the
// middleware, so a page listed here can never be one that redirects to /login.
export function publicPagePaths(): string[] {
  return [
    "/",
    "/proof",
    "/compare",
    ...HARNESSES.map((h) => `/${h.slug}`),
    "/setup",
    "/privacy",
    "/terms",
    "/types",
    ...AI_TYPES.map((t) => typePath(t.code)),
  ];
}
