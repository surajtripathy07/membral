// Badges a profile earns from its stats. Each is a fixed rule over counts, in
// the order the page shows them; a profile shows only the ones it earned.

import { agentName, groupDigits, hourLabel, monthName, percent, wordNumber } from "./format.js";
import { NOT_CODE_LANGUAGES, type ProfileStats } from "./stats.js";

export interface Badge {
  id: string;
  title: string;
  /** One line, first person. */
  detail: string;
}

export const BIG_CREW_SUB_AGENTS = 60;
export const STREAK_DAYS = 8;
export const BILLION_TOKEN_MONTH = 1e9;
export const STORM_DAY_SESSIONS = 30;
export const POLYGLOT_LANGUAGES = 4;
export const WEEKDAY_PURIST_SHARE = 0.9;
export const WEEKDAY_PURIST_MIN_SESSIONS = 20;
export const PARALLEL_SHARE = 0.5;

/** Peak hour 9 PM to 3 AM. */
export function isNightOwlHour(hour: number): boolean {
  return hour >= 21 || hour <= 3;
}

/** Peak hour 5 AM to 8 AM. */
export function isEarlyBirdHour(hour: number): boolean {
  return hour >= 5 && hour <= 8;
}

type Rule = (s: ProfileStats) => Badge | undefined;

const RULES: readonly Rule[] = [
  (s) => {
    const n = s.records.mostSubAgentsInOneSession;
    return n >= BIG_CREW_SUB_AGENTS
      ? { id: "big-crew", title: "Big crew", detail: `${groupDigits(n)} sub-agents out from one session, my record` }
      : undefined;
  },
  (s) => {
    const n = s.records.longestStreakDays;
    return n >= STREAK_DAYS
      ? { id: "streak", title: "On a roll", detail: `${n} days in a row with AI at work` }
      : undefined;
  },
  (s) => {
    const best = s.records.bestTokenMonth;
    return best && best.count >= BILLION_TOKEN_MONTH
      ? {
          id: "billion-month",
          title: "Billion-token month",
          detail: `${wordNumber(best.count)} tokens in ${monthName(best.month)}`,
        }
      : undefined;
  },
  (s) => {
    const day = s.records.biggestDay;
    return day && day.count >= STORM_DAY_SESSIONS
      ? { id: "storm-day", title: "Storm day", detail: `${day.count} sessions started in a single day` }
      : undefined;
  },
  (s) => {
    if (s.peakHour === undefined) return undefined;
    if (isNightOwlHour(s.peakHour)) {
      return { id: "night-owl", title: "Night owl", detail: `My busiest hour is ${hourLabel(s.peakHour)}` };
    }
    if (isEarlyBirdHour(s.peakHour)) {
      return { id: "early-bird", title: "Early bird", detail: `My busiest hour is ${hourLabel(s.peakHour)}` };
    }
    return undefined;
  },
  (s) => {
    if (s.codeLanguageCount < POLYGLOT_LANGUAGES) return undefined;
    const code = s.languages.filter((l) => !NOT_CODE_LANGUAGES.has(l.key)).map((l) => l.key);
    const more = s.codeLanguageCount - code.length;
    const named =
      more <= 0
        ? `${code.slice(0, -1).join(", ")} and ${code[code.length - 1]}`
        : code.length === 0
          ? `${more} programming languages`
          : `${code.join(", ")} and ${more} more`;
    return { id: "polyglot", title: "Polyglot", detail: `${named}, all with agents` };
  },
  (s) =>
    s.totals.topLevelSessions >= WEEKDAY_PURIST_MIN_SESSIONS && s.weekdayShare >= WEEKDAY_PURIST_SHARE
      ? {
          id: "weekday-purist",
          title: "Weekday purist",
          detail: `${percent(s.weekdayShare)} of sessions start Monday to Friday`,
        }
      : undefined,
  (s) =>
    s.overlapShare >= PARALLEL_SHARE
      ? {
          id: "parallel",
          title: "Many tabs open",
          detail: `${percent(s.overlapShare)} of my sessions run alongside another`,
        }
      : undefined,
  (s) => {
    if (s.agents.length < 2) return undefined;
    const [a, b] = s.agents;
    return {
      id: "two-harnesses",
      title: "Two harnesses",
      detail: `${agentName(a.key)} and ${agentName(b.key)}, side by side`,
    };
  },
];

export function earnedBadges(stats: ProfileStats): Badge[] {
  return RULES.map((rule) => rule(stats)).filter((b): b is Badge => b !== undefined);
}
