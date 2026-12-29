import {test} from "node:test";
import assert from "node:assert/strict";
import {tonePeak} from "./recording/media.mjs";

test("the recording check distinguishes a shifted guest tone from a missing voice", () => {
  const samples = Float32Array.from(
    {length: 33600},
    (_, i) => 0.016 * Math.sin((2 * Math.PI * 664.65 * i) / 48000 + 0.7),
  );
  const guest = tonePeak(samples, 660);
  assert(Math.abs(guest.frequency - 664.65) < 0.13);
  assert(Math.abs(guest.amplitude - 0.016) < 0.001);
  assert(tonePeak(samples, 770).amplitude < 0.005);
});
