// Small CDP/BiDi adapter using Node 24 built-ins; no browser test dependencies.
import {setTimeout as delay} from "node:timers/promises";

const pageModule = url => url.includes("/room-access/room/") ?
  "ReviewProjectWeb.Hologram.Spikes.RoomAccessRoomPage" : url.includes("/room-access") ?
  "ReviewProjectWeb.Hologram.Spikes.RoomAccessPage" : url.includes("/youtube-mesh-manual/room/") ?
  "ReviewProjectWeb.Hologram.Spikes.YouTubeMeshManualRoomPage" : url.includes("/youtube-mesh-manual") ?
  "ReviewProjectWeb.Hologram.Spikes.YouTubeMeshManualPage" : url.includes("/youtube-mesh/room/") ?
  "ReviewProjectWeb.Hologram.Spikes.YouTubeMeshRoomPage" : url.includes("/youtube-mesh") ?
  "ReviewProjectWeb.Hologram.Spikes.YouTubeMeshPage" : url.includes("/youtube-sync/room/") ?
  "ReviewProjectWeb.Hologram.Spikes.YouTubeSyncRoomPage" : "ReviewProjectWeb.Hologram.Spikes.YouTubeSyncPage";

export async function until(check, label, timeout = 40_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch (error) { last = error; }
    await delay(150);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ""}`);
}

export class SpikeBrowser {
  constructor(kind, socket) {
    this.kind = kind;
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.tabs = [];
    this.errors = [];
    this.diagnostics = [];
    this.appOrigins = new Set(["https://localhost:4001"]);
    this.requests = new Map();
    this.blockedMedia = [];
    socket.addEventListener("message", ({data}) => {
      const message = JSON.parse(data);
      if (message.id) {
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        clearTimeout(request.timer);
        if (message.error) request.reject(new Error(JSON.stringify(message)));
        else request.resolve(message.result);
      } else if (message.method === "Network.requestWillBeSent") {
        this.requests.set(`${message.sessionId}:${message.params.requestId}`, message.params.request.url);
      } else if (message.method === "Network.loadingFailed" && message.params.blockedReason) {
        const url = this.requests.get(`${message.sessionId}:${message.params.requestId}`);
        if (url && new URL(url).hostname.endsWith(".googlevideo.com")) {
          this.blockedMedia.push({session: message.sessionId, reason: message.params.blockedReason});
        }
      } else if (message.method === "Runtime.exceptionThrown") {
        this.errors.push(message.params.exceptionDetails.exception?.description?.slice(0, 1200) || message.params.exceptionDetails.text);
      } else if (message.method === "log.entryAdded" && message.params.level === "error") {
        const entry = message.params;
        const appError = entry.stackTrace?.callFrames?.some(frame => [...this.appOrigins].some(origin => frame.url?.startsWith(`${origin}/`)));
        if (appError) this.errors.push(entry.text.slice(0, 1200));
        else this.diagnostics.push(entry.text.slice(0, 300));
      } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        const params = message.params;
        if (params.stackTrace?.callFrames?.some(frame => [...this.appOrigins].some(origin => frame.url?.startsWith(`${origin}/`)))) {
          this.errors.push(params.args.map(arg => arg.description || arg.value).join(" ").slice(0, 1200));
        }
      }
    });
  }

  static async connect(kind) {
    const url = kind === "firefox" ? process.env.FIREFOX_DEBUG_URL || "ws://127.0.0.1:9223/session" :
      (await fetch(`${process.env.CHROME_DEBUG_URL || "http://127.0.0.1:9222"}/json/version`).then(r => r.json())).webSocketDebuggerUrl;
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, {once: true});
      socket.addEventListener("error", reject, {once: true});
    });
    const browser = new SpikeBrowser(kind, socket);
    if (kind === "firefox") {
      const response = await browser.send("session.new", {capabilities: {alwaysMatch: {acceptInsecureCerts: true}}});
      browser.version = response.capabilities.browserVersion;
      await browser.send("session.subscribe", {events: ["log.entryAdded"]});
    } else {
      browser.version = (await browser.send("Browser.getVersion")).product;
      await browser.send("Security.setIgnoreCertificateErrors", {ignore: true});
    }
    return browser;
  }

  send(method, params = {}, sessionId) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Protocol timeout: ${method}`)); }, 45_000);
      this.pending.set(id, {resolve, reject, timer});
      this.socket.send(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
    });
  }

  async open(url, module = pageModule(url), browserContextId) {
    this.appOrigins.add(new URL(url).origin);
    let tab;
    if (this.kind === "firefox") {
      const {context} = await this.send("browsingContext.create", {type: "tab"});
      tab = {context};
      await this.send("browsingContext.setViewport", {context, viewport: {width: 1440, height: 1000}});
    } else {
      const {targetId} = await this.send("Target.createTarget", {url: "about:blank", ...(browserContextId ? {browserContextId} : {})});
      const {sessionId} = await this.send("Target.attachToTarget", {targetId, flatten: true});
      tab = {context: targetId, session: sessionId};
      for (const domain of ["Page", "Runtime", "Network"]) await this.send(`${domain}.enable`, {}, sessionId);
      await this.send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false}, sessionId);
    }
    tab.browser = this;
    this.tabs.push(tab);
    await this.navigate(tab, url, module);
    return tab;
  }

  async navigate(tab, url, module = pageModule(url)) {
    if (this.kind === "firefox") await this.send("browsingContext.navigate", {context: tab.context, url, wait: "complete"});
    else await this.send("Page.navigate", {url}, tab.session);
    await until(() => this.evaluate(tab, `document.readyState === "complete" && globalThis.Hologram?.mountedPage === ${JSON.stringify(module)}`), "Hologram mount");
  }

  async evaluate(tab, expression) {
    const wrapped = `(async () => JSON.stringify(await (${expression})))()`;
    const result = this.kind === "firefox" ? await this.send("script.evaluate", {
      expression: wrapped, target: {context: tab.context}, awaitPromise: true,
    }) : await this.send("Runtime.evaluate", {expression: wrapped, awaitPromise: true, returnByValue: true}, tab.session);
    if (result.exceptionDetails || result.type === "exception") throw new Error(JSON.stringify(result));
    return result.result.value === undefined ? undefined : JSON.parse(result.result.value);
  }

  async activate(tab) {
    if (this.kind === "firefox") await this.send("browsingContext.activate", {context: tab.context});
    else await this.send("Page.bringToFront", {}, tab.session);
  }

  async click(tab, id) {
    await this.activate(tab);
    await this.evaluate(tab, `document.getElementById(${JSON.stringify(id)}).scrollIntoView({block: "center", behavior: "instant"})`);
    const box = await this.evaluate(tab, `(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const el = document.getElementById(${JSON.stringify(id)}), r = el.getBoundingClientRect();
      const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
      return {x, y, hit: document.elementFromPoint(x, y)?.closest("button,a,#youtube-player,#video-player-host")?.id, disabled: el.disabled};
    })()`);
    if (box.hit !== id || box.disabled) throw new Error(`Cannot click ${id}: ${JSON.stringify(box)}`);
    const {x, y} = box;
    if (this.kind === "firefox") await this.send("input.performActions", {context: tab.context, actions: [{type: "pointer", id: "mouse", parameters: {pointerType: "mouse"}, actions: [
      {type: "pointerMove", x, y, duration: 0}, {type: "pointerDown", button: 0}, {type: "pointerUp", button: 0},
    ]}]});
    else {
      await this.send("Input.dispatchMouseEvent", {type: "mouseMoved", x, y}, tab.session);
      await this.send("Input.dispatchMouseEvent", {type: "mousePressed", x, y, button: "left", clickCount: 1}, tab.session);
      await this.send("Input.dispatchMouseEvent", {type: "mouseReleased", x, y, button: "left", clickCount: 1}, tab.session);
    }
  }

  setInput(tab, id, value) {
    return this.evaluate(tab, `(() => { const el = document.getElementById(${JSON.stringify(id)});
      el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", {bubbles: true})); })()`);
  }

  sample(tab) { return this.evaluate(tab, 'document.getElementById("sync-player")?.syncSample?.()'); }

  async mediaSession(tab) {
    // Site-isolated YouTube frames may have their own CDP target. Apply media
    // faults there, not just to the Phoenix page's network context.
    const {frameTree} = await this.send("Page.getFrameTree", {}, tab.session);
    const ids = new Set();
    const visit = tree => { ids.add(tree.frame.id); for (const child of tree.childFrames || []) visit(child); };
    visit(frameTree);
    const {targetInfos} = await this.send("Target.getTargets");
    const target = targetInfos.find(t => t.type === "iframe" &&
      (ids.has(t.targetId) || ids.has(t.parentFrameId) || t.parentId === tab.context) && t.url.includes("youtube.com/embed/"));
    if (!target) return tab.session;
    const {sessionId} = await this.send("Target.attachToTarget", {targetId: target.targetId, flatten: true});
    await this.send("Network.enable", {}, sessionId);
    return sessionId;
  }

  async close() {
    for (const tab of this.tabs) {
      try { await this.send(this.kind === "firefox" ? "browsingContext.close" : "Target.closeTarget",
        this.kind === "firefox" ? {context: tab.context} : {targetId: tab.context}); } catch { /* already closed */ }
    }
    if (this.kind === "firefox") await this.send("session.end");
    this.socket.close();
  }
}
