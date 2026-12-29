import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {gunzipSync} from "node:zlib";
import {selectSourceFile} from "../lib/source_picker.mjs";
import {setTimeout as delay} from "node:timers/promises";
import {SpikeBrowser, until} from "../lib/spike_browser.mjs";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
export {until, delay};

export const output = process.env.RECORDING_OUTPUT;
const app = process.env.RECORDING_APP;
export async function connect() {
  const browser = await SpikeBrowser.connect(process.env.RECORDING_BROWSER);
  if (browser.kind === "firefox") {
    browser.guestBrowser = await SpikeBrowser.connect("chrome");
    const activate = browser.activate.bind(browser);
    browser.activate = async (tab) => {
      await promisify(execFile)(process.env.RECORDING_PYTHON || "python3", [
        "scripts/recording/x11-input.py",
        ":103",
        "focus-firefox",
      ]);
      // On the minimal private desktop Gecko can wait indefinitely for a
      // redundant activate. Native focus plus an already selected visible tab
      // is sufficient; actual tab changes still use the browser protocol.
      if (!(await browser.evaluate(tab, "document.hidden"))) return;
      await activate(tab);
    };
  }
  if (browser.kind === "chrome")
    await browser.send("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: join(output, "downloads"),
    });
  return browser;
}
export const evaluate = (tab, code) => tab.browser.evaluate(tab, code);
export async function clickRoom(tab, id) {
  await until(
    () =>
      evaluate(
        tab,
        `(()=>{const e=document.getElementById(${JSON.stringify(id)});return e&&!e.disabled&&e.getClientRects().length>0;})()`,
      ),
    "room control " + id,
  );

  await tab.browser.click(tab, id);
}
export const fillRoom = (tab, id, value) => tab.browser.setInput(tab, id, value);

// Only replace the microphone. All participants still negotiate WebRTC.
function installRecordingFixture() {
  if (window !== window.top) return;
  const state = {peers: [], errors: []};
  globalThis.__recordingFixture = state;
  const NativePeer = RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends NativePeer {
    constructor(...args) {
      super(...args);
      state.peers.push(this);
    }
  };
  addEventListener("error", (event) => state.errors.push(String(event.message)));
  addEventListener("unhandledrejection", (event) => state.errors.push(String(event.reason)));

  navigator.mediaDevices.getUserMedia = async (request) => {
    if (!request.audio || request.video) throw Error("Expected microphone only");
    const context = new AudioContext({sampleRate: 48000});
    await context.resume();
    const oscillator = context.createOscillator(),
      gain = context.createGain(),
      out = context.createMediaStreamDestination();
    oscillator.frequency.value = state.frequency || 440;
    gain.gain.value = 0.06;
    oscillator.connect(gain).connect(out);
    oscillator.start();
    const track = out.stream.getAudioTracks()[0],
      stop = track.stop.bind(track);
    track.stop = () => {
      oscillator.stop();
      context.close();
      stop();
    };
    return out.stream;
  };
}

export async function page(browser, {url = app + "/"} = {}) {
  const preload = "(" + installRecordingFixture.toString() + ")()";
  if (browser.kind === "firefox") {
    // Keep the host in the default profile so reopening a tab exercises recovery.
    const userContext = "default";
    const {context: contextId} = await browser.send("browsingContext.create", {type: "tab", userContext});
    const tab = {context: contextId, browser, browserContextId: userContext};
    browser.tabs.push(tab);
    await browser.activate(tab);
    await browser.send("script.addPreloadScript", {
      functionDeclaration: `()=>{${preload}}`,
      contexts: [contextId],
    });

    await browser.send("browsingContext.navigate", {context: contextId, url, wait: "complete"});
    return tab;
  }
  // Guests each get their own cookie jar and browser storage.
  const context =
    url === app + "/"
      ? undefined
      : (await browser.send("Target.createBrowserContext", {disposeOnDetach: true})).browserContextId;
  const {targetId} = await browser.send("Target.createTarget", {
    url: "about:blank",
    ...(context ? {browserContextId: context} : {}),
  });
  const {sessionId} = await browser.send("Target.attachToTarget", {targetId, flatten: true});
  const tab = {context: targetId, session: sessionId, browser, browserContextId: context};
  browser.tabs.push(tab);
  await browser.send("Page.enable", {}, sessionId);
  await browser.send("Network.enable", {}, sessionId);
  await browser.send(
    "Emulation.setDeviceMetricsOverride",
    {width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false},
    sessionId,
  );
  await browser.send("Page.addScriptToEvaluateOnNewDocument", {source: preload}, sessionId);

  await browser.send("Page.navigate", {url}, sessionId);
  return tab;
}
// For recording checks, drive the room controller even when the player
// uses native controls. A local play() alone can be undone by room sync.
async function togglePlayback(host) {
  if (await evaluate(host, "!!document.getElementById('video-play-pause')"))
    return clickRoom(host, "video-play-pause");
  await host.browser.activate(host);
  await evaluate(host, "Hologram.dispatchAction('toggle', 'video-panel')");
}

export async function playRoomSource(host) {
  if (await evaluate(host, "document.getElementById('video-panel').dataset.playing !== 'true'"))
    await togglePlayback(host);
  await until(
    () =>
      evaluate(
        host,
        "ReviewPlaybackNative.read()?.state === 1 && ReviewPlaybackNative.read().position > .3 && document.getElementById('video-panel').dataset.playing === 'true'",
      ),
    "playing room source",
    30000,
  );
}

async function seekPlayback(host, seconds) {
  await evaluate(
    host,
    `(() => {
    const slider = document.getElementById('video-seek');
    if (!slider) {
      Hologram.dispatchAction('seek', 'video-panel', {event: {value: String(${seconds})}});
      return;
    }
    slider.value = ${seconds};
    for (const type of ['input','change']) slider.dispatchEvent(new Event(type, {bubbles:true}));
  })()`,
  );
}

export async function createRoom(browser, {empty = false} = {}) {
  const host = await page(browser);
  await until(
    () => evaluate(host, "document.getElementById('room-panel')?.dataset.ready==='true'"),
    "workspace ready",
  );
  if (!(await evaluate(host, "!!document.getElementById('account-email')"))) {
    const fixture = JSON.parse(await readFile(join(output, "login.json"), "utf8"));
    await evaluate(host, "location.href=" + JSON.stringify(app + "/users/log-in/" + fixture.login_token));
    // The transport may connect before the LiveView has joined and bound
    // phx-submit. Wait for the login form's own view on slower hosts.
    await until(
      () =>
        evaluate(
          host,
          "!!document.querySelector('#confirmation_form button,#login_form button')?.closest('.phx-connected')",
        ),
      "fixture login",
    );
    await evaluate(host, "document.querySelector('#confirmation_form button,#login_form button').click()");
  }
  await until(
    () =>
      evaluate(
        host,
        "document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'",
      ),
    "authenticated workspace",
  );
  console.log("Host authenticated");
  await clickRoom(host, "open-create-room");
  await until(
    () => evaluate(host, "document.getElementById('create-room-dialog')?.open"),
    "create room modal",
  );
  await fillRoom(host, "room-title", "Recording verification");
  await fillRoom(host, "host-name", "Host");
  await clickRoom(host, "create-room-submit");

  await until(
    () =>
      evaluate(
        host,
        "!!document.getElementById('invitation-link')?.value&&document.getElementById('chat-panel')?.dataset.connected==='true'",
      ),
    "room invitation",
  );
  const invitation = await evaluate(host, "document.getElementById('invitation-link').value");
  if (await evaluate(host, "document.getElementById('invitation-dialog')?.open"))
    await clickRoom(host, "close-invitation");
  console.log("Room created");
  if (empty) return {host, invitation};
  await selectSourceFile(host, join(output, "fixture.mp4"));
  await until(
    () =>
      evaluate(
        host,
        "ReviewPlaybackNative.read().ready&&ReviewPlaybackNative.read().video_id.startsWith('local_file:')",
      ),
    "local source ready",
    60000,
  );
  if (await evaluate(host, "!!document.getElementById('video-enable')"))
    await clickRoom(host, "video-enable");
  console.log("Original source ready");
  return {host, invitation};
}
export async function guest(browser, invitation, index) {
  browser = browser.guestBrowser || browser;
  const tab = await page(browser, {url: invitation});
  await until(() => evaluate(tab, "document.getElementById('join-room-dialog')?.open"), "guest admission");
  await browser.setInput(tab, "guest-name", "Guest " + index);
  await browser.click(tab, "join-room-submit");
  await until(
    () => evaluate(tab, "document.getElementById('chat-panel')?.dataset.connected==='true'"),
    "guest connected",
  );
  await until(() => evaluate(tab, "ReviewPlaybackNative.read().ready"), "guest source ready", 60000);
  await until(
    () =>
      evaluate(
        tab,
        "!document.getElementById('video-enable')||!document.getElementById('video-enable').disabled",
      ),
    "guest enable control ready",
  );
  if (await evaluate(tab, "!!document.getElementById('video-enable')"))
    await browser.click(tab, "video-enable");
  return tab;
}

export async function enableMicrophones(host, guests) {
  await evaluate(host, "__recordingFixture.frequency=440");
  await clickRoom(host, "conference-microphone");
  for (const [i, g] of guests.entries()) {
    await evaluate(g, `__recordingFixture.frequency=${660 + i * 110}`);
    await g.browser.click(g, "conference-microphone");
  }
  await until(
    () =>
      evaluate(
        host,
        `(async()=>{
    const peers=__recordingFixture.peers.filter(p=>p.connectionState==='connected');
    const stats=(await Promise.all(peers.map(p=>p.getStats()))).flatMap(s=>[...s.values()]);
      return stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='audio'&&s.bytesReceived>1000).length===${guests.length};
  })()`,
      ),
    "advancing participant RTP",
    60000,
  );
}
export async function selectLocal(host, path) {
  const old = await evaluate(host, "ReviewPlaybackNative.read()?.video_id");
  await selectSourceFile(host, path);
  await until(
    () =>
      evaluate(
        host,
        `ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(old)}&&ReviewPlaybackNative.read().video_id.startsWith('local_file:')`,
      ),
    "new local ready",
    60000,
  );
  await playRoomSource(host);
}
export async function selectReplay(host, name) {
  const old = await evaluate(host, "ReviewPlaybackNative.read()?.video_id"),
    path = join(output, name + ".slp");
  await writeFile(path, gunzipSync(await readFile("test/fixtures/slippi/" + name + ".slp.gz")));
  await selectSourceFile(host, path);
  await until(
    () =>
      evaluate(
        host,
        `ReviewPlaybackNative.read()?.ready&&ReviewPlaybackNative.read().video_id!==${JSON.stringify(old)}&&!!document.getElementById('slippi-scene')`,
      ),
    "new replay ready",
    60000,
  );
  await togglePlayback(host);
}
export async function drawMarker(b, host, sample, kind) {
  await seekPlayback(host, 4);
  await until(() => evaluate(host, "Math.abs(ReviewPlaybackNative.read().position-4)<.5"), "seek");
  await clickRoom(host, "drawing-marker");
  await until(
    () => evaluate(host, "document.getElementById('drawing-canvas')?.dataset.input==='true'"),
    "drawing input",
  );
  const line = await evaluate(
    host,
    `(()=>{
  const c=document.getElementById('drawing-canvas');
  c.scrollIntoView({block:'center',behavior:'instant'});
  const z=c.getBoundingClientRect();
  return [.35,.55].map(x=>({x:Math.round(z.x+x*z.width),y:Math.round(z.y+.4*z.height)}));
 })()`,
  );
  const [a, z] = line;
  const before = (await sample()).at;
  if (b.kind === "firefox") {
    await b.send("input.performActions", {
      context: host.context,
      actions: [
        {
          type: "pointer",
          id: "drawing",
          parameters: {pointerType: "mouse"},
          actions: [
            {type: "pointerMove", ...a, duration: 0},
            {type: "pointerDown", button: 0},
            {type: "pointerMove", ...z, duration: 200},
            {type: "pointerUp", button: 0},
          ],
        },
      ],
    });
  } else {
    for (const [type, point, buttons] of [
      ["mousePressed", a, 1],
      ["mouseMoved", z, 1],
      ["mouseReleased", z, 0],
    ]) {
      await b.send(
        "Input.dispatchMouseEvent",
        {type, ...point, button: "left", buttons, clickCount: 1},
        host.session,
      );
    }
  }
  await until(
    () =>
      evaluate(
        host,
        `(()=>{
  const c=document.getElementById('drawing-canvas');
  return c?.getContext('2d').getImageData(Math.floor(c.width*.45),Math.floor(c.height*.4),1,1).data[3]>0;
 })()`,
      ),
    "drawing fixture painted",
  );
  const after = (await sample()).at + 250;
  await delay(600);
  await clickRoom(host, "drawing-save");
  await until(
    () => evaluate(host, "document.getElementById('drawing-canvas')?.dataset.input!=='true'"),
    "drawing saved",
  );
  return {kind, before_ms: before - 150, after_ms: after};
}
