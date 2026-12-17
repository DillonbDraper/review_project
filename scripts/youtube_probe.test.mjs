// Deterministic facade tests. These do not establish real YouTube playback.
import assert from "node:assert/strict";
import {test} from "node:test";
import {setImmediate as flush} from "node:timers/promises";
import {create, control, destroy, videoId, playerError} from "../lib/review_project_web/hologram/spikes/youtube_probe.mjs";

test("YouTube URLs are restricted to supported providers and individual videos", () => {
  for (const source of ["M7lc1UVf-VE", " https://www.youtube.com/watch?v=M7lc1UVf-VE&t=12 ",
    "https://youtu.be/M7lc1UVf-VE?si=test", "https://m.youtube.com/shorts/M7lc1UVf-VE",
    "https://www.youtube.com/embed/M7lc1UVf-VE", "https://youtube.com/live/M7lc1UVf-VE"]) {
    assert.equal(videoId(source), "M7lc1UVf-VE");
  }
  for (const source of ["", "bad", "javascript:alert(1)", "https://evil.example/watch?v=M7lc1UVf-VE",
    "https://youtube.com.evil.example/watch?v=M7lc1UVf-VE", "https://youtube.com/playlist?list=abc",
    "https://youtu.be/M7lc1UVf-VE/extra", "https://youtube.com/watch?v=short"]) {
    assert.throws(() => videoId(source));
  }
});

test("player errors explain unavailable, embedding-disabled, and unidentified clients", () => {
  assert.match(playerError(100), /unavailable/);
  assert.match(playerError(101), /does not allow embedded/);
  assert.equal(playerError(150), playerError(101));
  assert.match(playerError(153), /referrer/);
  assert.match(playerError(999), /999/);
});

test("facade controls and cleanup survive player failures and async replacement", async t => {
  const listeners = new Set();
  const observers = new Set();
  const players = [];
  const snapshots = [];
  const host = {isConnected: true, dataset: {}, children: [], replaceChildren(...nodes) { this.children = nodes; }};
  const source = {value: "M7lc1UVf-VE"};
  const seconds = {value: "12"};
  let sdkScript;
  globalThis.document = {
    documentElement: {},
    head: {append(script) { sdkScript = script; }},
    createElement: () => ({style: {}, remove() { this.removed = true; }}),
    getElementById: id => ({"youtube-player-host": host, "youtube-source": source, "youtube-seconds": seconds})[id],
  };
  globalThis.location = {origin: "https://localhost:4001"};
  globalThis.addEventListener = (_event, callback) => listeners.add(callback);
  globalThis.removeEventListener = (_event, callback) => listeners.delete(callback);
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  };
  globalThis.Hologram = {dispatchAction(_action, _target, data) { snapshots.push(data); }};
  class Player {
    constructor(frame, {events}) {
      this.events = events;
      this.frame = frame;
      this.position = 0;
      players.push(this);
      queueMicrotask(() => events.onReady());
    }
    getCurrentTime() { return this.position; }
    getDuration() { return 120; }
    playVideo() { this.plays = (this.plays || 0) + 1; this.events.onStateChange({data: 1}); }
    pauseVideo() { this.events.onStateChange({data: 2}); }
    seekTo(seconds) { this.position = seconds; }
    cueVideoById(id) { this.video = id; queueMicrotask(() => this.events.onStateChange({data: 5})); }
    destroy() { this.destroyed = true; }
  }
  globalThis.YT = {Player};
  let id;
  t.after(() => { if (id) destroy(id); });

  id = create();
  await flush();
  assert.equal(snapshots.at(-1).ready, true);
  assert.match(players[0].frame.src, /origin=https%3A%2F%2Flocalhost%3A4001/);
  assert.equal(players[0].frame.referrerPolicy, "strict-origin-when-cross-origin");
  players[0].events.onAutoplayBlocked();
  assert.equal(snapshots.at(-1).blocked, true);
  control(id, "play");
  assert.equal(snapshots.at(-1).blocked, false);
  assert.equal(snapshots.at(-1).player_state, "playing");
  control(id, "pause");
  assert.equal(snapshots.at(-1).player_state, "paused");
  control(id, "seek");
  assert.equal(snapshots.at(-1).position, 12);
  seconds.value = "";
  control(id, "seek");
  assert.match(snapshots.at(-1).error, /non-negative/);
  assert.equal(players[0].position, 12);
  players[0].events.onError({data: 101});
  assert.match(snapshots.at(-1).error, /does not allow embedded/);
  source.value = "https://youtu.be/aqz-KE-bpKQ";
  control(id, "cue");
  assert.equal(snapshots.at(-1).video_id, "aqz-KE-bpKQ");
  assert.equal(snapshots.at(-1).error, "");
  assert.equal(snapshots.at(-1).ready, false, "Play is disabled while the replacement video is being cued");
  control(id, "play");
  assert.equal(players[0].plays, 1, "Do not lose a Play request inside an unfinished provider cue");
  await flush();
  assert.equal(snapshots.at(-1).ready, true);

  const old = id;
  id = create();
  await flush();
  assert.equal(players[0].destroyed, true);
  assert.equal(listeners.size, 1);
  assert.equal(observers.size, 1);
  const count = snapshots.length;
  control(old, "play");
  players[0].events.onError({data: 100});
  assert.equal(snapshots.length, count, "disposed callbacks cannot update the replacement");
  host.isConnected = false;
  [...observers][0].callback();
  assert.equal(players[1].destroyed, true);
  assert.equal(listeners.size, 0);
  assert.equal(observers.size, 0);
  assert.equal(host.children.length, 0);

  host.isConnected = true;
  globalThis.YT = undefined;
  // Exercise failure before the shared SDK loader has resolved successfully.
  const retryProbe = await import("../lib/review_project_web/hologram/spikes/youtube_probe.mjs?retry");
  const baselineListeners = listeners.size;
  const failed = retryProbe.create();
  await flush();
  sdkScript.onerror();
  await flush();
  assert.equal(snapshots.at(-1).ready, false);
  assert.match(snapshots.at(-1).error, /could not load/);
  assert.equal(sdkScript.removed, true);
  retryProbe.destroy(failed);
  globalThis.YT = {Player};
  const retried = retryProbe.create();
  await flush();
  assert.equal(snapshots.at(-1).ready, true);
  retryProbe.destroy(retried);
  assert.equal(listeners.size, baselineListeners);
  assert.equal(observers.size, 0);
  assert.equal(host.children.length, 0);

  const beforeCancel = players.length;
  globalThis.YT = undefined;
  id = create();
  await flush();
  destroy(id); // Leave while the external SDK is still loading.
  globalThis.YT = {Player};
  globalThis.onYouTubeIframeAPIReady();
  await flush();
  assert.equal(players.length, beforeCancel, "SDK resolution cannot resurrect a disposed player");
  assert.equal(host.dataset.resources, "0");


});
