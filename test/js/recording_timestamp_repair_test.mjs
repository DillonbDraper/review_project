import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, rm, readFile, writeFile, stat, open, unlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {repairVideoTimestamps} from "../../assets/js/recording/timestamp-repair.mjs";
import {remuxWebM} from "../../assets/js/recording/mediabunny-remux.mjs";

async function remuxRecordingFile(input, path, options) {
  if (resolve(input) === resolve(path)) throw Error("Never overwrite the original recording");
  const source = await open(input, "r");
  let destination;
  try {
    destination = await open(path, "wx");
    const {size} = await source.stat();
    let offset = 0;
    return await remuxWebM(
      {
        size,
        async read(start, length) {
          if (length > 1024 * 1024) throw Error("Read exceeds bounded file window");
          const data = new Uint8Array(length),
            {bytesRead} = await source.read(data, 0, length, start);
          if (bytesRead !== length) throw Error("Unexpected source EOF");
          return data;
        },
      },
      {
        async seek(at) {
          offset = at;
        },
        async write(data) {
          // FileHandle writes may be partial.
          let written = 0;
          while (written < data.length) {
            const {bytesWritten} = await destination.write(data, written, data.length - written, offset);
            if (!bytesWritten) throw Error("Incomplete file write");
            written += bytesWritten;
            offset += bytesWritten;
          }
        },
        truncate: (n) => destination.truncate(n),
      },
      options,
    );
  } catch (error) {
    if (destination) await unlink(path).catch(() => {});
    throw error;
  } finally {
    await source.close();
    await destination?.close();
  }
}

const options = {timestampPolicy: "bounded-video-ms-v1"};
const packets = async function* (times) {
  for (const ms of times)
    yield {
      timestamp: ms / 1000,
      clone({timestamp}) {
        return {timestamp};
      },
    };
};
const repaired = async (times) => {
  const stats = {},
    out = [];
  for await (const p of repairVideoTimestamps(packets(times), stats)) out.push(p.timestamp * 1000);
  return {out, stats};
};

test("repairs only local equal timestamps; preserves genuine capture gaps and the final clock", async () => {
  const {out, stats} = await repaired([0, 33, 33, 33, 67, 100, 9000, 9033, 9033, 9067]);
  assert.deepEqual(out, [0, 33, 34, 35, 67, 100, 9000, 9033, 9034, 9067]);
  assert.equal(stats.repaired_packets, 3);
  assert.equal(stats.repaired_runs, 2);
  assert.equal(stats.max_shift_ms, 2);
});
test("refuses crowded, excessive, backwards, submillisecond and unbounded tail repairs", async () => {
  for (const times of [
    [0, 0, 1, 33],
    [0, 0, 0, 0, 33],
    [0, 33, 32],
    [0, 33.1, 67],
    [0, 33, 33],
  ])
    await assert.rejects(() => repaired(times), /room|bound|Backwards|millisecond/);
  await assert.rejects(async () => {
    for await (const _ of repairVideoTimestamps(packets([0, 33]), {}, {maxShiftMs: 100})) {
    }
  }, /bound/);
});
test("native duplicate fixture: full and crash-truncated exports preserve all complete packet payloads and audio timing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "review-timestamp-repair-"));
  try {
    const input = join(dir, "original.webm");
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
      "-vf",
      "setpts=if(eq(N\\,10)\\,PREV_OUTPTS\\,PTS)",
      "-fps_mode:v",
      "passthrough",
      "-enc_time_base:v",
      "1:1000",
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
      input,
    ]);
    const probe = (p) =>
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
            "packet=stream_index,pts_time,dts_time,data_hash,side_data_list",
            "-of",
            "json",
            p,
          ],
          {encoding: "utf8"},
        ),
      ).packets;
    const before = probe(input),
      bytes = await readFile(input),
      video = before.filter((p) => p.stream_index === 0);
    assert.equal(video[9].pts_time, video[10].pts_time);
    for (const cut of [0, 1, 91, 1024, Math.floor(bytes.length / 3)]) {
      const source = join(dir, `source-${cut}.webm`),
        preserved = join(dir, `preserved-${cut}.webm`),
        output = join(dir, `repaired-${cut}.webm`);
      await writeFile(source, bytes.subarray(0, bytes.length - cut));
      await remuxRecordingFile(source, preserved);
      const result = await remuxRecordingFile(source, output, options),
        a = probe(output),
        b = probe(preserved);
      assert.equal(result.timestamp_repair.repaired_packets, 1);
      assert.equal(result.timestamp_repair.max_shift_ms, 1);
      for (const stream of [0, 1]) {
        const actual = a.filter((p) => p.stream_index === stream),
          prior = b.filter((p) => p.stream_index === stream);
        assert.equal(actual.length, prior.length);
        for (let i = 0; i < actual.length; i++) {
          const expected = {...prior[i]};
          if (stream === 0 && i === 10) {
            expected.pts_time = "0.301000";
            expected.dts_time = "0.301000";
          }
          assert.deepEqual(actual[i], expected, "Only the bounded video timestamp may change");
        }
      }
      const decoded = spawnSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-i",
          output,
          "-fps_mode:v",
          "passthrough",
          "-enc_time_base:v",
          "demux",
          "-f",
          "null",
          "-",
        ],
        {encoding: "utf8"},
      );
      assert.equal(decoded.status, 0);
      assert.equal(decoded.stderr, "");
      // Reapplying repair is a no-op, including after actual tail truncation.
      const twice = join(dir, `twice-${cut}.webm`),
        again = await remuxRecordingFile(output, twice, options);
      assert.equal(again.timestamp_repair.repaired_packets, 0);
      assert.deepEqual(probe(twice), a);
    }
    await assert.rejects(() => remuxRecordingFile(input, input, options), /overwrite/);
    await assert.rejects(
      () => remuxRecordingFile(input, join(dir, "bad.webm"), {timestampPolicy: "unknown"}),
      /policy/,
    );
    await assert.rejects(
      () => stat(join(dir, "bad.webm")),
      (error) => error.code === "ENOENT",
      "Failed output must be removed",
    );
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
