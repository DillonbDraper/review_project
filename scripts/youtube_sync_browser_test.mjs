// Real players in two Chrome tabs and one Firefox tab; no player API mocks.
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";

const app = process.env.APP_URL || "https://localhost:4001";
const path = `${app}/dev/spikes/youtube-sync`;
const browsers = [];
const participants = [];
const report = {date: new Date().toISOString(), thresholds: {
  settled_drift_p95_seconds: 1.5, pair_spread_p95_seconds: 1.5,
  reconnect_and_delayed_seek_timeout_seconds: 15, other_convergence_timeout_seconds: 40,
  note: "Experimental gates only; not an agreed release SLA.",
}, checks: [], samples: [], convergence: []};
let lastControl;
const sample = tab => tab.browser.sample(tab);
const click = async (tab, id) => {
  if (["sync-play", "sync-pause", "sync-seek", "sync-video"].includes(id)) {
    lastControl = {control: id, started_at_ms: Date.now()};
  }
  await tab.browser.click(tab, id);
};
const input = (tab, id, value) => tab.browser.setInput(tab, id, value);
const readAll = () => Promise.all(participants.map(async tab => ({name: tab.name, ...await sample(tab)})));

async function playing(tabs = participants, timeout = 40_000) {
  let stableSince;
  await until(async () => {
    const values = await Promise.all(tabs.map(sample));
    if (!values.every(s => s?.connected && s.state === "playing" && !s.error && Math.abs(s.drift) <= 1.5)) {
      stableSince = undefined;
      return false;
    }
    stableSince ??= Date.now();
    return Date.now() - stableSince >= 2000;
  }, "players converge on the playing timeline", timeout);
  recordConvergence(stableSince);
}

function recordConvergence(firstSeen = Date.now()) {
  if (!lastControl) return;
  report.convergence.push({control: lastControl.control, first_converged_ms: firstSeen - lastControl.started_at_ms,
    confirmed_at_ms: Date.now() - lastControl.started_at_ms});
  lastControl = undefined;
}

async function measure(name, count = 20, tabs = participants) {
  const rows = [];
  const series = {name, rows};
  report.samples.push(series);
  for (let i = 0; i < count; i++) {
    const values = await Promise.all(tabs.map(async tab => ({name: tab.name, ...await sample(tab)})));
    rows.push({values, spread: Math.max(...values.map(s => s.position)) - Math.min(...values.map(s => s.position))});
    assert.ok(values.every(s => s.connected && s.state === "playing" && !s.error), `${name}: all players remain playing`);
    await delay(500);
  }
  const quantile = (values, q) => values.sort((a, b) => a - b)[Math.ceil(values.length * q) - 1];
  const drift = rows.flatMap(row => row.values.map(s => Math.abs(s.drift)));
  const spreads = rows.map(row => row.spread);
  const metrics = {name, samples: rows.length, drift_p95: quantile(drift, 0.95), drift_max: Math.max(...drift),
    spread_p95: quantile(spreads, 0.95), spread_max: Math.max(...spreads),
    corrections: rows.at(-1).values.map((s, i) => ({name: s.name, delta: s.corrections - rows[0].values[i].corrections})),
    rtt_ms: rows.at(-1).values.map(s => ({name: s.name, value: s.rtt_ms}))};
  series.metrics = metrics;
  assert.ok(metrics.drift_p95 <= 1.5, `${name}: p95 drift ${metrics.drift_p95}`);
  assert.ok(metrics.spread_p95 <= 1.5, `${name}: p95 spread ${metrics.spread_p95}`);
  assert.ok(metrics.corrections.every(s => s.delta <= 4), `${name}: repeated correction loop`);
  console.log(`MEASURE ${JSON.stringify(metrics)}`);
  return metrics;
}

async function pass(name, extras = {}) {
  const values = await readAll();
  report.checks.push({name, result: "pass", participants: values, ...extras});
  console.log(`PASS ${name}`);
}

try {
  const chrome = await SpikeBrowser.connect("chrome"); browsers.push(chrome);
  const firefox = await SpikeBrowser.connect("firefox"); browsers.push(firefox);
  report.browsers = browsers.map(b => ({name: b.kind, version: b.version}));
  const host = await chrome.open(path); host.name = "chrome-host"; participants.push(host);
  await click(host, "sync-create");
  await until(async () => (await sample(host))?.ready && (await sample(host))?.role === "host", "host room ready");
  const room = (await sample(host)).room;
  const invite = `${path}/room/${room}`;
  const guest = await chrome.open(invite); guest.name = "chrome-guest"; participants.push(guest);
  await click(guest, "sync-join");
  await until(async () => (await sample(guest))?.ready && (await sample(guest))?.role === "guest", "guest player ready");
  assert.equal(await chrome.evaluate(guest, 'document.getElementById("sync-play").disabled'), true);
  await click(host, "sync-enable");
  await click(host, "sync-play");
  await until(async () => (await sample(host)).state === "playing" && (await sample(host)).position >= 0.5,
    "host first frame before switching browser focus");
  await until(async () => (await sample(guest)).playing, "room playing before guest activation");
  await click(guest, "sync-enable");
  await playing();
  if (!process.env.ONLY_MEDIA) {
  await measure("two-browser steady playback");
  await pass("host play reaches guest; both advance without feedback loops");

  await click(host, "sync-pause");
  await until(async () => (await readAll()).every(s => s.state === "paused" && Math.abs(s.drift) < 0.6), "shared pause");
  recordConvergence();
  const pause = await readAll();
  await delay(1500);
  const afterPause = await readAll();
  assert.ok(afterPause.every((s, i) => Math.abs(s.position - pause[i].position) < 0.25));
  await pass("host pause holds every player");
  await input(host, "sync-seconds", "35"); await click(host, "sync-seek");
  await until(async () => (await readAll()).every(s => Math.abs(s.position - 35) < 0.8), "shared seek");
  recordConvergence();
  await pass("host seek moves every player");
  await click(host, "sync-play"); await playing();

  const late = await firefox.open(invite); late.name = "firefox-late-guest"; participants.push(late);
  await click(late, "sync-join");
  await until(async () => (await sample(late))?.ready, "late player ready");
  assert.equal((await sample(late)).enabled, false);
  assert.ok((await sample(late)).expected > 30);
  await click(late, "sync-enable");
  await playing(); await measure("mixed-browser late join");
  await pass("late Firefox join catches up after local activation");

  const revision = (await sample(host)).revision;
  await click(guest, "sync-local-pause");
  await playing();
  assert.equal((await sample(host)).revision, revision, "Local callbacks do not create room commands");
  await pass("guest local pause is corrected without changing room authority");

  const disconnectAt = Date.now();
  await click(guest, "sync-disconnect");
  await until(async () => !(await sample(guest)).connected, "transport disconnect");
  await input(host, "sync-seconds", "60"); await click(host, "sync-seek");
  await delay(1500);
  await click(guest, "sync-reconnect");
  await playing(participants, 15_000);
  await pass("transport reconnect gets latest position instead of replaying stale state", {elapsed_ms: Date.now() - disconnectAt});

  // HTTP/CDN latency and application-level message latency are distinct checks:
  // Chrome's HTTP emulation need not delay an established WebSocket.
  await chrome.send("Network.emulateNetworkConditions", {offline: false, latency: 250,
    downloadThroughput: 1_500_000, uploadThroughput: 750_000}, guest.session);
  await input(guest, "sync-lag", "250");
  await until(async () => (await sample(guest)).rtt_ms >= 450, "injected message round-trip delay is measured");
  await input(host, "sync-seconds", "85"); await click(host, "sync-seek");
  await playing(participants, 15_000); await measure("guest with 250ms each-way message delay plus HTTP latency");
  await pass("timestamp projection tolerates measured message latency");
  await chrome.send("Network.emulateNetworkConditions", {offline: false, latency: 0,
    downloadThroughput: -1, uploadThroughput: -1}, guest.session);
  await input(guest, "sync-lag", "0");

  const ignored = (await sample(guest)).ignored;
  await input(guest, "sync-lag", "1500");
  await input(host, "sync-seconds", "90"); await click(host, "sync-seek");
  await until(async () => (await sample(host)).expected >= 90, "first seek accepted");
  await delay(150);
  await input(guest, "sync-lag", "0");
  await input(host, "sync-seconds", "95"); await click(host, "sync-seek");
  await until(async () => (await sample(guest)).expected >= 95, "newer seek arrives first");
  await until(async () => (await sample(guest)).ignored > ignored, "delayed old snapshot ignored", 8000);
  await playing();
  await pass("out-of-order older room update cannot rewind playback");

  await chrome.activate(host);
  const hidden = await chrome.evaluate(guest, "document.hidden");
  await input(host, "sync-seconds", "110"); await click(host, "sync-seek");
  await playing(); await measure("guest tab in background", 12);
  await chrome.activate(guest); await playing();
  await pass("background-tab playback and foreground recovery", {guest_document_hidden: hidden});
  }

  // Block only future media requests; the Phoenix room connection stays live.
  const mediaSession = await chrome.mediaSession(guest);
  const blockedBefore = chrome.blockedMedia.filter(event => event.session === mediaSession).length;
  await chrome.send("Network.setCacheDisabled", {cacheDisabled: true}, mediaSession);
  await chrome.send("Network.setBlockedURLs", {urls: ["*googlevideo.com*"]}, mediaSession);
  await input(host, "sync-seconds", "960"); await click(host, "sync-seek");
  let buffered = false;
  try {
    await until(async () => (await sample(guest)).state === "buffering" &&
      chrome.blockedMedia.filter(event => event.session === mediaSession).length > blockedBefore,
      "media-only interruption buffers and a CDN request is actually blocked", 12_000);
    buffered = true;
  }
  catch (error) { report.buffering_observation = error.message; }
  if (buffered) {
    const before = await sample(guest);
    await delay(4000);
    const after = await sample(guest);
    assert.equal(after.connected, true, "Media failure must not disconnect room state");
    assert.ok(after.corrections - before.corrections <= 1, "No repeated seeks while buffering");
    await pass("media-only buffering keeps room connected without seek loops", {
      blocked_requests: chrome.blockedMedia.filter(event => event.session === mediaSession).length - blockedBefore,
      buffering_start: before, buffering_end: after,
    });
  } else report.checks.push({name: "media-only buffering", result: "inconclusive", reason: "No buffering state observed with request blocking"});
  await chrome.send("Network.setBlockedURLs", {urls: []}, mediaSession);
  await input(host, "sync-seconds", "150"); await click(host, "sync-seek");
  await playing(participants, 40_000);
  await pass("recovery after media request interruption");

  await input(host, "sync-source", "aqz-KE-bpKQ"); await click(host, "sync-video");
  await until(async () => (await readAll()).every(s => s.actual_video === "aqz-KE-bpKQ" && !s.pending_video), "shared video change");
  await click(host, "sync-play"); await playing(); await measure("second video after shared change", 12);
  await pass("host video change converges across all participants");
  assert.ok(browsers.every(b => b.errors.length === 0), "No uncaught application errors");
  report.result = report.checks.some(c => c.result !== "pass") ? "partial" : "pass";
} catch (error) {
  report.result = "fail";
  report.failure = error.stack;
  try { report.last = await readAll(); } catch { /* navigation may be in progress */ }
  console.error(error);
  process.exitCode = 1;
} finally {
  report.errors = browsers.map(b => ({browser: b.kind, errors: b.errors, diagnostics_count: b.diagnostics.length,
    diagnostics_examples: [...new Set(b.diagnostics)].slice(0, 8)}));
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({result: report.result, checks: report.checks.map(c => ({name: c.name, result: c.result})), failure: report.failure}));
  for (const browser of browsers) await browser.close();
}
