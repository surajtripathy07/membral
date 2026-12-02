// Small, locale-free formatters shared by the profile copy (badges, big
// three) and the page renderer, so a number reads the same everywhere.

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** "2026-11" → "November 2026". */
export function monthName(month: string, withYear = true): string {
  const [y, m] = month.split("-").map(Number);
  const name = MONTH_NAMES[m - 1] ?? month;
  return withYear ? `${name} ${y}` : name;
}

/** "2026-11-04" → "Nov 4, 2026". */
export function shortDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${(MONTH_NAMES[m - 1] ?? "").slice(0, 3)} ${d}, ${y}`;
}

/** 0=Mon..6=Sun → "Monday". */
export function weekdayName(index: number): string {
  return WEEKDAY_NAMES[index] ?? "";
}

/** 0..23 → "2 PM" / "12 AM". */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
}

/** 1234567 → "1,234,567". */
export function groupDigits(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function trimmed(n: number): string {
  const fixed = n >= 100 ? n.toFixed(0) : n.toFixed(1);
  return fixed.replace(/\.0$/, "");
}

interface Unit {
  min: number;
  div: number;
  suffix: string;
}

const COMPACT_UNITS: readonly Unit[] = [
  { min: 1e12, div: 1e12, suffix: "T" },
  { min: 1e9, div: 1e9, suffix: "B" },
  { min: 1e6, div: 1e6, suffix: "M" },
  { min: 1e4, div: 1e3, suffix: "K" },
];

const WORD_UNITS: readonly Unit[] = [
  { min: 1e12, div: 1e12, suffix: " trillion" },
  { min: 1e9, div: 1e9, suffix: " billion" },
  { min: 1e6, div: 1e6, suffix: " million" },
];

/** Rounds in the unit `n` falls in, and moves up one unit when that rounds to 1000 (999_999 → "1M", not "1000K"). */
function scaled(n: number, units: readonly Unit[]): string {
  const i = units.findIndex((u) => Math.abs(n) >= u.min);
  if (i === -1) return groupDigits(n);
  const text = trimmed(n / units[i].div);
  if (i > 0 && Math.abs(Number(text)) >= 1000) return `${trimmed(n / units[i - 1].div)}${units[i - 1].suffix}`;
  return `${text}${units[i].suffix}`;
}

/** 3_060_000_000 → "3.1B"; 896_000_000 → "896M"; 12_400 → "12.4K". */
export function compactNumber(n: number): string {
  return scaled(n, COMPACT_UNITS);
}

/** 3_060_000_000 → "3.1 billion"; 12_000_000 → "12 million". */
export function wordNumber(n: number): string {
  return scaled(n, WORD_UNITS);
}

/** 4.271 → "$4.27"; 1234.5 → "$1,235"; 12_400 → "$12.4K"; 3_060_000 → "$3.1M". */
export function dollars(n: number): string {
  if (n < 0.005) return "<$0.01";
  if (n < 9.995) return `$${n.toFixed(2)}`;
  return `$${compactNumber(n)}`;
}

/** 0.6234 → "62%". */
export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** Harness id → display name for the profile. */
export function agentName(source: string): string {
  if (source === "claude-code") return "Claude Code";
  if (source === "opencode") return "opencode";
  if (source === "codex") return "Codex";
  if (source === "copilot-cli") return "Copilot CLI";
  return source;
}

/** Model tier → display name. */
export function tierName(tier: string): string {
  if (tier === "fable") return "Fable";
  if (tier === "opus") return "Opus";
  if (tier === "sonnet") return "Sonnet";
  if (tier === "haiku") return "Haiku";
  return "Other models";
}
