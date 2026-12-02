import { AI_TYPES } from "@membral/core";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { PageShell } from "../../compare/page-shell";
import { typeDescription, typeFromSlug, typePath, typeTitle } from "../content";
import { typeVars } from "../type-art";
import { FindYourType, TypeBody, TypeHero, TypeLetters, TypePager, TypePairs } from "../types-parts";
import s from "../types.module.css";

// One public page per AI type, at its lowercase code (/types/obds). The sixteen are prerendered; an uppercase or
// mixed-case code that names a type redirects (308) to the lowercase URL, and anything else 404s through notFound().
// dynamicParams stays on, as on the harness pages: with it false, `next dev` answers every slug with NoFallbackError
// and the uppercase redirect could not run. Public through middleware.ts publicPrefixPaths ("/types/").

type Params = { params: Promise<{ code: string }> };

export function generateStaticParams() {
  return AI_TYPES.map((t) => ({ code: t.code.toLowerCase() }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const t = typeFromSlug((await params).code);
  if (!t) return {};
  const title = typeTitle(t);
  const description = typeDescription(t);
  const url = typePath(t.code);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "Membral", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function TypePage({ params }: Params) {
  const slug = (await params).code;
  const t = typeFromSlug(slug);
  if (!t) {
    if (typeFromSlug(slug.toLowerCase())) permanentRedirect(typePath(slug));
    notFound();
  }
  return (
    <PageShell>
      <div className={s.typePage} style={typeVars(t.code)}>
        <TypeHero t={t} />
        <TypeLetters t={t} />
        <TypeBody t={t} />
        <TypePairs t={t} />
        <FindYourType />
        <TypePager t={t} />
      </div>
    </PageShell>
  );
}
