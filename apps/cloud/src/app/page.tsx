import { redirect } from "next/navigation";
import { isStaticSite } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { HEADLINE, HERO, NAV } from "./_landing/content";
import { landingFontClass } from "./_landing/fonts";
import { InstallBlock } from "./_landing/install-block";
import {
  Chats,
  Closing,
  CostFig,
  Faq,
  Footer,
  Handoff,
  HeroCopy,
  Nav,
  NoteFig,
  OutageFig,
  Recall,
  RecordFig,
  Start,
  StoreFig,
  Teams,
} from "./_landing/landing-parts";
import { Replay } from "./_landing/replay";
import { ScrollFx } from "./_landing/scroll-fx";

// Signed-out landing, "the logbook that outlives the tool": a field-manual page of numbered figures.
// Fig. 1 is a real handoff, Fig. 2 what a restart costs, Fig. 3 how the note is made, Fig. 4 a recorded Claude Code
// session replayed (replay.tsx), Fig. 5 the hand-recounted outage result, Fig. 6 the one-store schematic with its
// measured row, Fig. 7 one real record, Fig. 8 chats. Then the start steps (mirroring README "Run it locally"), questions, teams, and the closing tagline.
// Every string lives in _landing/content.ts (a draft
// awaiting the owner's approval); the markup is in _landing/landing-parts.tsx. The landing is light-only and
// scoped under .landing in globals.css; it adds no token to :root. The tagline below must stay verbatim
// (scripts/check-thesis.sh); it is the closing band, so no section repeats the headline.
const TAGLINE = "Your coding agent can answer from what your past sessions found, including what nobody wrote down.";

// Adds `js` to <html> before first paint so the CSS may hide the scroll-reveal states; without JS nothing hides.
const JS_FLAG = "document.documentElement.classList.add('js')";

export default async function Home() {
  // The static site has no session to read, and reading cookies would make this page impossible to export.
  if (!isStaticSite()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // Defense-in-depth only — middleware (src/middleware.ts) already redirects
    // a logged-in visitor of "/" to /pulse before this component ever renders
    // (issue #127). Kept in case this page is ever reached by a path outside
    // the middleware's matcher.
    if (user) {
      redirect("/pulse");
    }
  }

  return (
    <div className={`landing ${landingFontClass}`}>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed one-line script, no input */}
      <script dangerouslySetInnerHTML={{ __html: JS_FLAG }} />
      <a className="skip" href="#main">
        {NAV.skip}
      </a>
      <Nav />
      <main id="main">
        <div className="wrap">
          <div className="hero">
            <HeroCopy headline={HEADLINE} />
            {/* before the plate in source order so the install command is in the first screen on a phone; the
                two-column grid at 1024px places each by area, so the desktop layout does not follow this order */}
            <InstallBlock command={HERO.command} />
            <NoteFig />
          </div>
        </div>
        <CostFig />
        <Handoff />
        <Recall>
          <Replay />
        </Recall>
        <OutageFig />
        <StoreFig />
        <RecordFig />
        <Chats />
        <Start />
        <Faq />
        <Teams />
        <Closing tagline={TAGLINE} />
      </main>
      <Footer />
      <ScrollFx />
    </div>
  );
}
