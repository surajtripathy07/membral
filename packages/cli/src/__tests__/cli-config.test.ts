import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadCliConfig } from "../cli-config.js";

describe("~/.membral/config.json", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "membral-cli-config-"));
  });
  afterEach(async () => rm(root, { recursive: true, force: true }));

  it("reads as empty when the file is missing, corrupt or not an object", async () => {
    const path = join(root, "config.json");
    expect(loadCliConfig(path)).toEqual({});
    await writeFile(path, "{not json");
    expect(loadCliConfig(path)).toEqual({});
    await writeFile(path, "[1]");
    expect(loadCliConfig(path)).toEqual({});
  });

  it("returns every key, including ones an older version wrote", async () => {
    const path = join(root, "config.json");
    await writeFile(path, JSON.stringify({ prompt_recall: true, dogfood: { questionnaire: true } }));
    expect(loadCliConfig(path)).toEqual({ prompt_recall: true, dogfood: { questionnaire: true } });
  });
});
