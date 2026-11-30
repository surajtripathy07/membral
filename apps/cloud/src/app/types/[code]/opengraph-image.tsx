import { AI_TYPES } from "@membral/core";
import { OG_SIZE } from "../../_landing/og/og-theme";
import { TYPE_PAGE, typeFromSlug } from "../content";
import { typeCard } from "../og-card";

// Share card for one type: its code, name and tagline. Prerendered for the sixteen codes; any other slug is a 404.
export const alt = "An AI type on Membral: its four-letter code, name and one-line description.";
export const size = OG_SIZE;
export const contentType = "image/png";

export function generateStaticParams() {
  return AI_TYPES.map((t) => ({ code: t.code.toLowerCase() }));
}

export default async function Image({ params }: { params: { code: string } }) {
  const t = typeFromSlug(params.code);
  if (!t) return new Response("Not found", { status: 404 });
  return typeCard({ label: TYPE_PAGE.kicker, code: t.code, title: t.name, line: t.tagline });
}
