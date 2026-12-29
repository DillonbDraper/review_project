import {test} from "node:test";
import assert from "node:assert/strict";
import {ChunkSource} from "../../assets/js/recording/journal-source.mjs";

test("concurrent track reads retain their own byte windows when storage resolves out of order", async () => {
  const chunks = [11, 22].map((value) => new Blob([new Uint8Array(1024 * 1024).fill(value)]));
  const source = await ChunkSource.open(chunks.length, async (i) => chunks[i]);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  source.get = async (i) => {
    if (i === 0) await gate;
    return chunks[i];
  };
  const first = source.read(0, 32),
    second = source.read(1024 * 1024, 32);
  assert.deepEqual(await second, new Uint8Array(32).fill(22));
  release();
  assert.deepEqual(await first, new Uint8Array(32).fill(11));
});
