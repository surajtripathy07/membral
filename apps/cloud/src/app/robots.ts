import type { MetadataRoute } from "next";
import { getAppUrl, isHostedProduction } from "@/lib/env";

// /robots.txt. The hosted production site (membral.me) lets crawlers read the public pages and points them at
// /sitemap.xml; the app's API, auth and sign-in routes stay out. Every other deployment (Vercel previews, a
// self-hosted or local server) asks crawlers to stay away entirely, so a preview never competes with membral.me.
export default function robots(): MetadataRoute.Robots {
  const base = getAppUrl();
  if (!isHostedProduction()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/", "/login", "/signup"] },
    sitemap: `${base}/sitemap.xml`,
  };
}
