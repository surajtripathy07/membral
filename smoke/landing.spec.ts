// Signed-out landing smoke (goal 2026-10-10 landing-readme-value-conveyance, G1).
// Needs no sign-in and no SMOKE_* env: it only reads baseURL from smoke/playwright.config.ts.
import { expect, test } from "@playwright/test";

const HEADLINE = "Start a new session where the last one stopped.";

test("signed-out landing renders the headline and the install command", async ({ page }) => {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("requestfailed", (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ""}`));
  const origin = new URL(test.info().project.use.baseURL ?? "http://localhost:3001").origin;
  page.on("response", (r) => {
    if (r.url().startsWith(origin) && r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`);
  });

  // Desktop render: signed out means no redirect to /login or the dashboard.
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(HEADLINE);

  // Primary CTA: the install command and its copy button (one copy button on the page, in the hero install block).
  const copyButtons = page.getByRole("button", { name: "Copy the install command" });
  await expect(copyButtons.first()).toBeVisible();
  await expect(page.locator("code", { hasText: "npx membral local up" }).first()).toBeVisible();

  // Proof: the replay and outage captions each link to the full recorded runs on /proof.
  await expect(page.locator("#proof-h")).toBeVisible();
  await expect(page.locator('main a[href="/proof"]')).toHaveCount(2);

  // The replay sits in an ordinary section, whose dark body-text color would be unreadable on the terminal.
  const colors = await page.locator('[aria-labelledby="recall-h"] .plate').evaluate((plate) => ({
    plate: getComputedStyle(plate).color,
    answer: getComputedStyle(plate.querySelector(".final p") as Element).color,
  }));
  expect(colors.answer, "replay answer color").toBe(colors.plate);

  // Lazy media only loads once scrolled to; walk the page so every image is requested.
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 50));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle");

  // Every <img> has alt text and decoded to a nonzero size; video posters are set.
  const imgs = await page.locator("img").evaluateAll((els) =>
    els.map((el) => {
      const i = el as HTMLImageElement;
      return { src: i.currentSrc || i.src, alt: i.getAttribute("alt"), w: i.naturalWidth, h: i.naturalHeight };
    }),
  );
  for (const i of imgs) {
    expect(i.alt, `alt for ${i.src}`).not.toBeNull();
    expect(i.w * i.h, `natural size of ${i.src}`).toBeGreaterThan(0);
  }
  const posters = await page.locator("video").evaluateAll((els) => els.map((el) => (el as HTMLVideoElement).poster));
  for (const p of posters) expect(p, "video poster").not.toBe("");

  // No dev indicator.
  await expect(page.locator("nextjs-portal")).toHaveCount(0);

  expect(consoleErrors, "console errors").toEqual([]);
  expect(failedRequests, "failed same-origin requests").toEqual([]);
});

test("landing has no horizontal scroll at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(inner);
});

// The comparison page and the three harness pages load signed out, show their h1 and fit a phone.
const PUBLIC_PAGES = [
  { path: "/compare", h1: "How Membral compares" },
  { path: "/claude-code", h1: "Membral for Claude Code" },
  { path: "/opencode", h1: "Membral for opencode" },
  { path: "/codex", h1: "Membral for Codex" },
];

test("compare and harness pages load signed out with no horizontal scroll at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const { path, h1 } of PUBLIC_PAGES) {
    await page.goto(path);
    await expect(page, `${path} stays signed out`).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1 }), `${path} h1`).toHaveText(h1);
    const { scroll, inner } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
    }));
    expect(scroll, `${path} scrollWidth`).toBeLessThanOrEqual(inner);
  }
});
