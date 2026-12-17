// Local-only real-room verification. Prepare login with scripts/playback_fixture.exs.
// APP_URL=http://localhost:4000 PLAYBACK_FIXTURE=/tmp/review-uploaded-fixture.json
// MEDIA_FILE=sample-30s-720p.mp4 PARTICIPANTS=5 BROWSER=chrome node this-file
import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { SpikeBrowser, until } from "./lib/spike_browser.mjs";

export function localURL(value) {
  const url = new URL(value);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Local app only");
  assert.ok(["http:", "https:"].includes(url.protocol));
  return url.origin;
}
export function guestBrowser(value = "chrome") {
  assert.ok(["chrome", "firefox"].includes(value), "GUEST_BROWSER must be chrome or firefox");
  return value;
}
export function metrics(rows) {
  assert.ok(rows.length > 0 && rows.every(row => row.length >= 2));
  const drift = rows.flatMap(row => row.map(s => Math.abs(s.position - s.target))).sort((a,b) => a-b);
  assert.ok(drift.every(Number.isFinite), "finite drift samples required");
  return { samples: drift.length, p95AbsDrift: drift[Math.ceil(drift.length * 0.95)-1], maxSpread: Math.max(...rows.map(row => Math.max(...row.map(s=>s.position))-Math.min(...row.map(s=>s.position)))) };
}
export function recoveredSeek(samples, position, elapsedMs) {
  const expected = position + elapsedMs / 1000;
  return samples.length >= 2 && Number.isFinite(expected) && elapsedMs >= 0 && elapsedMs <= 5000 && samples.every(s =>
    s.ready && s.state === 1 && Number.isFinite(s.position) && Number.isFinite(s.target) &&
    Math.abs(s.position - s.target) <= 0.5 && Math.abs(s.target - expected) <= 0.75);
}
export function timedMetrics(rows) {
  const projected = rows.map(row => {
    assert.ok(row.every(s => Number.isFinite(s.sampledAt) && Number.isFinite(s.playbackRate ?? 1) && (s.playbackRate ?? 1) > 0 && s.ready && s.state === 1 && !s.seeking && !s.error), 'Timestamp projection requires stable playing samples');
    const at = Math.max(...row.map(s => s.sampledAt));
    return row.map(s => ({...s, position: s.position + (at - s.sampledAt) / 1000 * (s.playbackRate ?? 1), target: s.target + (at - s.sampledAt) / 1000}));
  });
  return {...metrics(projected), maxSamplingSkewMs: Math.max(...rows.map(row => Math.max(...row.map(s => s.sampledAt)) - Math.min(...row.map(s => s.sampledAt))))};
}
async function chooseFile(browser, tab, file) {
  await browser.send("Page.setInterceptFileChooserDialog", {enabled: true}, tab.session);
  let listener, timer;
  const chooser = new Promise((resolve, reject) => {
    listener = ({data}) => {
      const event = JSON.parse(data);
      if (event.sessionId === tab.session && event.method === "Page.fileChooserOpened") resolve(event.params.backendNodeId);
    };
    browser.socket.addEventListener("message", listener);
    timer = setTimeout(() => reject(new Error("File chooser did not open")), 10_000);
  });
  try {
    const [, backendNodeId] = await Promise.all([tab.browser.click(tab, "choose-upload"), chooser]);
    await browser.send("DOM.setFileInputFiles", {backendNodeId, files: [file]}, tab.session);
  } finally {
    clearTimeout(timer);
    browser.socket.removeEventListener("message", listener);
    await browser.send("Page.setInterceptFileChooserDialog", {enabled: false}, tab.session);
  }
}
// Counters are kept per RTP stream: a new/replaced stream cannot masquerade as progress.
export function advancingRTP(before, after) {
  return ["inbound-rtp", "outbound-rtp"].every(type => ["audio", "video"].every(kind =>
    after.some(row => {
      const prior = before.find(item => item.id === row.id && item.peer === row.peer && item.type === type && item.kind === kind);
      const key = type === "inbound-rtp" ? "bytesReceived" : "bytesSent";
      return row.type === type && row.kind === kind && prior && Number.isFinite(prior[key]) && Number.isFinite(row[key]) && row[key] > prior[key];
    })));
}
const socketTracking = `(() => {
  if (globalThis.__uploadSockets) return;
  globalThis.__uploadSockets = [];
  const NativeSocket = WebSocket;
  globalThis.WebSocket = class extends NativeSocket { constructor(...args) { super(...args); __uploadSockets.push(this); } };
})()`;
// Bounded diagnostics collected after the timing window, not by polling getStats
// inside each sample. Keep raw sample times to expose debugger scheduling skew.
const playbackDiagnostics = `(() => {
  const state = globalThis.__uploadPlaybackDiagnostics = {events: [], commands: [], longTasks: []};
  const retain = (list, value) => { list.push(value); if (list.length > 150) list.shift(); };
  const stamp = () => performance.timeOrigin + performance.now();
  for (const type of ['loadedmetadata', 'canplay', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'error']) {
    document.addEventListener(type, event => {
      const v = event.target;
      if (v.matches?.('#video-player-host video')) retain(state.events, {at: stamp(), type, position: v.currentTime, readyState: v.readyState, seeking: v.seeking});
    }, true);
  }
  const native = globalThis.ReviewPlaybackNative;
  if (native) {
    const command = native.command;
    native.command = (...args) => { retain(state.commands, {at: stamp(), operation: args[1], value: args[2]}); return command(...args); };
  }
  if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
    new PerformanceObserver(list => { for (const e of list.getEntries()) retain(state.longTasks, {at: performance.timeOrigin + e.startTime, duration: e.duration}); }).observe({type: 'longtask'});
  }
})()`;
// Install before room admission. Synthetic sources never request real devices.
const syntheticConference = `(() => {
  if (globalThis.__uploadConference) return;
  globalThis.__uploadConference = {peers: [], tracks: [], sources: []};
  const state = __uploadConference, Peer = RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); state.peers.push(this); } };
  navigator.mediaDevices.getUserMedia = async request => {
    const tracks = [];
    if (request.audio) {
      const context = new AudioContext(), oscillator = context.createOscillator(), destination = context.createMediaStreamDestination();
      oscillator.frequency.value = 440; oscillator.connect(destination); oscillator.start(); await context.resume();
      state.sources.push(context, oscillator); tracks.push(...destination.stream.getAudioTracks());
    }
    if (request.video) {
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
      const context = canvas.getContext('2d'); let frame = 0;
      const paint = () => { context.fillStyle = frame++ % 2 ? '#248' : '#842'; context.fillRect(0, 0, 320, 180); };
      paint(); state.sources.push(setInterval(paint, 100)); tracks.push(...canvas.captureStream(10).getVideoTracks());
    }
    state.tracks.push(...tracks); return new MediaStream(tracks);
  };
})()`;
const conferenceSample = `(async () => {
  const state = globalThis.__uploadConference;
  return {active: ['microphone', 'camera'].every(kind => document.getElementById('conference-' + kind)?.getAttribute('aria-pressed') === 'true') && ['audio', 'video'].every(kind => state.tracks.some(track => track.kind === kind && track.enabled && track.readyState === 'live')),
    rtp: (await Promise.all(state.peers.map(async (pc, peer) => pc.connectionState === 'closed' ? [] : [...(await pc.getStats()).values()].filter(item => !item.isRemote && ['inbound-rtp', 'outbound-rtp'].includes(item.type)).map(item => ({peer, id: item.id, type: item.type, kind: item.kind || item.mediaType, bytesReceived: item.bytesReceived, bytesSent: item.bytesSent, framesDecoded: item.framesDecoded, framesEncoded: item.framesEncoded}))))).flat()};
})()`;
async function verifyActiveConference(tabs, report) {
  for (const tab of tabs) {
    for (const kind of ['microphone', 'camera']) await tab.browser.click(tab, 'conference-' + kind);
  }
  const read = () => Promise.all(tabs.map(tab => tab.browser.evaluate(tab, conferenceSample)));
  await until(async () => (await read()).every(item => item.active), 'synthetic microphone and camera active');
  const before = await read();
  report.conference = {synthetic: true, before, after: null, chat: null, claim: 'RTP byte advancement only; not audible output or capacity'};
  await until(async () => {
    report.conference.after = await read();
    return report.conference.after.every((item, i) => item.active && advancingRTP(before[i].rtp, item.rtp));
  }, 'every participant inbound/outbound audio/video RTP advances');
  const message = 'Uploaded conference verification ' + Date.now();
  await tabs[0].browser.setInput(tabs[0], 'chat-draft', message);
  await tabs[0].browser.click(tabs[0], 'send-message');
  await until(async () => (await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, `[...document.querySelectorAll('#chat-messages .chat-message p')].filter(el => el.textContent === ${JSON.stringify(message)}).length === 1`)))).every(Boolean), 'shared chat delivered to every participant');
  report.conference.chat = {message, delivered: tabs.length};
}
// Check real rendered layout, not just template classes. Optional screenshots are
// disposable local artifacts; no credentials or room links are included in crops.
export async function verifyUploadDialog(tab, state) {
  const browser = tab.browser;
  await browser.evaluate(tab, `Promise.all(document.getElementById('upload-video-dialog').getAnimations().map(animation => animation.finished.catch(() => {})))`);
  const layout = await browser.evaluate(tab, `(() => {
    const dialog = document.getElementById('upload-video-dialog');
    const intro = document.getElementById('upload-introduction');
    const details = dialog.querySelector('.upload-details');
    const bounds = dialog.getBoundingClientRect();
    return {open: dialog.open, width: bounds.width, left: bounds.left,
      viewport: innerWidth, overflow: dialog.scrollWidth > dialog.clientWidth,
      lineHeight: parseFloat(getComputedStyle(intro).lineHeight),
      textGap: details.getBoundingClientRect().top - intro.getBoundingClientRect().bottom,
      progress: !!dialog.querySelector('progress'),
      progressHeight: dialog.querySelector('progress')?.getBoundingClientRect().height,
      filenameWrap: getComputedStyle(document.getElementById('upload-file-name') || intro).overflowWrap};
  })()`);
  assert.equal(layout.open, true);
  assert.equal(layout.overflow, false, `${state}: dialog must not overflow horizontally`);
  assert.ok(layout.left >= 0 && layout.width <= layout.viewport, `${state}: dialog fits viewport`);
  assert.ok(layout.lineHeight >= 20 && layout.textGap >= 16, `${state}: readable text spacing`);
  if (['workspace', 'idle', 'ready', 'confirmation', 'error'].includes(state)) assert.equal(layout.progress, false, `${state}: no idle native progress block`);
  if (state === 'transfer') assert.ok(layout.progress && layout.progressHeight <= 6, 'transfer progress is a thin track');
  if (state === 'ready') assert.equal(layout.filenameWrap, 'anywhere');
  if (process.env.UPLOAD_DIALOG_SCREENSHOTS) {
    const file = resolve(process.env.UPLOAD_DIALOG_SCREENSHOTS + '-' + browser.kind + '-' + state + '.png');
    const clip = await browser.evaluate(tab, `(() => {const r=document.getElementById('upload-video-dialog').getBoundingClientRect();return {x:r.x + scrollX,y:r.y + scrollY,width:r.width,height:r.height}})()`);
    const data = browser.kind === 'firefox' ?
      (await browser.send('browsingContext.captureScreenshot', {context: tab.context, origin: 'document', clip: {type: 'box', ...clip}})).data :
      (await browser.send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: true, clip: {...clip, scale: 1}}, tab.session)).data;
    await writeFile(file, Buffer.from(data, 'base64'));
  }
  return layout;
}
export async function verifyWorkspaceUpload(tab) {
  const browser = tab.browser;
  assert.equal(await browser.evaluate(tab, "document.getElementById('upload-video')?.disabled"), false, "workspace upload entry must respond to a click");
  await browser.click(tab, "upload-video");
  await until(() => browser.evaluate(tab, "document.getElementById('upload-video-dialog')?.open"), "workspace upload explanation");
  assert.match(await browser.evaluate(tab, "document.getElementById('upload-room-required')?.textContent || ''"), /Create or join a room/);
  assert.equal(await browser.evaluate(tab, "!!document.getElementById('choose-upload')"), false, "no file chooser without a room");
  await verifyUploadDialog(tab, 'workspace');
  await browser.click(tab, "upload-create-room");
  await until(() => browser.evaluate(tab, "document.getElementById('create-room-dialog')?.open && !document.getElementById('upload-video-dialog')?.open"), "upload entry leads to room creation");
  await browser.click(tab, "close-create-room");
  await until(() => browser.evaluate(tab, "!document.getElementById('create-room-dialog')?.open"), "room creation closed without creating a room");
}

async function verifyLongMedia(host, tabs, sample, duration, report) {
  assert.ok(Number.isFinite(duration) && duration > 120, 'Long-media checks need a recording longer than two minutes');
  report.longMedia = {duration, checkpoints: [], audioClaim: 'Nonzero decoded PCM via Web Audio; not audible speaker output'};
  report.longMedia.capabilities = await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, `(async () => {
    const v = document.querySelector('#video-player-host video');
    const contentType = 'video/webm; codecs="av01.0.08M.08"';
    const info = await navigator.mediaCapabilities?.decodingInfo({type: 'file',
      video: {contentType, width: v.videoWidth, height: v.videoHeight, bitrate: 2559380, framerate: 60},
      audio: {contentType: 'audio/webm; codecs="opus"', channels: '2', bitrate: 128000, samplerate: 48000}
    }).catch(error => ({error: error.message}));
    const context = new AudioContext(), analyser = context.createAnalyser();
    const source = context.createMediaElementSource(v);
    source.connect(analyser); analyser.connect(context.destination);
    globalThis.__uploadAudioProbe = {context, analyser};
    const button = document.createElement('button'); button.id = 'upload-audio-probe-enable';
    button.textContent = 'Enable test audio'; button.style = 'position:fixed;top:0;left:0;z-index:999999';
    button.onclick = () => { void context.resume(); button.remove(); }; document.body.append(button);
    return {userAgent: navigator.userAgent, canPlayType: v.canPlayType(contentType), decodingInfo: info,
      width: v.videoWidth, height: v.videoHeight, duration: v.duration};
  })()`)));
  for (const tab of tabs) await tab.browser.click(tab, 'upload-audio-probe-enable');
  const audioSample = tab => tab.browser.evaluate(tab, `(() => {
    const {context, analyser} = __uploadAudioProbe, values = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(values);
    return {state: context.state, rms: Math.sqrt(values.reduce((sum, x) => sum + x*x, 0) / values.length)};
  })()`);
  for (const position of [30, duration / 2, duration - 25]) {
    const before = await Promise.all(tabs.map(sample));
    await host.browser.activate(host);
    const started = performance.now();
    await host.browser.evaluate(host, `(() => { const v = document.querySelector('#video-player-host video'); v.focus(); v.currentTime = ${position}; })()`);
    const checkpoint = {position}; report.longMedia.checkpoints.push(checkpoint);
    await until(async () => {
      checkpoint.samples = await Promise.all(tabs.map(sample));
      return recoveredSeek(checkpoint.samples, position, performance.now() - started) &&
        checkpoint.samples.every((s, i) => s.decoded > before[i].decoded);
    }, `long seek to ${position}`, 5000);
    checkpoint.recoveryMs = performance.now() - started;
    await until(async () => {
      checkpoint.audio = await Promise.all(tabs.map(audioSample));
      return checkpoint.audio.every(a => a.state === 'running' && a.rms > 0.0001);
    }, `decoded audio at ${position}`, 5000);
    const rows = [];
    for (let i = 0; i < 12; i++) {
      const row = await Promise.all(tabs.map(sample));
      assert.ok(row.every(s => s.ready && s.state === 1 && !s.error), 'Long-media settled players must stay ready and playing');
      rows.push(row); await delay(200);
    }
    checkpoint.metrics = metrics(rows);
    checkpoint.quality = await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, `(() => { const q = document.querySelector('#video-player-host video').getVideoPlaybackQuality(); return {total: q.totalVideoFrames, dropped: q.droppedVideoFrames}; })()`)));
    assert.ok(checkpoint.metrics.p95AbsDrift <= 0.5 && checkpoint.metrics.maxSpread <= 0.5, 'Long-media settled drift and spread <= 0.5s');
  }
  report.checks.push('long recording start/middle/end seeks, new decoded frames, decoded Opus PCM and settled synchronization');
}

export async function main() {
  const app = localURL(process.env.APP_URL || "http://localhost:4000");
  const count = Number(process.env.PARTICIPANTS || 2);
  assert.ok(Number.isInteger(count) && count >= 2 && count <= 5);
  const report = { date: new Date().toISOString(), result: "fail", participants: count, scope: "local Chrome room playback; conference devices off; no capacity or audible-output claim", checks: [], metrics: null };
  const mixed = process.env.MIXED_FIREFOX === "1", active = process.env.ACTIVE_CONFERENCE === "1";
  report.modes = {mixedFirefox: mixed, activeConference: active, recoveryChecks: process.env.RECOVERY_CHECKS === "1"};
  report.scope = "local uploaded playback; optional synthetic conference RTP; no capacity or audible-output claim";
  let browser, firefox;
  const contexts = [];
  try {
    assert.equal(process.env.BROWSER || "chrome", "chrome", "Room harness requires isolated Chrome CDP contexts; Firefox/Edge/Safari acceptance remains separate");
    browser = await SpikeBrowser.connect("chrome");
    report.browser = browser.version;
    if (mixed) {
      assert.ok(process.env.FIREFOX_DEBUG_URL, "MIXED_FIREFOX requires an existing FIREFOX_DEBUG_URL");
      firefox = await SpikeBrowser.connect("firefox");
      report.firefox = firefox.version;
    }
    // Each CDP context is a separate guest identity, not duplicate tabs of one seat.
    const open = async (url, module) => {
      const context = (await browser.send("Target.createBrowserContext")).browserContextId;
      contexts.push(context);
      return browser.open(url, module, context);
    };
    const host = await open(app, "ReviewProjectWeb.Hologram.WatchPage");
    await verifyWorkspaceUpload(host);
    report.checks.push("unsigned workspace upload opens room guidance and room creation");
    const fixture = JSON.parse(await readFile(process.env.PLAYBACK_FIXTURE || "/tmp/review-uploaded-fixture.json", "utf8"));
    await browser.send("Page.navigate", {url: app + "/users/log-in/" + fixture.login_token}, host.session);
    await until(() => host.browser.evaluate(host, "!!document.querySelector('#confirmation_form button,#login_form button') && globalThis.liveSocket?.isConnected()"), "login confirmation");
    await host.browser.evaluate(host, "document.querySelector('#confirmation_form button,#login_form button').id='uploaded-test-login'");
    await host.browser.click(host, "uploaded-test-login");
    await until(() => host.browser.evaluate(host, "!!document.getElementById('open-create-room')"), "workspace");
    await verifyWorkspaceUpload(host);
    report.checks.push("signed-in workspace upload opens room guidance and room creation");
    await host.browser.click(host, "open-create-room");
    await host.browser.setInput(host, "room-title", "Uploaded browser verification");
    await host.browser.setInput(host, "host-name", "Upload host");
    await host.browser.click(host, "create-room-submit");
    await until(() => host.browser.evaluate(host, "document.getElementById('invitation-dialog')?.open"), "invitation");
    const invite = await host.browser.evaluate(host, "document.getElementById('invitation-link').value");
    assert.equal(new URL(invite).origin, app);
    await host.browser.click(host, "close-invitation");
    await host.browser.evaluate(host, playbackDiagnostics);
    if (active) await host.browser.evaluate(host, syntheticConference);
    const tabs = [host];
    for (let i = 1; i < count; i++) {
      let guest;
      if (mixed && i === 1) {
        guest = await firefox.open(app, "ReviewProjectWeb.Hologram.WatchPage");
        await verifyWorkspaceUpload(guest);
        report.checks.push("Firefox workspace upload opens room guidance and room creation");
        await firefox.navigate(guest, invite, "ReviewProjectWeb.Hologram.RoomPage");
      } else guest = await open(invite, "ReviewProjectWeb.Hologram.RoomPage");
      await guest.browser.evaluate(guest, socketTracking);
      await guest.browser.evaluate(guest, playbackDiagnostics);
      if (active) await guest.browser.evaluate(guest, syntheticConference);
      await until(() => guest.browser.evaluate(guest, "document.getElementById('join-room-dialog')?.open"), "guest admission");
      await guest.browser.setInput(guest, "guest-name", `Observer ${i}`);
      await guest.browser.click(guest, "join-room-submit");
      tabs.push(guest);
    }
    if (active) await verifyActiveConference(tabs, report);
    const file = resolve(process.env.MEDIA_FILE || "sample-30s-720p.mp4");
    const info = await stat(file);
    const room = await host.browser.evaluate(host, "location.pathname.split('/').pop()");
    const limits = await host.browser.evaluate(host, `(async()=>{const r=await fetch('/room-media/'+${JSON.stringify(room)});if(!r.ok)throw new Error('Media status '+r.status);return r.json();})()`);
    assert(limits.enabled && info.isFile() && info.size > 0 && info.size <= limits.max_file_bytes, "Expected a nonempty fixture within this local server's limit");
    report.limits = {maxFileBytes: limits.max_file_bytes};
    await host.browser.click(host, "upload-video");
    await until(() => host.browser.evaluate(host, "document.getElementById('upload-video-dialog')?.open"), "upload dialog");
    await verifyUploadDialog(host, 'idle');
    await chooseFile(browser, host, file);
    const uploadStarted = performance.now();
    await until(() => host.browser.evaluate(host, "!document.getElementById('upload-video-dialog')?.open && !!document.querySelector('#video-player-host video')"), "upload automatically selected and modal closed", 120_000);
    report.uploadToSelectionMs = performance.now() - uploadStarted;
    assert.equal(await host.browser.evaluate(host, "!!document.querySelector('#current-video-source + #open-switch-video + #upload-video')"), true);
    report.checks.push('validated upload automatically selects, closes the modal and shows Switch video before Upload video');
    const uploaded = await host.browser.evaluate(host, `(async()=>{const r=await fetch('/room-media/'+${JSON.stringify(room)});return {status:r.status,data:(await r.json()).staged};})()`);
    report.upload = uploaded;
    assert.equal(uploaded.status, 200, JSON.stringify(uploaded));
    assert.equal(uploaded.data.size, info.size);
    assert.equal(uploaded.data.status, "ready");
    report.checks.push("file chooser and raw XHR upload validated and selected automatically");
    const sample = tab => tab.browser.evaluate(tab, `(()=>{const v=document.querySelector('#video-player-host video'),p=document.getElementById('video-panel'),s=globalThis.ReviewPlaybackNative?.read(),now=performance.now(),q=v?.getVideoPlaybackQuality?.();return {sampledAt:performance.timeOrigin+now,position:v?.currentTime,target:Number(document.getElementById('video-seek')?.value)+(p?.dataset.playing==='true'?Math.max(0,now-Number(p.dataset.timelineAt))/1000:0),ready:s?.ready,state:s?.state,playbackRate:s?.playback_rate,decoded:q?.totalVideoFrames,presented:q&&q.totalVideoFrames-q.droppedVideoFrames,readyState:v?.readyState,seeking:v?.seeking,blocked:s?.blocked,hidden:document.hidden,focused:s?.focused,seekCount:s?.seek_count,policyAgeMs:now-Number(p?.dataset.timelineAt),src:v?.currentSrc,error:v?.error?.code};})()`);
    await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.ready && s.src && !s.error), "native upload ready");
    const source = (await sample(host)).src;
    const range = await tabs[1].browser.evaluate(tabs[1], `(async()=>{const r=await fetch(${JSON.stringify(source)},{headers:{Range:'bytes=0-31'}});return {status:r.status,range:r.headers.get('content-range'),bytes:(await r.arrayBuffer()).byteLength};})()`);
    report.range = range;
    assert.equal(range.status,206); assert.equal(range.bytes,32); assert.match(range.range,/^bytes 0-31\//);
    report.checks.push("admitted follower private byte range");
    for (const tab of tabs.slice(1)) {
      if (await tab.browser.evaluate(tab, "!!document.getElementById('video-enable')")) await tab.browser.click(tab, "video-enable");
    }
    await host.browser.click(host,"video-play-pause");
    await until(async()=> (await Promise.all(tabs.map(sample))).every(s=>s.state===1 && s.decoded>0), "actual native decode");
    if (report.modes.recoveryChecks) {
      const follower = tabs[1];
      // Freeze and reset the controller before transport setup so a short fixture
      // cannot end during rejoin. Transport/admission time is reported separately.
      await host.browser.click(host, "video-play-pause");
      await until(async () => (await Promise.all(tabs.map(sample))).every(s => s.state === 2), "pause before follower rejoin");
      await host.browser.activate(host);
      await host.browser.evaluate(host, "(()=>{const v=document.querySelector('#video-player-host video');v.focus();v.currentTime=1;})()");
      const setupStarted = performance.now();
      await follower.browser.evaluate(follower, `(() => { const socket = __uploadSockets.find(ws => ws.url.includes('/room-socket/') && ws.readyState === WebSocket.OPEN); if (!socket) throw new Error('No follower room socket'); globalThis.__disconnectedUploadSocket = socket; socket.close(); })()`);
      await until(() => follower.browser.evaluate(follower, "__disconnectedUploadSocket.readyState === WebSocket.CLOSED && __uploadSockets.some(ws => ws !== __disconnectedUploadSocket && ws.url.includes('/room-socket/') && ws.readyState === WebSocket.OPEN) && document.getElementById('chat-panel')?.dataset.connected === 'true'"), "rejoined follower rejoined");
      await until(async () => (await sample(follower)).ready, "rejoined follower ready");
      if (await follower.browser.evaluate(follower, "!!document.getElementById('video-enable')")) await follower.browser.click(follower, "video-enable");
      report.followerRecovery = {scenario: "socket disconnect/rejoin", setupMs: performance.now() - setupStarted, clock: "ready and locally enabled; transport setup excluded"};
      const readyStarted = performance.now();
      await host.browser.click(host, "video-play-pause");
      await until(async () => (await Promise.all(tabs.map(sample))).every(s => s.ready && s.state === 1 && s.decoded > 0 && Math.abs(s.position - s.target) <= 0.5), "ready follower rejoin convergence", 5000);
      report.followerRecovery.readyToSyncMs = performance.now() - readyStarted;
      assert.ok(report.followerRecovery.readyToSyncMs <= 5000);
    }
    if (active) {
      // Bound fixture time while gathering conference evidence immediately before
      // upload timing samples (also covers restored conference after rejoin).
      await host.browser.click(host, "video-play-pause");
      await until(async () => (await Promise.all(tabs.map(sample))).every(s => s.state === 2), "pause for conference evidence");
      await host.browser.activate(host);
      await host.browser.evaluate(host, "(()=>{const v=document.querySelector('#video-player-host video');v.focus();v.currentTime=1;})()");
      const before = await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, conferenceSample)));
      report.conferenceRecovery = {before, after: null};
      await until(async () => {
        report.conferenceRecovery.after = await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, conferenceSample)));
        return report.conferenceRecovery.after.every((item, i) => item.active && advancingRTP(before[i].rtp, item.rtp));
      }, 'conference RTP active before upload sampling');
      await host.browser.click(host, "video-play-pause");
      await until(async () => (await Promise.all(tabs.map(sample))).every(s => s.state === 1 && s.decoded > 0), "resume upload sampling");
    }
    if (active) report.conferenceDuringPlayback = {before: await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, conferenceSample)))};
    const rows=[];
    report.playbackSamples = rows;
    for(let i=0;i<30;i++){
      const row = await Promise.all(tabs.map(sample));
      rows.push(row);
      assert.ok(row.every(s => s.ready && s.state === 1 && !s.error), "settled timing requires every player ready and playing");
      await delay(200);
    }
    if (active) {
      report.conferenceDuringPlayback.after = await Promise.all(tabs.map(tab => tab.browser.evaluate(tab, conferenceSample)));
      assert.ok(report.conferenceDuringPlayback.after.every((item, i) => item.active && advancingRTP(report.conferenceDuringPlayback.before[i].rtp, item.rtp)), "every participant RTP advances during uploaded playback samples");
    }
    report.metrics=metrics(rows);
    assert.ok(report.metrics.p95AbsDrift<=0.5, "p95 absolute drift <=0.5s");
    assert.ok(report.metrics.maxSpread<=0.5, "maximum spread <=0.5s");
    await host.browser.activate(host);
    const started=performance.now();
    await host.browser.evaluate(host,"(()=>{const v=document.querySelector('#video-player-host video');v.focus();v.currentTime=3;})()");
    await until(async()=> {
      report.nativeSeekSamples = await Promise.all(tabs.map(sample));
      // Convergence on the pre-seek timeline must never count as seek recovery.
      return recoveredSeek(report.nativeSeekSamples, 3, performance.now() - started);
    }, "native seek recovery",5000);
    report.recoveryMs=performance.now()-started;
    report.checks.push("native seek recovers all ready players within five seconds");
    if (process.env.LONG_MEDIA_CHECKS === '1') {
      await verifyLongMedia(host, tabs, sample, uploaded.data.duration, report);
    }
    await host.browser.click(host, "video-play-pause");
    await until(async () => (await Promise.all(tabs.map(sample))).every(s => s.state === 2), "shared pause");
    await host.browser.click(host, "upload-video");
    await until(() => host.browser.evaluate(host, "document.getElementById('upload-video-dialog')?.open && document.getElementById('use-upload')?.disabled === false"), "existing staged file stays open on status refresh");
    await verifyUploadDialog(host, 'ready');
    await host.browser.click(host, "discard-upload");
    await until(() => host.browser.evaluate(host, "!!document.getElementById('discard-upload-confirmation')"), "irreversible discard confirmation");
    await verifyUploadDialog(host, 'confirmation');
    await host.browser.click(host, "keep-upload");
    assert.equal(await host.browser.evaluate(host, "!!document.getElementById('discard-upload-confirmation')"), false);
    await host.browser.click(host, "discard-upload");
    await host.browser.click(host, "confirm-discard-upload");
    await until(() => host.browser.evaluate(host, "!!document.getElementById('choose-upload') && !document.querySelector('#video-player-host video')"), "old player disposed and slot released");
    const cleared = await host.browser.evaluate(host, `(async()=>{const r=await fetch('/room-media/'+${JSON.stringify(room)});return (await r.json()).staged;})()`);
    assert.equal(cleared, null);
    await chooseFile(browser, host, file);
    await until(() => host.browser.evaluate(host, "!document.getElementById('upload-video-dialog')?.open && !!document.querySelector('#video-player-host video')"), "replacement automatically selected and modal closed", 45_000);
    const replacement = await host.browser.evaluate(host, `(async()=>{const r=await fetch('/room-media/'+${JSON.stringify(room)});return (await r.json()).staged;})()`);
    assert.notEqual(replacement.id, uploaded.data.id);
    report.checks.push("shared pause, Keep video, confirmed discard, player disposal, empty slot and replacement upload");
    await host.browser.click(host, 'upload-video');
    await until(() => host.browser.evaluate(host, "document.getElementById('upload-video-dialog')?.open && document.getElementById('discard-upload')?.disabled === false"), 'replacement cleanup dialog');
    await host.browser.click(host, 'discard-upload');
    await host.browser.click(host, 'confirm-discard-upload');
    await until(async () => host.browser.evaluate(host, `(async()=>{const r=await fetch('/room-media/'+${JSON.stringify(room)});return r.ok && (await r.json()).staged === null;})()`), 'disposable replacement removed');
    report.checks.push('test replacement removed from staged quota');
    assert.deepEqual(browser.errors,[]);
    if (firefox) assert.deepEqual(firefox.errors,[]);
    report.result="pass";
  } catch(error) {
    report.error=error.stack; process.exitCode=1;
    report.browserErrors = [...(browser?.errors || []), ...(firefox?.errors || [])];
    report.failurePages = await Promise.all([...(browser?.tabs || []), ...(firefox?.tabs || [])].map(tab => tab.browser.evaluate(tab, "({path:location.pathname,page:globalThis.Hologram?.mountedPage,text:document.body.innerText.slice(-1800)})").catch(() => null)));
  }
  finally {
    if (report.playbackSamples?.length && report.playbackSamples.every(row => row.every(s => s.ready && s.state === 1 && !s.seeking && !s.error))) {
      report.timestampedMetrics = timedMetrics(report.playbackSamples);
    }
    report.playbackDiagnostics = await Promise.all([...(browser?.tabs || []), ...(firefox?.tabs || [])].map(tab => tab.browser.evaluate(tab, 'globalThis.__uploadPlaybackDiagnostics').catch(() => null)));
    for(const browserContextId of contexts) await browser.send("Target.disposeBrowserContext",{browserContextId}).catch(()=>{});
    await firefox?.close();
    await browser?.close();
    await writeFile(process.env.REPORT || "/tmp/uploaded-video-browser-report.json",JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
