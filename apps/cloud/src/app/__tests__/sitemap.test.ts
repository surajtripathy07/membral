// /sitemap.xml and /robots.txt: the sitemap lists every public page (all sixteen AI types included), and every page it
// lists is one the middleware lets a signed-out crawler through to, never one that redirects to /login.
import { AI_TYPES } from "@membral/core";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: null } }) } })),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

import { middleware } from "../../middleware";
import { publicPagePaths } from "../public-pages";
import robots from "../robots";
import sitemap from "../sitemap";

afterEach(() => vi.unstubAllEnvs());

describe("sitemap", () => {
  it("lists /types and every type page, as absolute URLs on the app origin", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://membral.me");
    const urls = sitemap().map((e) => e.url);
    expect(urls).toContain("https://membral.me/");
    expect(urls).toContain("https://membral.me/types");
    for (const t of AI_TYPES) expect(urls).toContain(`https://membral.me/types/${t.code.toLowerCase()}`);
    for (const p of ["/proof", "/compare", "/claude-code", "/opencode", "/codex", "/setup", "/privacy", "/terms"]) {
      expect(urls).toContain(`https://membral.me${p}`);
    }
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("lists only pages a signed-out visitor can open", async () => {
    for (const path of publicPagePaths()) {
      const res = await middleware(new NextRequest(`http://localhost:3000${path}`));
      expect(res.headers.get("location"), path).toBeNull();
    }
  });
});

describe("robots", () => {
  it("on the hosted production site, allows crawling and points at the sitemap", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://membral.me");
    const r = robots();
    expect(r.sitemap).toBe("https://membral.me/sitemap.xml");
    expect(r.rules).toMatchObject({ userAgent: "*", allow: "/" });
  });

  it("anywhere else (previews, self-hosted, local), asks crawlers to stay away", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
  });
});
