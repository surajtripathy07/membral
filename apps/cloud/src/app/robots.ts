import type { MetadataRoute } from "next";
import { getAppUrl, isHostedProduction, isStaticSite } from "@/lib/env";

// /robots.txt. The hosted production site (membral.me) lets crawlers read the public pages and points them at
// /sitemap.xml; the app's API, auth and sign-in routes stay out. Every other deployment (Vercel previews, a
// self-hosted or local server) asks crawlers to stay away entirely, so a preview never competes with membral.me.
// The static site (scripts/build-pages.mjs) is what membral.me serves now, so it is treated as production.
// Already rendered once at build (it reads no request); stated so the static export (output: "export") accepts it.
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  const base = getAppUrl();
  if (!isHostedProduction() && !isStaticSite()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/", "/login", "/signup"] },
    sitemap: `${base}/sitemap.xml`,
  };
}
