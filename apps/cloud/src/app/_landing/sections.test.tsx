// The landing's only /signup and /login links are local-only: hosted sign-up is closed (D-081).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HERO } from "./content";
import { Chats, CostFig, Faq, Footer, Handoff, HeroCopy, Nav, Start } from "./landing-parts";
import { LandingFooter, LandingNav } from "./sections";

afterEach(() => vi.unstubAllEnvs());

const landing = () => [Nav(), Start(), Footer()].map((e) => renderToStaticMarkup(e)).join("");
const shared = () => [LandingNav(), LandingFooter()].map((e) => renderToStaticMarkup(e)).join("");

describe("landing sign-up link", () => {
  it("is absent on the hosted deployment", () => {
    vi.stubEnv("MEMBRAL_LOCAL", "");
    vi.stubEnv("VERCEL", "1");
    expect(landing()).not.toContain("/signup");
  });

  it("is absent on Vercel even with MEMBRAL_LOCAL=1", () => {
    vi.stubEnv("MEMBRAL_LOCAL", "1");
    vi.stubEnv("VERCEL", "1");
    expect(landing()).not.toContain("/signup");
  });

  it("is present on a local run", () => {
    vi.stubEnv("MEMBRAL_LOCAL", "1");
    vi.stubEnv("VERCEL", "");
    expect(landing()).toContain('href="/signup"');
  });
});

describe("landing sign-in link", () => {
  it("is absent on hosted", () => {
    for (const local of ["", "1"]) {
      vi.stubEnv("MEMBRAL_LOCAL", local);
      vi.stubEnv("VERCEL", "1");
      expect(landing()).not.toContain('href="/login"');
      expect(shared()).not.toContain('href="/login"');
    }
  });

  it("is absent with neither flag set", () => {
    vi.stubEnv("MEMBRAL_LOCAL", "");
    vi.stubEnv("VERCEL", "");
    expect(landing()).not.toContain('href="/login"');
  });

  it("is present on a local run", () => {
    vi.stubEnv("MEMBRAL_LOCAL", "1");
    vi.stubEnv("VERCEL", "");
    expect(landing()).toContain('href="/login"');
    expect(shared()).toContain('href="/login"');
  });
});

describe("landing chats section", () => {
  it("renders its heading", () => {
    expect(renderToStaticMarkup(Chats())).toContain("Your chats too");
  });
});

describe("figure labels", () => {
  it("labels the handoff and chats sections as figures and lays the handoff note out as a table", () => {
    const handoff = renderToStaticMarkup(Handoff());
    expect(handoff).toContain('class="figno"');
    expect(handoff).toContain('<dl class="dl side">');
    expect(renderToStaticMarkup(Chats())).toContain('class="figno"');
  });
});

describe("cost figures", () => {
  const doc = readFileSync(resolve(__dirname, "../../../../../docs/RESTART-COST.md"), "utf8");
  const page = [HeroCopy({ headline: "" }), CostFig(), Faq()].map((e) => renderToStaticMarkup(e)).join("");

  it("states only dollar figures the cost page has measured", () => {
    const figures = [...new Set(page.match(/\$\d+\.\d\d/g))];
    expect(figures.length).toBeGreaterThan(4);
    expect(figures.filter((f) => !doc.includes(f))).toEqual([]);
  });

  it("says when resuming is the cheaper choice", () => {
    expect(renderToStaticMarkup(CostFig())).toContain("resuming is cheapest, at $0.31");
  });

  it("offers the command that turns the note on", () => {
    expect(HERO.command).toBe("npx membral note --on");
  });
});
