// Reads a text file line by line in fixed-size chunks, so a multi-gigabyte coding-agent log is never
// held in memory (or in one string, which V8 caps near 512 MB) at once.
import { open } from "node:fs/promises";

const CHUNK_BYTES = 1 << 20;
const MIN_CHUNK_BYTES = 64 << 10;

/**
 * Calls `onLine` with each line of `path`, decoded as UTF-8 and without its "\n", the same lines
 * `text.split("\n")` gives (a trailing "" after a final newline included). `onBytes` hears each chunk
 * as it is read, for progress. Splitting on the 0x0A byte is safe in UTF-8: it never occurs inside a
 * multi-byte character.
 */
export async function forEachLine(
  path: string,
  onLine: (line: string) => void,
  onBytes?: (bytes: number) => void,
  chunkBytes = CHUNK_BYTES,
): Promise<void> {
  const fh = await open(path, "r");
  try {
    // Most sub-agent transcripts are a few KB; a full chunk for each would churn memory across thousands of them.
    // The floor keeps a file that is empty at open but still being written from being read a byte at a time.
    const size = (await fh.stat()).size;
    const buf = Buffer.allocUnsafe(Math.max(1, Math.min(chunkBytes, Math.max(MIN_CHUNK_BYTES, size + 1))));
    let carry: Buffer[] = [];
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      onBytes?.(bytesRead);
      const chunk = buf.subarray(0, bytesRead);
      let start = 0;
      for (let nl = chunk.indexOf(10, start); nl !== -1; nl = chunk.indexOf(10, start)) {
        if (carry.length > 0) {
          carry.push(chunk.subarray(start, nl));
          onLine(Buffer.concat(carry).toString("utf8"));
          carry = [];
        } else {
          onLine(chunk.toString("utf8", start, nl));
        }
        start = nl + 1;
      }
      // buf is reused for the next read, so the unfinished line is copied out of it.
      if (start < bytesRead) carry.push(Buffer.from(chunk.subarray(start)));
    }
    onLine(carry.length > 0 ? Buffer.concat(carry).toString("utf8") : "");
  } finally {
    await fh.close();
  }
}
