import test from "node:test";
import assert from "node:assert/strict";
import {assetPaths,replayAssetPaths} from "./staging_assets.mjs";

const assets = '<link href="/assets/app-abc.css"><script src="/hologram/runtime-abc.js"></script>';
test("extracts unique local CSS and Hologram bundles", () => {
  assert.deepEqual(assetPaths(assets + assets), ["/assets/app-abc.css", "/hologram/runtime-abc.js", "/local-media-sw.js", "/assets/js/media-inspector-worker.js", "/assets/mediainfo/MediaInfoModule.wasm",...replayAssetPaths()]);
});
test("checks the landing screenshots and both page bundles", () => {
  const tour = '<img src="/images/landing/player-a123.webp"><script src="/hologram/page-landing.js"></script>';
  const workspace = '<script src="/hologram/page-watch.js"></script>';
  const paths = assetPaths(assets + tour + assets + workspace);
  for (const path of ["/images/landing/player-a123.webp", "/hologram/page-landing.js", "/hologram/page-watch.js"]) {
    assert.ok(paths.includes(path));
  }
});
test("fails closed on missing production assets", () => {
  assert.throws(() => assetPaths("<html></html>"), /must reference/);
  assert.throws(() => assetPaths('<link href="/assets/app.css">'), /must reference/);
});
test("refuses protocol-relative and traversal asset references", () => {
  for (const path of ["//external.test/a.js", "/../a.js", "/bad path.js"]) {
    assert.throws(() => assetPaths(assets + `<script src="${path}"></script>`), /Unsafe/);
  }
});

test('replay manifest is same-origin, versioned and includes the worker and all characters',()=>{assert.equal(replayAssetPaths().length,30);assert.throws(()=>replayAssetPaths({'worker.mjs':'https://example.com/w.mjs'}),/Invalid/);});
