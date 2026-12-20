import { OG_SIZE } from "../_landing/og/og-theme";
import { PROFILE_COMMAND, TYPES_PAGE } from "./content";
import { typeCard } from "./og-card";

// Share card for /types.
export const alt = `${TYPES_PAGE.heading} ${TYPES_PAGE.lede}`;
export const size = OG_SIZE;
export const contentType = "image/png";
// Already rendered at build (it reads no request); stated so the static export (output: "export") accepts it.
export const dynamic = "force-static";

export default async function Image() {
  return typeCard({ label: TYPES_PAGE.kicker, title: TYPES_PAGE.heading, line: `${TYPES_PAGE.lede} Run ${PROFILE_COMMAND}.` });
}
