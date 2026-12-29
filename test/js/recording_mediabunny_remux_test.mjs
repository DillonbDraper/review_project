import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readFile, open, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {ChunkSource, remuxWebM} from "../../assets/js/recording/mediabunny-remux.mjs";

// Independent real encoder/decoder validation, not just a parser testing itself.
test("remuxes native payloads unchanged, builds usable indexes, and repairs truncated tails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "review-remux-"));
  try {
    const original = join(directory, "original.webm");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=96x64:rate=30:duration=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      "-c:v",
      "libvpx",
      "-deadline",
      "realtime",
      "-g",
      "15",
      "-c:a",
      "libopus",
      "-cluster_time_limit",
      "500",
      "-live",
      "1",
      original,
    ]);
    const bytes = await readFile(original);
    const hashes = (file) =>
      JSON.parse(
        execFileSync(
          "ffprobe",
          [
            "-v",
            "error",
            "-show_packets",
            "-show_data_hash",
            "sha256",
            "-show_entries",
            "packet=stream_index,pts_time,dts_time,data_hash",
            "-of",
            "json",
            file,
          ],
          {encoding: "utf8"},
        ),
      ).packets.map(({stream_index, pts_time, dts_time, data_hash}) => ({
        stream_index,
        pts_time,
        dts_time,
        data_hash,
      }));
    const before = hashes(original);
    for (const cut of [0, 1, 7, 91, 1024, Math.floor(bytes.length / 3)]) {
      const body = bytes.subarray(0, bytes.length - cut),
        parts = [];
      // Force element headers/payloads to cross durable chunk boundaries.
      for (let i = 0; i < body.length; i += 997) parts.push(new Blob([body.subarray(i, i + 997)]));
      const source = await ChunkSource.open(parts.length, async (i) => parts[i]);
      const path = join(directory, `repaired-${cut}.webm`),
        handle = await open(path, "w");
      let offset = 0;
      const writer = {
        write: async (data) => {
          const b = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
          await handle.write(b, 0, b.length, offset);
          offset += b.length;
        },
        seek: async (n) => {
          offset = n;
        },
        truncate: async (n) => handle.truncate(n),
      };
      const videoTimes = [];
      let result;
      try {
        result = await remuxWebM(source, writer, {onVideoTime: (ms) => videoTimes.push(ms)});
      } finally {
        await handle.close();
      }
      assert(result.keyframes >= 2);
      assert(result.duration_ms > 800 && result.duration_ms < 2100);
      assert.equal(result.bytes, (await readFile(path)).length);
      const after = hashes(path);
      assert.deepEqual(
        videoTimes,
        after.filter((p) => p.stream_index === 0).map((p) => Math.round(Number(p.pts_time) * 1000)),
      );
      // Muxers may interleave tracks differently. Compare decode order per track.
      for (const stream of [0, 1]) {
        const a = after.filter((p) => p.stream_index === stream),
          b = before.filter((p) => p.stream_index === stream);
        if (!cut) assert.deepEqual(a, b, "A complete remux must preserve every encoded packet and timestamp");
        else {
          assert(a.length <= b.length);
          assert.deepEqual(a, b.slice(0, a.length), "Repair may only remove the incomplete tail");
        }
      }
      const decoded = spawnSync("ffmpeg", ["-v", "error", "-i", path, "-f", "null", "-"], {encoding: "utf8"});
      assert.equal(decoded.status, 0);
      assert.equal(decoded.stderr, "");
      // Seek near EOF through the rebuilt cue table and decode a video frame.
      const seek = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-ss",
        String(result.last_video_ms / 1000 - 0.15),
        "-i",
        path,
        "-frames:v",
        "1",
        "-an",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ]);
      assert.equal(seek.length, 96 * 64 * 3);
    }
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test("refuses missing chunks and input without a complete WebM header", async () => {
  await assert.rejects(() => ChunkSource.open(1, async () => null), /Missing recording chunk/);
  const source = await ChunkSource.open(1, async () => new Blob([new Uint8Array([0x1a, 0x45])]));
  await assert.rejects(() => remuxWebM(source, {}), /unsupported|unrecognizable/i);
});
