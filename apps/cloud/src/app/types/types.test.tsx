import { AI_AXES, AI_TYPE_CODES, AI_TYPES, typePalette } from "@membral/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import TypePage, { generateMetadata, generateStaticParams } from "./[code]/page";
import TypeImage, { generateStaticParams as imageParams } from "./[code]/opengraph-image";
import {
  FIND_TYPE,
  lettersOf,
  neighbours,
  PROFILE_COMMAND,
  TYPE_PAGE,
  TYPES_PAGE,
  typeDescription,
  typeFromSlug,
  typePath,
  typeTitle,
} from "./content";
import TypesPage, { metadata as indexMetadata } from "./page";

// next/font/local is a build-time transform; outside Next it is a plain function that returns class names.
vi.mock("next/font/local", () => ({ default: () => ({ variable: "font-var", className: "font-class" }) }));

const params = (code: string) => ({ params: Promise.resolve({ code }) });

async function renderType(code: string): Promise<string> {
  return renderToStaticMarkup(await TypePage(params(code)));
}

// Next's notFound() and redirect() throw an error whose digest names what happened.
async function digestOf(code: string): Promise<string> {
  try {
    await TypePage(params(code));
  } catch (e) {
    return String((e as { digest?: string }).digest);
  }
  return "rendered";
}

describe("/types/[code] pages", () => {
  it("prerenders all sixteen, at lowercase codes", () => {
    const codes = generateStaticParams().map((p) => p.code);
    expect(codes).toHaveLength(16);
    expect(codes).toEqual(AI_TYPE_CODES.map((c) => c.toLowerCase()));
    expect(imageParams()).toEqual(generateStaticParams());
  });

  for (const t of AI_TYPES) {
    it(`${t.code} renders its name, copy and links`, async () => {
      const html = await renderType(t.code.toLowerCase());
      expect(html).toContain(`<h1 id="type-h1">${t.name}</h1>`);
      expect(html).toContain(t.code);
      for (const s of [...t.strengths, ...t.blindSpots]) expect(html).toContain(s.replaceAll("'", "&#x27;"));
      for (const c of t.worksBestWith) expect(html).toContain(`href="${typePath(c)}"`);
      const { prev, next } = neighbours(t.code);
      expect(html).toContain(`href="${typePath(prev.code)}" rel="prev"`);
      expect(html).toContain(`href="${typePath(next.code)}" rel="next"`);
      expect(html).toContain('href="/types"');
      expect(html).toContain('<a href="https://github.com/surajtripathy07/membral">Star it on GitHub</a>');
      // someone who came from a shared link is asked for their own type, with the command, near the top
      const invite = html.indexOf(`<strong>${TYPE_PAGE.inviteLead.replaceAll("'", "&#x27;")}</strong>`);
      expect(invite).toBeGreaterThan(-1);
      expect(invite).toBeLessThan(html.indexOf('id="letters-h"'));
      expect(html.slice(invite)).toMatch(/<code>npx membral@latest profile<\/code> <a href="#find-h">/);
      expect(html).toContain('id="find-h"');
      for (const l of lettersOf(t.code)) {
        expect(html).toContain(l.side.name);
        expect(html).toContain(`href="${typePath(l.flip.code)}"`);
      }
      expect(html).toContain(PROFILE_COMMAND);
      expect(html).toContain(FIND_TYPE.note);
    });
  }

  it("draw each type in its own colours, with its emblem and a tile for each letter, as on its share card", async () => {
    for (const t of AI_TYPES) {
      const html = await renderType(t.code.toLowerCase());
      const p = typePalette(t.code);
      expect(html).toContain(`--type-bg:${p.bg}`);
      expect(html).toContain(`--type-pop:${p.pop}`);
      // the hero emblem (4 tiles), one tile per letter row, and a small emblem on each of its pairings
      const tiles = html.match(new RegExp(`<rect[^>]*fill="${p.shade}"`, "g")) ?? [];
      expect(tiles.length).toBe(4 + 4);
      expect(html.match(/<svg/g)?.length).toBe(1 + 4 + t.worksBestWith.length);
      // the emblem is drawn art: hidden from screen readers, and the letters are spelled out in text instead
      expect(html).not.toMatch(/<svg(?![^>]*aria-hidden="true")/);
    }
  });

  it("draw the D tile's rings as strokes along the middle of the card's bands", async () => {
    // core gives the outer ring as radius 0.31 and band 0.06, drawn on a 100-unit tile
    const html = await renderType("obds");
    expect(html).toMatch(/<circle cx="50" cy="50" r="28" fill="none" stroke="[^"]+" stroke-width="6(\.0+\d*)?"/);
  });

  it("a code that is not a type is a 404", async () => {
    expect(await digestOf("abcd")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(await digestOf("obd")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(await digestOf("OBDX")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("an uppercase or mixed-case code redirects (308) to the lowercase URL", async () => {
    for (const code of ["OBDS", "Htlr"]) {
      const digest = await digestOf(code);
      expect(digest).toContain(`;${typePath(code)};308;`);
    }
  });

  it("metadata: title, description from the tagline, canonical, Open Graph and Twitter", async () => {
    const t = AI_TYPES[0];
    const m = await generateMetadata(params("obds"));
    expect(m.title).toBe("OBDS · The Conductor · AI type | Membral");
    expect(m.title).toBe(typeTitle(t));
    expect(m.description).toBe(typeDescription(t));
    expect(m.description).toContain(t.tagline);
    expect(m.alternates?.canonical).toBe("/types/obds");
    expect(m.openGraph).toMatchObject({ url: "/types/obds", title: m.title, siteName: "Membral" });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: m.title });
    expect(await generateMetadata(params("zzzz"))).toEqual({});
  });

  // One render per test: the first loads the fonts, and sixteen in one test ran past the default timeout on CI.
  it.each(AI_TYPES.map((t) => t.code))(
    "%s's share image renders",
    async (code) => {
      const ok = await TypeImage({ params: { code: code.toLowerCase() } });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toBe("image/png");
      // the image renders lazily into the body, so read it through to catch a render error
      const png = Buffer.from(await ok.arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe("PNG");
    },
    20_000,
  );

  it("an unknown code's share image is a 404", async () => {
    expect((await TypeImage({ params: { code: "nope" } })).status).toBe(404);
  });
});

describe("/types index", () => {
  it("renders the four axes, both sides of each, and links to all sixteen types", () => {
    const html = renderToStaticMarkup(TypesPage());
    expect(html).toContain(TYPES_PAGE.heading.replaceAll("'", "&#x27;"));
    for (const a of AI_AXES) {
      expect(html).toContain(a.question);
      expect(html).toContain(a.left.name);
      expect(html).toContain(a.right.name);
    }
    for (const t of AI_TYPES) {
      expect(html).toContain(`href="${typePath(t.code)}"`);
      expect(html).toContain(t.name);
    }
    expect(html).toContain(PROFILE_COMMAND);
    expect(html).toContain('<a href="https://github.com/surajtripathy07/membral">Star it on GitHub</a>');
  });

  it("has a canonical URL and share metadata", () => {
    expect(indexMetadata.alternates?.canonical).toBe("/types");
    expect(indexMetadata.openGraph).toMatchObject({ url: "/types", siteName: "Membral" });
    expect(indexMetadata.twitter).toMatchObject({ card: "summary_large_image" });
  });
});

describe("/types helpers", () => {
  it("typeFromSlug takes only the lowercase code", () => {
    expect(typeFromSlug("htlr")?.name).toBe("The Explorer");
    expect(typeFromSlug("HTLR")).toBeUndefined();
    expect(typeFromSlug("nope")).toBeUndefined();
  });

  it("lettersOf spells each code out, with the type one letter away", () => {
    for (const t of AI_TYPES) {
      const letters = lettersOf(t.code);
      expect(letters.map((l) => l.side.letter).join("")).toBe(t.code);
      letters.forEach((l, i) => {
        const diff = [...t.code].filter((c, j) => c !== l.flip.code[j]);
        expect(diff).toHaveLength(1);
        expect(l.flip.code[i]).toBe(l.other.letter);
      });
    }
  });

  it("neighbours wrap round the ends", () => {
    expect(neighbours("OBDS").prev.code).toBe("HTLR");
    expect(neighbours("HTLR").next.code).toBe("OBDS");
  });

  it("visible copy has no em dash or exclamation mark, and the page copy no banned terms", () => {
    const page = JSON.stringify({ TYPES_PAGE, TYPE_PAGE, FIND_TYPE });
    expect(page).not.toMatch(/[—!]/);
    expect(page).not.toMatch(/seamless|unlock|supercharge|ai-powered|blazing/i);
    expect(JSON.stringify({ AI_AXES, AI_TYPES })).not.toMatch(/[—!]/);
  });
});
