// Real audio-only/full-media negotiation and YouTube startup; camera failure is injected.
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";
const base = `${process.env.APP_URL || "https://localhost:4001"}/dev/spikes/youtube-mesh-manual`;
const browsers = [], tabs = [], report = {checks: []};
const sample = tab => tab.browser.sample(tab);
const click = (tab, id) => tab.browser.click(tab, id);
const evaluate = (tab, expression) => tab.browser.evaluate(tab, expression);
const pass = name => { report.checks.push(name); console.log(`PASS ${name}`); };
async function instrument(tab) {
  await evaluate(tab, `(() => {
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices), tracks = [];
    window.captureCalls = [];
    window.cameraFails = false;
    navigator.mediaDevices.getUserMedia = async request => {
      window.captureCalls.push({audio: !!request.audio, video: !!request.video});
      if (request.video && window.cameraFails) throw new DOMException('The object can not be found here.', 'NotFoundError');
      const stream = await capture(request); tracks.push(...stream.getTracks()); return stream;
    };
    const Native = window.RTCPeerConnection, pcs = [];
    window.RTCPeerConnection = class extends Native { constructor(...args) { super(...args); pcs.push(this); } };
    window.nativeMedia = () => ({tracks: tracks.map(t => t.readyState), pcs: pcs.map(pc => pc.connectionState)});
  })()`);
}
async function connected(audioOnly, full) {
  await until(async () => {
    const a = await sample(audioOnly), f = await sample(full);
    const audio = s => s?.mesh?.peers[0]?.stats?.inbound.some(r => (r.kind || r.mediaType) === "audio" && r.packetsReceived > 0);
    return a?.mesh.local_tracks.length === 1 && f?.mesh.local_tracks.length === 2 &&
      [a, f].every(s => s.mesh.peers.length === 1 && s.mesh.peers[0].connection === "connected" && !s.mesh.error) &&
      audio(a) && audio(f) && a.mesh.peers[0].video_width > 0 &&
      a.mesh.peers[0].stats.inbound.some(r => (r.kind || r.mediaType) === "video" && r.framesDecoded > 0);
  }, "audio-only receives remote camera and both peers receive audio", 60_000);
  const before = await sample(audioOnly);
  await delay(1800);
  const after = await sample(audioOnly);
  const frames = s => s.mesh.peers[0].stats.inbound.find(r => (r.kind || r.mediaType) === "video").framesDecoded;
  assert.ok(frames(after) > frames(before));
}
try {
  const chrome = await SpikeBrowser.connect("chrome"), firefox = await SpikeBrowser.connect("firefox");
  browsers.push(chrome, firefox); report.browsers = browsers.map(b => ({kind: b.kind, version: b.version}));
  const host = await firefox.open(base); tabs.push(host); await instrument(host);
  await click(host, "sync-create"); await until(async () => (await sample(host))?.ready, "host player ready");
  await click(host, "sync-enable");
  await until(async () => (await sample(host)).state === "cued", "paused room shows a cued player");
  const enabled = await sample(host);
  assert.equal(enabled.playing, false);
  assert.ok(await evaluate(host, 'document.getElementById("sync-status").textContent.includes("room is paused: click Play for everyone")'));
  await click(host, "sync-play");
  await until(async () => (await sample(host)).state === "playing" && (await sample(host)).position > 1, "real YouTube starts after host play");
  pass("Firefox-family host: Enable leaves the room paused with clear instructions; Play advances real YouTube");
  const invite = await evaluate(host, 'document.getElementById("sync-invite").href');
  const guest = await chrome.open(invite); tabs.push(guest); await instrument(guest);
  await click(guest, "sync-join"); await until(async () => (await sample(guest))?.ready, "guest ready");
  await click(guest, "sync-enable");
  await until(async () => (await sample(guest)).state === "playing" && (await sample(guest)).position > 1, "guest plays");
  const identities = await Promise.all(tabs.map(async tab => ({tab, id: (await sample(tab)).mesh.self_id})));
  identities.sort((a,b) => a.id.localeCompare(b.id));
  const lower = identities[0].tab, higher = identities[1].tab;
  await evaluate(lower, "window.cameraFails = true");
  await click(lower, "mesh-start"); await click(higher, "mesh-start");
  await connected(lower, higher);
  assert.match((await sample(lower)).mesh.warning, /Camera: no usable camera/);
  assert.ok(await evaluate(lower, 'document.getElementById("manual-media-error").textContent.includes("Camera:")'));
  await click(lower, "manual-audio-enable");
  assert.equal((await sample(lower)).mesh.audio.enabled, true);
  pass("missing camera keeps a live microphone; audio-only offerer receives the other participant's video");
  for (const tab of tabs) await click(tab, "mesh-stop");
  await until(async () => (await Promise.all(tabs.map(sample))).every(s => s.mesh.peers.length === 0 && s.mesh.local_tracks.length === 0), "media stopped before reversing roles");
  await evaluate(lower, "window.cameraFails = false");
  await evaluate(higher, "window.captureCalls = []");
  await click(higher, "mesh-start-microphone"); await click(lower, "mesh-start");
  await connected(higher, lower);
  assert.ok(await evaluate(higher, "window.captureCalls.length === 1 && !window.captureCalls[0].video"));
  pass("explicit microphone-only answerer never requests a camera and receives the offerer's video");
  for (const tab of tabs) {
    await click(tab, "sync-leave");
    await until(async () => { const r = await evaluate(tab, "nativeMedia()"); return r.pcs.every(s => s === "closed") && r.tracks.every(s => s === "ended"); }, "native resources ended");
  }
  pass("capture fallback and microphone-only modes release every acquired track and native connection");
  assert.ok(browsers.every(b => b.errors.length === 0), JSON.stringify(browsers.map(b => b.errors)));
  report.result = "pass";
} catch (error) {
  report.result = "fail"; report.failure = error.stack; console.error(error); process.exitCode = 1;
  try { report.last = await Promise.all(tabs.map(sample)); } catch {}
} finally {
  report.errors = browsers.map(b => ({kind: b.kind, errors: b.errors}));
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  for (const browser of browsers) await browser.close();
}
