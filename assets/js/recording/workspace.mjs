import {mode} from "./youtube.mjs";
import {Capture, activateAudio} from "./capture.mjs";
import {checkSpace, configureSpace, withStore} from "./workspace-store.mjs";

function command(room, event, id) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error("channel"));
    room.channel.push(event, {epoch: room.epoch, connection_generation: room.generation, id})
      .receive("ok", resolve).receive("error", fail).receive("timeout", fail);
  });
}

async function currentAccount() {
  const response = await navigator.locks.request("review-room-session", () =>
    fetch("/room-session", {credentials: "same-origin", cache: "no-store"}));
  if (!response.ok) throw Error("Couldn’t check your account. Please reconnect.");
  return (await response.json()).recording_account;
}

async function asOwner(account, action) {
  if (!account || account !== await currentAccount()) throw Error("Sign back in with the account that made this recording.");
  return withStore(account, action);
}

function download({file, meta}) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "Review-" + meta.started_at.slice(0, 19).replaceAll(":", "-") + ".webm";
  link.click();
  // Firefox may still be reading the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function failure(error) {
  if (!error) return null;
  return error.name === "QuotaExceededError" ? error.name : error.message || "Recording failed. Please try again.";
}

// The account, lock, journal, encoded file and capture objects never enter component state.
class RecordingWorkspace {
  emit(event, params = {}) {
    if (this.host?.isConnected) globalThis.Hologram.dispatchAction(event, "recording-panel", params);
  }

  mount(signedIn) {
    this.clock(null);
    this.notice(false);
    this.host = document.getElementById("recording-host");
    this.signedIn = signedIn;
    this.saved = null;
    this.emit("mounted", {mode: mode()});
    this.findPending();
  }

  findPending() {
    const host = this.host;
    if (this.signedIn && navigator.locks && window.indexedDB) {
      currentAccount().then(async account => {
        if (!account) return;
        const meta = await withStore(account, store => store.pending());
        if (this.host === host && !this.run && (!this.room || this.room.account === account) && meta)
          this.emit("pending", {pending: this.keep(account, {meta})});
      }).catch(() => {}); // Begin retries under the exclusive lock.
    }
  }

  bind(channel, account, epoch, generation) {
    if ((this.saved && this.saved.account !== account) || (this.run && this.run.room.account !== account)) {
      this.saved = null;
      this.emit("account_changed");
    }
    this.room = {channel, account, epoch, generation};
  }

  disconnect(ended = false) {
    this.room = null;
    if (this.run && !this.run.stopping) this.finish(ended ? null : Error("disconnected"));
  }

  dialog(open) {
    const dialog = document.getElementById("recording-dialog");
    requestAnimationFrame(() => {
      if (!dialog?.isConnected) return;
      if (!open) dialog.close();
      else if (!dialog.open) dialog.showModal();
      else dialog.querySelector("button")?.focus();
    });
  }

  notice(transient) {
    clearTimeout(this.timeout);
    if (transient) this.timeout = setTimeout(() => this.emit("notice_expired"), 6500);
  }

  clock(started) {
    clearInterval(this.timer);
    if (this.title != null) document.title = this.title;
    this.title = null;
    if (started) {
      this.title = document.title;
      document.title = "● Recording · " + this.title;
      this.tick(started);
      this.timer = setInterval(() => this.tick(started), 1000);
    }
  }

  tick(started) {
    if (!started) return;
    const capture = this.run?.capture;
    this.emit("tick", {started, elapsed: Math.floor(capture?.elapsed() ?? Date.now() - started),
      share: capture?.share.status ?? null});
  }

  resume() { this.run?.capture?.share.request(); }

  begin(policy) {
    if (this.run || !this.room) return this.emit("result", {error: "disconnected", pending: null});
    configureSpace(policy);
    const run = this.run = {room: this.room, host: this.host};
    run.stop = new Promise(resolve => run.resolve = resolve);
    void this.record(run);
  }

  async record(run) {
    const {room, host} = run;
    const {account} = room;
    let result;
    try {
      // Resume during the confirmation gesture, before checking asynchronous storage.
      await activateAudio();
      run.id = crypto.randomUUID();
      result = await asOwner(account, async store => {
        const pending = await store.pending();
        if (pending) return {meta: pending, existing: true};
        await navigator.storage.getDirectory();
        const space = await checkSpace(0);
        if (space === "stop") throw Error("space");
        navigator.storage.persist?.().catch(() => {});
        const capture = run.capture = new Capture(store, error => this.finish(error),
          () => this.emit("low"), () => this.tick(run.started));
        let requested = false;
        try {
          await capture.prepare();
          if (run.stopping || this.room !== room) throw Error("disconnected");
          requested = true;
          await command(room, "recording_start", run.id);
          if (run.stopping || this.room !== room) throw Error("disconnected");
          await capture.start();
          if (!run.stopping) {
            run.started = Date.now();
            this.emit("started", {started: run.started, low: space === "low"});
          }
          await run.stop;
        } catch (error) {
          run.error ??= error;
        } finally {
          // A lost stop acknowledgement must not leave a recording announced.
          const release = requested && this.room === room
            ? command(room, "recording_stop", run.id).catch(() => {
              if (this.room === room) room.channel.leave();
            }) : null;
          try { await capture.stop(); } finally { await release; }
        }
        return store.prepare(capture.meta.id);
      });
    } catch (error) {
      run.error ??= error;
      const meta = await asOwner(account, store => store.pending()).catch(() => null);
      if (meta) result = {meta};
    } finally {
      configureSpace(null);
      this.run = null;
    }
    if (this.room && this.room.account !== account) return;
    if (host !== this.host) return this.findPending();
    this.emit("result", {pending: this.keep(account, result), existing: !!result?.existing,
      error: failure(run.error)});
  }

  finish(error) {
    const run = this.run;
    if (!run || run.stopping) return;
    run.stopping = true;
    run.capture?.share.close();
    run.error = error;
    this.emit("stopping");
    run.resolve();
  }

  keep(account, result) {
    this.saved = result ? {account, ...result} : null;
    if (!result) return null;
    const {meta} = result;
    return {id: meta.id, ready: !!meta.export, bytes: meta.export?.bytes ?? meta.bytes,
      duration: meta.duration_ms ?? meta.saved_through_ms, date: new Date(meta.started_at).toLocaleString()};
  }

  download(id) {
    if (this.saved?.meta.id === id && this.saved.file) download(this.saved);
  }

  retry(id) { void this.access(id, store => store.prepare(id)); }
  remove(id) { void this.access(id, (store, meta) => store.remove(meta)); }

  async access(id, operation) {
    const saved = this.saved;
    if (!saved || saved.meta.id !== id) return;
    let result, error;
    try {
      result = await asOwner(saved.account, store => {
        if (this.saved === saved) return operation(store, saved.meta);
      });
    }
    catch (e) { error = e; result = saved; }
    if (this.saved === saved) this.emit("result", {pending: this.keep(saved.account, result),
      error: failure(error), existing: false});
  }
}

const workspace = globalThis.ReviewRecording = new RecordingWorkspace();
window.addEventListener("beforeunload", event => {
  if (workspace.run) {
    event.preventDefault();
    event.returnValue = true;
  }
});
