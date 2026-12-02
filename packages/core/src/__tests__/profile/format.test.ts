import { describe, expect, it } from "vitest";
import {
  agentName,
  compactNumber,
  groupDigits,
  hourLabel,
  monthName,
  percent,
  shortDate,
  tierName,
  weekdayName,
  wordNumber,
} from "../../profile/format.js";

describe("profile formatters", () => {
  it("names months, dates, weekdays and hours", () => {
    expect(monthName("2026-11")).toBe("November 2026");
    expect(monthName("2026-01", false)).toBe("January");
    expect(shortDate("2026-11-04")).toBe("Nov 4, 2026");
    expect(weekdayName(0)).toBe("Monday");
    expect(weekdayName(6)).toBe("Sunday");
    expect(weekdayName(9)).toBe("");
    expect(hourLabel(0)).toBe("12 AM");
    expect(hourLabel(12)).toBe("12 PM");
    expect(hourLabel(14)).toBe("2 PM");
    expect(hourLabel(25)).toBe("1 AM");
  });

  it("formats numbers compactly and in words", () => {
    expect(groupDigits(1234567.4)).toBe("1,234,567");
    expect(compactNumber(3_060_000_000)).toBe("3.1B");
    expect(compactNumber(896_000_000)).toBe("896M");
    expect(compactNumber(12_400)).toBe("12.4K");
    expect(compactNumber(2_000_000_000_000)).toBe("2T");
    expect(compactNumber(9_876)).toBe("9,876");
    expect(wordNumber(3_060_000_000)).toBe("3.1 billion");
    expect(wordNumber(12_000_000)).toBe("12 million");
    expect(wordNumber(1.5e12)).toBe("1.5 trillion");
    expect(wordNumber(512)).toBe("512");
    expect(percent(0.6234)).toBe("62%");
  });

  it("moves up a unit when the rounded value reaches 1000", () => {
    expect(compactNumber(999_999)).toBe("1M");
    expect(compactNumber(999_499)).toBe("999K");
    expect(compactNumber(999_999_999)).toBe("1B");
    expect(compactNumber(999_400_000)).toBe("999M");
    expect(wordNumber(999_700_000)).toBe("1 billion");
    expect(wordNumber(999_400_000)).toBe("999 million");
    expect(wordNumber(999_999_999_999)).toBe("1 trillion");
    expect(wordNumber(999_400_000_000)).toBe("999 billion");
  });

  it("names agents and model tiers", () => {
    expect(agentName("claude-code")).toBe("Claude Code");
    expect(agentName("opencode")).toBe("opencode");
    expect(agentName("codex")).toBe("Codex");
    expect(agentName("copilot-cli")).toBe("Copilot CLI");
    expect(agentName("something")).toBe("something");
    expect(tierName("fable")).toBe("Fable");
    expect(tierName("opus")).toBe("Opus");
    expect(tierName("sonnet")).toBe("Sonnet");
    expect(tierName("haiku")).toBe("Haiku");
    expect(tierName("other")).toBe("Other models");
  });
});
