import test from "node:test";
import assert from "node:assert/strict";
import { localURL, metrics, timedMetrics, advancingRTP, recoveredSeek } from "./uploaded_video_browser_test.mjs";

test('timestamped spread separates staggered observations from actual drift', () => {
  const sample = (sampledAt, position) => ({sampledAt, position, target: sampledAt / 1000, ready: true, state: 1, seeking: false});
  const staggered = [[sample(1000, 1), sample(1750, 1.75)]];
  assert.equal(metrics(staggered).maxSpread, 0.75);
  assert.equal(timedMetrics(staggered).maxSpread, 0);
  assert.equal(timedMetrics(staggered).maxSamplingSkewMs, 750);
  assert.equal(timedMetrics([[sample(1000, 1), sample(1000, 1.75)]]).maxSpread, 0.75);
  assert.throws(() => timedMetrics([[sample(1000, 1), {...sample(1000, 1), state: 3}]]));
  assert.throws(() => timedMetrics([[sample(1000, 1), {...sample(1000, 1), seeking: true}]]));
  assert.throws(() => timedMetrics([[sample(1000, 1), {...sample(1000, 1), sampledAt: NaN}]]));
});

test("room harness permits loopback apps only", () => {
  assert.equal(localURL("http://127.0.0.1:4481/rooms"), "http://127.0.0.1:4481");
  assert.equal(localURL("https://localhost:4441"), "https://localhost:4441");
  assert.equal(localURL("http://[::1]:4481"), "http://[::1]:4481");
  assert.throws(() => localURL("https://example.org"));
  assert.throws(() => localURL("file:///tmp/app"));
});

test("drift uses absolute timeline error and spread uses actual participant positions", () => {
  const result = metrics([
    [{position: 5.1, target: 5}, {position: 4.8, target: 5}],
    [{position: 6.2, target: 6}, {position: 6, target: 6}],
  ]);
  assert.equal(result.samples, 4);
  assert.ok(Math.abs(result.p95AbsDrift - 0.2) < 1e-10);
  assert.ok(Math.abs(result.maxSpread - 0.3) < 1e-10);
});

test("nearest-rank p95 does not silently become the maximum", () => {
  const result = metrics(Array.from({length: 20}, (_, i) => [
    {position: i / 100, target: 0}, {position: i / 100, target: 0},
  ]));
  assert.equal(result.samples, 40);
  assert.equal(result.p95AbsDrift, 0.18);
  assert.equal(result.maxSpread, 0);
});

test("missing, single-player and nonfinite timing data cannot pass", () => {
  assert.throws(() => metrics([]));
  assert.throws(() => metrics([[{position: 0, target: 0}]]));
  assert.throws(() => metrics([[{position: NaN, target: 0}, {position: 0, target: 0}]]));
  assert.throws(() => metrics([[{position: 0}, {position: 0, target: 0}]]));
});

test("seek recovery rejects alignment on the obsolete pre-seek timeline", () => {
  const rows = (position, target = position) => Array.from({length: 2}, () => ({position, target, ready: true, state: 1}));
  assert.equal(recoveredSeek(rows(3.4), 3, 400), true);
  assert.equal(recoveredSeek(rows(7.4), 3, 400), false);
  assert.equal(recoveredSeek(rows(3.4, 7.4), 3, 400), false);
  assert.equal(recoveredSeek(rows(NaN), 3, 400), false);
  assert.equal(recoveredSeek(rows(3.4), 3, -1), false);
  assert.equal(recoveredSeek(rows(3.4).slice(1), 3, 400), false);
  assert.equal(recoveredSeek(rows(3.4).map(row => ({...row, ready: false})), 3, 400), false);
  assert.equal(recoveredSeek(rows(3.4).map(row => ({...row, state: 2})), 3, 400), false);
  assert.equal(recoveredSeek(rows(8.1), 3, 5100), false, 'a late debugger reply must not pass the five-second deadline');
});

const rtp = bytes => ['inbound-rtp', 'outbound-rtp'].flatMap(type => ['audio', 'video'].map(kind => ({peer: 0, id: type + kind, type, kind, [type === 'inbound-rtp' ? 'bytesReceived' : 'bytesSent']: bytes})));
test('RTP evidence requires all four directions/kinds to advance on existing streams', () => {
  assert.equal(advancingRTP(rtp(10), rtp(20)), true);
  assert.equal(advancingRTP([], rtp(20)), false);
  assert.equal(advancingRTP(rtp(10), []), false);
  assert.equal(advancingRTP(rtp(10), rtp(10)), false);
  assert.equal(advancingRTP(rtp(10), rtp(9)), false);
  assert.equal(advancingRTP(rtp(10), rtp(20).slice(1)), false);
  assert.equal(advancingRTP(rtp(10), rtp(NaN)), false);
  assert.equal(advancingRTP(rtp(10), rtp(20).map(row => ({...row, peer: 1}))), false);
  assert.equal(advancingRTP(rtp(10), rtp(20).map(row => ({...row, id: row.id + 'new'}))), false);
});
