import type { MetadataRoute } from "next";
import { getAppUrl, isStaticSite } from "@/lib/env";

// /robots.txt. The static site (membral.me, built by scripts/build-pages.mjs) lets crawlers read the public pages
// and points them at /sitemap.xml; the app's API, auth and sign-in routes stay out. A self-hosted or local server
// asks crawlers to stay away entirely, so it never competes with membral.me.
// Already rendered once at build (it reads no request); stated so the static export (output: "export") accepts it.
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  const base = getAppUrl();
  if (!isStaticSite()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/", "/login", "/signup"] },
    sitemap: `${base}/sitemap.xml`,
  };
}
