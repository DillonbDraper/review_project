// Real YouTube integration, no SDK mocks and no relaxed autoplay policy.
// Node 24 built-ins only. Chrome uses CDP; Firefox uses WebDriver BiDi.
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {writeFile} from "node:fs/promises";

const firefox = process.env.BROWSER === "firefox";
const app = process.env.APP_URL || "https://localhost:4001";
const source = process.env.YOUTUBE_VIDEO || "M7lc1UVf-VE";
const alternate = process.env.YOUTUBE_ALTERNATE || "aqz-KE-bpKQ";
const wsUrl = firefox ? process.env.FIREFOX_DEBUG_URL || "ws://127.0.0.1:9223/session" :
  (await fetch(`${process.env.CHROME_DEBUG_URL || "http://127.0.0.1:9222"}/json/version`).then(r => r.json())).webSocketDebuggerUrl;
const socket = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, {once: true});
  socket.addEventListener("error", reject, {once: true});
});
let sequence = 0;
const pending = new Map();
const logs = [];
const requestUrls = new Map();
const contexts = [];
let session;
let current;
const report = {browser: firefox ? "Firefox" : "Chrome", app, source, alternate, checks: [], logs};
socket.addEventListener("message", ({data}) => {
  const message = JSON.parse(data);
  if (message.id) {
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(JSON.stringify(message)));
    else request.resolve(message.result);
  } else if (message.method === "Network.requestWillBeSent") {
    requestUrls.set(message.params.requestId, message.params.request.url);
  } else if (message.method === "Network.responseReceived" && message.params.response.status >= 400) {
    logs.push({method: message.method, url: message.params.response.url, status: message.params.response.status});
  } else if (message.method === "Runtime.exceptionThrown" || message.method === "Log.entryAdded" ||
    message.method === "Network.loadingFailed" || message.method === "log.entryAdded" ||
    message.method === "network.fetchError" ||
    (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type))) {
    if (message.method === "network.fetchError") {
      // Never persist request headers/cookies or signed media URL queries.
      const url = new URL(message.params.request.url);
      logs.push({method: message.method, url: `${url.origin}${url.pathname}`, error: message.params.errorText});
    } else {
      logs.push({method: message.method, params: message.params, url: requestUrls.get(message.params.requestId)});
    }
  }
});
function send(method, params = {}, sessionId) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Protocol timeout: ${method}`)); }, 45_000);
    pending.set(id, {resolve, reject, timer});
    socket.send(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
  });
}
async function evaluate(expression) {
  const wrapped = `(async () => JSON.stringify(await (${expression})))()`;
  const result = firefox ? await send("script.evaluate", {
    expression: wrapped, target: {context: current}, awaitPromise: true,
  }) : await send("Runtime.evaluate", {expression: wrapped, returnByValue: true, awaitPromise: true}, session);
  if (result.exceptionDetails || result.type === "exception") throw new Error(JSON.stringify(result));
  return result.result.value === undefined ? undefined : JSON.parse(result.result.value);
}
async function until(check, label, timeout = 40_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(150);
  }
  throw new Error(`Timed out: ${label}; state=${JSON.stringify(await snapshot())}`);
}
const text = id => evaluate(`document.getElementById(${JSON.stringify(id)})?.textContent.trim()`);
const setInput = (id, value) => evaluate(`(() => {
  const el = document.getElementById(${JSON.stringify(id)}); el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event("input", {bubbles: true}));
})()`);
const snapshot = () => evaluate(`(() => {
  const ids = ["ready", "state", "position", "duration", "video", "status", "error", "events", "session"];
  return Object.fromEntries(ids.map(id => [id, document.getElementById("youtube-" + id)?.textContent.trim()]));
})()`);
async function click(id, trusted = true) {
  if (!trusted) return evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  await evaluate(`document.getElementById(${JSON.stringify(id)}).scrollIntoView({block: "center", behavior: "instant"})`);
  const {x, y, hit} = await evaluate(`(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const el = document.getElementById(${JSON.stringify(id)});
    const r = el.getBoundingClientRect(); const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
    return {x, y, hit: document.elementFromPoint(x, y)?.closest("button,a")?.id};
  })()`);
  assert.equal(hit, id, `Pointer must reach ${id}`);
  if (firefox) await send("input.performActions", {context: current, actions: [{type: "pointer", id: "mouse", parameters: {pointerType: "mouse"}, actions: [
    {type: "pointerMove", x, y, duration: 0}, {type: "pointerDown", button: 0}, {type: "pointerUp", button: 0},
  ]}]});
  else {
    await send("Input.dispatchMouseEvent", {type: "mouseMoved", x, y}, session);
    await send("Input.dispatchMouseEvent", {type: "mousePressed", x, y, button: "left", clickCount: 1}, session);
    await send("Input.dispatchMouseEvent", {type: "mouseReleased", x, y, button: "left", clickCount: 1}, session);
  }
}
async function navigate(url) {
  if (firefox) await send("browsingContext.navigate", {context: current, url, wait: "complete"});
  else await send("Page.navigate", {url}, session);
  await until(() => evaluate(`document.readyState === "complete" && globalThis.Hologram?.mountedPage === "ReviewProjectWeb.Hologram.Spikes.YouTubePage"`), "spike mounted");
}
async function createPlayer(trusted = true) {
  const previous = await text("youtube-session");
  await click("youtube-create", trusted);
  await until(async () => await text("youtube-session") !== previous, "new player resource ID");
  await until(async () => await text("youtube-ready") === "true" || !!(await text("youtube-error")), "player initialization");
  assert.equal(await text("youtube-error"), "", "Player must initialize without an application error");
  assert.equal(await text("youtube-ready"), "true");
}
const passed = async name => { report.checks.push({name, result: "pass", snapshot: await snapshot()}); console.log(`PASS ${name}`); };

try {
  if (firefox) {
    const result = await send("session.new", {capabilities: {alwaysMatch: {acceptInsecureCerts: true}}});
    report.version = result.capabilities.browserVersion;
    await send("session.subscribe", {events: ["log.entryAdded", "network.fetchError"]});
    ({context: current} = await send("browsingContext.create", {type: "tab"}));
    contexts.push(current);
    await send("browsingContext.setViewport", {context: current, viewport: {width: 1440, height: 1000}});
  } else {
    report.version = (await send("Browser.getVersion")).product;
    ({targetId: current} = await send("Target.createTarget", {url: "about:blank"}));
    contexts.push(current);
    ({sessionId: session} = await send("Target.attachToTarget", {targetId: current, flatten: true}));
    for (const domain of ["Page", "Runtime", "Network", "Log"]) await send(`${domain}.enable`, {}, session);
    // Permit our temporary localhost certificate; do not alter autoplay policy.
    await send("Security.setIgnoreCertificateErrors", {ignore: true});
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false}, session);
  }
  await navigate(`${app}/dev/spikes/youtube`);
  report.userAgent = await evaluate("navigator.userAgent");
  assert.equal(await evaluate("isSecureContext"), true);
  await setInput("youtube-source", source);
  await createPlayer(false); // Fresh visitor: no user gesture at all yet.
  await passed("official SDK/player ready over HTTPS without user activation");
  assert.equal(await evaluate("navigator.userActivation.hasBeenActive"), false);
  await click("youtube-play", false);
  await until(async () => !!(await evaluate('document.getElementById("youtube-blocked")')) ||
    ["playing", "error"].includes(await text("youtube-state")), "fresh-guest autoplay result");
  report.autoplay = await snapshot();
  console.log(`Autoplay outcome: ${report.autoplay.state}, ${report.autoplay.status}`);
  assert.notEqual(report.autoplay.state, "error", report.autoplay.error);
  if (report.autoplay.state !== "playing") assert.match(report.autoplay.status, /click/);
  await click("youtube-play");
  await until(async () => await text("youtube-state") === "playing", "user-initiated playback");
  await until(async () => Number(await text("youtube-position")) >= 2, "media time advances");
  assert.equal(await text("youtube-error"), "");
  await passed("local click enables actual unmuted playback and time advances");

  await click("youtube-pause");
  await until(async () => await text("youtube-state") === "paused", "pause");
  const paused = Number(await text("youtube-position"));
  await delay(1200);
  assert.ok(Math.abs(Number(await text("youtube-position")) - paused) <= 1);
  await passed("pause holds position");
  await setInput("youtube-seconds", "15");
  await click("youtube-seek");
  await until(async () => Number(await text("youtube-position")) >= 14, "seek reflected by player");
  await passed("seek changes actual player position");

  await setInput("youtube-source", alternate);
  await click("youtube-cue");
  await until(async () => await text("youtube-video") === alternate && await text("youtube-state") === "cued", "video change");
  await click("youtube-play");
  await until(async () => await text("youtube-state") === "playing" && Number(await text("youtube-position")) >= 2, "alternate video plays");
  await passed("second video cues and plays");

  await setInput("youtube-source", "https://example.com/not-youtube");
  await click("youtube-cue");
  await until(async () => !!(await text("youtube-error")), "invalid source rejected");
  assert.equal(await text("youtube-video"), alternate);
  await passed("invalid source is explained without replacing current video");

  await click("youtube-destroy");
  await until(async () => await text("youtube-state") === "removed", "explicit cleanup");
  assert.equal(await evaluate('document.querySelectorAll("#youtube-player-host iframe").length'), 0);
  assert.equal(await evaluate('document.getElementById("youtube-player-host").dataset.resources'), "0");
  await passed("explicit removal releases player");
  await setInput("youtube-source", source);
  await createPlayer();
  await passed("recreate after disposal");
  await evaluate('(() => { window.__removedHost = document.getElementById("youtube-player-host"); window.__removedHost.remove(); })()');
  await until(() => evaluate('window.__removedHost.dataset.resources === "0"'), "DOM teardown releases resources");
  await passed("DOM removal releases native player resources");
  await navigate(`${app}/dev/spikes/youtube`);
  await createPlayer();
  await evaluate('window.addEventListener("pagehide", () => sessionStorage.setItem("youtube-cleanup", document.getElementById("youtube-player-host").dataset.resources), {once: true})');
  await click("youtube-leave");
  await until(() => evaluate('location.pathname === "/dev/spikes/hologram-interop" && document.readyState === "complete"'), "leave spike");
  assert.equal(await evaluate('sessionStorage.getItem("youtube-cleanup")'), "0");
  await navigate(`${app}/dev/spikes/youtube`);
  await createPlayer();
  await passed("navigation cleans up and fresh page can recreate player");
  if (firefox) await navigate(`${app}/dev/spikes/youtube`);
  else {
    await send("Page.reload", {}, session);
    await until(() => evaluate('globalThis.Hologram?.mountedPage === "ReviewProjectWeb.Hologram.Spikes.YouTubePage" && document.getElementById("youtube-ready")?.textContent.trim() === "false"'), "hard reload");
  }
  await createPlayer();
  await passed("reload starts with fresh native resources");

  // An invalid but correctly-shaped ID exercises YouTube's real error callback.
  await setInput("youtube-source", "00000000000");
  await click("youtube-cue");
  await until(async () => await text("youtube-state") === "cued" || !!(await text("youtube-error")), "unavailable video cue");
  await click("youtube-play");
  await until(async () => !!(await text("youtube-error")), "unavailable video error");
  assert.match(await text("youtube-error"), /unavailable|removed|embedded/);
  await passed("real unavailable-video error is explained");
  await setInput("youtube-source", source);
  await click("youtube-cue");
  await until(async () => await text("youtube-state") === "cued" && await text("youtube-video") === source && !(await text("youtube-error")), "replacement video cued after error");
  await click("youtube-play");
  await until(async () => await text("youtube-state") === "playing" && !(await text("youtube-error")), "recover from unavailable video");
  await passed("valid video recovers after player error");
  const firstParty = url => url?.startsWith(`${app}/`);
  const appErrors = logs.filter(entry => {
    const params = entry.params || {};
    const frames = params.stackTrace?.callFrames || params.exceptionDetails?.stackTrace?.callFrames || [];
    const fromApp = firstParty(entry.url) || firstParty(params.url) || frames.some(frame => firstParty(frame.url));
    if (entry.method === "Runtime.exceptionThrown") return true;
    if (entry.method === "log.entryAdded") return params.level === "error" && fromApp;
    if (entry.method === "Network.loadingFailed") return fromApp && !params.canceled;
    if (entry.method === "Network.responseReceived") return fromApp;
    return params.type === "error" && fromApp;
  });
  assert.deepEqual(appErrors, [], "No uncaught application errors");
  if (process.env.SCREENSHOT_PATH) {
    await evaluate('window.scrollTo({top: 0, behavior: "instant"})');
    const screenshot = firefox ? await send("browsingContext.captureScreenshot", {context: current}) :
      await send("Page.captureScreenshot", {format: "png"}, session);
    await writeFile(process.env.SCREENSHOT_PATH, Buffer.from(screenshot.data, "base64"));
  }
  report.result = "pass";
} catch (error) {
  report.result = "fail";
  report.failure = error.stack;
  try { report.lastSnapshot = await snapshot(); } catch { /* document may have gone away */ }
  console.error(error);
  process.exitCode = 1;
} finally {
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({browser: report.browser, version: report.version, result: report.result, checks: report.checks.length, logs: logs.length}));
  for (const context of contexts) {
    try { await send(firefox ? "browsingContext.close" : "Target.closeTarget", firefox ? {context} : {targetId: context}); } catch { /* already closed */ }
  }
  if (firefox) await send("session.end");
  socket.close();
}
