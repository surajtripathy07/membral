import { ImageResponse } from "next/og";
import { OG, OG_SIZE, ogFonts } from "../_landing/og/og-theme";

// The /types share cards, 1200 x 630 in the landing's paper and ink: the wordmark, a mono label, an optional code
// in the accent, a serif title and one line under it. Used by ./opengraph-image.tsx (the index) and
// ./[code]/opengraph-image.tsx (one per type).
export async function typeCard({ label, code, title, line }: { label: string; code?: string; title: string; line: string }) {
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
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <div style={{ width: 22, height: 22, background: OG.accent, marginRight: 16 }} />
          <div style={{ fontFamily: "Newsreader", fontSize: 44, letterSpacing: -0.5 }}>membral</div>
        </div>
        <div style={{ display: "flex", fontFamily: "Mono", fontSize: 24, color: OG.ink2 }}>{`[ ${label} ]`}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {code ? (
          <div style={{ display: "flex", fontFamily: "Mono", fontSize: 64, letterSpacing: 8, color: OG.accent }}>{code}</div>
        ) : null}
        <div style={{ display: "flex", fontFamily: "Newsreader", fontSize: 96, lineHeight: 1.04, letterSpacing: -2 }}>
          {title}
        </div>
      </div>
      <div
        style={{
          display: "flex",
          paddingTop: 22,
          borderTop: `1px solid ${OG.ink}`,
          fontSize: 30,
          lineHeight: 1.35,
          color: OG.ink2,
          maxWidth: 1056,
        }}
      >
        {line}
      </div>
    </div>,
    { ...OG_SIZE, fonts: await ogFonts() },
  );
}
