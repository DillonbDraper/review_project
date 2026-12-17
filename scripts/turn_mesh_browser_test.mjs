// Real RTCPeerConnections and synthetic capture through the local coturn VM.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {SpikeBrowser, until} from "./lib/spike_browser.mjs";
import {reportSample} from "../lib/review_project_web/hologram/spikes/mesh_manual.mjs";

const base = `${process.env.APP_URL || "https://192.168.1.58:4001"}/dev/spikes/youtube-mesh-manual`;
const report = {at: new Date().toISOString(), scope: "Local QEMU relay, synthetic capture; external NAT and subjective quality remain unverified", phases: []};
const chrome = await SpikeBrowser.connect("chrome"), firefox = await SpikeBrowser.connect("firefox");
const sample = tab => tab.browser.sample(tab);
const click = (tab, id) => tab.browser.click(tab, id);
let tabs = [];
async function ready(count) {
  await until(async () => (await Promise.all(tabs.map(sample))).every(s => s?.mesh?.peers.length === count - 1 &&
    !s.mesh.error && s.mesh.peers.every(p => p.connection === "connected" && p.stats?.local_candidate === "relay" &&
      p.stats?.remote_candidate === "relay" && p.stats.inbound.some(r => r.kind === "audio" && r.packetsReceived > 0) &&
      p.stats.inbound.some(r => r.kind === "video" && r.framesDecoded > 0))), `${count}-person relayed mesh`, 60_000);
}
async function closeRoom() {
  for (const tab of tabs) { try { await click(tab, "sync-leave"); } catch {} }
  for (const tab of tabs) {
    await tab.browser.send(tab.browser.kind === "firefox" ? "browsingContext.close" : "Target.closeTarget",
      tab.browser.kind === "firefox" ? {context: tab.context} : {targetId: tab.context});
    tab.browser.tabs = tab.browser.tabs.filter(item => item !== tab);
  }
  tabs = [];
}
try {
  report.browsers = {chrome: chrome.version, firefox: firefox.version};
  const phases = (process.env.TURN_TEST_MODES || "relay-udp,relay-tcp,relay-tls").split(",");
  for (const mode of phases) {
    const count = mode === "relay-udp" ? 5 : 2;
    // Firefox's isolated NSS profile explicitly trusts the local CA. Chrome's
    // CDP HTTPS bypass does not establish TURN-TLS trust, so TLS uses Firefox.
    const hostBrowser = mode === "relay-tls" ? firefox : chrome;
    const host = await hostBrowser.open(`${base}?ice=${mode}`); tabs.push(host);
    await click(host, "sync-create"); await until(async () => (await sample(host))?.connected, "host connected");
    await until(async () => (await hostBrowser.evaluate(host, 'document.getElementById("sync-invite")?.href'))?.includes("/room/"), "invitation rendered");
    const invite = await hostBrowser.evaluate(host, 'document.getElementById("sync-invite").href');
    assert.equal(new URL(invite).searchParams.get("ice"), mode);
    await click(host, "mesh-start");
    for (let index = 1; index < count; index++) {
      const tab = await (index === count - 1 ? firefox : chrome).open(invite); tabs.push(tab);
      await click(tab, "sync-join"); await until(async () => (await sample(tab))?.connected, "guest connected");
      await click(tab, "mesh-start"); await ready(tabs.length);
    }
    await ready(count);
    const before = await Promise.all(tabs.map(sample));
    for (const s of before) {
      assert.equal(s.mesh.ice.mode, mode); assert.equal(s.mesh.ice.policy, "relay");
      assert.equal(s.mesh.ice.server_urls.length, 1);
      for (const p of s.mesh.peers) if (p.stats.relay_protocol) {
        assert.equal(p.stats.relay_protocol, mode.replace("relay-", ""));
      }
    }
    console.log(`PASS ${mode}: ${count} participants; all ${count * (count - 1)} directed peer paths relay/relay with decoded video and received audio`);
    if (mode === "relay-udp" && process.env.TURN_TEST_RENEWAL !== "0") {
      const deadline = Date.now() + 65_000;
      await until(async () => Date.now() >= deadline && (await Promise.all(tabs.map(sample))).every(s => s.mesh.ice.renewals >= 2),
        "media after original credential expiry and two renewals (requires 60-second test TTL)", 90_000);
      await ready(count);
      const after = await Promise.all(tabs.map(sample));
      for (let i = 0; i < count; i++) {
        assert.equal(after[i].room, before[i].room);
        for (const p of after[i].mesh.peers) {
          const old = before[i].mesh.peers.find(peer => peer.id === p.id);
          assert.ok(p.stats.inbound.find(r => r.kind === "video").framesDecoded > old.stats.inbound.find(r => r.kind === "video").framesDecoded);
        }
      }
      console.log("PASS five-person relay survives original credential expiry; all participants renew and video counters continue growing");
    }
    const samples = await Promise.all(tabs.map(sample));
    assert.ok(!/credential|username|host_token|PRIVATE KEY/.test(JSON.stringify(samples.map(s => s.mesh))));
    report.phases.push({mode, participants: count, mesh: samples.map(s => reportSample(s).mesh)});
    await closeRoom();
  }
  assert.deepEqual(chrome.errors, []); assert.deepEqual(firefox.errors, []);
  console.log("PASS no application browser errors; exported mesh samples exclude credentials");
} catch (error) {
  report.failure = error.message;
  report.last_samples = await Promise.all(tabs.map(tab => sample(tab).then(reportSample).catch(e => ({error: e.message}))));
  throw error;
} finally {
  await writeFile(".spike-turn/browser-report.json", JSON.stringify(report, null, 2));
  await closeRoom(); await chrome.close(); await firefox.close();
}
