import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync, readFileSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {X509Certificate} from "node:crypto";
import {reportSample, ManualTest} from "../lib/review_project_web/hologram/spikes/mesh_manual.mjs";
import {privateIP, prepareTLS, setupPage} from "./start_mesh_lan.mjs";

test("device reports exclude host credentials and capture identifiers without losing media measurements", () => {
  const input = {room: "research", host_token: "private-token", mesh: {local_tracks: [{kind: "video", settings: {
    deviceId: "private-device", groupId: "private-group", width: 320, height: 180, frameRate: 15}}], peers: [{stats: {rtt: 0.02}}]}};
  const result = reportSample(input);
  assert.deepEqual(result.mesh.local_tracks[0].settings, {width: 320, height: 180, frameRate: 15});
  assert.equal(result.mesh.peers[0].stats.rtt, 0.02);
  for (const secret of ["private-token", "private-device", "private-group"]) assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(input.mesh.local_tracks[0].settings.deviceId, "private-device");
});

test("reports retain bounded diagnostics and manual outcomes after leaving", () => {
  const original = globalThis.document;
  const elements = new Map();
  const root = {addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [{dataset: {manualCheck: "audio"}, value: "untested"}]};
  elements.set("mesh-manual-panel", root);
  elements.set("manual-label", {value: "Seat A"});
  globalThis.document = {visibilityState: "visible", getElementById: id => elements.get(id)};
  let manual;
  try {
    manual = new ManualTest(() => ({connected: true, position: 1}), () => null);
    for (let index = 0; index < 750; index++) { manual.record({position: index}); manual.mark("observation", `${index}`); }
    manual.finish({connected: false, mesh: {local_tracks: [], peers: []}});
    manual.record({position: 999});
    elements.set("manual-notes", {value: "All devices released after leaving"});
    const report = manual.report();
    assert.equal(report.samples.length, 720);
    assert.equal(report.events.length, 200);
    assert.equal(report.samples.at(-1).sample.connected, false);
    assert.equal(report.checks.audio, "untested");
    assert.equal(report.metadata.notes, "All devices released after leaving");
    assert.ok(report.ended_at);
  } finally { clearInterval(manual?.timer); globalThis.document = original; }
});

test("LAN certificates validate the chosen IP and keep private material out of setup content", () => {
  const directory = mkdtempSync(join(tmpdir(), "review-mesh-tls-"));
  try {
    assert.ok(privateIP("192.168.1.58")); assert.ok(privateIP("172.16.1.1"));
    for (const ip of ["0.0.0.0", "127.0.0.1", "8.8.8.8", "172.32.0.1", "192.168.999.1", "192.168.1.1;id"]) assert.ok(!privateIP(ip));
    const tls = prepareTLS("192.168.1.58", directory, ["192-168-1-58.sslip.io"]);
    const certificate = new X509Certificate(readFileSync(tls.cert));
    assert.equal(certificate.checkIP("192.168.1.58"), "192.168.1.58");
    assert.equal(certificate.checkIP("192.168.1.59"), undefined);
    assert.equal(certificate.checkHost("192-168-1-58.sslip.io"), "192-168-1-58.sslip.io");
    assert.throws(() => prepareTLS("192.168.1.58", directory, ["unsafe\nkey=value"]));
    assert.ok(certificate.verify(new X509Certificate(readFileSync(tls.ca)).publicKey));
    assert.equal(statSync(tls.key).mode & 0o777, 0o600);
    assert.equal(statSync(join(directory, "root-ca.key")).mode & 0o777, 0o600);
    const page = setupPage("192.168.1.58", tls.fingerprint);
    assert.ok(page.includes("https://192.168.1.58:4001/dev/spikes/youtube-mesh-manual"));
    assert.ok(!page.includes("PRIVATE KEY"));
    assert.throws(() => prepareTLS("0.0.0.0", directory));
    assert.throws(() => setupPage("192.168.1.58", '<script>'));
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
