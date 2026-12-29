import assert from "node:assert/strict";
import {test} from "node:test";
import {WorkspaceStore} from "../../assets/js/recording/workspace-store.mjs";

test("only a placeholder without chunks or an export can be silently cleared", async () => {
  const store = new WorkspaceStore();
  const removed = [];
  store.remove = async (meta) => removed.push(meta.id);
  const placeholder = {id: "empty", chunks: 0};
  store.list = async () => [placeholder];
  assert.equal(await store.pending(), null);
  for (const item of [
    {id: "interrupted", chunks: 1},
    {id: "ready", chunks: 0, export: {bytes: 5}},
  ]) {
    store.list = async () => [item];
    assert.equal(await store.pending(), item);
  }
  assert.deepEqual(removed, ["empty"]);
});

test("recovery keeps its journal until a complete export reopens with video metadata", async (t) => {
  const store = new WorkspaceStore();
  const meta = {id: "interrupted", chunks: 3, status: "recording"};
  const manifest = {...meta, export: {bytes: 5}};
  const compacted = [];
  let width = 0;
  globalThis.document = {
    createElement: () => ({
      videoWidth: width,
      duration: 1,
      set src(value) {
        queueMicrotask(() => this.onloadedmetadata());
      },
      removeAttribute() {},
      load() {},
    }),
  };
  t.after(() => {
    delete globalThis.document;
  });
  store.compact = async (item) => compacted.push(item);
  store.get = async () => null;
  await assert.rejects(store.prepare(meta.id), /already been cleared/);
  store.get = async () => meta;
  let file = new Blob(["bad"]);
  store.finalize = async (id, options) => {
    assert.equal(id, meta.id);
    assert.equal(options.interrupted, true);
    return {file, manifest};
  };
  await assert.rejects(store.prepare(meta.id), /incomplete/);
  file = new Blob(["video"]);
  await assert.rejects(store.prepare(meta.id), /verify/);
  assert.deepEqual(compacted, []);
  width = 1280;
  assert.deepEqual(await store.prepare(meta.id), {file, meta: manifest});
  assert.deepEqual(compacted, [manifest]);
});
