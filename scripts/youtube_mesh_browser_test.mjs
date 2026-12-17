// Real WebRTC and YouTube; fake capture devices must be configured at browser launch.
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";
const path = `${process.env.APP_URL || "https://localhost:4001"}/dev/spikes/youtube-mesh`;
const browsers = [], tabs = [], allTabs = [];
const report = {date: new Date().toISOString(), checks: [], measurements: [], scope: "One workstation; synthetic capture; muted audio; no STUN/TURN. Functional evidence only."};
const sample = tab => tab.browser.sample(tab);
const mesh = async tab => (await sample(tab))?.mesh;
const click = (tab, id) => tab.browser.click(tab, id);
const input = (tab, id, text) => tab.browser.setInput(tab, id, text);
const read = () => Promise.all(tabs.map(async tab => ({name: tab.name, ...await sample(tab)})));
const instrument = tab => tab.browser.evaluate(tab, `(() => {
  const PCs = [], tracks = [], Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native { constructor(...args) { super(...args); PCs.push(this); } };
  const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await capture(...args); tracks.push(...stream.getTracks()); return stream; };
  window.meshResources = () => ({connections: PCs.map(pc => pc.connectionState), tracks: tracks.map(t => t.readyState), attached: [...document.querySelectorAll('#mesh-videos video')].filter(v => v.srcObject).length});
})()`);
async function fullMesh(count = tabs.length) {
  await until(async () => (await Promise.all(tabs.map(mesh))).every(m => m?.connected && !m.error && m.participants === count && m.peers.length === count - 1 && m.peers.every(p => p.connection === "connected" && p.video_width > 0 && p.remote_tracks.length === 2 && p.remote_tracks.every(t => t.readyState === "live") && p.stats?.inbound.some(r => (r.kind || r.mediaType) === "video" && r.framesDecoded > 0) && p.stats?.inbound.some(r => (r.kind || r.mediaType) === "audio" && r.packetsReceived > 0))), `${count}-person full mesh with decoded video and received audio`, 60_000);
}
async function playing() {
  await until(async () => (await read()).every(s => s.state === "playing" && !s.error && Math.abs(s.drift) < 1.5), "five YouTube players following the room", 60_000);
}
async function pass(name, extra = {}) { report.checks.push({name, ...extra}); console.log(`PASS ${name}`); }
async function measurement(name, seconds = 10) {
  const before = await read(); const started = Date.now(); await delay(seconds * 1000); const after = await read();
  const elapsed = (Date.now() - started) / 1000;
  const rows = after.map((s, index) => ({name: s.name, drift: s.drift, error: s.mesh.error,
    peers: s.mesh.peers.map(peer => {
      const old = before[index].mesh.peers.find(p => p.id === peer.id);
      const sum = (stats, direction, field) => stats?.[direction].reduce((n, r) => n + (r[field] || 0), 0) || 0;
      const delta = (direction, field) => sum(peer.stats, direction, field) - sum(old?.stats, direction, field);
      assert.ok(delta("inbound", "framesDecoded") > 0 && delta("inbound", "packetsReceived") > 0, `${s.name}: incoming media advances`);
      assert.ok(delta("outbound", "framesEncoded") > 0 && delta("outbound", "packetsSent") > 0, `${s.name}: outgoing media advances`);
      assert.ok(peer.video_time > old.video_time, `${s.name}: remote video element advances`);
      return {id: peer.id, incoming_kbps: delta("inbound", "bytesReceived") * 8 / elapsed / 1000,
        outgoing_kbps: delta("outbound", "bytesSent") * 8 / elapsed / 1000,
        decoded_fps: delta("inbound", "framesDecoded") / elapsed,
        encoded_fps: delta("outbound", "framesEncoded") / elapsed,
        lost_packets_delta: delta("inbound", "packetsLost"), stats: peer.stats};
    })}));
  assert.ok(rows.every(r => !r.error));
  report.measurements.push({name, elapsed_seconds: elapsed, rows});
  console.log(`MEASURE ${name}: ${rows.reduce((n, r) => n + r.peers.length, 0)} connected peer endpoints`);
}
async function join(browser, invite, name) {
  const tab = await browser.open(invite); tab.name = name; tabs.push(tab); allTabs.push(tab);
  await instrument(tab); await click(tab, "sync-join");
  await until(async () => (await sample(tab))?.ready, `${name} ready`);
  await click(tab, "sync-enable");
  await until(async () => (await sample(tab)).state === "playing" && (await sample(tab)).position > 0.5, `${name} first YouTube frames`);
  await click(tab, "mesh-start");
  await fullMesh(); return tab;
}
async function released(tab) {
  await until(async () => { const r = await tab.browser.evaluate(tab, "meshResources()"); return r.connections.every(s => s === "closed") && r.tracks.every(s => s === "ended") && r.attached === 0; }, "native tracks ended, peer connections closed, video elements detached");
}
try {
  const chrome = await SpikeBrowser.connect("chrome"); browsers.push(chrome);
  const firefox = await SpikeBrowser.connect("firefox"); browsers.push(firefox);
  report.browsers = browsers.map(b => ({name: b.kind, version: b.version}));
  const host = await chrome.open(path); host.name = "chrome-host"; tabs.push(host); allTabs.push(host);
  await instrument(host); await click(host, "sync-create");
  await until(async () => (await sample(host))?.ready && (await sample(host)).role === "host", "host ready");
  const invite = `${path}/room/${(await sample(host)).room}`;
  await click(host, "sync-enable"); await click(host, "sync-play");
  await until(async () => (await sample(host)).state === "playing" && (await sample(host)).position > 0.5, "host first YouTube frames");
  await click(host, "mesh-start"); await fullMesh();
  await join(chrome, invite, "chrome-guest-1");
  await join(chrome, invite, "chrome-guest-2");
  const guest = await join(firefox, invite, "firefox-guest");
  const departing = await join(chrome, invite, "chrome-guest-3");
  await click(host, "sync-pause");
  await until(async () => (await read()).every(s => s.state === "paused" && Math.abs(s.drift) < 0.6), "five-person shared pause with active conferencing");
  await input(host, "sync-seconds", "45"); await click(host, "sync-seek");
  await until(async () => (await read()).every(s => s.state === "paused" && Math.abs(s.position - 45) < 0.8), "five-person shared seek with active conferencing");
  await click(host, "sync-play");
  await playing(); await measurement("five-way mesh with shared YouTube");
  await pass("five participants: ten peer pairs, bidirectional audio packets and decoded video, shared YouTube");
  await pass("shared pause, seek and resumed playback work during five-way conferencing");

  for (const [tab, text] of [[host, "Host says hello"], [guest, "<img src=x onerror=alert(1)> Guest hello"]]) {
    await input(tab, "mesh-chat-input", text); await click(tab, "mesh-chat-send");
  }
  await until(async () => (await Promise.all(tabs.map(mesh))).every(m => m.chat_count === 2), "chat delivered to all five");
  for (const tab of tabs) assert.equal(await tab.browser.evaluate(tab, "document.querySelectorAll('#mesh-chat-log img').length"), 0);
  assert.equal(new Set((await Promise.all(tabs.map(mesh))).map(m => JSON.stringify(m.chat_ids))).size, 1);
  await pass("host and guest chat arrives in order and renders markup as text");

  const sixth = await chrome.open(invite); await click(sixth, "sync-join");
  await until(() => chrome.evaluate(sixth, 'document.getElementById("sync-error").textContent.includes("room_full")'), "sixth participant rejected");
  await pass("five-person cap includes host and rejects sixth participant");
  await click(sixth, "sync-leave");

  const created = (await mesh(guest)).created;
  await click(guest, "mesh-audio"); await click(guest, "mesh-video");
  assert.ok((await mesh(guest)).local_tracks.every(t => !t.enabled));
  await click(guest, "mesh-audio"); await click(guest, "mesh-video");
  assert.ok((await mesh(guest)).local_tracks.every(t => t.enabled));
  assert.equal((await mesh(guest)).created, created);
  await fullMesh(); await pass("camera and microphone toggles preserve existing peer connections");

  await click(guest, "mesh-stop"); await released(guest);
  await until(async () => (await Promise.all(tabs.filter(t => t !== guest).map(mesh))).every(m => m.peers.length === 3), "stop media removes peers");
  await click(guest, "mesh-start"); await fullMesh();
  await pass("stop releases capture and connections; restart restores full mesh");

  const oldId = (await mesh(guest)).self_id;
  await click(guest, "sync-disconnect");
  await until(async () => (await Promise.all(tabs.filter(t => t !== guest).map(mesh))).every(m => m.participants === 4 && m.peers.length === 3), "disconnect removes old identity");
  await click(guest, "sync-reconnect"); await fullMesh();
  assert.notEqual((await mesh(guest)).self_id, oldId);
  assert.equal((await mesh(guest)).chat_count, 2);
  await pass("transport reconnect replaces identity, restores chat and media without stale peers");

  await click(departing, "sync-leave"); await released(departing); tabs.splice(tabs.indexOf(departing), 1);
  await fullMesh(); await pass("explicit leave releases all native media resources");
  const replacement = await join(chrome, invite, "chrome-replacement");
  assert.equal((await mesh(replacement)).chat_count, 2);
  await chrome.send("Target.closeTarget", {targetId: replacement.context}); tabs.splice(tabs.indexOf(replacement), 1);
  await fullMesh(); await pass("tab closure removes peers and frees capacity");
  await join(chrome, invite, "chrome-final-guest");
  await playing(); await measurement("restored five-way mesh after churn", 6);
  for (const tab of tabs) { await click(tab, "sync-leave"); await released(tab); }
  await pass("all participants leave with native connections closed, capture ended, elements detached");
  assert.ok(browsers.every(b => b.errors.length === 0), JSON.stringify(browsers.map(b => b.errors)));
  report.result = "pass";
} catch (error) {
  report.result = "fail"; report.failure = error.stack; console.error(error); process.exitCode = 1;
  try { report.last = await read(); } catch { /* closed tab */ }
} finally {
  report.errors = browsers.map(b => ({browser: b.kind, errors: b.errors}));
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({result: report.result, checks: report.checks, failure: report.failure}));
  for (const browser of browsers) await browser.close();
}
