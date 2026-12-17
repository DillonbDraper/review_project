// Checks the manual test apparatus with real browsers and synthetic capture.
// Human audio, real hardware and certificate installation remain manual 3B checks.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";
const path = `${process.env.APP_URL || "https://localhost:4001"}/dev/spikes/youtube-mesh-manual`;
const browsers = [], tabs = [];
const report = {date: new Date().toISOString(), checks: [], scope: "Manual apparatus validation with synthetic devices, not a completed physical-device 3B session."};
const click = (tab, id) => tab.browser.click(tab, id);
const input = (tab, id, value) => tab.browser.setInput(tab, id, value);
const sample = tab => tab.browser.sample(tab);
const evaluate = (tab, expression) => tab.browser.evaluate(tab, expression);
const pass = name => { report.checks.push(name); console.log(`PASS ${name}`); };
async function instrument(tab) {
  await evaluate(tab, `(() => {
    const NativePC = window.RTCPeerConnection, getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const pcs = [], tracks = [];
    window.RTCPeerConnection = class extends NativePC { constructor(...args) { super(...args); pcs.push(this); } };
    navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await getMedia(...args); tracks.push(...stream.getTracks()); return stream; };
    window.manualNativeResources = () => ({pcs: pcs.map(pc => pc.connectionState), tracks: tracks.map(t => t.readyState), attached: [...document.querySelectorAll('#mesh-videos video')].filter(v => v.srcObject).length});
    const create = URL.createObjectURL.bind(URL);
    window.manualDownloads = [];
    URL.createObjectURL = blob => { window.manualDownloads.push(blob); return create(blob); };
  })()`);
}
async function meshReady() {
  await until(async () => (await Promise.all(tabs.map(sample))).every(s => s?.mesh?.peers.length === tabs.length - 1 && !s.mesh.error && s.mesh.local_tracks.length === 2 && s.mesh.peers.every(p => p.connection === "connected" && p.video_width > 0 && p.stats?.inbound.some(r => r.kind === "audio" && r.packetsReceived > 0) && p.stats?.inbound.some(r => r.kind === "video" && r.framesDecoded > 0))), "five-person manual mesh", 60_000);
}
try {
  const chrome = await SpikeBrowser.connect("chrome"); browsers.push(chrome);
  const firefox = await SpikeBrowser.connect("firefox"); browsers.push(firefox);
  if (process.env.DOWNLOAD_PATH) await chrome.send("Browser.setDownloadBehavior", {behavior: "allow", downloadPath: process.env.DOWNLOAD_PATH});
  const host = await chrome.open(path); tabs.push(host); await instrument(host);
  await input(host, "manual-label", "Host laptop"); await input(host, "manual-hardware", "Synthetic test device");
  await click(host, "sync-create"); await until(async () => (await sample(host))?.ready, "host ready");
  const invite = await evaluate(host, 'document.getElementById("sync-invite").href');
  assert.ok(invite.startsWith(`${path}/room/`));
  await click(host, "sync-enable"); await click(host, "sync-play");
  await until(async () => (await sample(host)).state === "playing" && (await sample(host)).position > 0.5, "host first YouTube frames");
  await click(host, "mesh-start");
  for (let index = 0; index < 4; index++) {
    const tab = await (index === 2 ? firefox : chrome).open(invite); tabs.push(tab); await instrument(tab);
    await input(tab, "manual-label", `Guest ${index}`);
    await click(tab, "sync-join"); await until(async () => (await sample(tab))?.ready, "guest ready");
    await click(tab, "sync-enable");
    await until(async () => (await sample(tab)).state === "playing" && (await sample(tab)).position > 0.5, "guest first YouTube frames");
    await click(tab, "mesh-start"); await meshReady();
  }
  pass("manual guest links retain mode and form a five-person mixed-browser mesh");
  for (const tab of tabs) {
    assert.equal((await sample(tab)).mesh.audio.enabled, false);
    await click(tab, "manual-audio-enable");
    await until(async () => (await sample(tab)).mesh.audio.enabled && !(await sample(tab)).mesh.audio.blocked, "room audio playback accepted");
    const videos = await evaluate(tab, `[...document.querySelectorAll('#mesh-videos video')].map(v => ({local: v.closest('figure').id === 'mesh-video-local', muted: v.muted, paused: v.paused}))`);
    assert.equal(videos.length, 5);
    assert.ok(videos.every(v => v.local ? v.muted : !v.muted && !v.paused));
  }
  pass("remote playback enables in both browsers; self-preview stays muted");
  const guest = tabs[3];
  await input(guest, "manual-volume", "0.25");
  assert.ok(await evaluate(guest, "[...document.querySelectorAll('#mesh-videos figure:not(#mesh-video-local) video')].every(v => v.volume === 0.25)"));
  await click(guest, "manual-audio-mute");
  assert.ok(await evaluate(guest, "[...document.querySelectorAll('#mesh-videos video')].every(v => v.muted)"));
  pass("local room volume and mute controls work without stopping microphone capture");
  assert.ok((await sample(guest)).mesh.local_tracks.every(t => t.enabled && t.readyState === "live"));

  await evaluate(guest, `(() => { window.originalMediaPlay = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function() {
    if (this.srcObject && !this.muted) return Promise.reject(new DOMException('Injected autoplay rejection', 'NotAllowedError'));
    return window.originalMediaPlay.call(this);
  }; })()`);
  await click(guest, "manual-audio-enable");
  await until(async () => (await sample(guest)).mesh.audio.blocked > 0, "injected playback refusal reported");
  assert.ok(await evaluate(guest, 'document.getElementById("manual-audio-status").textContent.includes("blocked")'));
  await evaluate(guest, "HTMLMediaElement.prototype.play = window.originalMediaPlay");
  await click(guest, "manual-audio-enable");
  await until(async () => (await sample(guest)).mesh.audio.blocked === 0, "playback retry clears refusal");
  pass("blocked-playback UI is visible and recovers on another enable click (injected rejection)");

  await input(guest, "manual-notes", "Test marker: guest recovery; CPU remains a manual observation");
  await click(guest, "manual-marker");
  await evaluate(guest, 'document.getElementById("manual-check-audio").value = "untested"');
  await click(guest, "manual-export");
  const payload = await evaluate(guest, "JSON.parse(await window.manualDownloads.at(-1).text())");
  assert.equal(payload.schema, "review-project-mesh-3b/v1");
  assert.equal(payload.checks.audio, "untested");
  assert.ok(payload.samples.length > 0);
  assert.ok(payload.events.some(e => e.action === "observation"));
  assert.ok(payload.samples.some(row => row.sample.mesh.peers.length === 4));
  assert.ok(!/deviceId|groupId|host_token|PRIVATE KEY/.test(JSON.stringify(payload)));
  assert.ok(payload.samples.at(-1).sample.mesh.peers.some(p => p.stats?.inbound.some(r => r.codec)));
  pass("download contains statistics, metadata, markers and explicit untested outcomes; capture IDs excluded");
  assert.equal(await evaluate(host, 'document.getElementById("manual-label").value'), "Host laptop");
  pass("metadata and manual controls survive Hologram telemetry updates");
  for (const tab of tabs) {
    await click(tab, "sync-leave");
    await until(async () => { const r = await evaluate(tab, "manualNativeResources()"); return r.pcs.every(s => s === "closed") && r.tracks.every(s => s === "ended") && r.attached === 0; }, "native manual-mode cleanup");
    await input(tab, "manual-notes", "Confirmed camera/microphone indicators after Leave");
    await click(tab, "manual-export");
    const final = await evaluate(tab, "JSON.parse(await window.manualDownloads.at(-1).text())");
    assert.ok(final.ended_at);
    assert.equal(final.samples.at(-1).sample.mesh.peers.length, 0);
    assert.equal(final.samples.at(-1).sample.mesh.local_tracks.length, 0);
    assert.ok(final.metadata.notes.includes("after Leave"));
  }
  pass("all five release native media and retain downloadable final reports after Leave");
  assert.ok(browsers.every(b => b.errors.length === 0), JSON.stringify(browsers.map(b => b.errors)));
  report.result = "pass";
} catch (error) {
  report.result = "fail"; report.failure = error.stack; console.error(error); process.exitCode = 1;
  try { report.last = await Promise.all(tabs.map(sample)); } catch { /* leave disposes samples */ }
} finally {
  report.errors = browsers.map(b => ({name: b.kind, errors: b.errors}));
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  for (const browser of browsers) await browser.close();
}
