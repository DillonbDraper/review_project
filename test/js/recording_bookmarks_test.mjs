import {test} from "node:test";
import assert from "node:assert/strict";
import {
  bookmarkFrames,
  recordingBookmarks,
  bookmarkTarget,
  seekBookmark,
} from "../../assets/js/recording/bookmarks.mjs";
const marks = [
  {id: "early", recording_ms: 100},
  {id: "tail", recording_ms: 1007},
];

test("a variable-rate WebM seeks to the closest encoded frame and keeps the original events", () => {
  const times = [44760.307, 44729, 44730, 44760.307, 44748.5, 44800, 44000];
  const events = times.map((recording_ms) => ({recording_ms}));
  const {frames, observe} = bookmarkFrames(events);
  for (const ms of [44695, 44729, 44768, 44795]) observe(ms);
  const result = recordingBookmarks(events, {
    frames,
    durationMs: 44827,
    lastVideoMs: 44795,
    interrupted: true,
  });
  assert.deepEqual(
    result.map((b) => b.recording_ms),
    times,
  );
  assert.deepEqual(
    result.map((b) => b.seek_ms),
    [44768.1, 44729.1, 44729.1, 44768.1, 44768.1, null, 44695.1],
  );
  assert.equal(result[5].seek_unavailable_reason, "media_not_recovered");
});

test("normal completion retains late events and seeks to the final displayable frame", () => {
  const result = recordingBookmarks(marks, {durationMs: 1033, lastVideoMs: 1000, captureEndMs: 1010});
  assert.deepEqual(marks, [
    {id: "early", recording_ms: 100},
    {id: "tail", recording_ms: 1007},
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[1].recording_ms, 1007);
  assert.equal(result[1].seek_status, "clamped_to_end");
  assert.equal(result[1].seek_ms, 1000.1);
  assert(result.every((b) => b.seek_ms < 1033));
});

test("crash recovery retains saved events and marks lost media unavailable", () => {
  const result = recordingBookmarks(marks, {
    durationMs: 800,
    lastVideoMs: 780,
    captureEndMs: 1010,
    interrupted: true,
  });
  assert.equal(result.length, marks.length);
  assert.equal(result[0].seek_status, "available");
  assert.equal(result[1].recording_ms, 1007);
  assert.equal(result[1].seek_status, "unavailable");
  assert.equal(result[1].seek_ms, null);
  assert.equal(result[1].seek_unavailable_reason, "media_not_recovered");
  assert.equal(bookmarkTarget(result[1], {}), null);
});

test("older sidecars clamp to their playable boundary without changing event timestamps", () => {
  const manifest = {duration_ms: 1000, export: {remux: {last_video_ms: 1000}, interrupted: false}};
  const mark = {recording_ms: 999.98};
  assert(bookmarkTarget(mark, manifest) < 1000);
  assert.equal(mark.recording_ms, 999.98);
});

test("an early presentation can be corrected twice without chasing later pictures", () => {
  const callbacks = [];
  const video = {
    duration: 20,
    pause() {
      this.paused = true;
    },
    requestVideoFrameCallback(fn) {
      return callbacks.push(fn) - 1;
    },
    cancelVideoFrameCallback(i) {
      callbacks[i] = null;
    },
  };
  const show = (pts) => callbacks.shift()(0, {mediaTime: pts / 1000});
  seekBookmark(video, 17471.1, 17471.59);
  assert.equal(video.currentTime, 17471.1 / 1000);
  show(17406);
  assert.equal(video.currentTime, 17496.1 / 1000);
  show(17406);
  assert.equal(video.currentTime, 17521.1 / 1000);
  assert.equal(callbacks.length, 0);
  seekBookmark(video, 17471.1, 17471.59);
  show(17471);
  assert.equal(callbacks.length, 0);
});

test("correction respects superseding bookmarks, playback and manual scrubs", () => {
  let frame;
  const video = {
    duration: 10,
    pause() {
      this.paused = true;
    },
    requestVideoFrameCallback(fn) {
      frame = fn;
      return 0;
    },
    cancelVideoFrameCallback() {
      frame = null;
    },
  };
  const cancel = seekBookmark(video, 1400, 1400);
  cancel();
  assert.equal(frame, null);
  seekBookmark(video, 1400, 1400);
  video.currentTime = 8;
  frame(0, {mediaTime: 1.32});
  assert.equal(video.currentTime, 8);
  seekBookmark(video, 1400, 1400);
  video.paused = false;
  frame(0, {mediaTime: 1.32});
  assert.equal(video.currentTime, 1.4);
});

test("24-fps seeking preserves original event time and recovered lost-target semantics", () => {
  const marks = [
    {id: "a", recording_ms: 101},
    {id: "lost", recording_ms: 990},
  ];
  const result = recordingBookmarks(marks, {durationMs: 900, lastVideoMs: 850, interrupted: true, fps: 24});
  assert.equal(result[0].recording_ms, 101);
  assert.equal(result[0].seek_ms, 125.1);
  assert.equal(result[1].recording_ms, 990);
  assert.equal(result[1].seek_ms, null);
  assert.equal(result[1].seek_unavailable_reason, "media_not_recovered");
});
