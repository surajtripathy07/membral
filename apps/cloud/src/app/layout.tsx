import type { Metadata } from "next";
import localFont from "next/font/local";
import { SiteAnalytics } from "@/components/site-analytics";
import { getAppUrl, isHostedProduction, isStaticSite } from "@/lib/env";
import { log } from "@/lib/log";
import { themeBootScript } from "@/lib/theme";
import "./globals.css";

// Paper & ink type (docs/design/tokens.md): serif heads, humanist sans body,
// mono only for refs / commit shas / code. globals.css maps these variables
// onto --font-serif / --font-sans / --font-mono.
// The files are vendored in src/fonts (latin subset, SIL OFL; see the OFL-*.txt beside them) so `next build`
// needs no network access to Google Fonts.
const plexSans = localFont({
  src: [{ path: "../fonts/plex-sans-normal.woff2", weight: "400 600", style: "normal" }],
  variable: "--font-plex-sans",
  display: "swap",
  adjustFontFallback: "Arial",
  fallback: ["system-ui", "arial"],
});
const sourceSerif = localFont({
  src: [{ path: "../fonts/source-serif-4-normal.woff2", weight: "600", style: "normal" }],
  variable: "--font-source-serif",
  display: "swap",
  adjustFontFallback: "Times New Roman",
  fallback: ["Georgia", "serif"],
});
const plexMono = localFont({
  src: [
    { path: "../fonts/plex-mono-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/plex-mono-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "monospace"],
});

// Issue #126 verification finding 7: `new URL(getAppUrl())` runs at MODULE
// scope, which Next.js evaluates during `next build` — a NEXT_PUBLIC_APP_URL
// missing its scheme (e.g. "membral.me" instead of "https://membral.me")
// throws `TypeError: Invalid URL` here and fails the whole production build
// with no indication of which env var is wrong (exactly the failure mode
// #12's validateEnvAtBoot exists to eliminate, except this one runs at build
// time, before validateEnvAtBoot's boot-time check ever gets a chance).
// `metadataBase` is optional in Next's Metadata type — falling back to
// `undefined` on a malformed URL means Next resolves relative OG/social
// image paths against the request origin instead of failing the build; the
// warning below still surfaces the misconfiguration in the build/server log.
function safeMetadataBase(): URL | undefined {
  const appUrl = getAppUrl();
  try {
    return new URL(appUrl);
  } catch {
    log.warn("layout: NEXT_PUBLIC_APP_URL is not a valid absolute URL — metadataBase left unset", {
      app_url: appUrl,
    });
    return undefined;
  }
}

const TITLE = "Membral: start a new coding session where the last one stopped";
const DESCRIPTION =
  "Membral makes a handoff note from the session logs on your machine and gives it to your next Claude Code or Codex session. $0.37 per restart in our test, against $0.46 with a handoff file.";

export const metadata: Metadata = {
  metadataBase: safeMetadataBase(),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    siteName: "Membral",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The theme switch's cookie is applied by an inline <head> script before first
  // paint (no flash) instead of a server cookies() read, which made every page —
  // /privacy, /terms, /login — dynamic, and was empty on force-static /setup.
  // No cookie → no attribute → system theme. suppressHydrationWarning: the
  // script sets data-theme before React hydrates <html>.
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${plexSans.variable} ${sourceSerif.variable} ${plexMono.variable}`}
    >
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed script; no input but the allowlisted cookie values */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript() }} />
      </head>
      <body className="bg-canvas font-sans text-ink antialiased">
        {children}
        {/* Page-view counts on the hosted site only. Never rendered in the self-hosted image. */}
        {isHostedProduction() && !isStaticSite() ? <SiteAnalytics /> : null}
      </body>
    </html>
  );
}
