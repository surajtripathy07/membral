import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forEachLine } from "../line-reader.js";

describe("forEachLine", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "membral-lines-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  let file = 0;
  async function lines(content: string | Buffer, chunkBytes: number): Promise<{ lines: string[]; bytes: number }> {
    // A file of its own each call: a test that outlives its timeout must not overwrite the next test's file.
    const path = join(dir, `f${++file}.jsonl`);
    writeFileSync(path, content);
    const out: string[] = [];
    let bytes = 0;
    await forEachLine(
      path,
      (l) => out.push(l),
      (n) => (bytes += n),
      chunkBytes,
    );
    return { lines: out, bytes };
  }

  const cases: Record<string, string> = {
    empty: "",
    "no trailing newline": "a\nbb\nccc",
    "trailing newline": "a\nbb\n",
    "blank lines and CRLF": "\n\na\r\n\r\nb\n",
    "multi-byte characters": `${"é😀中".repeat(50)}\n${"x".repeat(37)}🙂\n日本`,
    "a line longer than many chunks": `${"y".repeat(5000)}\nshort\n${"z".repeat(3001)}`,
  };

  for (const [name, content] of Object.entries(cases)) {
    it(`gives the lines split("\\n") gives: ${name}`, async () => {
      // Reads of a byte or two show every split point on short text; on the 8 KB case they are thousands of reads,
      // too slow for a busy CI runner, and 7 and 64 still cut its long lines across many chunks.
      const chunks = content.length > 1000 ? [7, 64, 1000, 1 << 20] : [1, 2, 3, 7, 64, 1 << 20];
      for (const chunk of chunks) {
        const got = await lines(content, chunk);
        expect(got.lines).toEqual(content.split("\n"));
        expect(got.bytes).toBe(Buffer.byteLength(content));
      }
    });
  }

  it("decodes invalid UTF-8 line by line the same as decoding the whole file", async () => {
    let s = 3;
    const bytes = Buffer.alloc(4000, 0).map(() => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s % 7 === 0 ? 10 : 0x80 + (s % 128);
    });
    for (const chunk of [2, 5, 64, 1 << 20]) {
      expect((await lines(bytes, chunk)).lines).toEqual(bytes.toString("utf8").split("\n"));
    }
  });

  it("reads lines appended while it reads, as a live session's log grows", async () => {
    const path = join(dir, "live.jsonl");
    writeFileSync(path, "a\n");
    const got: string[] = [];
    await forEachLine(path, (l) => {
      got.push(l);
      if (l === "a") appendFileSync(path, "b\nc");
    });
    expect(got).toEqual(["a", "b", "c"]);
  });

  it("rejects with the file error for a missing file", async () => {
    await expect(forEachLine(join(dir, "missing.jsonl"), () => {})).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("passes on an error thrown by the line callback", async () => {
    const path = join(dir, "g.jsonl");
    writeFileSync(path, "a\nb\n");
    await expect(
      forEachLine(path, () => {
        throw new TypeError("boom");
      }),
    ).rejects.toThrow("boom");
  });
});
