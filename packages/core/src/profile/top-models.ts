// Which models count as top tier for the model letter (Deep or Lean).
//
// One list across providers (Anthropic, OpenAI, Google and xAI for now), so a
// session on another lab's flagship counts the same as one on Fable or Opus.
// Each entry names a model family and the versions from which it counts. To
// add a family, add a line here and cases to the test.

export interface TopTierFamily {
  /** Who makes it, for the page copy. */
  provider: string;
  /** How the family reads on a page, e.g. "Gemini Pro or Ultra". */
  label: string;
  /** Matched against the lower-cased model id, provider prefix included. */
  match: RegExp;
  /** The family's smaller versions, which do not count, e.g. gpt-5-mini. */
  exclude?: RegExp;
}

export const TOP_TIER_FAMILIES: readonly TopTierFamily[] = [
  { provider: "Anthropic", label: "Fable", match: /\bfable\b/ },
  // opusplan is Claude Code's alias for Opus in plan mode.
  { provider: "Anthropic", label: "Opus", match: /\bopus(plan)?\b/ },
  // gpt-5 up to gpt-19; not Azure's gpt-35-turbo.
  { provider: "OpenAI", label: "GPT-5 or later", match: /\bgpt-([5-9]|1\d)(?!\d)/, exclude: /\b(mini|nano)\b/ },
  { provider: "OpenAI", label: "o-series Pro", match: /\bo\d+-pro\b/ },
  // Gemini 2.5 and later; the 1.x Pro models count as others.
  {
    provider: "Google",
    label: "Gemini Pro or Ultra",
    match: /\bgemini-(2\.5|[3-9]|1\d)[\d.]*-(pro|ultra)\b|\bgemini-pro-latest\b/,
    exclude: /\b(flash|lite|nano)\b/,
  },
  { provider: "xAI", label: "Grok 4 or later", match: /\bgrok-([4-9]|1\d)(?!\d)/, exclude: /\b(mini|fast)\b/ },
];

/** True when a model id belongs to a top-tier family. Unknown or missing ids are not top tier. */
export function isTopTierModel(model: string | undefined): boolean {
  const id = (model ?? "").toLowerCase();
  if (!id) return false;
  return TOP_TIER_FAMILIES.some((f) => f.match.test(id) && !f.exclude?.test(id));
}

/** "Fable, Opus, GPT-5 or later, ..., and Grok 4 or later", for page copy. */
export function topTierFamilyNames(): string {
  const names = TOP_TIER_FAMILIES.map((f) => f.label);
  if (names.length < 3) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}
