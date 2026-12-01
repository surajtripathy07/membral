import type { Metadata } from "next";
import { PageShell } from "../compare/page-shell";
import { TYPES_PAGE } from "./content";
import { FindYourType, HowItWorks, TypeGrid, TypesHero } from "./types-parts";

// /types: the four axes and the sixteen AI types, each linking to its own page (./[code]). The type copy is in
// @membral/core, shared with `membral profile`; page copy in ./content.ts; markup in ./types-parts.tsx. Public:
// listed in middleware.ts publicExactPaths, and in app/sitemap.ts.
export const metadata: Metadata = {
  title: TYPES_PAGE.title,
  description: TYPES_PAGE.description,
  alternates: { canonical: "/types" },
  openGraph: {
    title: TYPES_PAGE.title,
    description: TYPES_PAGE.description,
    url: "/types",
    siteName: "Membral",
    type: "website",
  },
  twitter: { card: "summary_large_image", title: TYPES_PAGE.title, description: TYPES_PAGE.description },
};

export default function TypesPage() {
  return (
    <PageShell>
      <TypesHero />
      <HowItWorks />
      <TypeGrid />
      <FindYourType last />
    </PageShell>
  );
}
