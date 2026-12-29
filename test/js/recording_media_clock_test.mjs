import {test} from "node:test";
import assert from "node:assert/strict";
import {offsetEstimator, audioAligner, localPictureClock} from "../../assets/js/recording/media-clock.mjs";
const block = (frame, frames, channels = 2) => {
  const data = new Float32Array(frames * channels);
  for (let c = 0; c < channels; c++)
    for (let i = 0; i < frames; i++) data[c * frames + i] = c * 10000 + frame + i;
  return {frame, frames, data};
};
const values = (part, channels = 2) =>
  Array.from({length: channels}, (_, c) =>
    Array.from(part.data.subarray(c * part.frames, (c + 1) * part.frames)),
  );

test("picture timestamps track the render sample even when capture latency changes", () => {
  const clock = localPictureClock();
  // Each picture is 300 ms ahead of the recording in the source. Vary
  // capture scheduling, output latency and how far the playhead has advanced.
  assert.equal(clock.stamp(961, 1012, 1312, 1300, 1), 1000);
  assert.equal(clock.stamp(1980, 2031, 2331, 2300, 1), 2000);
  assert.equal(clock.stamp(2930, 2985, 3285, 3300, 1), 3000);
  assert.equal(clock.audit.mapped, 3);
});

test("a seek or rate change maps from the new playhead without carrying over a previous offset", () => {
  const clock = localPictureClock();
  assert.equal(clock.stamp(9980, 10020, 80040, 80000, 2), 10000);
  assert.equal(clock.stamp(10980, 11020, 5010, 5000, 0.5), 11000);
  assert.equal(clock.stamp(12000, 12040, 500, 80000, 1), 12000);
  assert.equal(clock.stamp(13000, 13040, 900, 900, 0), 13000);
  assert.equal(clock.stamp(14000), 14000);
  assert.deepEqual(clock.audit, {mapped: 2, fallback: 3, clamped: 0});
});

test("invalid rates and projections outside the recording fall back to elapsed time", () => {
  const clock = localPictureClock();
  assert.equal(clock.stamp(2.9, 15, 30, 10, 1), 2);
  assert.equal(clock.stamp(100, 140, 30, 10, Infinity), 100);
  assert.equal(clock.stamp(200, 240, 30, 100, 1), 200);
  assert.equal(clock.audit.fallback, 3);
});

test("repeated pictures and returning to the regular clock keep WebM ticks increasing", () => {
  const clock = localPictureClock();
  assert.equal(clock.stamp(100, 150, 0, 0, 1), 150);
  assert.equal(clock.stamp(130, 180, 30, 0, 1), 151);
  assert.equal(clock.stamp(145), 152);
  assert.equal(clock.lastMs, 152);
  assert.equal(clock.stamp(190), 190);
  assert.equal(clock.audit.clamped, 2);
});

test("blocks before recording zero are trimmed sample-exactly per channel", () => {
  const a = audioAligner(1500, 2);
  assert.deepEqual(a.push(block(0, 1024)), []);
  const [part] = a.push(block(1024, 1024));
  assert.equal(part.frame, 0);
  assert.equal(part.frames, 548);
  const [left, right] = values(part);
  assert.equal(left[0], 1500);
  assert.equal(left.at(-1), 2047);
  assert.equal(right[0], 11500);
  const [next] = a.push(block(2048, 1024));
  assert.equal(next.frame, 548);
  assert.equal(a.audit.discontinuities, 0);
  assert.equal(a.audit.trimmed_frames, 1500);
});

test("a first block after zero is preceded by silence so audio starts at zero", () => {
  const a = audioAligner(1000, 1),
    parts = a.push(block(1200, 1024, 1));
  assert.deepEqual(
    parts.map((p) => [p.frame, p.frames]),
    [
      [0, 200],
      [200, 1024],
    ],
  );
  assert.ok(parts[0].data.every((x) => x === 0));
  assert.equal(a.audit.discontinuities, 0);
});

test("a later hole is filled and an overlap trimmed, both counted; timestamps stay contiguous", () => {
  const a = audioAligner(0, 1),
    frames = [];
  for (const b of [block(0, 1024, 1), block(1280, 1024, 1), block(2048, 1024, 1)])
    for (const p of a.push(b)) frames.push([p.frame, p.frames]);
  // 0-1023, silence 1024-1279, 1280-2303, then 2304-3071 from the overlapping block.
  assert.deepEqual(frames, [
    [0, 1024],
    [1024, 256],
    [1280, 1024],
    [2304, 768],
  ]);
  assert.equal(a.audit.discontinuities, 2);
  for (let i = 1; i < frames.length; i++) assert.equal(frames[i][0], frames[i - 1][0] + frames[i - 1][1]);
});

test("offset estimate rejects a single bad reading and follows slow drift", () => {
  const e = offsetEstimator();
  for (let i = 0; i < 40; i++) e.add(100 + (i % 2 ? 0.8 : -0.8));
  assert.ok(Math.abs(e.offset - 100) < 0.5);
  e.add(160);
  assert.ok(Math.abs(e.offset - 100) < 0.5, "single outlier moved the estimate");
  // 40 ppm drift read every 250 ms: 0.01 ms per reading for 20 minutes.
  let truth = 100;
  for (let i = 0; i < 4800; i++) {
    truth += 0.01;
    e.add(truth + (i % 2 ? 1 : -1));
  }
  assert.ok(Math.abs(e.offset - truth) < 0.5, `lag ${truth - e.offset}`);
});

test("the render position uses the same zero sample as the audio tap", async () => {
  const {outputClock} = await import("../../assets/js/recording/media-clock.mjs");
  const context = {
    sampleRate: 48000,
    currentTime: 2.05,
    getOutputTimestamp: () => ({contextTime: 2, performanceTime: 500}),
  };
  const clock = outputClock(context);
  try {
    const anchor = clock.anchor(500.004);
    assert.equal(anchor.zero_frame, 96000);
    assert.ok(Math.abs(clock.renderMs() - 50) < 1e-6);
    assert.equal(clock.recordingMs(500.004), 0);
  } finally {
    clock.stop();
  }
});

test("recording zero waits for valid output timestamps instead of locking into the fallback", async () => {
  const {outputClock} = await import("../../assets/js/recording/media-clock.mjs");
  let calls = 0;
  const context = {
    sampleRate: 48000,
    currentTime: 5,
    baseLatency: 0,
    outputLatency: 0,
    getOutputTimestamp() {
      calls++;
      return calls <= 4
        ? {contextTime: 0, performanceTime: 0}
        : {contextTime: 10, performanceTime: performance.now() - 100};
    },
  };
  const clock = outputClock(context, {warmupMs: 2});
  try {
    const ready = await clock.ready({readings: 5, timeoutMs: 2000});
    assert.equal(ready.mapping, "output-timestamp");
    assert.ok(ready.readings >= 5);
    clock.anchor(performance.now());
    assert.equal(clock.diagnostics().mapping, "output-timestamp");
  } finally {
    clock.stop();
  }
});

test("the fallback is used only when no output timestamp arrives in time", async () => {
  const {outputClock} = await import("../../assets/js/recording/media-clock.mjs");
  const context = {
    sampleRate: 48000,
    currentTime: 5,
    baseLatency: 0.01,
    outputLatency: 0.02,
    getOutputTimestamp: () => ({contextTime: 0, performanceTime: 0}),
  };
  const clock = outputClock(context, {warmupMs: 2});
  try {
    const ready = await clock.ready({readings: 5, timeoutMs: 50});
    assert.equal(ready.mapping, "current-time");
    clock.anchor(performance.now());
    assert.ok(Number.isFinite(clock.recordingMs()));
  } finally {
    clock.stop();
  }
});
