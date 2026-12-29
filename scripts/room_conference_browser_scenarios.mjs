import assert from "node:assert/strict";
import {writeFile, readFile, rename} from "node:fs/promises";

const active = "__rtcPeers.filter(pc => pc.connectionState !== 'closed')";
const pressed = kind => `document.querySelector('#conference-${kind}')?.getAttribute('aria-pressed') === 'true'`;

async function toggle(page, kind, enabled, wait) {
  if ((await page.evaluate(pressed(kind))) !== enabled) await page.click(`#conference-${kind}`);
  await wait(page, `${pressed(kind)} === ${enabled}`, `${kind} ${enabled ? "enabled" : "disabled"}`);
}

export async function receiving(page, wait) {
  if (page.activate) await page.activate();
  const sample = `(async () => {
    const stats = await Promise.all(${active}.map(pc => pc.getStats()));
    return stats.flatMap(report => [...report.values()])
      .filter(r => r.type === 'inbound-rtp' && r.kind === 'audio')
      .reduce((total, r) => total + r.bytesReceived, 0);
  })()`;
  const start = await page.evaluate(sample);
  await wait(page, `(async () => await ${sample} > ${start})()`, "inbound audio advances");
  assert(await page.evaluate(`!__captureCalls.includes('video') &&
    ${active}.every(pc => pc.getTransceivers().every(t => t.receiver.track.kind === 'audio'))`));
}

async function mutedStrip(page, count, wait) {
  await wait(page, `document.querySelectorAll('.conference-tile').length === ${count} &&
    document.querySelector('#conference-capacity').textContent === '${count}/5 seats' &&
    document.querySelector('.conference-tile[data-slot="0"] .conference-host') &&
    [...document.querySelectorAll('.conference-tile')].every(tile =>
      tile.dataset.speaking === 'false' && tile.querySelector('[data-icon=user-circle]') &&
      tile.querySelector('[data-icon=microphone-slash]'))`, "muted participant strip");
}

export async function verifyRoomConference({host, guest, wait}) {
  for (const page of [host, guest]) {
    await wait(page, `${active}.length === 1 && ${active}[0].connectionState === 'connected'`, "receive-only peer connection");
    assert.equal(await page.evaluate("__captureCalls.length"), 0, "joining never requests devices");
    assert.equal(await page.evaluate(pressed("microphone")), false);
    assert(await page.evaluate("!document.querySelector('#conference-camera, .conference-tile video')"));
    await mutedStrip(page, 2, wait);
    assert(await page.evaluate(`(() => {
      const panel = document.querySelector('#conference-panel').getBoundingClientRect();
      const player = document.querySelector('#video-panel').getBoundingClientRect();
      const controls = document.querySelector('.video-source-controls');
      const mic = controls.querySelector('#conference-microphone');
      return document.querySelectorAll('.conference-you').length === 1 && panel.bottom <= player.top &&
        panel.height <= 86 && Math.abs(mic.getBoundingClientRect().left - controls.getBoundingClientRect().left) < 1;
    })()`), "compact strip above the player with a left-aligned mic");
  }

  for (const [error, message] of [["NotFoundError", "not found"], ["NotReadableError", "in use"], ["NotAllowedError", "denied"]]) {
    await host.evaluate(`__captureModes.audio = '${error}'`);
    await host.click("#conference-microphone");
    await wait(host, `document.querySelector('#conference-microphone-error').textContent.includes('${message}')`, error);
  }
  assert(await host.evaluate("!document.querySelector('#chat-draft').disabled && !!document.querySelector('#leave-room')"));
  await toggle(guest, "microphone", true, wait);
  await receiving(host, wait);
  assert.equal(await host.evaluate("__rtcTracks.length"), 0, "a participant with neither device receives audio");
  await wait(host, "document.querySelector('#conference-enable-audio') || [...document.querySelectorAll('#conference-audio audio')].some(audio => !audio.paused)", "receive-only audio playback or unlock action");
  if (await host.evaluate("!!document.querySelector('#conference-enable-audio')")) await host.click("#conference-enable-audio");
  await wait(host, "[...document.querySelectorAll('#conference-audio audio')].some(audio => !audio.paused)", "remote audio plays without local capture permission");
  for (const page of [host, guest]) {
    await wait(page, "document.querySelector('.conference-tile[data-slot=\"1\"][data-speaking=true]')", "guest microphone activates the local and remote indicator");
  }
  assert(await guest.evaluate("!!document.querySelector('#conference-microphone [data-icon=microphone]')"));
  await host.click("#toggle-host-controls");
  assert(await host.evaluate("!document.querySelector('#host-controls [id$=-camera]')"));
  await host.click("#permission-room-microphone");
  await wait(guest, "document.querySelector('#conference-microphone').disabled && __rtcTracks.every(t => t.readyState === 'ended')", "revocation stops capture");
  await guest.evaluate("document.querySelector('.microphone-button').focus()");
  await wait(guest, "document.querySelector('#microphone-restriction')?.getClientRects().length > 0", "keyboard access to the host restriction");
  await mutedStrip(host, 2, wait);
  await host.click("#permission-room-microphone");
  await wait(guest, "!!document.querySelector('#conference-microphone:enabled [data-icon=microphone-slash]')", "restoring permission leaves mic off");
  await host.click("#close-host-controls");
  await toggle(guest, "microphone", true, wait);
  await host.evaluate("__captureModes.audio = 'pending'");
  await host.click("#conference-microphone");
  await wait(host, "document.querySelector('#conference-microphone').getAttribute('aria-label').includes('Cancel')", "unanswered microphone permission");
  await receiving(host, wait);
  await host.click("#conference-microphone");
  await wait(host, "document.querySelector('#conference-microphone').getAttribute('aria-label').includes('Turn on')", "cancel pending microphone request");
  await host.evaluate("__captureModes.audio = 'real'");
  await toggle(host, "microphone", true, wait);
  for (const page of [host, guest]) {
    await receiving(page, wait);
    await wait(page, `document.querySelector('#conference-enable-audio') ||
      [...document.querySelectorAll('#conference-audio audio')].some(audio => !audio.paused)`, "remote audio playback or an explicit unlock action");
    if (await page.evaluate("!!document.querySelector('#conference-enable-audio')")) {
      await page.click("#conference-enable-audio");
      await wait(page, "!document.querySelector('#conference-enable-audio')", "gesture unlocks room audio without capture dependency");
    }
    assert.equal(await page.evaluate(`${active}.length`), 1, "device changes preserve the peer connection");
    assert.equal(await page.evaluate("document.querySelector('#conference-error').textContent"), "");
  }
  console.log("PASS: enabling microphones after receive-only join preserves bidirectional media and audio playback");

  // Hold only conference signaling so both native endpoints have made an
  // offer before either receives the other's. This exercises real offer glare.
  for (const page of [host, guest]) {
    await page.evaluate(`(() => {
      const socket = [...__testSockets].find(ws => ws.url.includes('/room-socket/'));
      const send = socket.send.bind(socket), held = [];
      socket.send = data => String(data).includes('"conference_signal"') ? held.push(data) : send(data);
      globalThis.__releaseConferenceSignals = () => {
        socket.send = send;
        for (const data of held) send(data);
      };
      ${active}[0].restartIce();
    })()`);
  }
  for (const page of [host, guest]) await wait(page, `${active}[0].signalingState === 'have-local-offer'`, "simultaneous local offers");
  for (const page of [host, guest]) await page.evaluate("__releaseConferenceSignals()");
  try {
    for (const page of [host, guest]) {
      await wait(page, `${active}[0].signalingState === 'stable' && ${active}[0].connectionState === 'connected'`, "offer collision resolved");
      await receiving(page, wait);
      assert.equal(await page.evaluate("document.querySelector('#conference-error').textContent"), "");
    }
  } catch (error) {
    for (const [name, page] of [["host", host], ["guest", guest]]) {
      console.error(name, await page.evaluate(`(async () => {
        const pc = ${active}[0];
        if (!pc) return {state: 'no active peer'};
        return {state: pc.connectionState, signaling: pc.signalingState,
          rtp: [...(await pc.getStats()).values()]
            .filter(item => ['inbound-rtp', 'outbound-rtp', 'media-source'].includes(item.type))
            .map(item => ({type: item.type, kind: item.kind, bytesReceived: item.bytesReceived,
              bytesSent: item.bytesSent, frames: item.frames, framesEncoded: item.framesEncoded,
              framesDecoded: item.framesDecoded}))};
      })()`));
    }
    throw error;
  }
  console.log("PASS: simultaneous native offers resolve without one-way media or replacing the peer");

  for (const page of [host, guest]) {
    await toggle(page, "microphone", false, wait);
    await wait(page, "__rtcTracks.every(track => track.readyState === 'ended')", "disabling devices releases all local capture");
    assert.equal(await page.evaluate(`${active}.length`), 1, "receive-only connection remains after devices stop");
  }
  for (const page of [host, guest]) await mutedStrip(page, 2, wait);
}

export async function verifyConferenceMesh({host, guest, observer, others, wait, call}) {
  const participants = [host, guest, observer, ...others];
  for (const page of participants) {
    await wait(page, `${active}.length === 4 && ${active}.every(pc => pc.connectionState === 'connected')`, "five-participant mesh");
    await mutedStrip(page, 5, wait);
    await page.evaluate(`globalThis.__slots = new Map([...document.querySelectorAll('.conference-tile')]
      .map(tile => [tile.dataset.seatId, tile.dataset.slot]))`);
    assert.deepEqual(await page.evaluate("[...__slots.values()].sort()"), ["0","1","2","3","4"]);
  }
  await toggle(host, "microphone", true, wait);
  for (const page of participants.slice(1)) await receiving(page, wait);
  if (process.env.CONFERENCE_SCREENSHOT_PATH) {
    const {data} = await call("Page.captureScreenshot", {format: "png"}, guest.sessionId);
    await writeFile(process.env.CONFERENCE_SCREENSHOT_PATH, Buffer.from(data, "base64"));
  }
  assert(await guest.evaluate(`(() => {
    const boxes = [...document.querySelectorAll('.conference-tile')].map(tile => tile.getBoundingClientRect());
    return boxes.length === 5 && boxes.every(box => Math.abs(box.top - boxes[0].top) < 1);
  })()`), "five participants fit in a row on a wide desktop");
  await call("Emulation.setDeviceMetricsOverride", {width: 900, height: 1100, deviceScaleFactor: 1, mobile: false}, guest.sessionId);
  await wait(guest, `(() => {
    const boxes = [...document.querySelectorAll('.conference-tile')].map(tile => tile.getBoundingClientRect());
    return boxes.every(box => Math.abs(box.top - boxes[0].top) < 1) &&
      document.documentElement.scrollWidth <= 900;
  })()`, "participants fit without overflowing a narrow desktop");
  await call("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false}, guest.sessionId);
  await observer.click("#leave-room");
  await wait(observer, "__rtcPeers.every(pc => pc.connectionState === 'closed')", "third participant releases its peers");
  for (const page of [host, guest, ...others]) {
    await wait(page, `${active}.length === 3`, "departed participant is removed from the mesh");
    await wait(page, "document.querySelectorAll('.conference-tile').length === 4", "departed tile is removed");
    assert(await page.evaluate("[...document.querySelectorAll('.conference-tile')].every(tile => __slots.get(tile.dataset.seatId) === tile.dataset.slot)"), "remaining participants keep their colors");
  }
  await wait(observer, "!document.querySelector('.conference-tile') && !document.querySelector('#conference-audio audio')", "leaving clears all tiles and playback resources");
  for (const page of others) await page.click("#leave-room");
  for (const page of [host, guest]) await wait(page, `${active}.length === 1 && document.querySelectorAll('.conference-tile').length === 2`, "additional tiles and peers are removed");
  assert(await host.evaluate("__rtcTracks.filter(track => track.readyState === 'live').length === 1"), "closing one peer preserves shared local devices");
  await receiving(guest, wait);
  await toggle(host, "microphone", false, wait);
  console.log("PASS: five-participant mesh, compact strip, and stable colors through middle-seat removal");
}

export async function verifyConferenceRecovery({host, guest, observer, wait}) {
  for (const page of [host, guest, observer]) await wait(page,
    `${active}.length === 2 && ${active}.every(pc => pc.connectionState === 'connected')`, "three-way recovery fixture");
  for (const page of [host, guest]) {
    await toggle(page, "microphone", true, wait);
    await page.evaluate(`globalThis.__recoveryPlayer = document.querySelector('#video-player-host');
      globalThis.__recoveryTracks = __rtcTracks.filter(track => track.readyState === "live");
      globalThis.__otherConnection = ${active}[1];`);
  }
  await host.evaluate(`(() => {
    const pc = ${active}[0];
    globalThis.__failedPeer = pc;
    pc.close(); pc.__testFailed = true;
    pc.dispatchEvent(new Event('connectionstatechange'));
  })()`);
  await wait(host, `__failedPeer.connectionState === 'closed' && ${active}.length === 2 && ${active}.every(pc => pc.connectionState === 'connected')`, "failed pair is replaced after ICE restart");
  assert(await host.evaluate("__otherConnection.connectionState === 'connected' && __rtcPeers.includes(__otherConnection)"), "unaffected peer remains connected");
  for (const page of [host, guest]) {
    assert(await page.evaluate("__recoveryTracks.every(track => track.readyState === 'live') && __recoveryPlayer === document.querySelector('#video-player-host')"), "pair replacement preserves capture and player");
    await receiving(page, wait);
  }
  console.log("PASS: failed peer gets coordinated replacement while capture, other peers, and review player survive");

  // Blackhole only this pair's outbound signaling to exercise the bounded
  // failure path. The third participant's connection must remain intact.
  const target = await guest.evaluate("document.querySelector('.conference-tile[data-local=true]').dataset.seatId");
  await host.evaluate(`(() => {
    const ws = [...__testSockets].find(ws => ws.url.includes('/room-socket/'));
    const send = ws.send.bind(ws);
    ws.send = data => {
      const message = JSON.parse(data);
      if (message[3] !== 'conference_signal' || message[4]?.to !== ${JSON.stringify(target)}) send(data);
    };
    globalThis.__restoreSignals = () => { ws.send = send; };
    const pc = ${active}.find(pc => pc !== __otherConnection); pc.close(); pc.__testFailed = true;
    pc.dispatchEvent(new Event('connectionstatechange'));
  })()`);
  await wait(host, "!!document.querySelector('#conference-retry')", "unreachable pair stops automatic recovery and offers retry");
  assert(await host.evaluate("__otherConnection.connectionState === 'connected'"));
  await host.evaluate("__restoreSignals()");
  await host.click("#conference-retry");
  await wait(host, `${active}.length === 2 && ${active}.every(pc => pc.connectionState === 'connected') && !document.querySelector('#conference-retry')`, "explicit retry restores the pair");
  await receiving(guest, wait);
  console.log("PASS: unreachable pair exhausts bounded recovery and explicit retry restores media");

  await guest.fill("#chat-draft", "Draft survives signaling recovery");
  await guest.evaluate(`(() => {
    globalThis.__beforeOutageTracks = __rtcTracks.slice();
    [...__testSockets].find(ws => ws.url.includes('/room-socket/')).close();
  })()`);
  await wait(guest, "__beforeOutageTracks.every(track => track.readyState === 'ended')", "signaling loss immediately stops old capture");
  await wait(guest, `${pressed("microphone")} && ${active}.length === 2 && ${active}.every(pc => pc.connectionState === 'connected')`, "same-page rejoin restores enabled devices");
  assert(await guest.evaluate("__recoveryPlayer === document.querySelector('#video-player-host') && document.querySelector('#chat-draft').value === 'Draft survives signaling recovery'"), "outage preserves player and chat draft");
  await receiving(host, wait);
  await receiving(guest, wait);
  await guest.evaluate(`__captureModes.audio = 'NotAllowedError'; [...__testSockets].find(ws => ws.url.includes('/room-socket/')).close()`);
  await wait(guest, `document.querySelector('#conference-microphone-error').textContent.includes('denied') && !(${pressed("microphone")}) && document.querySelectorAll('.conference-tile[data-connected=true]').length === 3`, "resume failure leaves participant joined and listening");
  await guest.evaluate("__captureModes.audio = 'real'");
  await toggle(guest, "microphone", true, wait);
  await receiving(host, wait);
  await guest.fill("#chat-draft", "");
  for (const page of [host, guest]) {
    await toggle(page, "microphone", false, wait);
  }
  console.log("PASS: same-page signaling recovery releases and reacquires devices; denied resume is independent and retryable");
}

export async function verifyCredentialRenewal({host, guest, wait, mode}) {
  const selected = `(async () => {
    const pc = ${active}.find(pc => pc.connectionState === 'connected') || ${active}[0];
    if (!pc) return {};
    const reports = await pc.getStats();
    const transport = [...reports.values()].find(r => r.type === 'transport' && r.selectedCandidatePairId);
    const pair = reports.get(transport?.selectedCandidatePairId) || [...reports.values()].find(r => r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated);
    const local = reports.get(pair?.localCandidateId), remote = reports.get(pair?.remoteCandidateId);
    return {local: local?.candidateType, remote: remote?.candidateType, relayProtocol: local?.relayProtocol, port: local?.port, remotePort: remote?.port, address: local?.address, remoteAddress: remote?.address};
  })()`;
  for (const page of [host, guest]) {
    await wait(page, `${selected}.then(pair => pair.local === 'relay')`, "selected relay path");
    const pair = await page.evaluate(selected);
    assert.equal(pair.local, 'relay');
    assert(['relay', 'prflx'].includes(pair.remote));
    if (pair.remote === 'prflx') {
      const opposite = await (page === host ? guest : host).evaluate(selected);
      assert.equal(pair.remotePort, opposite.port);
      assert.equal(pair.remoteAddress, opposite.address);
    }
    assert.equal(pair.relayProtocol, mode === 'tls' ? 'tls' : mode);
  }
  await toggle(host, "microphone", true, wait);
  await host.evaluate("(() => { globalThis.__renewStart = Date.now(); globalThis.__renewCount = __rtcConfigUpdates.length; })()");
  // Short local TTL is 60 seconds. Keep media flowing through more than two TTLs.
  for (let cycle = 0; cycle < 5; cycle++) {
    await receiving(guest, wait);
    const port = (await host.evaluate(selected)).port;
    const count = await host.evaluate("__rtcConfigUpdates.length");
    await wait(host, `__rtcConfigUpdates.length > ${count}`, "temporary relay credentials renew");
    await wait(host, `${selected}.then(pair => pair.local === 'relay' && pair.port !== ${port})`, "renewal selects a replacement relay allocation");
    await receiving(guest, wait);
    console.log(`PASS: ${mode} relay credential renewal ${cycle + 1}/5 with replacement allocation`);
  }
  assert(await host.evaluate("Date.now() - __renewStart > 120000 && __rtcConfigUpdates.length >= __renewCount + 5"));
  await receiving(guest, wait);
  assert.equal((await guest.evaluate(selected)).local, "relay");
  for (const page of [host, guest]) assert.equal(await page.evaluate("document.querySelector('#conference-network-error').textContent"), "");
  if (process.env.TURN_FAILURE_TEST === "1") {
    assert(["localhost", "127.0.0.1"].includes(new URL(process.env.APP_URL).hostname));
    const config = JSON.parse(await readFile(process.env.TURN_TEST_CONFIG, "utf8"));
    assert(config.secret_file.startsWith("/tmp/"), "fault injection requires an isolated temporary secret");
    await rename(config.secret_file, config.secret_file + ".held");
    try {
      await host.evaluate("Hologram.dispatchAction('retry_call', 'conference-panel')");
      await wait(host, "document.querySelector('#conference-network-error').textContent.length > 0 && !!document.querySelector('#conference-retry')", "credential failure offers retry without ending the room");
      await receiving(guest, wait);
    } finally { await rename(config.secret_file + ".held", config.secret_file); }
    await host.click("#conference-retry");
    await wait(host, "!document.querySelector('#conference-network-error').textContent", "credential retry recovers");
    await receiving(guest, wait);
    console.log("PASS: credential failure preserves media and room; retry restores renewal");
  }
  await toggle(host, "microphone", false, wait);
  console.log(`PASS: forced ${mode} relay carries media over multiple credential lifetimes`);
}
