import { EMBLEM_LETTER, EMBLEM_TILE_RADIUS, emblemTiles, letterMark, type MarkShape, type TypePalette, typePalette } from "@membral/core";
import type { CSSProperties } from "react";

// A type's art, drawn from the same shapes as the share card `membral profile` writes (@membral/core type-look.ts),
// so the page and the card people share are one picture. Plain SVG with fixed colours, which both the page and the
// link-preview renderer (Satori) draw the same way; the corner letters are SVG text, which Satori cannot draw, so
// they are drawn only when asked for.

const UNIT = 100;
const RADIUS = EMBLEM_TILE_RADIUS * UNIT;

/** A unit-tile length in SVG units, rounded so float noise (28.000000000000004) stays out of the markup. */
const u = (v: number) => Math.round(v * UNIT * 1000) / 1000;

// A plain function, not a component: the link-preview renderer takes only intrinsic elements inside <svg>.
function shape(m: MarkShape, fill: string, key: number) {
  switch (m.kind) {
    case "circle":
      return <circle key={key} cx={u(m.cx)} cy={u(m.cy)} r={u(m.r)} fill={fill} />;
    case "ring":
      // the band between r and r - width, drawn as a stroke along its middle
      return (
        <circle
          key={key}
          cx={u(m.cx)}
          cy={u(m.cy)}
          r={u(m.r - m.width / 2)}
          fill="none"
          stroke={fill}
          strokeWidth={u(m.width)}
        />
      );
    case "rect":
      return <rect key={key} x={u(m.x)} y={u(m.y)} width={u(m.w)} height={u(m.h)} rx={u(m.r)} fill={fill} />;
    case "polygon":
      return <polygon key={key} points={m.points.map(([x, y]) => `${u(x)},${u(y)}`).join(" ")} fill={fill} />;
  }
}

/** A tile's letter in its corner, as on the card, in tile units. */
function cornerLetter(letter: string, color: string) {
  return (
    <text
      x={EMBLEM_LETTER.inset * UNIT}
      y={EMBLEM_LETTER.baseline * UNIT}
      fill={color}
      fontSize={EMBLEM_LETTER.size * UNIT}
      style={{ fontFamily: "var(--l-mono)" }}
    >
      {letter}
    </text>
  );
}

/** One letter's tile: the mark in paper on a shaded rounded square. It sits small beside the letter's
 * name, so it leaves out the corner letter, which would be a smudge at that size. */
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
      {emblemTiles(code).map((tile, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: always four tiles, in a fixed order
        <g key={i} transform={`translate(${tile.x * UNIT} ${tile.y * UNIT}) scale(${tile.side})`}>
          <rect width={UNIT} height={UNIT} rx={RADIUS} fill={p.shade} />
          {letterMark(tile.letter).map((m, i) => shape(m, p.text, i))}
          {letters ? cornerLetter(tile.letter, p.soft) : null}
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
