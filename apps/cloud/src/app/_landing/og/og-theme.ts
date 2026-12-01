import { readFile } from "node:fs/promises";

// Shared by the link-preview images (app/opengraph-image.tsx and the /types cards). Satori renders flex layouts only
// and knows no CSS variables, so the `.landing` paper, ink, rule and accent values from globals.css are repeated here,
// once, for every share image. Keep them in step with the `--l-*` tokens. The fonts are the landing's three families
// vendored beside this file (OFL), read at render time, so nothing is fetched from a third party.
export const OG = {
  paper: "#eef0eb",
  ink: "#121410",
  ink2: "#454940",
  rule: "#c9ccc4",
  accent: "#2338c8",
} as const;

export const OG_SIZE = { width: 1200, height: 630 };

async function font(name: string) {
  return readFile(new URL(`./${name}.woff`, import.meta.url));
}

/** The three landing families, in the shape ImageResponse's `fonts` option takes. */
export async function ogFonts() {
  const [serif, sans, mono] = await Promise.all([
    font("newsreader-500"),
    font("hanken-grotesk-500"),
    font("jetbrains-mono-500"),
  ]);
  return [
    { name: "Newsreader", data: serif, weight: 500 as const, style: "normal" as const },
    { name: "Hanken", data: sans, weight: 500 as const, style: "normal" as const },
    { name: "Mono", data: mono, weight: 500 as const, style: "normal" as const },
  ];
}
