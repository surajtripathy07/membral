import type { MetadataRoute } from "next";
import { getAppUrl } from "@/lib/env";
import { publicPagePaths } from "./public-pages";

// /sitemap.xml: every page in ./public-pages.ts, as absolute URLs on the app's own origin (NEXT_PUBLIC_APP_URL,
// https://membral.me in production).
// Already rendered once at build (it reads no request); stated so the static export (output: "export") accepts it.
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getAppUrl();
  return publicPagePaths().map((path) => ({
    url: path === "/" ? `${base}/` : `${base}${path}`,
    changeFrequency: "monthly",
    priority: path === "/" ? 1 : path.startsWith("/types") ? 0.6 : 0.8,
  }));
}
