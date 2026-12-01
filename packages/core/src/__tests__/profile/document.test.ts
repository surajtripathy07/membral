import { describe, expect, it } from "vitest";
import { buildProfileDocument, PROFILE_DOCUMENT_VERSION } from "../../profile/document.js";
import { computeProfileStats } from "../../profile/stats.js";
import { person, session } from "./people.js";

describe("buildProfileDocument", () => {
  it("is versioned and carries the classification, tier, badges and big three", () => {
    const stats = computeProfileStats(person({ delegates: true, prompts: 2, tier: "opus", bursty: true }), "UTC");
    const doc = buildProfileDocument(stats, {
      generatedOn: "2026-11-30",
      displayName: "Ada Example",
      handle: "ada",
      days: 90,
      recentDaysLeftOut: 7,
    });
    expect(doc.version).toBe(PROFILE_DOCUMENT_VERSION);
    expect(doc.version).toBe(1);
    expect(doc.window).toEqual({ days: 90, recentDaysLeftOut: 7 });
    expect(doc.classification.status === "classified" && doc.classification.code).toBe("OBDS");
    expect(doc.classification.status === "classified" && doc.classification.name).toBe("The Conductor");
    expect(doc.tokenmaxxing.tier).toBe("sipper");
    expect(doc.bigThree.sun?.value).toBe("Opus");
    expect(doc.displayName).toBe("Ada Example");
    expect(doc.handle).toBe("ada");
    expect(doc.thresholds.delegation).toBe(0.3);
    // Round-trips through JSON with nothing lost.
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });

  it("leaves out the optional fields and says when there is not enough data", () => {
    const doc = buildProfileDocument(computeProfileStats([session()], "UTC"), {
      generatedOn: "2026-11-30",
      recentDaysLeftOut: 0,
    });
    expect(doc.classification).toEqual({ status: "not-enough-data", topLevelSessions: 1, needed: 10 });
    expect("displayName" in doc).toBe(false);
    expect("handle" in doc).toBe(false);
    expect(doc.window).toEqual({ recentDaysLeftOut: 0 });
  });
});
