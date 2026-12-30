// Rapid native input on the real standalone page. No relaxed autoplay flags.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { SpikeBrowser, until } from "./lib/spike_browser.mjs";

const kind = process.env.BROWSER || "chrome";
const app = process.env.APP_URL || "https://localhost:4461";
const report = {
  date: new Date().toISOString(),
  browser: kind,
  checks: [],
  result: "fail",
};
let browser, tab, context, frameSession, frameContext;
const sample = () =>
  browser.evaluate(
    tab,
    `(()=>{const p=document.getElementById('video-panel');return {...ReviewPlaybackNative.read(),playing:p.dataset.playing==='true',target:Number(p.dataset.position)};})()`,
  );
const mark = (label) =>
  browser.evaluate(
    tab,
    `(()=>{const now=performance.now();__playbackTrace.push({kind:'mark',label:${JSON.stringify(label)},now});return now;})()`,
  );
const events = (since) =>
  browser.evaluate(tab, `__playbackTrace.filter(e=>e.now>=${since})`);
const pass = (name) => {
  report.checks.push(name);
  console.log("PASS " + name);
};

async function key(key, code, vk) {
  await browser.evaluate(
    tab,
    "document.getElementById('youtube-player').focus()",
  );
  if (kind === "firefox") {
    await firefoxFrame();
    // Target the frame so Firefox delivers trusted input inside the player.
    await browser.evaluate(
      { context: frameContext },
      "document.getElementById('movie_player')?.focus()",
    );
    const value = key === "ArrowRight" ? "\uE014" : key;
    await browser.send("input.performActions", {
      context: frameContext,
      actions: [
        {
          type: "key",
          id: "keyboard",
          actions: [
            { type: "keyDown", value },
            { type: "keyUp", value },
          ],
        },
      ],
    });
  } else {
    for (const type of ["keyDown", "keyUp"])
      await browser.send(
        "Input.dispatchKeyEvent",
        { type, key, code, windowsVirtualKeyCode: vk },
        tab.session,
      );
  }
}
async function firefoxFrame() {
  if (frameContext) return;
  const { contexts } = await browser.send("browsingContext.getTree", {
    root: tab.context,
  });
  const visit = (node) => {
    if (/youtube(?:-nocookie)?\.com\/embed\//.test(node.url))
      frameContext = node.context;
    for (const child of node.children || []) visit(child);
  };
  contexts.forEach(visit);
  assert.ok(frameContext, "YouTube browsing context");
}
const nativeToggle = () => key("k", "KeyK", 75);
const nativeSeek = () => key("ArrowRight", "ArrowRight", 39);
async function playing(timeout = 15000) {
  await until(
    async () => {
      const s = await sample();
      return (
        s.ready &&
        s.state === 1 &&
        s.playing &&
        Math.abs(s.position - s.target) <= 0.5
      );
    },
    "native playback aligned and playing",
    timeout,
  );
}
async function paused() {
  await until(
    async () => {
      const s = await sample();
      return s.state === 2 && !s.playing;
    },
    "native pause accepted",
    7000,
  );
}
async function scrub(fraction) {
  const outer = await browser.evaluate(
    tab,
    `(()=>{const f=document.getElementById('youtube-player');f.scrollIntoView({block:'center',behavior:'instant'});const r=f.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};})()`,
  );
  await browser.send(
    "Input.dispatchMouseEvent",
    {
      type: "mouseMoved",
      x: outer.x + outer.width / 2,
      y: outer.y + outer.height - 25,
    },
    tab.session,
  );
  await delay(150);
  const { result } = await browser.send(
    "Runtime.evaluate",
    {
      expression: `(()=>{const e=document.querySelector('.ytp-progress-bar,[role="slider"][aria-label*="Seek" i]');const r=e?.getBoundingClientRect();return r&&{x:r.x+r.width*${fraction},y:r.y+r.height/2,width:r.width,height:r.height};})()`,
      returnByValue: true,
    },
    frameSession,
  );
  assert.ok(
    result.value?.width > 200 && result.value.height > 0,
    "native progress bar is visible",
  );
  const point = { x: outer.x + result.value.x, y: outer.y + result.value.y };
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await browser.send(
      "Input.dispatchMouseEvent",
      {
        type,
        ...point,
        ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }),
      },
      tab.session,
    );
}

try {
  browser = await SpikeBrowser.connect(kind);
  report.version = browser.version;
  if (kind === "chrome")
    ({ browserContextId: context } = await browser.send(
      "Target.createBrowserContext",
    ));
  tab = await browser.open(app + "/watch", "ReviewProjectWeb.Hologram.WatchPage", context);
  await until(
    () =>
      browser.evaluate(
        tab,
        "document.getElementById('room-panel')?.dataset.ready==='true'",
      ),
    "standalone workspace",
  );
  await browser.evaluate(
    tab,
    `(()=>{
    const trace=globalThis.__playbackTrace=[];
    const native=ReviewPlaybackNative, command=native.command;
    native.command=(generation,operation,value)=>{trace.push({kind:'command',now:performance.now(),operation,value,before:native.read()});return command(generation,operation,value);};
    const dispatch=Hologram.dispatchAction;
    Hologram.dispatchAction=(name,target,params)=>{if(name==='player_sample')trace.push({kind:'sample',...params});return dispatch(name,target,params);};
  })()`,
  );
  await browser.click(tab, "select-source");
  await browser.setInput(tab, "switch-video-source", process.env.YOUTUBE_VIDEO_ID || "M7lc1UVf-VE");
  await browser.click(tab, "switch-video-submit");
  await until(
    async () => (await sample())?.ready,
    "selected video prepared",
    45000,
  );
  assert.equal(await browser.evaluate(tab, "!!document.querySelector('.playback-controls')"), false);
  await browser.click(tab, "youtube-player");
  await playing();
  pass("native Play starts a freshly selected YouTube video");

  // Deliberately act immediately after acceptance, inside the old 1.2s lockout.
  await nativeToggle();
  await paused();
  const playAt = await mark("immediate native Play after Pause");
  await nativeToggle();
  await playing();
  await delay(1200);
  assert.equal((await sample()).playing, true);
  assert.equal((await sample()).state, 1);
  assert.ok(
    !(await events(playAt)).some(
      (e) => e.kind === "command" && e.operation === "pause",
    ),
    "app does not undo native Play",
  );
  pass("immediate native Pause/Play stays playing");

  const before = await sample();
  await nativeSeek();
  await until(
    async () => (await sample()).target > before.target + 3,
    "first native seek accepted",
  );
  const first = await sample(),
    secondAt = await mark("immediate second native seek");
  await nativeSeek();
  await until(
    async () => (await sample()).target > first.target + 3,
    "second native seek accepted",
  );
  await playing();
  await delay(1200);
  assert.ok(
    (await sample()).target > first.target + 3,
    "latest seek remains authoritative",
  );
  assert.ok(
    !(await events(secondAt)).some(
      (e) =>
        e.kind === "command" &&
        e.operation === "seek" &&
        e.value < first.target + 3,
    ),
    "no rollback to the first jump",
  );
  pass("rapid second native seek is retained");

  const burstAt = await mark("native seek burst");
  for (let i = 0; i < 3; i++) {
    await nativeSeek();
    await delay(60);
  }
  await playing();
  await delay(600);
  const burst = await events(burstAt),
    final = await sample();
  const furthest = Math.max(
    ...burst.filter((e) => e.kind === "sample").map((e) => e.position),
  );
  assert.ok(
    final.target >= furthest - 0.75,
    "burst keeps the furthest observed seek",
  );
  pass("native seek burst coalesces without rollback");

  await nativeToggle();
  await paused();
  const pausedBefore = await sample();
  await nativeSeek();
  await until(
    async () => (await sample()).target > pausedBefore.target + 3,
    "paused seek accepted",
  );
  await paused();
  pass("native seek while paused remains paused");
  await nativeToggle();
  await playing();

  if (kind === "chrome") {
    const { targetInfos } = await browser.send("Target.getTargets");
    const iframe = targetInfos.find(
      (t) =>
        t.type === "iframe" &&
        /youtube(?:-nocookie)?\.com\/embed\//.test(t.url),
    );
    ({ sessionId: frameSession } = await browser.send("Target.attachToTarget", {
      targetId: iframe.targetId,
      flatten: true,
    }));
    await browser.send("Network.enable", {}, frameSession);
    await browser.send(
      "Network.emulateNetworkConditions",
      {
        offline: false,
        latency: 350,
        downloadThroughput: 80 * 1024,
        uploadThroughput: 80 * 1024,
      },
      frameSession,
    );
    report.buffering = [];
    for (const fraction of [0.7, 0.2, 0.8]) {
      const before = await sample(),
        at = await mark("cold native scrub " + fraction);
      await scrub(fraction);
      await until(
        async () =>
          Math.abs((await sample()).position - before.position) >
          before.duration * 0.1,
        "native scrub actually moved the player",
        5000,
      );
      await until(
        async () => (await sample()).state === 1,
        "cold seek player ready",
        45000,
      );
      const readyAt = Date.now();
      await playing(5000);
      const trace = await events(at);
      assert.ok(
        !trace.some((e) => e.kind === "command" && e.operation === "pause"),
        "seek buffering never becomes an app Pause",
      );
      report.buffering.push({
        fraction,
        buffered: trace.some((e) => e.kind === "sample" && e.state === 3),
        recovery_ms: Date.now() - readyAt,
        final: await sample(),
      });
    }
    assert.ok(
      report.buffering.some((s) => s.buffered),
      "real buffering occurred",
    );
    pass("cold native seeks buffer and recover in play without an app Pause");
  }
  assert.ok(
    browser.errors.every((e) => e.startsWith("%c📡 [notice] TLS :server:")),
    JSON.stringify(browser.errors),
  );
  report.result = "pass";
} catch (error) {
  report.failure = error.stack;
  process.exitCode = 1;
  console.error(error);
} finally {
  if (tab)
    try {
      report.trace = await browser.evaluate(tab, "__playbackTrace");
      report.last = await sample();
    } catch {}
  report.errors = browser?.errors;
  await writeFile(
    process.env.REPORT_PATH || "/tmp/playback-native-interaction-report.json",
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      result: report.result,
      checks: report.checks,
      failure: report.failure,
    }),
  );
  if (context)
    try {
      await browser.send("Target.disposeBrowserContext", {
        browserContextId: context,
      });
    } catch {}
  await browser?.close();
}
