// Local-only acceptance: real Hologram, native canvas and room channel.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { until } from "./lib/spike_browser.mjs";
import { drawingBrowser } from "./lib/drawing_browser.mjs";
const app = process.env.APP_URL || "http://localhost:4127";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(app).hostname));
const browser = await drawingBrowser();

const evaluate = (tab, expression) => browser.evaluate(tab, expression);
const wait = (tab, expression) =>
  until(() => evaluate(tab, expression), expression, 15000);
const toast = (permission, variant) =>
  `#permission-toasts .workspace-toast[id^="toast-${permission}-"][data-variant="${variant}"]`;
const expectToast = (tab, permission, variant) =>
  wait(tab, `!!document.querySelector('${toast(permission, variant)}')`);
const emptyStack = "!document.querySelector('#permission-toasts .workspace-toast')";
async function loadReplay(tab) {
  await browser.click(tab, "select-source");
  await wait(tab, "document.querySelector('#switch-video-dialog')?.open");
  await evaluate(
    tab,
    "(()=>{document.getElementById('drawing-test-file')?.remove();const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'){this.id='drawing-test-file';document.body.append(this);HTMLInputElement.prototype.click=original;}else original.call(this);};})()",
  );
  await browser.click(tab, "choose-source");
  // A source change first commits the active drawing. Wait for its continuation
  // to create the new chooser instead of filling a previous replay's input.
  await until(
    () => evaluate(tab, "!!document.getElementById('drawing-test-file')"),
    "new file chooser",
  );
  await writeFile(
    "/tmp/host-controls-replay.slp",
    gunzipSync(await readFile("test/fixtures/slippi/doubles.slp.gz")),
  );
  const { root } = await browser.send("DOM.getDocument", {}, tab.session);
  const { nodeId } = await browser.send(
    "DOM.querySelector",
    { nodeId: root.nodeId, selector: "#drawing-test-file" },
    tab.session,
  );
  await browser.send(
    "DOM.setFileInputFiles",
    { nodeId, files: ["/tmp/host-controls-replay.slp"] },
    tab.session,
  );

  await wait(
    tab,
    "document.querySelector('#source-filename').value.endsWith('.slp')",
  );
  await browser.click(tab, "switch-video-submit");
}
async function pointer(tab, y, type) {
  const point = await evaluate(
    tab,
    "(()=>{const c=document.querySelector('#drawing-canvas');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height*" +
      y +
      "}})()",
  );
  await browser.send(
    "Input.dispatchMouseEvent",
    {
      ...point,
      type,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
    },
    tab.session,
  );
}
try {
  const host = await browser.open(
    app,
    "ReviewProjectWeb.Hologram.WatchPage",
    (await browser.send("Target.createBrowserContext")).browserContextId,
  );
  const fixture = JSON.parse(
    await readFile(
      process.env.PLAYBACK_FIXTURE || "/tmp/review-drawing-fixture.json",
      "utf8",
    ),
  );
  await browser.send(
    "Page.navigate",
    { url: app + "/users/log-in/" + fixture.login_token },
    host.session,
  );
  await until(
    () =>
      evaluate(
        host,
        "document.querySelector('#confirmation_form button,#login_form button')&&globalThis.liveSocket?.isConnected()",
      ),
    "login form",
  );
  await evaluate(
    host,
    "document.querySelector('#confirmation_form button,#login_form button').id='drawing-login'",
  );
  await browser.click(host, "drawing-login");
  await until(
    () =>
      evaluate(
        host,
        "document.getElementById('account-email')&&document.getElementById('room-panel')?.dataset.ready==='true'",
      ),
    "signed-in workspace",
  );
  await browser.click(host, "open-create-room");
  await browser.setInput(host, "room-title", "Host controls");
  await browser.setInput(host, "host-name", "Drawing host");
  await browser.click(host, "create-room-submit");
  await until(
    () => evaluate(host, "document.getElementById('invitation-dialog')?.open"),
    "invitation",
  );
  const invitation = await evaluate(
    host,
    "document.getElementById('invitation-link').value",
  );
  await browser.click(host, "close-invitation");
  const guests = [];
  for (let i = 0; i < 4; i++) {
    const guest = await browser.open(
      invitation,
      "ReviewProjectWeb.Hologram.RoomPage",
      (await browser.send("Target.createBrowserContext")).browserContextId,
    );
    await until(
      () =>
        evaluate(guest, "document.getElementById('join-room-dialog')?.open"),
      "guest form",
    );
    await browser.setInput(guest, "guest-name", `Drawing guest ${i + 1}`);
    await browser.click(guest, "join-room-submit");
    guests.push(guest);
  }

  const [guest, observer] = guests;
  await wait(host, "!!document.querySelector('#toggle-host-controls')");
  assert.equal(
    await evaluate(guest, "!!document.querySelector('#toggle-host-controls')"),
    false,
  );
  await browser.click(host, "toggle-host-controls");
  await wait(
    host,
    "!document.querySelector('#host-controls').hidden && document.querySelectorAll('#host-controls fieldset').length===4",
  );
  const change = async (id) => {
    await wait(host, "document.getElementById('" + id + "')?.disabled===false");
    const checked =
      "document.getElementById('" + id + "').getAttribute('aria-checked')";
    const before = await evaluate(host, checked);
    await browser.click(host, id);
    await wait(host, checked + "!=='" + before + "'");
  };
  for (const tab of [host, ...guests]) assert.ok(await evaluate(tab, emptyStack));
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  }, observer.session);
  await change("permission-room-drawing");
  await Promise.all(guests.map(tab => expectToast(tab, "drawing", "granted")));
  assert.ok(await evaluate(host, emptyStack));
  assert.equal(await evaluate(observer,
    "getComputedStyle(document.querySelector('.workspace-toast')).transform"), "none");
  await browser.activate(guest);
  await wait(guest, "document.querySelector('.workspace-toast')?.getBoundingClientRect().top === 16");
  const drawingToast = await evaluate(guest, `(() => {
    const el = document.querySelector('.workspace-toast');
    const rect = el.getBoundingClientRect();
    return {centered: Math.abs(rect.x + rect.width / 2 - document.documentElement.clientWidth / 2) < 1,
      duration: getComputedStyle(el).animationDuration, dismiss: el.querySelector('button').id,
      focused: el.contains(document.activeElement)};
  })()`);
  assert.ok(drawingToast.centered, JSON.stringify(drawingToast));
  assert.equal(drawingToast.focused, false);
  assert.equal(drawingToast.duration, "4s");
  const paused = "getComputedStyle(document.querySelector('.workspace-toast')).animationPlayState === 'paused'";
  await browser.send("Input.dispatchMouseEvent", {type: "mouseMoved", x: 720, y: 36}, guest.session);
  await wait(guest, paused);
  await browser.send("Input.dispatchMouseEvent", {type: "mouseMoved", x: 20, y: 20}, guest.session);
  await wait(guest, `!(${paused})`);
  await evaluate(guest, "document.querySelector('.toast-dismiss').focus()");
  await wait(guest, paused);
  await browser.click(guest, drawingToast.dismiss);
  await wait(guest, emptyStack);
  await browser.send("Input.dispatchMouseEvent", {type: "mouseMoved", x: 20, y: 20}, guest.session);
  // Sample the final frame before the document listener asks Hologram to remove the toast.
  await evaluate(guest, `(() => {
    window.toastEndFrames = [];
    document.getElementById("permission-toasts").addEventListener("animationend", ({target}) => {
      if (target.matches(".workspace-toast")) {
        window.toastEndFrames.push({variant: target.dataset.variant, opacity: getComputedStyle(target).opacity});
      }
    });
  })()`);
  const seat = await evaluate(
    host,
    "document.querySelector('#host-controls fieldset').id.slice(12)",
  );
  assert.equal(await evaluate(guest, "!!document.querySelector('#open-invitation, #lock-room')"), false);
  await change("permission-" + seat + "-playback");
  await expectToast(guest, "playback", "granted");
  await wait(guest, "!document.querySelector('#select-source')");
  await change("permission-" + seat + "-source");
  await expectToast(guest, "source", "granted");
  const sourceClock = "document.querySelector('.workspace-toast[id^=toast-source-]').getAnimations()[0]";
  await evaluate(guest, `(window.originalClock = ${sourceClock}, true)`);
  assert.deepEqual(await evaluate(guest,
    "[...document.querySelectorAll('.workspace-toast')].sort((a,b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(el => el.id.split('-')[1])"),
    ["source", "playback"]);
  await wait(guest, "!!document.querySelector('#select-source')");
  await browser.click(guest, "select-source");
  await wait(guest, "document.querySelector('#switch-video-dialog').open");
  await change("permission-" + seat + "-source");
  await expectToast(guest, "source", "revoked");
  assert.ok(await evaluate(guest,
    `${sourceClock} !== window.originalClock && ${sourceClock}.effect.getTiming().duration === 4000`));
  assert.equal(await evaluate(guest, "document.querySelectorAll('.workspace-toast[id^=toast-source-]').length"), 1);
  assert.ok(await evaluate(observer, "!document.querySelector('.workspace-toast:not([id^=toast-drawing-])')"));
  await wait(guest, "!document.querySelector('#select-source')");
  await browser.activate(guest);
  await wait(guest, "document.querySelector('.workspace-toast[id^=toast-source-]').getBoundingClientRect().top === 16");
  await browser.click(guest, "conference-microphone");
  await wait(
    guest,
    "document.querySelector('#conference-microphone').getAttribute('aria-pressed')==='true'",
  );
  await change("permission-" + seat + "-microphone");
  await expectToast(guest, "microphone", "revoked");
  await wait(
    guest,
    "document.querySelector('#conference-microphone').disabled",
  );
  await change("permission-" + seat + "-microphone");
  await expectToast(guest, "microphone", "granted");
  await wait(
    guest,
    "!document.querySelector('#conference-microphone').disabled && document.querySelector('#conference-microphone').getAttribute('aria-pressed')==='false'",
  );
  await browser.activate(guest);
  await wait(guest, emptyStack);
  const endFrames = await evaluate(guest, "window.toastEndFrames");
  assert.deepEqual(new Set(endFrames.map(frame => frame.variant)), new Set(["granted", "revoked"]));
  assert.ok(endFrames.every(frame => frame.opacity === "0"), JSON.stringify(endFrames));
  await browser.activate(observer);
  await wait(observer, emptyStack);
  console.log("PASS guest-only permission toasts, stacking, dismissal, reduced motion and microphone restoration");
  await loadReplay(host);
  for (const t of [host, ...guests])
    await wait(t, "!document.querySelector('#drawing-pencil').disabled");
  await wait(guest, "!document.querySelector('#video-play-pause').disabled");
  assert.equal(
    await evaluate(
      observer,
      "document.querySelector('#video-play-pause').disabled",
    ),
    true,
  );
  await browser.click(guest, "video-play-pause");
  await wait(
    observer,
    "document.querySelector('#video-panel').dataset.playing==='true'",
  );
  await wait(
    guest,
    "!document.querySelector('#video-play-pause').disabled && document.querySelector('#video-panel').dataset.playing==='true'",
  );
  await browser.click(guest, "video-play-pause");
  await wait(
    host,
    "document.querySelector('#video-panel').dataset.playing!=='true' && ReviewPlaybackNative.read().state===2",
  );
  console.log(
    "PASS five-person room and guest playback without source selection",
  );
  for (const t of [host, guest]) {
    await browser.click(t, "drawing-pencil");
    await wait(
      t,
      "document.querySelector('#drawing-canvas')?.dataset.input==='true'",
    );
  }
  await pointer(host, 0.3, "mousePressed");
  await pointer(guest, 0.7, "mousePressed");
  await pointer(host, 0.4, "mouseMoved");
  await pointer(guest, 0.8, "mouseMoved");
  await pointer(host, 0.4, "mouseReleased");
  await browser.click(host, "drawing-save");
  await wait(
    host,
    "document.querySelectorAll('[id^=drawing-reference-]').length===1",
  );
  await wait(
    guest,
    "document.querySelector('#drawing-canvas')?.dataset.input==='true'",
  );
  await pointer(guest, 0.8, "mouseReleased");
  await browser.click(guest, "drawing-save");
  await wait(guest, "document.querySelector('#drawing-save').disabled");
  await wait(
    observer,
    "document.querySelectorAll('[id^=drawing-reference-]').length===1",
  );
  await wait(
    observer,
    "(()=>{const c=document.querySelector('#drawing-canvas'),ctx=c.getContext('2d');return [.35,.75].every(y=>ctx.getImageData(c.width/2,c.height*y,1,1).data[3]>0)})()",
  );
  console.log(
    "PASS overlapping drawing, save during peer stroke and one shared entry",
  );
  await change("permission-room-drawing");
  await expectToast(guest, "drawing", "revoked");
  await wait(guest, "document.querySelector('#drawing-pencil').disabled");
  await browser.click(host, "kick-" + seat);
  await wait(host, "document.querySelector('#kick-confirmation').open");
  await browser.click(host, "cancel-kick");
  await browser.click(host, "kick-" + seat);
  await browser.click(host, "confirm-kick");
  await wait(
    guest,
    "document.querySelector('#room-status').textContent.includes('removed')",
  );
  await wait(observer, "!!document.querySelector('#leave-room')");
  await browser.click(host, "close-host-controls");
  await wait(
    host,
    "!document.querySelector('.chat-panel').inert && document.activeElement.id==='toggle-host-controls'",
  );
  await browser.click(host, "open-invitation");
  await browser.click(host, "replace-invitation");
  await wait(host, "!!document.querySelector('#invitation-link')?.value");
  assert.notEqual(
    await evaluate(host, "document.querySelector('#invitation-link').value"),
    invitation,
  );
  await browser.click(host, "close-invitation");
  await browser.click(host, "lock-room");
  await browser.click(host, "cancel-lock-room");
  await browser.click(host, "lock-room");
  await browser.click(host, "confirm-lock-room");
  await wait(host, "document.querySelector('#lock-room').disabled && !document.querySelector('#lock-room-dialog').open");
  await browser.click(host, "open-invitation");
  await wait(host, "!!document.querySelector('#replace-invitation') && !document.querySelector('#invitation-link')");
  await browser.click(host, "replace-invitation");
  await wait(host, "!!document.querySelector('#invitation-link')?.value && !document.querySelector('#lock-room').disabled");
  console.log("PASS kick, lock and fresh invitation");
  assert.deepEqual(await browser.drawingErrors(), []);
} catch (error) {
  console.error((await browser.drawingErrors()).slice(0, 2));
  for (const t of browser.tabs)
    console.error(
      await evaluate(
        t,
        "({toasts:[...document.querySelectorAll('.workspace-toast')].map(x=>x.id),panel:document.querySelector('#host-controls')?.hidden,playing:document.querySelector('#video-panel')?.dataset.playing,state:globalThis.ReviewPlaybackNative?.read()?.state,errors:[...document.querySelectorAll('.field-error')].map(x=>x.textContent).filter(Boolean)})",
      ).catch(() => null),
    );
  throw error;
} finally {
  await browser.close();
}
