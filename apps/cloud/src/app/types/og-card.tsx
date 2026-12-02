import { type AiType, typePalette } from "@membral/core";
import { ImageResponse } from "next/og";
import { REPO_URL } from "../_landing/content";
import { OG, OG_SIZE, ogFonts } from "../_landing/og/og-theme";
import { lettersOf, PROFILE_COMMAND } from "./content";
import { TypeEmblem } from "./type-art";

// The /types share cards, 1200 x 630. The index card is in the landing's paper and ink: the wordmark, a mono label,
// a serif title and one line under it (./opengraph-image.tsx). Each type's card is the one `membral profile` draws
// (packages/cli/src/share-card.ts), without the person's numbers: the type on its colour, its emblem, its four
// letters, and the command on a paper band (./[code]/opengraph-image.tsx).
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

const REPO_LABEL = REPO_URL.replace(/^https:\/\//, "");

/** One type's share card, laid out like the wide card `membral profile` writes. */
export async function typeShareCard(t: AiType, label: string) {
  const p = typePalette(t.code);
  const nameSize = t.name.length > 16 ? 70 : 84;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: p.bg,
        color: p.text,
        fontFamily: "Hanken",
      }}
    >
      <div style={{ display: "flex", flex: 1, padding: "40px 64px 0" }}>
        <div style={{ display: "flex", flexDirection: "column", width: 700 }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ width: 19, height: 19, background: p.pop, marginRight: 14 }} />
            <div style={{ fontFamily: "Newsreader", fontSize: 38 }}>membral</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", paddingBottom: 18 }}>
          <div style={{ display: "flex", fontFamily: "Mono", fontSize: 22, color: p.soft }}>
            {`[ ${label} ]`}
          </div>
          <div style={{ display: "flex", marginTop: 14, fontFamily: "Mono", fontSize: 40, letterSpacing: 10, color: p.pop }}>
            {t.code}
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 6,
              fontFamily: "Newsreader",
              fontSize: nameSize,
              lineHeight: 1.04,
              letterSpacing: -1.5,
            }}
          >
            {t.name}
          </div>
          <div style={{ display: "flex", marginTop: 14, fontSize: 27, lineHeight: 1.3, color: p.pop }}>{t.headline}</div>
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 22 }}>
            {lettersOf(t.code).map((l) => (
              <div
                key={l.axis.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  marginRight: 10,
                  marginBottom: 10,
                  padding: "7px 16px 7px 8px",
                  borderRadius: 999,
                  background: p.shade,
                  fontFamily: "Mono",
                  fontSize: 17,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 26,
                    height: 26,
                    marginRight: 9,
                    borderRadius: 13,
                    background: p.text,
                    color: p.shade,
                    fontSize: 15,
                  }}
                >
                  {l.side.letter}
                </div>
                {l.side.name}
              </div>
            ))}
          </div>
          </div>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "flex-end" }}>
          <TypeEmblem code={t.code} size={330} />
        </div>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          height: 82,
          padding: "0 64px",
          background: OG.paper,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline" }}>
          <div style={{ fontSize: 28, color: OG.ink }}>Find yours:&nbsp;</div>
          <div style={{ fontFamily: "Mono", fontSize: 27, color: p.bg }}>{PROFILE_COMMAND}</div>
        </div>
        <div style={{ display: "flex", fontFamily: "Mono", fontSize: 19, color: OG.ink2 }}>{REPO_LABEL}</div>
      </div>
    </div>,
    { ...OG_SIZE, fonts: await ogFonts() },
  );
}
