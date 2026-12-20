import { AI_TYPES } from "@membral/core";
import { OG_SIZE } from "../../_landing/og/og-theme";
import { TYPE_PAGE, typeFromSlug } from "../content";
import { typeShareCard } from "../og-card";

// Share card for one type, drawn like the card `membral profile` writes: its colour, emblem, code, name, headline and
// four letters. Prerendered for the sixteen codes; any other slug is a 404.
export const alt = "An AI type on Membral: its four-letter code, name, headline and emblem, in the type's own colour.";
export const size = OG_SIZE;
export const contentType = "image/png";
// Already rendered at build (it reads no request); stated so the static export (output: "export") accepts it.
export const dynamic = "force-static";

export function generateStaticParams() {
  return AI_TYPES.map((t) => ({ code: t.code.toLowerCase() }));
}

export default async function Image({ params }: { params: { code: string } }) {
  const t = typeFromSlug(params.code);
  if (!t) return new Response("Not found", { status: 404 });
  return typeShareCard(t, TYPE_PAGE.kicker);
}
