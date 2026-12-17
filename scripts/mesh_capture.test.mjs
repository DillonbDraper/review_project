import test from "node:test";
import assert from "node:assert/strict";
import {captureDevices} from "../lib/review_project_web/hologram/spikes/mesh_capture.mjs";
const track = kind => ({kind, stopped: false, stop() { this.stopped = true; }});
const error = (name, message = "The object can not be found here.") => Object.assign(new Error(message), {name});

test("missing camera preserves a working microphone and explains the affected device", async () => {
  const microphone = track("audio");
  const result = await captureDevices("both", async ({audio}) => {
    if (audio) return {getTracks: () => [microphone]};
    throw error("NotFoundError");
  });
  assert.deepEqual(result.tracks, [microphone]);
  assert.equal(microphone.stopped, false);
  assert.match(result.warnings.join(""), /Camera: no usable camera.*NotFoundError/);
});

test("microphone-only mode never requests the camera", async () => {
  const result = await captureDevices("microphone", async request => {
    assert.equal(request.video, false);
    assert.ok(request.audio);
    return {getTracks: () => [track("audio")]};
  });
  assert.equal(result.tracks.length, 1);
  assert.deepEqual(result.warnings, []);
});

test("microphone denial still allows a camera; both failures identify each device", async () => {
  const result = await captureDevices("both", async ({video}) => {
    if (video) return {getTracks: () => [track("video")]};
    throw error("NotAllowedError");
  });
  assert.equal(result.tracks[0].kind, "video");
  assert.match(result.warnings.join(""), /Microphone: access was denied/);
  await assert.rejects(captureDevices("both", async () => { throw error("NotFoundError"); }), /Microphone:.*Camera:/);
});

test("stop/leave during acquisition releases acquired devices and skips further requests", async () => {
  const microphone = track("audio");
  let cancelled = false, requests = 0;
  const result = await captureDevices("both", async () => {
    requests++; cancelled = true;
    return {getTracks: () => [microphone]};
  }, () => cancelled);
  assert.equal(result, null);
  assert.equal(requests, 1);
  assert.equal(microphone.stopped, true);
});
