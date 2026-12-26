import test from "node:test";
import assert from "node:assert/strict";
import {afterWorkspaceMount} from "../../assets/js/workspace_mount.mjs";

test("native mount events wait for Hologram and ignore a replaced workspace", () => {
  const frames = [], events = [];
  const env = {Hologram: {initialPageDigest: "page"}, requestAnimationFrame: fn => frames.push(fn)};
  let current = 1;
  afterWorkspaceMount(env, () => current === 1, () => events.push(1));
  frames.shift()();
  assert.deepEqual(events, []);
  current = 2;
  afterWorkspaceMount(env, () => current === 2, () => events.push(2));
  env.Hologram.mountedPage = "ReviewProjectWeb.Hologram.RoomPage";
  frames.splice(0).forEach(frame => frame());
  assert.deepEqual(events, [2]);
  assert.equal(frames.length, 0);
});
