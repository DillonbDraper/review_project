import {test} from "node:test";
import assert from "node:assert/strict";
import {DirectRecorder} from "../../assets/js/recording/direct-recorder.mjs";
test("explicit frame timestamps use one WebM tick without filling genuine capture gaps", () => {
  const frames = [],
    r = {state: "recording", fps: 30, audit: {}, video: {add: (...args) => frames.push(args)}};
  for (const time of [0.0001, 0.0003, 0.0331, 2.02]) DirectRecorder.prototype.addFrame.call(r, time);
  assert.deepEqual(
    frames.map((f) => f[0]),
    [0, 0.033, 2.02],
  );
  assert.equal(r.audit.same_tick_frames_skipped, 1);
});
test("submillisecond times on opposite sides of a tick remain distinct", () => {
  const frames = [],
    r = {state: "recording", fps: 30, audit: {}, video: {add: (time) => frames.push(time)}};
  for (const time of [1.00049, 1.00051]) DirectRecorder.prototype.addFrame.call(r, time);
  assert.deepEqual(frames, [1, 1.001]);
});
test("stopped recording cannot submit another canvas frame", () => {
  const r = {
    state: "inactive",
    video: {
      add() {
        assert.fail("Frame submitted after stop");
      },
    },
  };
  DirectRecorder.prototype.addFrame.call(r, 3);
});
