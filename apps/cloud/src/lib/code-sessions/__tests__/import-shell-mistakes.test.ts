import { FakeSupabase } from "@membral/test-kit";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/memory/agent-resolve", () => ({ verifyAgentResolutions: async () => ({ verified: [] }) }));
vi.mock("@/lib/memory/influence", () => ({
  reconcileRecallInfluence: async () => ({ checked: 0, influencedQuote: 0, influencedEdit: 0 }),
}));

import { importCodeSession } from "../import";
import type { RawCodeSessionPayload } from "../payload";

const mistake = (count: number) => ({
  shape: "grep --include=GLOB",
  count,
  turnIdx: 1,
  error: "no matches found: --include=*.ts",
});

function session(contentHash: string, extra: Partial<RawCodeSessionPayload>): RawCodeSessionPayload {
  return {
    source: "claude-code",
    sourceSessionId: "session-abc",
    contentHash,
    repo: { path: "/Users/dev/webapp", remoteUrl: "https://github.com/acme/webapp.git", branch: "main" },
    startedAt: "2026-07-01T10:00:00.000Z",
    endedAt: "2026-07-01T10:05:00.000Z",
    model: "claude-code-sonnet",
    turns: [{ idx: 0, role: "user", kind: "prose", text: "Find the retry", ts: "2026-07-01T10:00:00.000Z" }],
    filesTouched: [],
    toolCounts: {},
    ...extra,
  };
}

describe("importCodeSession + shell mistakes", () => {
  it("replaces the list on re-import, keeps it when the sender did not look, and clears it when there are none", async () => {
    const db = new FakeSupabase();
    // biome-ignore lint/suspicious/noExplicitAny: fake client
    const client = db.client as any;
    const stored = () => db.getRows("code_sessions").map((r) => r.shell_mistakes);
    const send = (hash: string, extra: Partial<RawCodeSessionPayload>) =>
      importCodeSession(client, "user-1", session(hash, extra), false, { rawUnits: { enabled: false } });

    await send("h1", { shellMistakes: [mistake(2)] });
    expect(stored()).toEqual([[mistake(2)]]);
    await send("h2", { shellMistakes: [mistake(3)] });
    expect(stored()).toEqual([[mistake(3)]]);
    await send("h3", {});
    expect(stored()).toEqual([[mistake(3)]]);
    await send("h4", { shellMistakes: [] });
    expect(stored()).toEqual([null]);
  });
});
