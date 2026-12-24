/*
 * SOURCES: every statement on this page, and where it is true (paths from the repo root).
 *
 * Stored in the local Postgres, no Membral server, no telemetry
 * - Local stack (Postgres, app, loopback-only ports): README.md "Run it locally", packages/cli/src/local-stack.ts
 * - The app has no analytics, tracking or error-reporting library or call. The only one in the tree is
 *   @vercel/analytics, rendered by apps/cloud/src/components/site-analytics.tsx, which
 *   apps/cloud/src/app/layout.tsx renders only when isHostedProduction()
 *   (apps/cloud/src/lib/env.ts: VERCEL_ENV === "production", set by Vercel, never by the Docker image or local
 *   runs). Checked by grep of the tree for posthog, segment, gtag, vercel analytics, sentry, plausible,
 *   mixpanel, amplitude (2026-12-03): only that package, its wrapper, their tests and this page match (other hits
 *   are ordinary words or parts of words, such as plausible, sEntry and gTag).
 *   The MCP tool-call counter writes only to your own database: apps/cloud/src/lib/mcp/telemetry.ts
 *
 * This website
 * - Page-view counting, no cookies, daily-reset request hash, listed fields, bots not counted, 24-hour session
 *   lifetime: https://vercel.com/docs/analytics/privacy-policy ("Data collected", "Visitor identification and
 *   data storage", "Data point information") and https://vercel.com/docs/analytics ("How visitors are
 *   determined", "Bots"), read 2026-11-10
 * - Profile-page link tag and the /from-profile page address: packages/core/src/profile/profile-link.ts,
 *   packages/cli/src/profile-page.ts (pageTypeUrl, footer links), apps/cloud/src/components/site-analytics.tsx
 * - Gate and the app never loading it: apps/cloud/src/app/layout.tsx, apps/cloud/src/lib/env.ts
 *   (isHostedProduction), apps/cloud/src/app/__tests__/root-layout-theme.test.tsx
 * - Static build (isStaticSite, GitHub Pages): layout.tsx never renders the analytics there; GitHub logs visitor
 *   IP addresses: https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages#data-collection
 *
 * What is saved
 * - Uploads at session end / `membral sessions`: packages/core/src/sessions/registry.ts, packages/cli/src/help.ts
 * - Stored per session (prompts, replies, reasoning text, tools, files, repo/branch, times, models, tokens,
 *   sub-agents): packages/core/src/sessions/types.ts, claude-code.ts
 * - Text written to files kept, capped at 8,000 chars, Edit's old text not kept: claude-code.ts
 * - Last 30 days by default, `--all` / `--since`: packages/cli/src/import-window.ts, help.ts
 * - Per-project allowlist ~/.membral/sync.json: packages/cli/src/sync-allowlist.ts
 * - Prompt hook: prompts of 4+ words, first 2,000 chars, not stored, hook.log never holds the prompt:
 *   packages/cli/src/prompt-hook.ts; apps/cloud/src/app/api/memory/prompt-recall/route.ts
 * - memory_search stores the query and the served record ids: apps/cloud/src/lib/memory/search.ts
 * - Chats via the extension or `membral import`: packages/extension/manifest.json, packages/cli/src/help.ts
 *
 * What is not kept
 * - Tool output elided: claude-code.ts; codex.ts; copilot-cli.ts; agy.ts; opencode.ts (no tool_result turn)
 * - Only git/gh/glab and test-runner commands kept, redacted and capped: types.ts,
 *   packages/core/src/sessions/forge-actions/types.ts, claude-code.ts
 * - The exception, a failed shell command's program, flag and error message, and the quoted form that worked later:
 *   packages/core/src/sessions/shell-mistakes.ts, wire-limits.ts (Claude Code sessions only)
 * - Pattern-based secret redaction: packages/core/src/sessions/redact.ts; claude-code.ts
 * - Sensitive file basenames keep no text (path kept): claude-code.ts
 * - Phone numbers and email addresses removed from extracted records: redact.ts, apps/cloud/src/lib/memory/merge.ts
 * - API keys stored as a SHA-256 hash: apps/cloud/src/lib/api-keys.ts
 *
 * What leaves the machine
 * - Provider choice and "no model = no extraction": README.md; docs/SELF-HOSTING.md; apps/cloud/src/lib/llm/config.ts
 * - Extraction reads session turns: apps/cloud/src/lib/memory/extract.ts
 * - Embeddings of records, search queries and prompt-hook prompts: apps/cloud/src/lib/memory/embed.ts;
 *   search.ts; apps/cloud/src/lib/memory/prompt-recall.ts; embedding-client.ts
 * - claude-code provider does no embeddings: README.md "Why embeddings"
 *
 * Deleting
 * - `membral local down` keeps data; `membral local down --wipe` deletes the database volume and the downloaded
 *   Claude Code volume, asks first, `--yes` skips the question: packages/cli/src/local-command.ts (localDown),
 *   packages/cli/src/help.ts
 *
 * README link: apps/cloud/src/app/_landing/content.ts (REPO_URL)
 */
import type { Metadata } from "next";
import { isStaticSite } from "@/lib/env";
import { REPO_URL } from "../_landing/content";
import { LandingFooter, LandingNav } from "../_landing/sections";
import { code, H3, Section, textLink } from "../_legal/parts";

export const metadata: Metadata = {
  title: "Privacy - Membral",
  description: "What Membral stores on your machine and what leaves it",
};

export default function PrivacyPage() {
  const staticSite = isStaticSite();
  return (
    <main className="min-h-screen bg-canvas text-ink">
      <LandingNav />
      <article className="mx-auto max-w-3xl px-4 sm:px-6 py-10 sm:py-16">
        <p className="section-label">Privacy</p>
        <h1 className="mt-2 text-h1 tracking-tight text-ink">Privacy</h1>
        <p className="mt-2 text-body-sm text-muted">Last updated: 2026-12-23</p>

        <p className="mt-6 text-lead text-ink-2">
          Membral runs on your machine and keeps everything there. The Membral project runs no server that
          receives your data, and the app sends no telemetry.{" "}
          {staticSite ? "The membral.me website is a static site; see" : "The membral.me website counts page views; see"}{" "}
          <a href="#website" className={textLink}>
            This website
          </a>
          . The setup is in the{" "}
          <a href={`${REPO_URL}#run-it-locally`} className={textLink}>
            README
          </a>
          . See also the{" "}
          <a href="/terms" className={textLink}>
            Terms
          </a>
          .
        </p>

        <Section id="saved" title="What is saved">
          <p>
            Everything goes into the Postgres database inside the local stack on your machine. For each coding
            session it keeps:
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>what you typed and what the agent wrote back, including its reasoning text when the transcript holds it;</li>
            <li>which tools the agent called and which files it touched;</li>
            <li>
              text the agent wrote into files, up to 8,000 characters per write (the text an edit replaced is
              not kept);
            </li>
            <li>short digests of git, gh, glab and test-runner commands;</li>
            <li>
              for some shell commands that failed on a mistyped or unquoted word: the program, the flag, the error
              message and the quoted form that worked later, without paths, search text or other arguments. Repeated
              ones are shown to your agent at session start in all your projects;
            </li>
            <li>the repo path, git remote URL and branch, times, models used, token counts and sub-agents.</li>
          </ul>
          <p>
            By default only the last 30 days are imported. At setup you choose which projects sync; the choice is
            saved in <code className={code}>~/.membral/sync.json</code>. Chats you bring in with the Chrome
            extension or <code className={code}>membral import</code> are saved the same way. When your agent
            searches with <code className={code}>memory_search</code>, the search text and the records it
            returned are saved too.
          </p>

          <H3>Not saved</H3>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              The output of the tools the agent ran (file reads, command output), except the error message named
              above.
            </li>
            <li>
              Shell commands other than git, gh, glab and test runners, beyond the tool name, except the parts of a
              failed command named above.
            </li>
            <li>
              Text shaped like a key, token or password is replaced with{" "}
              <code className={code}>[REDACTED]</code>. This works by known patterns, so a secret in an unusual
              shape can get through.
            </li>
            <li>
              Text written to files that look like secret stores (<code className={code}>.env</code>, private
              keys, <code className={code}>.npmrc</code>, credentials files and similar); only the path is kept.
            </li>
            <li>
              Prompts the recall hook looks up (it reads the first 2,000 characters of prompts of four or more
              words) are not stored, and the hook&apos;s log never holds them.
            </li>
          </ul>
        </Section>

        <Section id="leaves" title="What leaves your machine">
          <p>
            Only model calls, to the provider you set up. Extraction sends session text to it, and so do
            embeddings if you use an API key instead of Ollama:
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              a Claude login: session text goes to Anthropic under your own account (no embeddings, so use
              Ollama for those);
            </li>
            <li>an API key: session text, search text and recall prompts go to that provider;</li>
            <li>Ollama for both extraction and embeddings: nothing leaves your machine.</li>
          </ul>
          <p>
            With no extraction model, import, session pages, keyword search and MCP still work and nothing is
            sent. That provider&apos;s own privacy terms apply.
          </p>
          <p>The app sets only sign-in, theme and time zone cookies, on your own machine.</p>
        </Section>

        <Section id="website" title="This website">
          {staticSite ? (
            <p>
              membral.me is a static site hosted on GitHub Pages. It runs no analytics of its own. GitHub may log
              visitor IP addresses; see{" "}
              <a
                href="https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages#data-collection"
                className={textLink}
                target="_blank"
                rel="noopener noreferrer"
              >
                GitHub Pages data collection
              </a>
              .
            </p>
          ) : (
            <HostedWebsiteSection />
          )}
        </Section>

        <Section id="delete" title="Deleting your data">
          <p>
            Take the stack down and delete its data with <code className={code}>membral local down --wipe</code>.
            It asks first; add <code className={code}>--yes</code> to skip the question. This deletes the local
            database and the downloaded Claude Code volume, and cannot be undone.
          </p>
          <p>
            <code className={code}>membral local down</code> alone stops the stack and keeps the data. Your
            settings and keys stay in <code className={code}>~/.membral/local</code> until you delete that
            folder.
          </p>
        </Section>
      </article>
      <LandingFooter />
    </main>
  );
}

function HostedWebsiteSection() {
  return (
    <>
      <p>
        membral.me counts page views with Vercel Web Analytics. It uses no cookies. Vercel tells visitors
        apart by a hash made from the incoming request. The hash is valid for one day and then resets, so a
        visitor cannot be followed across days or across websites.
      </p>
      <p>Each page view can record:</p>
      <ul className="list-disc space-y-2 pl-5">
        <li>the time, the page URL and the referrer;</li>
        <li>filtered query parameters;</li>
        <li>the country and region;</li>
        <li>the device type, operating system and browser, with versions.</li>
      </ul>
      <p>
        Links to membral.me on a page made by <code className={code}>membral profile</code> carry{" "}
        <code className={code}>utm_source=membral-profile</code>. A visit through one is counted under a page
        address that starts with <code className={code}>/from-profile</code>, so Membral can count the visits
        profile pages send. The link carries nothing else about you.
      </p>
      <p>
        Vercel says this is used for aggregated statistics only and is not tied to a person or an IP
        address. Traffic from bots is not counted. Details are in{" "}
        <a
          href="https://vercel.com/docs/analytics/privacy-policy"
          className={textLink}
          target="_blank"
          rel="noopener noreferrer"
        >
          Vercel&apos;s privacy page for Web Analytics
        </a>
        .
      </p>
      <p>
        The Membral app you run, including the self-hosted Docker image, never loads this script and
        never sends it anything.
      </p>
    </>
  );
}
