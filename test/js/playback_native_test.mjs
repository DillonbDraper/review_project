import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlaybackNative } from "../../assets/js/playback_native.mjs";

test("adapter cues before readiness and isolates replaced, suspended and disposed players", async (t) => {
  let now = 100, tick;
  t.mock.method(globalThis, "setInterval", callback => { tick = callback; });
  const prior = globalThis.YT;
  t.after(() => (globalThis.YT = prior));
  const players = [],
    events = [],
    calls = [],
    nativeEvents = [];
  class Player {
    constructor(frame, { events }) {
      this.frame = frame;
      this.events = events;
      this.id = "";
      this.state = -1;
      players.push(this);
    }
    getVideoUrl() {
      return `https://www.youtube.com/watch?v=${this.id}`;
    }
    cueVideoById({ videoId, startSeconds }) {
      this.id = videoId;
      this.state = 5;
      calls.push(["cue", videoId, startSeconds]);
    }
    loadVideoById(start) {
      this.id = start.videoId;
      this.state = 3;
      calls.push(["load", start]);
    }
    getCurrentTime() {
      return 12.5;
    }
    getDuration() {
      return 100;
    }
    getPlayerState() {
      return this.state;
    }
    getVolume() {
      return undefined;
    }
    isMuted() {
      return undefined;
    }
    setVolume(v) {
      calls.push(["volume", v]);
    }
    mute() {
      calls.push(["mute"]);
    }
    unMute() {
      calls.push(["unmute"]);
    }
    playVideo() {
      calls.push(["play"]);
    }
    pauseVideo() {
      calls.push(["pause"]);
    }
    seekTo(p) {
      calls.push(["seek", p]);
    }
    destroy() {
      calls.push(["destroy"]);
    }
  }
  globalThis.YT = { Player };
  const host = {
    dataset: {},
    isConnected: true,
    replaceChildren(...nodes) {
      this.children = nodes;
    },
  };
  const document = {
    hidden: false,
    activeElement: null,
    documentElement: {},
    getElementById: () => host,
    createElement: () => ({ remove() {} }),
    addEventListener() {},
  };
  const env = {
    document,
    CustomEvent,
    dispatchEvent: event => nativeEvents.push(event),
    location: { origin: "https://example.test" },
    performance: { now: () => now },
    Hologram: {
      dispatchAction: (action, target, params) =>
        events.push({ action, target, ...params }),
    },
    MutationObserver: class {
      observe() {}
    },
    requestAnimationFrame: () => {},
    addEventListener() {},
    queueMicrotask: () => {},
  };
  const bridge = createPlaybackNative(env);
  t.after(() => bridge.stop());
  const gen = bridge.start(true);
  await bridge.load(gen, "M7lc1UVf-VE", null, null, null, null, true);
  players[0].events.onReady();
  assert.equal(
    events.at(-1).ready,
    false,
    "onReady alone does not finish video preparation",
  );
  players[0].events.onStateChange();
  assert.equal(events.at(-1).ready, true);
  assert.equal(events.at(-1).generation, gen);
  assert.equal(nativeEvents.at(-1).type, "review:player-sample");
  assert.deepEqual(nativeEvents.at(-1).detail, Object.fromEntries(
    Object.entries(events.at(-1)).filter(([key]) => !["action", "target"].includes(key)),
  ), "the normal component action still receives the complete native sample");
  assert.equal(
    events.at(-1).volume,
    80,
    "undefined SDK audio readings use primitive defaults",
  );
  assert.equal(events.at(-1).muted, true);
  assert.deepEqual(calls.slice(-2), [["mute"], ["cue", "M7lc1UVf-VE", 0]]);
  assert.equal(
    host.children[0].referrerPolicy,
    "strict-origin-when-cross-origin",
  );
  assert.equal(
    new URL(host.children[0].src).searchParams.get("origin"),
    "https://example.test",
  );
  bridge.command(gen, "seek", 30);
  bridge.command(gen, "volume", 25);
  assert.ok(calls.some((c) => c[0] === "seek" && c[1] === 30));
  bridge.command(gen, "mute", false);
  assert.equal(bridge.read().muted, false);
  const frame = host.children[0];
  bridge.load(gen, "M7lc1UVf-VE");
  assert.deepEqual(calls.at(-2), ["unmute"], "without an override the player retains its audio state");
  bridge.load(gen, "aqz-KE-bpKQ", null, null, null, 0, true);
  assert.deepEqual(calls.at(-3), ["volume", 0], "use the room level when reusing the iframe");
  assert.deepEqual(calls.at(-2), ["mute"], "a new selection starts muted on the reused iframe");
  assert.equal(host.children[0], frame, "source changes preserve the iframe");
  assert.equal(events.at(-1).ready, false, "replacement must finish cueing");
  players[0].events.onStateChange();
  assert.equal(events.at(-1).ready, true);
  assert.equal(events.at(-1).video_id, "aqz-KE-bpKQ");
  bridge.command(gen, "play");
  players[0].events.onAutoplayBlocked();
  assert.equal(bridge.read().blocked, true);
  bridge.command(gen, "play");
  players[0].state = 1;
  players[0].events.onStateChange();
  assert.equal(bridge.read().blocked, false);
  players[0].isMuted = () => true;
  now += 300;
  tick();
  assert.deepEqual(calls.at(-1), ["mute"], "refresh the muted speaker once after playback starts");
  bridge.command(gen, "volume", 80);
  assert.deepEqual(calls.slice(-2), [["volume", 80], ["mute"]]);
  players[0].events.onStateChange();
  players[0].isMuted = () => false;
  const beforeUnmute = calls.length;
  now += 300;
  tick();
  assert.equal(calls.length, beforeUnmute, "a native unmute cancels the speaker refresh");
  bridge.suspend();
  assert.equal(nativeEvents.at(-1).type, "review:player-reset");
  const count = events.length;
  players[0].events.onStateChange();
  assert.equal(
    events.length,
    count,
    "suspended player events cannot reach the component",
  );
  assert.deepEqual(calls.at(-1), ["pause"]);
  const replacement = bridge.start(true);
  bridge.command(gen, "play");
  assert.deepEqual(calls.at(-1), ["destroy"]);
  await bridge.load(replacement, "aqz-KE-bpKQ", null, null, null, 37, false);
  players[0].events.onReady();
  assert.equal(events.length, count);
  players[1].events.onReady();
  players[1].events.onStateChange();
  assert.equal(bridge.read().muted, false, "a late join honors a room unmute");
  assert.deepEqual(calls.at(-2), ["unmute"]);
  assert.equal(events.at(-1).video_id, "aqz-KE-bpKQ");
  const recoveredId = "aqz-KE-bpKQ";
  await bridge.load(replacement, recoveredId, null, null, {playing: true, position: 82.3});
  const recovering = players.at(-1);
  assert.notEqual(recovering, players[1]);
  assert.equal(new URL(recovering.frame.src).searchParams.get("start"), "82");
  recovering.events.onReady();
  assert.deepEqual(calls.at(-1), ["play"]);
  recovering.id = recoveredId; // The embed URL selected this video.
  assert.equal(bridge.read().ready, false);
  recovering.state = 1;
  recovering.events.onStateChange();
  players[1].events.onError({data: 5});
  assert.equal(bridge.read().ready, true);
  assert.equal(bridge.read().error, "");
  recovering.events.onError({data: 5});
  assert.equal(bridge.read().youtube_error_code, 5);
  await bridge.load(replacement, recoveredId, null, null, {playing: false, position: 125}, 37);
  const paused = players.at(-1);
  assert.equal(new URL(paused.frame.src).searchParams.get("start"), "125");
  paused.events.onReady();
  assert.deepEqual(calls.slice(-3), [["volume", 37], ["mute"], ["play"]]);
  paused.id = recoveredId;
  paused.state = 1;
  paused.events.onStateChange();
  assert.deepEqual(calls.at(-1), ["pause"]);
  assert.equal(bridge.read().ready, false);
  paused.state = 2;
  paused.events.onStateChange();
  assert.deepEqual(calls.at(-1), ["unmute"]);
  assert.equal(bridge.read().ready, true);
  bridge.stop();
  const stopped = events.length;
  players[1].events.onError({ data: 100 });
  assert.equal(events.length, stopped);
  const finalGen = bridge.start(true);
  const pending = bridge.load(finalGen, "M7lc1UVf-VE");
  bridge.stop();
  await pending;
  assert.equal(
    players.length,
    4,
    "late SDK completion cannot recreate a disposed player",
  );
});
