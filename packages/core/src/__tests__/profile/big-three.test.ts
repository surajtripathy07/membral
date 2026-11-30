import { describe, expect, it } from "vitest";
import { readBigThree } from "../../profile/big-three.js";
import { computeProfileStats } from "../../profile/stats.js";
import { session } from "./people.js";

describe("readBigThree", () => {
  it("is empty with no sessions", () => {
    expect(readBigThree(computeProfileStats([], "UTC"))).toEqual({});
  });

  it("reads Sun from the top model tier, Moon from the peak hour, Rising from the top agent", () => {
    const sessions = [
      session({ startedAt: "2026-03-02T14:05:00Z", modelTier: "opus" }),
      session({ startedAt: "2026-03-03T14:10:00Z", modelTier: "opus" }),
      session({ startedAt: "2026-03-04T09:00:00Z", modelTier: "sonnet", source: "opencode" }),
      session({ startedAt: "2026-03-04T09:00:00Z", modelTier: "haiku", isSubAgent: true }),
      session({ startedAt: "2026-03-04T09:00:00Z", modelTier: "haiku", isSubAgent: true }),
    ];
    const three = readBigThree(computeProfileStats(sessions, "UTC"));
    expect(three.sun).toEqual({
      label: "Sun, the model I trust",
      value: "Opus",
      detail: "Runs 67% of the sessions I start",
    });
    expect(three.moon?.value).toBe("2 PM");
    expect(three.moon?.detail).toBe("My busiest hour, 2 sessions started");
    expect(three.rising?.value).toBe("Claude Code");
    expect(three.rising?.detail).toBe("67% of sessions, opencode for the rest");
  });

  it("names Fable as the Sun for someone who starts their sessions on it", () => {
    const sessions = [session({ modelTier: "fable" }), session({ modelTier: "fable" }), session({ modelTier: "opus" })];
    expect(readBigThree(computeProfileStats(sessions, "UTC")).sun).toEqual({
      label: "Sun, the model I trust",
      value: "Fable",
      detail: "Runs 67% of the sessions I start",
    });
  });

  it("says every session for a single agent, one session in the singular, and others past two agents", () => {
    const one = readBigThree(computeProfileStats([session({ startedAt: "2026-03-02T14:05:00Z" })], "UTC"));
    expect(one.rising?.detail).toBe("Every session I start");
    expect(one.moon?.detail).toBe("My busiest hour, 1 session started");
    const three = readBigThree(
      computeProfileStats(
        [
          session({ source: "claude-code" }),
          session({ source: "claude-code" }),
          session({ source: "opencode" }),
          session({ source: "codex" }),
        ],
        "UTC",
      ),
    );
    expect(three.rising?.detail).toBe("50% of sessions, Codex and others for the rest");
  });
});
