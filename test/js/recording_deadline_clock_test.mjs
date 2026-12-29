import {test} from "node:test";
import assert from "node:assert/strict";
import {deadlineClock} from "../../assets/js/recording/deadline-clock.mjs";
function fixture() {
  let at = 0,
    id = 0;
  const timers = new Map(),
    sent = [];
  const clock = deadlineClock({
    send: () => sent.push(at),
    interval: 10,
    now: () => at,
    schedule: (fn, ms) => {
      timers.set(++id, {fn, at: at + ms});
      return id;
    },
    cancel: (id) => timers.delete(id),
  });
  const advance = (target) => {
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]);
      at = next[1].at;
      next[1].fn();
    }
    at = target;
  };
  return {clock, timers, sent, advance};
}
test("waits for each acknowledgement and honors the next deadline", () => {
  const f = fixture();
  f.advance(0);
  assert.deepEqual(f.sent, [0]);
  f.advance(6);
  f.clock.ack();
  f.advance(9);
  assert.equal(f.sent.length, 1);
  f.advance(10);
  assert.deepEqual(f.sent, [0, 10]);
  f.advance(100);
  assert.equal(f.sent.length, 2);
  assert.equal(f.timers.size, 0);
});
test("a late frame resumes immediately without an extra interval or catch-up burst", () => {
  const f = fixture();
  f.advance(0);
  f.advance(17);
  f.clock.ack();
  f.advance(17);
  assert.deepEqual(f.sent, [0, 17]);
  f.clock.ack();
  f.advance(26);
  assert.equal(f.sent.length, 2);
  f.advance(27);
  assert.deepEqual(f.sent, [0, 17, 27]);
});
test("suspension and duplicate acknowledgements cannot build a frame queue", () => {
  const f = fixture();
  f.advance(0);
  f.advance(10000);
  assert.equal(f.sent.length, 1);
  f.clock.ack();
  f.clock.ack();
  assert.equal(f.timers.size, 1);
  f.advance(10000);
  assert.deepEqual(f.sent, [0, 10000]);
  f.clock.stop();
  f.clock.ack();
  f.advance(20000);
  assert.equal(f.sent.length, 2);
  assert.equal(f.timers.size, 0);
});
test("retry shifts the next frame and its successors without a catch-up burst", () => {
  const f = fixture();
  f.advance(0);
  f.clock.ack();
  f.advance(10);
  f.clock.ack({retry: true});
  f.advance(12);
  assert.deepEqual(f.sent, [0, 10]);
  f.advance(12.5);
  f.clock.ack();
  f.advance(22.5);
  assert.deepEqual(f.sent, [0, 10, 12.5, 22.5]);
});
