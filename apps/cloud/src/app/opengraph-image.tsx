import { ImageResponse } from "next/og";
import { HEADLINE, OG_IMAGE } from "./_landing/content";
import { OG, OG_SIZE, ogFonts } from "./_landing/og/og-theme";

// Link-preview card for the landing (and every route without its own): 1200 x 630, paper ground, the wordmark, the
// headline, and a small dark plate holding the prompt and the one line the agent answers with. Fonts and the paper,
// ink and accent values come from _landing/og/og-theme.ts (Satori knows no CSS variables).
export const alt = OG_IMAGE.alt;
export const size = OG_SIZE;
export const contentType = "image/png";
// Already rendered at build (it reads no request); stated so the static export (output: "export") accepts it.
export const dynamic = "force-static";

const TERM = "#282a36";

export default async function Image() {
  const fonts = await ogFonts();
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "56px 72px",
        background: OG.paper,
        color: OG.ink,
        fontFamily: "Hanken",
        borderTop: `10px solid ${OG.ink}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center" }}>
        <div style={{ width: 22, height: 22, background: OG.accent, marginRight: 16 }} />
        <div style={{ fontFamily: "Newsreader", fontSize: 44, letterSpacing: -0.5 }}>membral</div>
      </div>
      <div
        style={{
          display: "flex",
          fontFamily: "Newsreader",
          fontSize: 76,
          lineHeight: 1.06,
          letterSpacing: -1.5,
          maxWidth: 1000,
        }}
      >
        {HEADLINE}
      </div>
      <div style={{ display: "flex", flexDirection: "column", background: TERM, padding: "20px 28px", color: "#f8f8f2" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "Mono", fontSize: 20, color: "#999999" }}>
          <span>{"[ " + OG_IMAGE.figLabel + " ]"}</span>
          <span>Claude Code</span>
        </div>
        <div style={{ display: "flex", fontFamily: "Mono", fontSize: 24, marginTop: 12, color: "#d47658" }}>
          {"> "}
          <span style={{ color: "#f8f8f2", marginLeft: 12 }}>{OG_IMAGE.prompt}</span>
        </div>
        <div style={{ display: "flex", fontFamily: "Mono", fontSize: 28, marginTop: 14, color: "#f8f8f2" }}>
          <span style={{ width: 11, height: 11, borderRadius: 6, background: "#f8f8f2", marginRight: 16, marginTop: 11, flexShrink: 0 }} />
          <span style={{ borderBottom: `3px solid ${OG.accent}` }}>{OG_IMAGE.answerLine}</span>
        </div>
      </div>
    </div>,
    { ...size, fonts },
  );
}
