import test from "node:test";
import assert from "node:assert/strict";
import {speakerMonitor} from "../../assets/js/conference_speakers.mjs";

test("missing Web Audio leaves microphones and indicators alone", () => {
  const track = {readyState: "live", enabled: true};
  const monitor = speakerMonitor();
  monitor.watch("me", track, assert.fail);
  monitor.remove("me");
  assert.equal(track.enabled, true);
});

test("one analysis context tracks simultaneous speakers, releases silence and cleans up", t => {
  let tick, now = 0, contexts = 0, closed = 0, detached = 0;
  const listeners = new Map();
  const mocks = {
    setInterval(callback, interval) { assert.equal(interval, 100); tick = callback; return 7; },
    clearInterval(id) { assert.equal(id, 7); tick = undefined; },
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); },
    MediaStream: class { constructor([track]) { this.track = track; } },
    AudioContext: class {
      constructor() { contexts++; }
      state = "suspended";
      async resume() { this.state = "running"; }
      async close() { closed++; }
      createAnalyser() {
        return {
          getFloatTimeDomainData(array) { array.fill(this.track.volume); },
          disconnect() { detached++; }
        };
      }
      createMediaStreamSource({track}) {
        return {connect(node) { node.track = track; }, disconnect() { detached++; }};
      }
    }
  };
  t.mock.method(performance, "now", () => now);
  for (const [key, value] of Object.entries(mocks)) {
    const prior = globalThis[key];
    globalThis[key] = value;
    t.after(() => {
      if (prior === undefined) delete globalThis[key];
      else globalThis[key] = prior;
    });
  }

  const monitor = speakerMonitor();
  const amplitude = db => 10 ** (db / 20);
  const first = {enabled: true, readyState: "live", volume: amplitude(-35.1)};
  const second = {...first, volume: 0.02};
  const local = [], remote = [];
  monitor.watch("me", first, on => local.push(on));
  monitor.watch("peer", second, on => remote.push(on));
  monitor.watch("peer", second, assert.fail);
  tick();
  assert.equal(contexts, 1);
  assert.deepEqual(local, []);
  assert.deepEqual(remote, [true]);
  first.volume = amplitude(-34.9);
  tick();
  assert.deepEqual(local, [true]);
  first.volume = amplitude(-40); // Background noise must not keep the indicator lit.
  now = 349;
  tick();
  assert.deepEqual(local, [true]);
  now = 350;
  tick();
  assert.deepEqual(local, [true, false]);
  second.muted = true;
  tick();
  assert.deepEqual(remote, [true, false]);
  second.muted = false;
  tick();
  second.enabled = false;
  tick();
  assert.deepEqual(remote, [true, false, true, false]);
  monitor.remove("peer");
  assert.equal(closed, 0);
  first.readyState = "ended";
  tick();
  assert.equal(detached, 4);
  assert.equal(closed, 1);
  assert.equal(listeners.size, 0);
  assert.equal(tick, undefined);
});
