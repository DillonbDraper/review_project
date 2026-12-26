import {cropPatterns, findTaggedCrop, verifyTaggedCrop, translateCrop} from "./tagged-crop.mjs";

function marker(pattern, index) {
  const tag = document.createElement("div");
  tag.style.cssText = "position:absolute;display:flex;pointer-events:none;z-index:1;width:48px;height:12px";
  tag.style[index < 2 ? "top" : "bottom"] = "-12px";
  tag.style[index % 2 ? "right" : "left"] = "0";
  for (const color of pattern) {
    const cell = document.createElement("span");
    cell.style.cssText = "flex:none;width:6px;height:12px;background:" +
      "linear-gradient(to bottom,#000 0 2px,transparent 2px 10px,#000 10px)," +
      "linear-gradient(to right,#000 0 1px,rgb(" + color.join(",") + ") 1px)";
    tag.append(cell);
  }
  return tag;
}

// Firefox gives us a window. Locate the player using a different random
// pattern at each corner. Coordinates alone never authorize a frame.
export class WindowCrop {
  constructor(region) {
    this.patterns = [0, 1, 2, 3].map(i => cropPatterns(crypto.getRandomValues(new Uint8Array(4)))[i]);
    this.tags = this.patterns.map(marker);
    region.parentElement.append(...this.tags);
    const strip = document.createElement("canvas");
    strip.width = 0;
    strip.height = 0;
    this.check = strip.getContext("2d", {willReadFrequently: true});
    this.search = document.createElement("canvas").getContext("2d", {willReadFrequently: true});
    // Give the newly mounted tags time to reach the captured window.
    this.nextSearch = performance.now() + 100;
  }

  verified(image, crop) {
    if (!crop || crop.width !== image.displayWidth || crop.height !== image.displayHeight) return false;
    // Read the same physical pixels as the full search. Rescaling a strip
    // to CSS pixels can blend adjacent colors at fractional display scales.
    const {scale} = crop;
    const width = Math.ceil(48 * scale), height = Math.ceil(12 * scale);
    const strip = this.check.canvas;
    if (strip.width !== width || strip.height !== height) {
      strip.width = width;
      strip.height = height;
    }
    return crop.tags.every(({x, y}, i) => {
      this.check.drawImage(image, x, y, width, height, 0, 0, width, height);
      const data = this.check.getImageData(0, 0, width, height).data;
      return verifyTaggedCrop(data, width, height, [this.patterns[i]],
        {width, height, scale, tags: [{x: 0, y: 0}]});
    });
  }

  locate(image, rect) {
    const {displayWidth: w, displayHeight: h} = image;
    const prior = this.crop;
    if (prior && Math.abs(rect.width - prior.rect.width) < 1 && Math.abs(rect.height - prior.rect.height) < 1) {
      const moved = translateCrop(prior, (rect.left - prior.rect.left) * prior.scale,
        (rect.top - prior.rect.top) * prior.scale);
      if (this.verified(image, moved)) return this.crop = {...moved, rect};
    }
    const start = performance.now();
    if (start < this.nextSearch) return null;
    const ctx = this.search;
    ctx.canvas.width = w;
    ctx.canvas.height = h;
    ctx.drawImage(image, 0, 0);
    const crop = findTaggedCrop(ctx.getImageData(0, 0, w, h).data, w, h, this.patterns,
      {aspect: rect.width / rect.height, scales: [devicePixelRatio, w / outerWidth, h / outerHeight]});
    ctx.canvas.width = 0;
    this.nextSearch = start + Math.max(200, 8 * (performance.now() - start));
    if (!crop || Math.abs(crop.w - rect.width * crop.scale) > 6 ||
        Math.abs(crop.h - rect.height * crop.scale) > 6 || !this.verified(image, crop)) return null;
    return this.crop = {...crop, rect};
  }

  close() {
    for (const tag of this.tags) tag.remove();
  }
}
