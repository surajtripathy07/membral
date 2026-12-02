// Fictional session fixtures for the profile tests: no real people, projects
// or prompts, only counters.
import type { ModelTier, SessionSummary } from "../../profile/stats.js";

let nextId = 0;

export function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  nextId++;
  return {
    id: `s${nextId}`,
    source: "claude-code",
    startedAt: "2026-03-02T10:00:00Z",
    endedAt: "2026-03-02T10:30:00Z",
    modelTier: "sonnet",
    isSubAgent: false,
    userPrompts: 3,
    assistantTurns: 12,
    toolCalls: 6,
    extensions: {},
    tokens: { input: 100, output: 50, cacheRead: 800, cacheCreation: 50 },
    subAgentCount: 0,
    ...overrides,
  };
}

export interface Behaviour {
  delegates: boolean;
  prompts: number;
  tier: ModelTier;
  bursty: boolean;
}

/** Twenty top-level sessions (plus sub-agents when delegating) that act out one behaviour. */
export function person(b: Behaviour): SessionSummary[] {
  const out: SessionSummary[] = [];
  // Bursty: 11 sessions on one day, then one a day for 9 days (busiest fifth holds 12/20).
  // Regular: two a day for 10 days (busiest fifth holds 4/20). Both span the 10 days the rhythm letter needs.
  const days = b.bursty
    ? [...new Array(11).fill(1), 2, 3, 4, 5, 6, 7, 8, 9, 10]
    : [...Array(20).keys()].map((i) => 1 + (i >> 1));
  days.forEach((day, i) => {
    const start = `2026-04-${String(day).padStart(2, "0")}T${String(8 + (i % 10)).padStart(2, "0")}:00:00Z`;
    const parent = session({
      startedAt: start,
      endedAt: start.replace(/:00:00Z$/, ":20:00Z"),
      modelTier: b.tier,
      userPrompts: b.prompts,
      subAgentCount: b.delegates ? 3 : 0,
    });
    out.push(parent);
    if (b.delegates) {
      for (let k = 0; k < 3; k++) {
        out.push(
          session({ startedAt: start, isSubAgent: true, parentId: parent.id, modelTier: "haiku", userPrompts: 0 }),
        );
      }
    }
  });
  return out;
}
