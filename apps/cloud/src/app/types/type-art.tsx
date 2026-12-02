import { EMBLEM_LETTER, EMBLEM_TILE_RADIUS, emblemTiles, letterMark, type MarkShape, type TypePalette, typePalette } from "@membral/core";
import type { CSSProperties } from "react";

// A type's art, drawn from the same shapes as the share card `membral profile` writes (@membral/core type-look.ts),
// so the page and the card people share are one picture. Plain SVG with fixed colours and no text, which both the
// page and the link-preview renderer (Satori) draw the same way.

const UNIT = 100;
const RADIUS = EMBLEM_TILE_RADIUS * UNIT;

// A plain function, not a component: the link-preview renderer takes only intrinsic elements inside <svg>.
function shape(m: MarkShape, fill: string, key: number) {
  switch (m.kind) {
    case "circle":
      return <circle key={key} cx={m.cx * UNIT} cy={m.cy * UNIT} r={m.r * UNIT} fill={fill} />;
    case "ring":
      // the band between r and r - width, drawn as a stroke along its middle
      return (
        <circle
          key={key}
          cx={m.cx * UNIT}
          cy={m.cy * UNIT}
          r={(m.r - m.width / 2) * UNIT}
          fill="none"
          stroke={fill}
          strokeWidth={m.width * UNIT}
        />
      );
    case "rect":
      return <rect key={key} x={m.x * UNIT} y={m.y * UNIT} width={m.w * UNIT} height={m.h * UNIT} rx={m.r * UNIT} fill={fill} />;
    case "polygon":
      return <polygon key={key} points={m.points.map(([x, y]) => `${x * UNIT},${y * UNIT}`).join(" ")} fill={fill} />;
  }
}

/** One letter's tile: the mark in paper on a shaded rounded square, with no letter (the page writes it beside). */
export function LetterTile({ letter, palette, size }: { letter: string; palette: TypePalette; size: number }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${UNIT} ${UNIT}`} aria-hidden="true" focusable="false">
      <rect width={UNIT} height={UNIT} rx={RADIUS} fill={palette.shade} />
      {letterMark(letter).map((m, i) => shape(m, palette.text, i))}
    </svg>
  );
}

/**
 * The whole emblem: four tiles, one per letter, in a square of `size` pixels, or sized by CSS through className.
 * `letters` writes each tile's letter in its corner as on the card; leave it off where the font is not the page's
 * (the link-preview renderer draws no SVG text).
 */
export function TypeEmblem({
  code,
  size,
  className,
  letters = false,
}: {
  code: string;
  size?: number;
  className?: string;
  letters?: boolean;
}) {
  const p = typePalette(code);
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={`0 0 ${UNIT} ${UNIT}`}
      aria-hidden="true"
      focusable="false"
    >
      {emblemTiles(code).map((tile) => (
        <g key={tile.x * 10 + tile.y} transform={`translate(${tile.x * UNIT} ${tile.y * UNIT}) scale(${tile.side})`}>
          <rect width={UNIT} height={UNIT} rx={RADIUS} fill={p.shade} />
          {letterMark(tile.letter).map((m, i) => shape(m, p.text, i))}
          {letters ? (
            <text
              x={EMBLEM_LETTER.inset * UNIT}
              y={EMBLEM_LETTER.baseline * UNIT}
              fill={p.soft}
              fontSize={EMBLEM_LETTER.size * UNIT}
              style={{ fontFamily: "var(--l-mono)" }}
            >
              {tile.letter}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

/** The type's colours as custom properties, for the CSS module to draw the page in. */
export function typeVars(code: string): CSSProperties {
  const p = typePalette(code);
  return {
    "--type-bg": p.bg,
    "--type-shade": p.shade,
    "--type-soft": p.soft,
    "--type-pop": p.pop,
    "--type-text": p.text,
  } as CSSProperties;
}
