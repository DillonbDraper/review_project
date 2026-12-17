import assert from 'node:assert/strict';
import {test} from 'node:test';
import {NativeIntent} from '../lib/review_project_web/hologram/spikes/youtube_native_policy.mjs';
const sample = (now, position, state = 1, extra = {}) => ({now, position, state,
  controller: true, focused: true, ready: true, blocked: false, ...extra});
test('native pause and play produce one stable atomic intent', () => {
  const policy = new NativeIntent();
  policy.observe(sample(0, 10));
  assert.equal(policy.observe(sample(100, 10.1, 2)), null);
  assert.deepEqual(policy.observe(sample(300, 10.1, 2)), {position: 10.1, playing: false});
  assert.equal(policy.observe(sample(400, 10.1, 2)), null);
  policy.observe(sample(500, 10.1));
  assert.deepEqual(policy.observe(sample(700, 10.3)), {position: 10.3, playing: true});
});
test('playing and paused seeks preserve transport state', () => {
  for (const state of [1, 2]) {
    const policy = new NativeIntent();
    policy.observe(sample(0, 10, state));
    policy.observe(sample(100, 35, state));
    assert.deepEqual(policy.observe(sample(300, state === 1 ? 35.2 : 35, state)),
      {position: state === 1 ? 35.2 : 35, playing: state === 1});
  }
});
test('scrubbing coalesces until the position settles', () => {
  const policy = new NativeIntent();
  policy.observe(sample(0, 0, 2));
  for (let i = 1; i <= 5; i++) assert.equal(policy.observe(sample(i * 100, i * 10, 2)), null);
  assert.deepEqual(policy.observe(sample(700, 50, 2)), {position: 50, playing: false});
});
test('followers, unfocused, blocked, loading and buffering observations never publish', () => {
  for (const extra of [{controller:false}, {focused:false}, {blocked:true}, {ready:false}, {state:3}]) {
    const policy = new NativeIntent();
    policy.observe(sample(0, 0));
    assert.equal(policy.observe(sample(100, 50, 2, extra)), null);
    assert.equal(policy.observe(sample(400, 50, 2, extra)), null);
  }
});
test('buffer recovery and commanded callbacks cannot become native seeks', () => {
  const policy = new NativeIntent();
  policy.observe(sample(0, 10));
  policy.observe(sample(100, 10, 3));
  assert.equal(policy.observe(sample(3000, 10)), null);
  assert.equal(policy.observe(sample(3300, 10.3)), null);
  policy.commanded(3400);
  policy.observe(sample(3500, 60, 2));
  assert.equal(policy.observe(sample(3900, 60, 2)), null);
  assert.equal(policy.observe(sample(4700, 60, 2)), null);
  policy.reset();
  assert.equal(policy.observe(sample(5000, 0)), null);
});
test('hidden tabs and long scheduling gaps cannot create inferred room commands', () => {
  for (const hidden of [false, true]) {
    const policy = new NativeIntent();
    policy.observe(sample(0, 0));
    policy.observe(sample(100, 10, 2));
    assert.equal(policy.observe(sample(2000, 10, 2, {hidden})), null);
    assert.equal(policy.observe(sample(2300, 10, 2, {hidden})), null);
  }
});
test('native Play through brief buffering is distinct from ordinary playing-buffer recovery', () => {
  const policy = new NativeIntent();
  policy.observe(sample(0, 10, 2));
  policy.observe(sample(100, 10, 3, {desiredPlaying: false}));
  policy.observe(sample(300, 10.1, 1, {desiredPlaying: false}));
  assert.deepEqual(policy.observe(sample(500, 10.3, 1)), {position:10.3, playing:true});
});
test('a seek visible when buffering begins is held until stable, not published during buffering', () => {
  const policy = new NativeIntent();
  policy.observe(sample(0, 10));
  assert.equal(policy.observe(sample(100, 30, 3, {desiredPlaying:true})), null);
  policy.observe(sample(200, 30, 3, {desiredPlaying:true}));
  policy.observe(sample(300, 30.1));
  assert.deepEqual(policy.observe(sample(500, 30.3)), {position:30.3, playing:true});
});
test('a playing seek survives YouTube transient pause and buffering before resuming', () => {
  const policy = new NativeIntent();
  policy.observe(sample(0,20,1,{desiredPlaying:true}));
  policy.observe(sample(100,30,2,{desiredPlaying:true}));
  assert.equal(policy.pending.kind,'seek');
  for (const now of [110,200,300,400,500,600,700,800,900]) {
    assert.equal(policy.observe(sample(now,30,3,{desiredPlaying:true})),null);
    assert.equal(policy.pending.kind,'seek','keep routine correction suspended through buffering');
  }
  policy.observe(sample(1000,30.1,1,{desiredPlaying:true}));
  assert.deepEqual(policy.observe(sample(1200,30.3,1,{desiredPlaying:true})),{position:30.3,playing:true});
});
