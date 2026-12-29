// Local acceptance with the same isolated login fixture as host_controls_browser_test.
import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {gunzipSync} from "node:zlib";
import {drawingBrowser} from "./lib/drawing_browser.mjs";
import {selectSourceFile} from "./lib/source_picker.mjs";
import {until} from "./lib/spike_browser.mjs";

const app = process.env.APP_URL || "http://localhost:4127";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(app).hostname));
const browser = await drawingBrowser();
const dir = await mkdtemp("/tmp/chat-timestamps-");
const evaluate = (tab, expr) => browser.evaluate(tab, expr);
const wait = (tab, expr) => until(() => evaluate(tab, expr), expr, 30000);
const open = async (url, page) => browser.open(url, "ReviewProjectWeb.Hologram." + page,
  (await browser.send("Target.createBrowserContext")).browserContextId);
const latest = "Array.from(document.querySelectorAll('[id^=chat-timestamp-]')).at(-1)";
const sample = "ReviewPlaybackNative.read()";
const pausedAt = (tab, position) => wait(tab,
  `${sample}.state === 2 && Math.abs(${sample}.position - ${position}) < .05`);

async function send(tab, body) {
  await browser.setInput(tab, "chat-draft", body);
  await browser.click(tab, "send-message");
  await wait(tab, `document.querySelector('.chat-message:last-child p')?.textContent === ${JSON.stringify(body)}`);
}

try {
  const host = await open(app, "WatchPage");
  const fixture = JSON.parse(await readFile(process.env.PLAYBACK_FIXTURE || "/tmp/review-drawing-fixture.json", "utf8"));
  await browser.send("Page.navigate", {url: app + "/users/log-in/" + fixture.login_token}, host.session);
  await wait(host, "document.querySelector('#confirmation_form button,#login_form button') && globalThis.liveSocket?.isConnected()");
  await evaluate(host, "document.querySelector('#confirmation_form button,#login_form button').id='test-login'");
  await browser.click(host, "test-login");
  await wait(host, "document.querySelector('#account-email') && document.querySelector('#room-panel')?.dataset.ready === 'true'");
  await browser.click(host, "open-create-room");
  await browser.setInput(host, "room-title", "Chat timestamps");
  await browser.setInput(host, "host-name", "Host");
  await browser.click(host, "create-room-submit");
  await wait(host, "document.querySelector('#invitation-dialog')?.open");
  const invitation = await evaluate(host, "document.querySelector('#invitation-link').value");
  await browser.click(host, "close-invitation");
  const guest = await open(invitation, "RoomPage");
  await wait(guest, "document.querySelector('#join-room-dialog')?.open");
  await browser.setInput(guest, "guest-name", "Guest");
  await browser.click(guest, "join-room-submit");
  await wait(guest, "document.querySelector('#chat-panel').dataset.connected === 'true'");
  await send(guest, "Before selection");
  assert.equal(await evaluate(guest, `!!${latest}`), false);

  const replay = dir + "/test.slp";
  await writeFile(replay, gunzipSync(await readFile("test/fixtures/slippi/doubles.slp.gz")));
  await selectSourceFile(host, replay);
  await wait(host, "document.querySelector('#video-seek')?.disabled === false");
  const seek = async position => {
    await browser.setInput(host, "video-seek", String(position));
    await evaluate(host, "document.querySelector('#video-seek').dispatchEvent(new Event('change',{bubbles:true}))");
    await Promise.all([host, guest].map(tab => pausedAt(tab, position)));
  };
  await seek(2.5);
  await send(guest, "Replay moment");
  await wait(host, `${latest}?.disabled === false`);
  assert.equal(await evaluate(host, `${latest}.textContent`), "00:02");
  assert.equal(await evaluate(host, `getComputedStyle(${latest}).textDecorationLine`), "underline");
  assert.equal(await evaluate(host, `getComputedStyle(${latest}).color`), "rgb(23, 89, 176)");
  assert.ok(await evaluate(guest, `${latest}.disabled`));
  for (const tab of [host, guest]) {
    assert.ok(await evaluate(tab, `(() => {
      const stamp = ${latest};
      const time = stamp.getBoundingClientRect();
      const text = stamp.nextElementSibling.getClientRects()[0];
      return stamp.closest(".message-bubble") && time.right < text.left &&
        time.top < text.bottom && time.bottom > text.top;
    })()`), "the timestamp and first line of text share a bubble and a line");
  }
  const hintOpen = "!!document.querySelector('#chat-seek-hint:popover-open')";
  const bubble = `${latest}.closest('.message-bubble')`;
  assert.equal(await evaluate(host, "!!document.getElementById('chat-seek-hint')"), false);
  await browser.activate(guest);
  const hover = async (element, tab = guest) => {
    const {x, y} = await evaluate(tab, `(() => {
      const box = ${element}.getBoundingClientRect();
      return {x: box.left + box.width / 2, y: box.top + box.height / 2};
    })()`);
    await browser.send("Input.dispatchMouseEvent", {type: "mouseMoved", x, y}, tab.session);
  };
  await hover("document.getElementById('chat-heading')");
  await hover(latest);
  assert.equal(await evaluate(guest, hintOpen), false);
  await hover("document.getElementById('chat-heading')");
  assert.equal(await evaluate(guest,
    `new Promise(resolve => setTimeout(() => resolve(${hintOpen}), 400))`), false,
    "moving past a timestamp cancels its pending hint");
  await hover(latest);
  await wait(guest, hintOpen);
  assert.equal(await evaluate(guest, "document.getElementById('chat-seek-hint').textContent"),
    "Only users permitted to control playback may seek with timestamps");
  await hover(`${bubble}.querySelector('p')`);
  assert.ok(await evaluate(guest, hintOpen));
  await hover("document.getElementById('chat-heading')");
  await wait(guest, `!(${hintOpen})`);
  assert.ok(await evaluate(guest, `(() => { ${bubble}.focus(); return ${hintOpen}; })()`),
    "keyboard focus shows the hint immediately");
  await browser.send("Input.dispatchKeyEvent", {type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27}, guest.session);
  await wait(guest, `!(${hintOpen})`);
  await evaluate(guest, `${bubble}.blur()`);
  await seek(5);
  await browser.click(host, "toggle-host-controls");
  await browser.click(host, "permission-room-playback");
  await wait(guest, `!${latest}.disabled`);
  assert.equal(await evaluate(guest, "!!document.getElementById('chat-seek-hint')"), false);
  await browser.activate(guest);
  await evaluate(guest, `${latest}.focus()`);
  assert.ok(await evaluate(guest, `document.activeElement === ${latest}`));
  for (const type of ["keyDown", "keyUp"])
    await browser.send("Input.dispatchKeyEvent", {type, key: "Enter", code: "Enter",
      windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : ""}, guest.session);
  await Promise.all([host, guest].map(tab => pausedAt(tab, 2.5)));
  await browser.click(host, "permission-room-playback");
  await wait(guest, `${latest}.disabled`);
  await browser.activate(guest);
  await hover(latest);
  await wait(guest, hintOpen);
  console.log("PASS timestamp permission hint on hover and focus, Escape and permission changes");
  await browser.click(host, "close-host-controls");
  console.log("PASS replay fractional seek, keyboard activation and live playback grants");

  const replayLink = await evaluate(host, `${latest}.id`);
  await seek(5.7);
  await browser.click(host, "drawing-pencil");
  await wait(host, "document.querySelector('#drawing-canvas')?.dataset.input === 'true'");
  const {x, y} = await evaluate(host, `(() => {
    const canvas = document.querySelector('#drawing-canvas');
    canvas.scrollIntoView({block: 'center', behavior: 'instant'});
    const box = canvas.getBoundingClientRect();
    return {x: box.left + box.width / 2, y: box.top + box.height / 2};
  })()`);
  for (const [type, dx] of [["mousePressed", 0], ["mouseMoved", 40], ["mouseReleased", 60]])
    await browser.send("Input.dispatchMouseEvent", {type, x: x+dx, y, button: "left",
      buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1}, host.session);
  await browser.click(host, replayLink);
  await Promise.all([host, guest].map(tab => pausedAt(tab, 2.5)));
  const drawing = "document.querySelector('[id^=drawing-reference-]')";
  await wait(host, `${drawing}?.disabled === false`);
  assert.equal(await evaluate(host, `${drawing}.textContent`), "Drawing at 00:05");
  assert.ok(await evaluate(guest, `${drawing}.disabled`));
  await browser.click(host, await evaluate(host, `${drawing}.id`));
  await pausedAt(guest, 5.7);
  await browser.click(host, "video-play-pause");
  await wait(host, `${sample}.state === 1 && ${sample}.position > 6`);
  await browser.click(host, replayLink);
  for (const tab of [host, guest])
    await wait(tab, `${sample}.state === 1 && ${sample}.position >= 2.5 && ${sample}.position < 5`);
  console.log("PASS save before seek, whole-second Drawing Bot link, precise reopen and playing seek");

  await selectSourceFile(host, process.env.DRAWING_VIDEO_FILE || process.cwd() + "/sample-30s-720p.mp4");
  for (const tab of [host, guest])
    await wait(tab, `${sample}.ready && ${sample}.video_id.startsWith('local_file:')`);
  assert.ok(await evaluate(host, `${latest}.disabled`));
  assert.ok(await evaluate(host, `${drawing}.disabled && ${drawing}.textContent.includes('Source unavailable')`));
  const mediaHintOpen = "!!document.querySelector('#chat-media-hint:popover-open')";
  for (const tab of [host, guest]) {
    await browser.activate(tab);
    await hover("document.getElementById('chat-heading')", tab);
    await hover(latest, tab);
    assert.equal(await evaluate(tab, mediaHintOpen), false);
    await wait(tab, mediaHintOpen);
    assert.equal(await evaluate(tab, hintOpen), false);
    assert.equal(await evaluate(tab, "document.getElementById('chat-media-hint').textContent"),
      "The media for this timestamp is no longer available in this room.");
    await hover("document.getElementById('chat-heading')", tab);
    await wait(tab, `!(${mediaHintOpen})`);
    assert.ok(await evaluate(tab, `(() => { ${drawing}.parentElement.focus(); return ${mediaHintOpen}; })()`));
    await evaluate(tab, `${drawing}.parentElement.blur()`);
    await wait(tab, `!(${mediaHintOpen})`);
  }
  console.log("PASS unavailable replay hint for host and guest on chat and Drawing Bot timestamps");
  await send(host, "File start");
  await wait(host, `${latest}?.textContent === '00:00' && !${latest}.disabled`);
  await evaluate(host, "(() => { const video = document.querySelector('#video-player-host video'); video.focus(); video.currentTime = 7; })()");
  await pausedAt(guest, 7);
  await browser.click(host, await evaluate(host, `${latest}.id`));
  await Promise.all([host, guest].map(tab => pausedAt(tab, 0)));
  console.log("PASS shared file seek and deactivation of replay timestamps");

  if (process.env.YOUTUBE_VIDEO_ID) {
    await browser.click(host, "select-source");
    await browser.setInput(host, "switch-video-source", process.env.YOUTUBE_VIDEO_ID);
    await browser.click(host, "switch-video-submit");
    await wait(host, `${sample}.ready && ${sample}.video_id === ${JSON.stringify(process.env.YOUTUBE_VIDEO_ID)}`);
    assert.ok(await evaluate(host, `${latest}.disabled`));
    await send(host, "YouTube start");
    await wait(host, `!${latest}.disabled`);
    await browser.click(host, await evaluate(host, `${latest}.id`));
    await wait(host, `!${latest}.disabled && ${sample}.position < 0.5`);
    console.log("PASS YouTube timestamp activation");
  }
  assert.deepEqual(await browser.drawingErrors(), []);
} catch (error) {
  console.error((await browser.drawingErrors()).slice(0, 3));
  throw error;
} finally {
  await browser.close();
  await rm(dir, {recursive: true});
}
