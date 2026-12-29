import {WindowCrop} from "../../assets/js/recording/window-crop.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import {cropPatterns, findTaggedCrop, verifyTaggedCrop} from "../../assets/js/recording/tagged-crop.mjs";
function fixture({offset = 0, missing = false, edgeRounding = false} = {}) {
  const w = 340,
    h = 260,
    data = new Uint8ClampedArray(w * h * 4),
    patterns = cropPatterns([2, 4, 1, 6]);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 20;
    data[i + 1] = 30;
    data[i + 2] = 40;
    data[i + 3] = 255;
  }
  const positions = [
    [20 + offset, 28],
    [222 + offset, 28],
    [20 + offset, 180],
    [222 + offset, 180],
  ];
  for (let n = 0; n < 4; n++)
    if (!(missing && n === 3))
      for (let y = 0; y < 12; y++)
        for (let x = 0; x < 48; x++) {
          const [left, top] = positions[n],
            i = ((top + y) * w + left + x) * 4,
            c =
              y < (edgeRounding ? 3 : 2) || y >= (edgeRounding ? 9 : 10) || x % 6 === 0
                ? [0, 0, 0]
                : patterns[n][Math.floor(x / 6)];
          data.set([...c, 255], i);
        }
  return {w, h, data, patterns};
}
test("calibration finds exact source bounds without exporting the corner strips", () => {
  const f = fixture(),
    crop = findTaggedCrop(f.data, f.w, f.h, f.patterns, {aspect: 250 / 140});
  assert(crop);
  assert.deepEqual([crop.x, crop.y, crop.w, crop.h], [20, 40, 250, 140]);
  assert(verifyTaggedCrop(f.data, f.w, f.h, f.patterns, crop));
});
test("antialiased guard rounding retains all color checks and the exact inner bounds", () => {
  const f = fixture({edgeRounding: true}),
    crop = findTaggedCrop(f.data, f.w, f.h, f.patterns, {aspect: 250 / 140});
  assert(crop);
  assert.deepEqual([crop.x, crop.y, crop.w, crop.h], [20, 40, 250, 140]);
});
test("wrong surface, missing marker and moved region invalidate the old crop", () => {
  const f = fixture(),
    crop = findTaggedCrop(f.data, f.w, f.h, f.patterns);
  const moved = fixture({offset: 10}),
    missing = fixture({missing: true});
  assert(!verifyTaggedCrop(moved.data, moved.w, moved.h, moved.patterns, crop));
  assert.equal(findTaggedCrop(missing.data, missing.w, missing.h, missing.patterns), null);
  assert.equal(findTaggedCrop(f.data, f.w, f.h, cropPatterns([1, 2, 3, 4])), null);
  assert.equal(findTaggedCrop(f.data, f.w, f.h, f.patterns, {aspect: 4}), null);
});
test("fractional page zoom is calibrated from the measured capture scale", () => {
  const f = fixture(),
    scale = 30 / 29,
    w = Math.round(f.w * scale),
    h = Math.round(f.h * scale),
    data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const source =
        (Math.min(f.h - 1, Math.floor(y / scale)) * f.w + Math.min(f.w - 1, Math.floor(x / scale))) * 4;
      data.set(f.data.subarray(source, source + 4), (y * w + x) * 4);
    }
  const crop = findTaggedCrop(data, w, h, f.patterns, {aspect: 250 / 140, scales: [scale]});
  assert(crop);
  assert(Math.abs(crop.w - 250 * scale) < 3);
  assert(Math.abs(crop.h - 140 * scale) < 3);
});
test("a translated crop is a prediction that verifies only where the markers actually moved", async () => {
  const {translateCrop} = await import("../../assets/js/recording/tagged-crop.mjs");
  const f = fixture(),
    moved = fixture({offset: 10}),
    crop = findTaggedCrop(f.data, f.w, f.h, f.patterns, {aspect: 250 / 140});
  const predicted = translateCrop(crop, 10, 0);
  assert(verifyTaggedCrop(moved.data, moved.w, moved.h, moved.patterns, predicted));
  assert(!verifyTaggedCrop(f.data, f.w, f.h, f.patterns, predicted));
  assert.deepEqual([predicted.x, predicted.y, predicted.w, predicted.h], [30, 40, 250, 140]);
  assert.equal(translateCrop(crop, -500, 0), null);
});

test("per-frame checks at fractional zoom sample the original device pixels", () => {
  const f = fixture(),
    scale = 30 / 29;
  const w = Math.round(f.w * scale),
    h = Math.round(f.h * scale);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const source = (Math.floor(y / scale) * f.w + Math.floor(x / scale)) * 4;
      data.set(f.data.subarray(source, source + 4), (y * w + x) * 4);
    }
  const crop = findTaggedCrop(data, w, h, f.patterns, {aspect: 250 / 140, scales: [scale]});
  const image = {displayWidth: w, displayHeight: h};
  const reader = Object.create(WindowCrop.prototype);
  reader.patterns = f.patterns;
  reader.check = {
    canvas: {},
    drawImage(frame, x, y, width, height, dx, dy, dw, dh) {
      assert.deepEqual([dw, dh], [width, height]);
      const pixels = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < height; row++) {
        const offset = ((y + row) * w + x) * 4;
        pixels.set(data.subarray(offset, offset + width * 4), row * width * 4);
      }
      this.pixels = pixels;
    },
    getImageData() {
      return {data: this.pixels};
    },
  };
  assert(reader.verified(image, crop));
  const last = crop.tags[3];
  data.fill(0, last.y * w * 4, (last.y + 12) * w * 4);
  assert(!reader.verified(image, crop));
});
