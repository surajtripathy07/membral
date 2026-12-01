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

/** 3_060_000_000 → "3.1B"; 896_000_000 → "896M"; 12_400 → "12.4K". */
export function compactNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${trimmed(n / 1e12)}T`;
  if (abs >= 1e9) return `${trimmed(n / 1e9)}B`;
  if (abs >= 1e6) return `${trimmed(n / 1e6)}M`;
  if (abs >= 1e4) return `${trimmed(n / 1e3)}K`;
  return groupDigits(n);
}

/** 3_060_000_000 → "3.1 billion"; 12_000_000 → "12 million". */
export function wordNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${trimmed(n / 1e12)} trillion`;
  if (abs >= 1e9) return `${trimmed(n / 1e9)} billion`;
  if (abs >= 1e6) return `${trimmed(n / 1e6)} million`;
  return groupDigits(n);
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
