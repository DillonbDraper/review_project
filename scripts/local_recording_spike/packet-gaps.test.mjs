import assert from 'node:assert/strict';
import test from 'node:test';
import {packetGaps} from './packet-gaps.mjs';

test('summarizes an hour of 20 ms audio packets, preserving discontinuities', () => {
  const times = Array.from({length: 60 * 60 * 50}, (_, i) => i * 20);
  assert.deepEqual(packetGaps(times), {
    max_gap_ms: 20, nonincreasing: 0, gaps_over_25ms: 0,
  });
  times[times.length - 2] = times[times.length - 3];
  times[times.length - 1] += 100;
  assert.deepEqual(packetGaps(times), {
    max_gap_ms: 140, nonincreasing: 1, gaps_over_25ms: 1,
  });
});
