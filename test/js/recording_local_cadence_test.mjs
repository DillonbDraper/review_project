import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {deadlineClock} from "../../assets/js/recording/deadline-clock.mjs";
import {localFramePacer} from "../../assets/js/recording/frame-clock.mjs";
// Packet cadence alone can pass while repeated source pictures stay choppy.
// Count changes in the fixture's saved source-frame barcode, including loops.
function sourceCadence(times, counters, begin, end) {
  if (times.length !== counters.length || end <= begin) throw Error("Invalid source cadence interval");
  let previous,
    distinct = 0,
    frames = 0;
  for (let i = 0; i < times.length; i++)
    if (times[i] >= begin && times[i] < end) {
      const current = counters[i];
      if (!frames || current !== previous) distinct++;
      previous = current;
      frames++;
    }
  return {frames, distinct_source_frames: distinct, distinct_source_fps: (distinct * 1000) / (end - begin)};
}

const fixture = new URL(
  "../fixtures/recording/firefox-local-cadence-traces-2026-12-17.json",
  import.meta.url,
);
const {traces} = JSON.parse(readFileSync(fixture, "utf8"));

// Replay identical observed pictures at different initial timer phases.
// Only the verifier sees the barcode. The scheduler sees the browser counter.
function simulate(samples, offset, enabled) {
  let now = offset,
    index = 0,
    timer;
  const pace = localFramePacer(),
    times = [],
    pictures = [];
  const video = {
    isConnected: true,
    readyState: 4,
    getVideoPlaybackQuality: () => ({totalVideoFrames: samples[index][1]}),
  };
  const clock = deadlineClock({
    now: () => now,
    schedule: (fn, ms) => {
      timer = {fn, at: now + ms};
    },
    send() {
      while (samples[index + 1]?.[0] <= now) index++;
      const retry = enabled && pace(video);
      if (!retry) {
        times.push(now);
        pictures.push(samples[index][2]);
      }
      clock.ack({retry});
    },
  });
  while (timer.at < 6000) {
    now = timer.at;
    timer.fn();
  }
  return sourceCadence(times, pictures, 0, 6000).distinct_source_fps;
}

for (const {firefox, samples} of traces) {
  test(
    "Firefox " + firefox + " local playback clears 24 distinct fps across 33 initial timer offsets",
    () => {
      const sweep = (enabled) => Array.from({length: 33}, (_, offset) => simulate(samples, offset, enabled));
      assert(Math.min(...sweep(false)) <= 24, "control must reproduce the original dip");
      assert(Math.min(...sweep(true)) > 24);
    },
  );
}
