// Which models count as top tier for the model letter (Deep or Lean).
//
// One list for every provider, so a session on another lab's flagship counts
// the same as one on Fable or Opus. Each entry names a model family, not a
// version, the same way any Opus counts whatever its number. To add a family,
// add a line here and a case to the test.

export interface TopTierFamily {
  /** Who makes it, for the page copy. */
  provider: string;
  /** How the family reads on a page, e.g. "Gemini Pro". */
  label: string;
  /** Matched against the lower-cased model id, provider prefix included. */
  match: RegExp;
}

export const TOP_TIER_FAMILIES: readonly TopTierFamily[] = [
  { provider: "Anthropic", label: "Fable", match: /fable/ },
  { provider: "Anthropic", label: "Opus", match: /opus/ },
  { provider: "OpenAI", label: "GPT-5", match: /\bgpt-([5-9]|\d\d)(?![0-9])/ },
  { provider: "OpenAI", label: "o-series Pro", match: /\bo\d+-pro\b/ },
  { provider: "Google", label: "Gemini Pro", match: /\bgemini\b.*\b(pro|ultra)\b/ },
  { provider: "xAI", label: "Grok 4", match: /\bgrok-([4-9]|\d\d)(?![0-9])/ },
];

/** Smaller, faster variants inside a top family, e.g. gpt-5-mini or grok-4-fast. */
const SMALL_VARIANT = /\b(mini|nano|flash|lite|fast|small)\b/;

/** True when a model id belongs to a top-tier family from any provider. Unknown or missing ids are not top tier. */
export function isTopTierModel(model: string | undefined): boolean {
  const id = (model ?? "").toLowerCase();
  if (!id || SMALL_VARIANT.test(id)) return false;
  return TOP_TIER_FAMILIES.some((f) => f.match.test(id));
}

/** "Fable, Opus, GPT-5, o-series Pro, Gemini Pro and Grok 4", for page copy. */
export function topTierFamilyNames(): string {
  const names = TOP_TIER_FAMILIES.map((f) => f.label);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
