// Production Hologram pages, real room transport and real embedded media.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { SpikeBrowser, until } from "./lib/spike_browser.mjs";
const app = process.env.APP_URL || "https://localhost:4441";
const report = {
  date: new Date().toISOString(),
  checks: [],
  result: "fail",
  metrics: [],
};
const browsers = [],
  tabs = [],
  contexts = [],
  firefoxContexts = [];
let context;
const page = "ReviewProjectWeb.Hologram.WatchPage",
  roomPage = "ReviewProjectWeb.Hologram.RoomPage";
const sample = (t) =>
  t.browser.evaluate(
    t,
    `(() => {
 const h=document.getElementById('video-player-host'),s=document.getElementById('video-seek'),panel=document.getElementById('video-panel');
 const live=globalThis.ReviewPlaybackNative?.read();const now=performance.now();
 const target=Number(s?.value??0)+(panel?.dataset.playing==='true'?Math.max(0,now-Number(panel.dataset.timelineAt))/1000:0);
 return {state:live?.state??-1,position:live?.position??0,target,video:live?.video_id,resources:h?.dataset.resources,
 seeks:live?.seek_count??0,ready:live?.ready??false,volume:live?.volume,muted:live?.muted,generation:h?.dataset.generation,rtt:Number(panel?.dataset.rtt??0),
 controller:panel?.dataset.controller==='true',error:document.getElementById('video-player-error')?.textContent,
 status:document.getElementById('video-playback-status')?.textContent};
})()`,
  );
const check = (name) => {
  report.checks.push(name);
  console.log("PASS " + name);
};
async function connected(t, count) {
  await until(
    () =>
      t.browser.evaluate(
        t,
        `document.querySelectorAll('.conference-tile[data-connected=true]').length === ${count}`,
      ),
    "room membership",
  );
}
async function choose(t, source) {
  await t.browser.setInput(t, "video-source", source);
  await t.browser.click(t, "load-video");
  await until(
    async () => {
      const s = await sample(t);
      return s.ready && s.video === source;
    },
    "selected YouTube ready",
    45_000,
  );
}
async function playing(participants) {
  let since;
  await until(
    async () => {
      const values = await Promise.all(participants.map(sample));
      if (
        !values.every(
          (s) =>
            s.state === 1 && !s.error && Math.abs(s.position - s.target) <= 0.5,
        )
      ) {
        since = undefined;
        return false;
      }
      since ??= Date.now();
      return Date.now() - since >= 2000;
    },
    "players settled within 0.5 seconds",
    40_000,
  );
}
async function nativeButton(t, selector = ".ytp-play-button,.player-control-play-pause-icon") {
  await t.browser.activate(t);
  const outer = await t.browser.evaluate(
    t,
    `(async()=>{const f=document.querySelector('#video-player-host iframe');f.scrollIntoView({block:'center',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const b=f.getBoundingClientRect();return{x:b.x,y:b.y};})()`,
  );
  const { frameTree } = await t.browser.send(
    "Page.getFrameTree",
    {},
    t.session,
  );
  const ids = new Set();
  const visit = (f) => {
    ids.add(f.frame.id);
    for (const c of f.childFrames || []) visit(c);
  };
  visit(frameTree);
  const { targetInfos } = await t.browser.send("Target.getTargets");
  const frame = targetInfos.find(
    (f) =>
      f.type === "iframe" &&
      /youtube(?:-nocookie)?\.com\/embed\//.test(f.url) &&
      (ids.has(f.targetId) || ids.has(f.parentFrameId)),
  );
  assert.ok(frame, "YouTube iframe target");
  const { sessionId } = await t.browser.send("Target.attachToTarget", {
    targetId: frame.targetId,
    flatten: true,
  });
  const { result } = await t.browser.send(
    "Runtime.evaluate",
    {
      expression: `(()=>{const e=document.querySelector(${JSON.stringify(selector)});const b=e.getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2};})()`,
      returnByValue: true,
    },
    sessionId,
  );
  const point = { x: outer.x + result.value.x, y: outer.y + result.value.y };
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await t.browser.send(
      "Input.dispatchMouseEvent",
      {
        type,
        ...point,
        ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }),
      },
      t.session,
    );
}
async function nativeKey(t) {
  await t.browser.activate(t);
  await t.browser.evaluate(
    t,
    "document.getElementById('youtube-player').focus()",
  );
  assert.equal(
    await t.browser.evaluate(
      t,
      "document.activeElement===document.getElementById('youtube-player')",
    ),
    true,
  );
  for (const type of ["keyDown", "keyUp"])
    await t.browser.send(
      "Input.dispatchKeyEvent",
      {
        type,
        key: "ArrowRight",
        code: "ArrowRight",
        windowsVirtualKeyCode: 39,
      },
      t.session,
    );
}
try {
  const chrome = await SpikeBrowser.connect("chrome");
  browsers.push(chrome);
  ({ browserContextId: context } = await chrome.send(
    "Target.createBrowserContext",
  ));
  contexts.push(context);
  const host = await chrome.open(app, page, context);
  tabs.push(host);
  await until(
    () =>
      chrome.evaluate(
        host,
        "document.getElementById('room-panel')?.dataset.ready==='true'",
      ),
    "workspace ready",
  );
  await choose(host, "M7lc1UVf-VE");
  await chrome.click(host, "video-play-pause");
  await playing([host]);
  await chrome.evaluate(
    host,
    "globalThis.__playbackFrame=document.getElementById('youtube-player')",
  );
  await chrome.click(host, "video-play-pause");
  await until(async () => (await sample(host)).state === 2, "solo pause");
  assert.equal(
    await chrome.evaluate(
      host,
      "globalThis.__playbackFrame===document.getElementById('youtube-player')",
    ),
    true,
  );
  check("standalone selection, play/pause, stable iframe");
  if (process.env.SOLO_ONLY) {
    report.result = "pass";
  } else {
    const fixture = JSON.parse(
      await readFile("/tmp/review-playback-prod-fixture.json", "utf8"),
    );
    await chrome.send(
      "Page.navigate",
      { url: app + "/users/log-in/" + fixture.login_token },
      host.session,
    );
    await until(
      () =>
        chrome.evaluate(
          host,
          "document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()",
        ),
      "login confirmation",
    );
    await chrome.evaluate(
      host,
      "document.querySelector('#confirmation_form button,#login_form button').id='playback-test-login'",
    );
    await chrome.click(host, "playback-test-login");
    await until(
      () =>
        chrome.evaluate(
          host,
          "document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'",
        ),
      "authenticated workspace",
    );
    await chrome.click(host, "open-create-room");
    await chrome.setInput(
      host,
      "room-title",
      "Production playback verification",
    );
    await chrome.setInput(host, "host-name", "Playback host");
    await chrome.click(host, "create-room-submit");
    await connected(host, 1);
    await until(
      () =>
        chrome.evaluate(
          host,
          "document.getElementById('invitation-dialog')?.open",
        ),
      "invitation",
    );
    const invitation = await chrome.evaluate(
      host,
      "document.getElementById('invitation-link').value",
    );
    await chrome.click(host, "close-invitation");
    const firefox = await SpikeBrowser.connect("firefox");
    browsers.push(firefox);
    const guest = await firefox.open(invitation, roomPage);
    tabs.push(guest);
    await until(
      () =>
        firefox.evaluate(
          guest,
          "document.getElementById('join-room-dialog')?.open",
        ),
      "guest admission",
    );
    await firefox.setInput(guest, "guest-name", "Playback guest");
    await firefox.click(guest, "join-room-submit");
    await connected(host, 2);
    await connected(guest, 2);
    assert.equal((await sample(host)).controller, true);
    assert.equal((await sample(guest)).controller, false);
    check(
      "authenticated owner and invitation guest share production room; guest controls disabled",
    );
    await choose(host, "M7lc1UVf-VE");
    await until(
      async () => (await sample(guest)).ready,
      "guest selected video",
    );
    await chrome.click(host, "video-play-pause");
    await until(
      async () => (await sample(host)).state === 1,
      "host first frame",
    );
    if (
      await firefox.evaluate(guest, "!!document.getElementById('video-enable')")
    )
      await firefox.click(guest, "video-enable");
    await playing([host, guest]);
    check("shared Play reaches guest through real room channel");
    const sharedMute = (muted) => until(async () =>
      (await Promise.all([host, guest].map(sample))).every(s => s.muted === muted),
      "room mute " + muted);
    await sharedMute(true);
    const speaker = ".ytp-mute-button,.ytdVolumeControlsMuteIconButton";
    await nativeButton(host, speaker);
    await sharedMute(false);
    await nativeButton(host, speaker);
    await sharedMute(true);
    check("YouTube starts muted and the first speaker click unmutes the room");
    await chrome.evaluate(
      host,
      "globalThis.__playbackFrame=document.getElementById('youtube-player')",
    );
    await chrome.click(host, "video-play-pause");
    await until(
      async () =>
        (await Promise.all(tabs.map(sample))).every((s) => s.state === 2),
      "shared pause",
    );
    const before = (await sample(host)).position;
    await delay(1500);
    await nativeKey(host);
    await until(async () => {
      const a = await sample(host),
        b = await sample(guest);
      return (
        a.position >= before + 4 && Math.abs(a.position - b.position) < 0.5
      );
    }, "native paused seek reaches guest");
    check("shared pause and native seek");
    await delay(1500);
    await nativeButton(host);
    await playing([host, guest]);
    check("native Play updates the shared timeline");
    await delay(1500);
    const prior = (await sample(host)).target;
    await nativeKey(host);
    await until(
      async () => (await sample(host)).target > prior + 4,
      "native playing seek publishes position",
    );
    await playing([host, guest]);
    check("native playing seek survives buffering");
    await chrome.click(host, "video-play-pause");
    await until(
      async () => (await sample(guest)).state === 2,
      "pause before audio controls",
    );
    const audio = (tab, operation, value) => tab.browser.evaluate(
      tab,
      `ReviewPlaybackNative.command(ReviewPlaybackNative.read().generation, "${operation}", ${value})`,
    );
    await audio(host, "volume", 0);
    await until(async () => (await sample(guest)).volume === 0, "minimum volume");
    await audio(host, "volume", 100);
    await until(async () => (await sample(guest)).volume === 100, "maximum volume");
    await sharedMute(true);
    await audio(guest, "mute", false);
    await sharedMute(true);
    await audio(host, "volume", 35);
    await until(async () => (await sample(guest)).volume === 35, "shared volume");
    await audio(guest, "volume", 70);
    await delay(1000);
    assert.equal((await sample(guest)).volume, 35);
    assert.equal((await sample(host)).volume, 35);
    assert.equal((await sample(guest)).muted, true);
    assert.equal((await sample(host)).muted, true);
    await audio(host, "mute", false);
    await sharedMute(false);
    assert.equal((await sample(guest)).volume, 35);
    check("shared mute and volume, follower correction and saved level on unmute");
    await chrome.evaluate(
      host,
      "(()=>{const e=document.getElementById('video-seek');e.value='40';e.dispatchEvent(new Event('input',{bubbles:true}));})()",
    );
    await until(async () => {
      const a = await sample(host),
        b = await sample(guest);
      return Math.abs(a.position - 40) < 0.5 && Math.abs(b.position - 40) < 0.5;
    }, "shared slider seek");
    assert.equal(
      await chrome.evaluate(
        host,
        "globalThis.__playbackFrame===document.getElementById('youtube-player')",
      ),
      true,
    );
    await chrome.setInput(host, "video-source", "https://evil.example/video");
    await chrome.click(host, "load-video");
    await until(
      () =>
        chrome.evaluate(
          host,
          "document.getElementById('video-error').textContent.length>0",
        ),
      "invalid source explanation",
    );
    assert.equal((await sample(host)).video, "M7lc1UVf-VE");
    check("seek slider and invalid replacement preserve stable iframe");

    const duration = await chrome.evaluate(
      host,
      "Number(document.getElementById('video-seek').max)",
    );
    await chrome.evaluate(
      host,
      `(()=>{const e=document.getElementById('video-seek');e.value=String(${duration}-2);e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
    await until(
      async () =>
        Math.abs((await sample(host)).position - (duration - 2)) < 0.5,
      "seek near video end",
    );
    await chrome.click(host, "video-play-pause");
    await until(
      () =>
        chrome.evaluate(
          host,
          "document.getElementById('video-play-pause').textContent.trim()==='Replay'",
        ),
      "shared stop at end",
      20000,
    );
    await chrome.click(host, "video-play-pause");
    await playing([host, guest]);
    assert.ok(
      (await sample(host)).position < 10,
      "Replay returns to the beginning",
    );
    check("natural end stops the room and Replay starts from zero");
    await chrome.click(host, "leave-room");
    await until(
      async () => (await sample(host)).resources === "0",
      "host player disposed",
    );
    await until(
      async () => (await sample(guest)).controller,
      "guest receives authority after host absence",
      15000,
    );
    await firefox.click(guest, "video-play-pause");
    await until(
      async () => (await sample(guest)).state === 2,
      "guest controller can pause",
    );
    await firefox.click(guest, "video-play-pause");
    await playing([guest]);
    check("10-second host absence hands playback to the guest");
    await chrome.click(host, "open-join-room");
    await chrome.setInput(host, "guest-name", "Playback host");
    await chrome.click(host, "join-room-submit");
    await connected(host, 2);
    await until(
      async () =>
        (await sample(host)).controller && !(await sample(guest)).controller,
      "returning host reclaims",
    );
    await until(
      async () => (await sample(host)).ready,
      "returning host player ready",
    );
    if (
      await chrome.evaluate(host, "!!document.getElementById('video-enable')")
    )
      await chrome.click(host, "video-enable");
    await playing([host, guest]);
    check("returning host reclaims control and catches up");
    assert.equal(
      await chrome.evaluate(
        host,
        "document.querySelectorAll('#conference-tiles .conference-tile').length",
      ),
      2,
    );
    await chrome.evaluate(
      host,
      "(()=>{const e=document.getElementById('chat-draft');e.value='Playback and chat coexist';e.dispatchEvent(new Event('input',{bubbles:true}));})()",
    );
    await chrome.click(host, "send-message");
    await until(
      () =>
        firefox.evaluate(
          guest,
          "document.getElementById('chat-messages').textContent.includes('Playback and chat coexist')",
        ),
      "chat delivered during playback",
    );
    check("chat and conference roster remain active during playback");

    if (!process.env.CORE_ONLY) {
      for (let i = 0; i < 3; i++) {
        const browser = i === 1 ? firefox : chrome;
        let extra;
        if (i === 1) {
          const { userContext } = await firefox.send(
            "browser.createUserContext",
          );
          firefoxContexts.push(userContext);
          const { context } = await firefox.send("browsingContext.create", {
            type: "tab",
            userContext,
          });
          extra = { context, browser: firefox };
          firefox.tabs.push(extra);
          await firefox.send("browsingContext.setViewport", {
            context,
            viewport: { width: 1440, height: 1000 },
          });
          await firefox.navigate(extra, invitation, roomPage);
        } else {
          const { browserContextId: ctx } = await chrome.send(
            "Target.createBrowserContext",
          );
          contexts.push(ctx);
          extra = await chrome.open(invitation, roomPage, ctx);
        }
        tabs.push(extra);
        if (i === 2)
          await browser.evaluate(
            extra,
            `(()=>{
      const Native=globalThis.WebSocket;const counts=globalThis.__playbackDelay={sent:0,received:0};
      globalThis.WebSocket=class extends Native {
        constructor(url,protocols){super(url,protocols);let handler;
          Object.defineProperty(this,'onmessage',{configurable:true,get:()=>handler,set:v=>handler=v});
          this.addEventListener('message',event=>{counts.received++;setTimeout(()=>{if(this.readyState===Native.OPEN)handler?.call(this,event);},250);});
        }
        send(data){counts.sent++;setTimeout(()=>{if(this.readyState===Native.OPEN)super.send(data);},250);}
      };
    })()`,
          );
        await until(
          () =>
            browser.evaluate(
              extra,
              "document.getElementById('join-room-dialog')?.open",
            ),
          "additional participant entry",
        );
        await browser.setInput(extra, "guest-name", "Playback observer " + i);
        await browser.click(extra, "join-room-submit");
        await until(
          async () => (await sample(extra)).ready,
          "additional player ready",
        );
        await until(
          async () =>
            (await sample(extra)).state === 1 ||
            browser.evaluate(extra, "document.getElementById('video-enable')?.disabled===false"),
          "additional player starts or needs browser approval",
        );
        if (await browser.evaluate(extra, "!!document.getElementById('video-enable')"))
          await browser.click(extra, "video-enable");
        await until(
          async () => (await sample(extra)).state === 1,
          "first frame before moving focus",
        );
      }
      await connected(host, 5);
      const visibleAt = Date.now();
      await firefox.activate(guest);
      await until(
        async () => {
          const s = await sample(guest);
          return (
            s.state === 1 && !s.error && Math.abs(s.position - s.target) <= 0.5
          );
        },
        "background muted guest catches up on visibility return",
        5000,
      );
      report.visibility_recovery_ms = Date.now() - visibleAt;
      if ((await sample(guest)).muted) await audio(host, "mute", false);
      check("background muted guest recovers on visibility return");
      await playing(tabs);
      const delayed = tabs.at(-1);
      await until(
        async () => (await sample(delayed)).rtt >= 450,
        "measured delayed round trip",
      );
      assert.ok(
        await chrome.evaluate(
          delayed,
          "__playbackDelay.sent>0&&__playbackDelay.received>0",
        ),
      );
      const rows = [],
        interruptions = [];
      const started = Date.now();
      while (rows.length < 120) {
        assert.ok(
          Date.now() - started < 180000,
          "bounded time to collect 60 seconds of settled samples",
        );
        const values = await Promise.all(tabs.map(sample));
        assert.ok(
          values.every((v) => !v.error && v.ready),
          "no provider error or removed player during measurement",
        );
        if (!values.every((v) => v.state === 1)) {
          const began = Date.now();
          await until(
            async () =>
              (await Promise.all(tabs.map(sample))).every(
                (v) =>
                  v.state === 1 &&
                  !v.error &&
                  Math.abs(v.position - v.target) <= 0.5,
              ),
            "local interruption catches up within five seconds",
            5000,
          );
          interruptions.push({
            states: values,
            recovery_ms: Date.now() - began,
          });
          await playing(tabs);
          continue;
        }
        rows.push(values);
        await delay(500);
      }
      const p95 = (a) =>
        a.sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1];
      const drift = p95(
        rows.flatMap((r) => r.map((v) => Math.abs(v.position - v.target))),
      );
      const spread = p95(
        rows.map(
          (r) =>
            Math.max(...r.map((v) => v.position)) -
            Math.min(...r.map((v) => v.position)),
        ),
      );
      const corrections = rows[0].map(
        (_, i) => rows.at(-1)[i].seeks - rows[0][i].seeks,
      );
      report.metrics.push({
        seconds: (Date.now() - started) / 1000,
        settled_samples: rows.length,
        drift_p95: drift,
        spread_p95: spread,
        corrections,
        interruptions,
        delayed_rtt: rows.map((r) => r.at(-1).rtt),
        rows,
      });
      assert.ok(
        corrections.every((n) => n <= 8),
        "no recurring correction loop",
      );
      assert.ok(drift <= 0.5, "production timeline p95 drift " + drift);
      assert.ok(spread <= 0.5, "production pairwise p95 spread " + spread);
      check(
        "five production participants remain within 0.5s with a delayed room transport",
      );
    }
    assert.ok(
      browsers.every((b) =>
        b.errors.every((e) =>
          e.startsWith(
            "%c📡 [notice] TLS :server: In state :wait_finished received CLIENT ALERT: Fatal - Certificate Unknown",
          ),
        ),
      ),
      JSON.stringify(browsers.map((b) => b.errors)),
    );
    report.result = "pass";
  }
} catch (error) {
  report.failure = error.stack;
  process.exitCode = 1;
  console.error(error);
  try {
    report.last = await Promise.all(tabs.map(sample));
  } catch {}
} finally {
  report.diagnostics = browsers.map((b) => ({
    browser: b.kind,
    errors: b.errors,
    diagnostics: b.diagnostics.slice(-10),
  }));
  await writeFile(
    process.env.REPORT_PATH || "/tmp/production-playback-report.json",
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      result: report.result,
      checks: report.checks,
      failure: report.failure,
    }),
  );
  for (const ctx of contexts)
    try {
      await browsers[0].send("Target.disposeBrowserContext", {
        browserContextId: ctx,
      });
    } catch {}
  for (const userContext of firefoxContexts)
    try {
      await browsers
        .find((b) => b.kind === "firefox")
        .send("browser.removeUserContext", { userContext });
    } catch {}
  for (const b of browsers) await b.close();
}
