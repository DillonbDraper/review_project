import {LocalStore} from "./storage.mjs";

// Configured by RecordingBrowser before capture. No media crosses this callback.
let spaceStatus;
export function configureSpace(policy) { spaceStatus = policy; }

export async function checkSpace(bytes) {
  const estimate = await navigator.storage.estimate?.().catch(() => null);
  return spaceStatus(estimate?.usage ?? null, estimate?.quota ?? null, bytes);
}

// Hold this lock from the preflight check through the final journal change.
// A crashed tab releases the lock automatically. No second tab can recover
// an in-progress recording, including during a room seat replacement.
export function withStore(account, callback) {
  if (!account) throw Error("Sign in to access your recording.");
  const name = "review-recordings-" + account;
  return navigator.locks.request(name, {ifAvailable: true}, async lock => {
    if (!lock) throw Error("Another tab is using your recording. Finish there or try again later.");
    const store = await new WorkspaceStore().open(name);
    try { return await callback(store); }
    finally { store.db.close(); }
  });
}

async function verify(file, meta) {
  if (!file.size || file.size !== meta.export.bytes) throw Error("The saved video is incomplete.");
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  let timer;
  try {
    await new Promise((resolve, reject) => {
      const fail = () => reject(Error("Could not verify the saved video. Please retry."));
      timer = setTimeout(fail, 15000);
      video.onloadedmetadata = () => video.videoWidth && video.duration > 0 && Number.isFinite(video.duration)
        ? resolve() : fail();
      video.onerror = fail;
      video.preload = "metadata";
      video.src = url;
    });
  } finally {
    clearTimeout(timer);
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export class WorkspaceStore extends LocalStore {
  async pending() {
    const [meta] = await this.list();
    if (meta && !meta.chunks && !meta.export) {
      await this.remove(meta);
      return null;
    }
    return meta ?? null;
  }

  // Only drop the journal after reopening the indexed file. A crash during
  // the transaction leaves either all the chunks or a verified export.
  async prepare(id) {
    let meta = await this.get(id);
    if (!meta) throw Error("This recording has already been cleared.");
    let file;
    if (meta.export) {
      try {
        const dir = await navigator.storage.getDirectory();
        file = await (await dir.getFileHandle(meta.export.name)).getFile();
        await verify(file, meta);
      } catch (error) {
        if (!meta.chunks) throw error;
        file = null;
      }
    }
    if (!file) {
      const result = await this.finalize(id, {interrupted: meta.status !== "complete"});
      file = result.file;
      meta = result.manifest;
      await verify(file, meta);
    }
    if (meta.chunks) await this.compact(meta);
    return {file, meta};
  }

  compact(meta, remove = false) {
    const tx = this.db.transaction(["recordings", "chunks"], "readwrite", {durability:"strict"});
    tx.objectStore("chunks").delete(IDBKeyRange.bound([meta.id, 0], [meta.id, Number.MAX_SAFE_INTEGER]));
    const records = tx.objectStore("recordings");
    if (remove) records.delete(meta.id);
    else records.put({...meta, chunks: 0});
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  }

  async remove(meta) {
    const dir = await navigator.storage.getDirectory();
    try { await dir.removeEntry("review-" + meta.id + ".webm"); }
    catch (error) { if (error.name !== "NotFoundError") throw error; }
    await this.compact(meta, true);
  }
}
