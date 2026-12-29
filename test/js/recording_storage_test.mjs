import {test} from "node:test";
import assert from "node:assert/strict";
import {LocalStore} from "../../assets/js/recording/storage.mjs";

test("a rejected export close keeps the original error and allows retry from the same journal", async (t) => {
  const quota = new DOMException("Disk full", "QuotaExceededError");
  const chunk = new Blob(["data"]);
  let fail = true,
    saved;
  const handle = {
    createWritable: async () => ({
      write: async (blob) => assert.equal(blob, chunk),
      close: async () => {
        if (fail) throw quota;
      },
      abort: async () => {
        throw Error("Stream already closed");
      },
    }),
    getFile: async () => chunk,
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      storage: {getDirectory: async () => ({getFileHandle: async () => handle})},
    },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "navigator", prior);
    else delete globalThis.navigator;
  });
  const meta = {
    id: "example",
    mime: "video/mp4",
    chunks: 1,
    status: "complete",
    duration_ms: 300,
    bookmarks: [{recording_ms: 100}],
  };
  const store = new LocalStore();
  store.get = async () => meta;
  store.chunk = async () => chunk;
  store.save = async (value) => {
    saved = value;
  };
  await assert.rejects(store.finalize(meta.id), (error) => error === quota);
  assert.equal(saved, undefined);
  assert.equal(meta.export, undefined);
  fail = false;
  const {file, manifest} = await store.finalize(meta.id);
  assert.equal(saved, manifest);
  assert.equal(file, chunk);
  assert.equal(manifest.bookmarks[0].seek_status, "available");
});
