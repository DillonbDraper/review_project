// Spike 5: real cookie authentication, separate browser identities and live media.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";
import {reportSample} from "../lib/review_project_web/hologram/spikes/mesh_manual.mjs";

const origin = process.env.APP_URL || "https://192.168.1.58:4001";
const path = `${origin}/dev/spikes/room-access`;
const fixture = JSON.parse(await readFile(".spike-access/fixture.json", "utf8"));
const chrome = await SpikeBrowser.connect("chrome"), firefox = await SpikeBrowser.connect("firefox");
const tabs = [], contexts = [], report = {at: new Date().toISOString(), browsers: [chrome.version, firefox.version], checks: []};
let active = [];
const sample = tab => tab.browser.sample(tab);
const click = async (tab, id) => {
  if (["sync-disconnect", "sync-reconnect"].includes(id)) {
    await tab.browser.evaluate(tab, `document.getElementById(${JSON.stringify(id)}).closest('details').open = true`);
  }
  return tab.browser.click(tab, id);
};
const input = (tab, id, value) => tab.browser.setInput(tab, id, value);
const evaluate = (tab, js) => tab.browser.evaluate(tab, js);
function pass(message) { report.checks.push(message); console.log(`PASS ${message}`); }

async function open(browser, url, context) {
  const tab = await browser.open(url, undefined, context); tabs.push(tab);
  await evaluate(tab, `(() => {
    const NativeSocket = WebSocket;
    window.spikeSockets = [];
    window.WebSocket = class extends NativeSocket {
      constructor(...args) { super(...args); window.spikeSockets.push(this); }
      send(data) { try { const value = JSON.parse(data); if (value[3] === 'phx_join') this.spikeJoin = value; } catch {} return super.send(data); }
    };
    let sequence = 0;
    window.spikeCommand = payload => new Promise((ok, fail) => {
      const ws = window.spikeSockets.findLast(s => s.readyState === 1 && s.spikeJoin?.[2].startsWith('room_access:'));
      if (!ws) { fail(new Error('No joined room socket')); return; }
      const ref = 'spike-' + (++sequence);
      const timer = setTimeout(() => { ws.removeEventListener('message', handler); fail(new Error('Command reply timeout')); }, 5000);
      function handler({data}) { const value = JSON.parse(data); if (value[1] === ref) { clearTimeout(timer); ws.removeEventListener('message', handler); ok(value[4]); } }
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify([ws.spikeJoin[0], ref, ws.spikeJoin[2], 'control', payload]));
    });
  })()`);
  return tab;
}

async function context() {
  const {browserContextId} = await chrome.send("Target.createBrowserContext"); contexts.push(browserContextId); return browserContextId;
}
async function ready(tab) { await until(async () => (await sample(tab))?.ready, "joined player ready"); }
async function enable(tab) {
  await click(tab, "sync-enable");
  await until(async () => (await sample(tab)).state === "playing" && (await sample(tab)).position > 0.5, "YouTube first frames");
  await click(tab, "mesh-start");
}
async function meshReady() {
  await until(async () => (await Promise.all(active.map(sample))).every(s => s?.mesh?.peers.length === active.length - 1 && !s.mesh.error &&
    s.mesh.peers.every(p => p.connection === "connected" && p.stats?.local_candidate === "relay" &&
      p.stats.inbound.some(r => r.kind === "audio" && r.packetsReceived > 0) && p.stats.inbound.some(r => r.kind === "video" && r.framesDecoded > 0))),
    "owned room relayed mesh", 60_000);
}
async function rawCommand(tab, snapshot) {
  return evaluate(tab, `window.spikeCommand(${JSON.stringify({op: "pause", revision: snapshot.revision, authority_revision: snapshot.access.authority_revision})})`);
}

try {
  const host = await open(chrome, `${path}?ice=relay-udp`, await context());
  await input(host, "access-name", "Owner"); await click(host, "sync-create");
  await until(async () => (await evaluate(host, 'document.getElementById("sync-error").textContent')).includes("Sign in"), "anonymous creation refused");
  const loggedIn = await evaluate(host, `(async () => {
    const auth = await fetch('/dev/spikes/room-access/session').then(r => r.json());
    const response = await fetch('/users/log-in', {method: 'POST', headers: {'content-type':'application/x-www-form-urlencoded', 'x-csrf-token':auth.csrf_token},
      body: new URLSearchParams({'users[token]':${JSON.stringify(fixture.login_token)}, '_action':'confirmed'})});
    return response.ok && (await fetch('/dev/spikes/room-access/session').then(r => r.json())).signed_in;
  })()`);
  assert.equal(loggedIn, true);
  const csrfBlocked = await evaluate(host, `(async () => (await fetch('/dev/spikes/room-access/rooms', {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status)()`);
  assert.equal(csrfBlocked, 403);
  await click(host, "sync-create"); await ready(host); active.push(host);
  assert.equal((await sample(host)).role, "host");
  await until(async () => (await evaluate(host, 'document.getElementById("sync-invite").href')).includes("/room/"), "invitation rendered");
  const invite = await evaluate(host, 'document.getElementById("sync-invite").href');
  const ownerIdentity = (await sample(host)).access.owner_identity;
  await click(host, "sync-enable"); await click(host, "sync-play");
  await until(async () => (await sample(host)).position > 0.5, "owner first YouTube frame");
  await click(host, "mesh-start");
  pass("real sign-in creates an owned room; anonymous creation and missing CSRF are rejected");

  const guestContexts = [];
  for (let n = 1; n <= 4; n++) {
    const id = n === 2 ? undefined : await context(); guestContexts.push(id);
    const tab = await open(n === 2 ? firefox : chrome, invite, id);
    await input(tab, "access-name", `Guest ${n}`); await click(tab, "sync-join"); await ready(tab);
    assert.equal((await sample(tab)).role, "guest");
    active.push(tab); await enable(tab); await meshReady();
  }
  await input(active[1], "mesh-chat-input", "Named guest message"); await click(active[1], "mesh-chat-send");
  await until(async () => (await evaluate(host, 'document.getElementById("mesh-chat-log").textContent')).includes("Guest 1: Named guest message"), "named chat");
  const extra = await open(chrome, invite, await context());
  await input(extra, "access-name", "Extra guest"); await click(extra, "sync-join");
  await until(async () => (await sample(extra))?.error.includes("room_full"), "sixth participant rejected");
  pass("four accountless named guests form a five-person mixed-browser relayed mesh with YouTube and chat; sixth is rejected");

  const original = active[1], originalID = (await sample(original)).mesh.self_id;
  const replacement = await open(chrome, invite, guestContexts[0]);
  await input(replacement, "access-name", "Guest 1 new tab"); await click(replacement, "sync-join"); await ready(replacement);
  await until(async () => !(await sample(original)).connected && (await sample(original)).mesh.local_tracks.length === 0, "old tab releases capture");
  assert.equal((await sample(replacement)).mesh.self_id, originalID);
  assert.equal((await sample(replacement)).access.seat_count, 5);
  active[1] = replacement; await enable(replacement); await meshReady();
  pass("same-browser second tab retains one seat and identity, closes old media, and preserves guest join order");

  const first = active[1], second = active[2];
  const before = await sample(first);
  assert.equal((await rawCommand(first, before)).response.reason, "forbidden");
  await click(host, "sync-disconnect");
  await until(async () => !(await sample(first)).access.owner_present, "owner absent");
  assert.equal((await sample(first)).access.can_control, false);
  const graceStart = Date.now();
  await until(async () => (await sample(first)).access.can_control, "ten-second guest handoff", 20_000);
  assert.ok(Date.now() - graceStart >= 8000);
  assert.equal((await sample(first)).access.owner_identity, ownerIdentity);
  await click(first, "sync-pause"); await until(async () => !(await sample(second)).playing, "guest pause reaches another browser");
  await input(first, "sync-seconds", "15"); await click(first, "sync-seek");
  await click(first, "sync-play");
  await until(async () => (await sample(second)).state === "playing" && (await sample(second)).position >= 15, "guest seek/play reaches Firefox");
  const guestAuthority = await sample(first);
  await click(host, "sync-reconnect");
  await until(async () => (await sample(host)).access.can_control && !(await sample(first)).access.can_control, "owner automatically reclaims control");
  assert.equal((await sample(host)).access.owner_identity, ownerIdentity);
  assert.equal((await rawCommand(first, guestAuthority)).response.reason, "forbidden");
  pass("guest cannot forge control; ten-second handoff preserves ownership and timeline; owner return immediately revokes former guest authority");

  await click(host, "sync-disconnect");
  await until(async () => (await sample(first)).access.can_control, "second host absence", 20_000);
  await click(first, "sync-disconnect");
  await until(async () => (await sample(second)).access.can_control, "next connected guest controls");
  await click(first, "sync-reconnect");
  await until(async () => (await sample(first)).connected, "guest reconnects");
  assert.equal((await sample(first)).mesh.self_id, originalID);
  assert.equal((await sample(first)).access.can_control, false);
  await click(host, "sync-reconnect");
  await until(async () => (await sample(host)).access.can_control, "host reclaims again");
  await meshReady();
  pass("guest-controller disconnect chooses the next connected guest; reserved reconnect retains identity without stealing control");

  const last = active[4];
  await click(last, "sync-disconnect");
  await until(async () => (await sample(host)).access.connected_count === 4, "guest transport departed");
  const reservedAt = Date.now();
  await click(extra, "sync-join");
  await until(async () => (await sample(extra))?.error.includes("room_full"), "reserved seat blocks admission");
  await until(async () => (await sample(host)).access.seat_count === 4, "thirty-second guest seat expiry", 40_000);
  assert.ok(Date.now() - reservedAt >= 28_000);
  await click(extra, "sync-join"); await ready(extra);
  active[4] = extra; await enable(extra); await meshReady();
  pass("guest seat blocks new admission during its thirty-second reservation, then admits a new guest without exceeding five seats");

  await evaluate(host, `(async()=>{
    const auth=await fetch('/dev/spikes/room-access/session').then(r=>r.json());
    await fetch('/users/log-out',{method:'DELETE',headers:{'x-csrf-token':auth.csrf_token}});
  })()`);
  await until(async () => !(await sample(host)).connected, "logout disconnects owner transport");
  await until(async () => (await sample(first)).access.can_control, "handoff after logout", 20_000);
  assert.equal((await sample(first)).access.owner_identity, ownerIdentity);
  pass("logout revokes the owner's active socket and hands playback to a guest without transferring ownership");

  report.samples = await Promise.all(active.map(tab => sample(tab).then(reportSample)));
  assert.deepEqual(chrome.errors, []); assert.deepEqual(firefox.errors, []);
  report.result = "pass";
} catch (error) {
  report.result = "fail"; report.failure = error.stack;
  report.samples = await Promise.all(active.map(tab => sample(tab).then(reportSample).catch(e => ({error: e.message}))));
  console.error(error); process.exitCode = 1;
} finally {
  report.errors = {chrome: chrome.errors, firefox: firefox.errors};
  await writeFile(".spike-access/browser-report.json", JSON.stringify(report, null, 2));
  for (const tab of tabs) { try { await click(tab, "sync-leave"); } catch {} }
  for (const browserContextId of contexts) { try { await chrome.send("Target.disposeBrowserContext", {browserContextId}); } catch {} }
  chrome.tabs = [];
  await chrome.close(); await firefox.close();
}
