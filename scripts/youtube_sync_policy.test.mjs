import assert from "node:assert/strict";
import {test} from "node:test";
import {targetPosition, newerSnapshot, correction, playbackStatus} from "../lib/review_project_web/hologram/spikes/youtube_sync_policy.mjs";

test("projection includes network/delivery delay and uses no wall clock", () => {
  const snapshot = {position: 10, playing: true, server_time_ms: 100_000};
  assert.equal(targetPosition(snapshot, 2500, 98_000), 10.5);
  assert.equal(targetPosition({...snapshot, playing: false}, 2500, 98_000), 10);
  assert.equal(targetPosition(snapshot, 500, 98_000), 10, "negative estimated transit cannot rewind");
});

test("older revisions and delayed same-revision samples cannot rewind state", () => {
  const current = {revision: 5, server_time_ms: 100};
  assert.equal(newerSnapshot(current, {revision: 4, server_time_ms: 200}), false);
  assert.equal(newerSnapshot(current, {revision: 5, server_time_ms: 99}), false);
  assert.equal(newerSnapshot(current, {revision: 5, server_time_ms: 101}), true);
  assert.equal(newerSnapshot(current, {revision: 6, server_time_ms: 100}), true);
});

test("drift correction has tolerance and cooldown, and leaves buffering media alone", () => {
  const base = {target: 10, position: 8, playing: true, state: 1, now: 4000, lastSeek: 0};
  assert.deepEqual(correction(base), {seek: 10, transport: null});
  assert.equal(correction({...base, position: 9.5}).seek, null);
  assert.equal(correction({...base, lastSeek: 2000}).seek, null);
  assert.deepEqual(correction({...base, state: 3}), {seek: null, transport: null});
  assert.equal(correction({...base, state: 3, lastSeek: 3500, force: true}).seek, 10,
    "A new authoritative seek can escape a stalled buffering operation once");
  assert.deepEqual(correction({...base, state: 2}), {seek: 10, transport: "play"});
  assert.deepEqual(correction({...base, playing: false, position: 9.5}), {seek: 10, transport: "pause"});
});
test("enabled paused playback tells the host to start the room and guests to wait", () => {
  const sample = {connected: true, ready: true, enabled: true, playing: false, state: "cued"};
  assert.match(playbackStatus({...sample, role: "host"}), /room is paused: click Play for everyone/);
  assert.match(playbackStatus({...sample, role: "guest"}), /waiting for the host/);
  assert.match(playbackStatus({...sample, error: "timeout", ready: false}), /playback failed/);
  assert.equal(correction({target: 0, position: 0, playing: false, state: -1, now: 100, lastSeek: 0}).transport, null);
});
