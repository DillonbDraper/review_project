// Exercise the in-room recorder and native display picker on a private display.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {
  connect,
  createRoom,
  guest,
  enableMicrophones,
  playRoomSource,
  clickRoom,
  fillRoom,
  evaluate,
  selectLocal,
  until,
  delay,
  output,
} from "./workspace.mjs";
import {measureAudio, verifyDownload, command} from "./media.mjs";

const browser = await connect();
const report = {browser: browser.version, result: "fail"};
const dir = join(output, "downloads");

const clip = process.env.YOUTUBE_VIDEO_ID || "YE7VzlLtp-4";
let host;
const read = (code) => evaluate(host, code);
const click = (id) => clickRoom(host, id);
const wait = (id) =>
  until(() => read("document.getElementById('" + id + "')?.getClientRects().length > 0"), id, 15000);
const capture = "ReviewRecording.run.capture";
const share = capture + ".share";
const elapsed = () => read(capture + ".elapsed()");
async function youtube() {
  await click("select-source");
  await until(() => read("document.getElementById('switch-video-dialog')?.open"), "source chooser");
  await fillRoom(host, "switch-video-source", clip);
  await click("switch-video-submit");
  await until(
    () =>
      read(
        "[5,1].includes(ReviewPlaybackNative.read()?.state) && ReviewPlaybackNative.read().video_id === " +
          JSON.stringify(clip),
      ),
    "YouTube loaded",
    45000,
  );
  if (await read("!!document.getElementById('video-enable')")) await click("video-enable");
  await playRoomSource(host);
  await read("document.getElementById('video-player-host').scrollIntoView({block:'center'})");
  assert(
    await read(`(() => {
    const player = document.getElementById("video-player-host").getBoundingClientRect();
    const button = document.getElementById("recording-toggle").getBoundingClientRect();
    const source = document.getElementById("select-source").getBoundingClientRect();
    return button.height > 0 && button.top >= 0 && button.bottom <= player.top - 12 &&
      button.left > source.right && Math.abs(button.top - source.top) < 1 && button.right <= player.right;
  })()`),
    "Host recording button stays inline after the source button and clear of the Firefox capture markers",
  );
  console.log("Playing YouTube");
}
async function request() {
  await wait("recording-resume");
  if (browser.kind === "chrome") await read('document.title="Recording verification"');
  await click("recording-resume");
  console.log("Waiting for native capture picker");
  await until(() => read(share + ".ready"), "Verified player area", 30000);
  console.log("Verified player area");
}
try {
  const fixture = await createRoom(browser);
  host = fixture.host;
  const g = await guest(browser, fixture.invitation, 1);
  await enableMicrophones(host, [g]);
  await youtube();
  await click("recording-toggle");
  await click("recording-begin");
  await wait("recording-finish");
  await wait("recording-resume");
  assert.equal(await read("document.getElementById('recording-resume').textContent"), "Share YouTube Video");
  assert.equal(await evaluate(g, "document.getElementById('recording-share').hidden"), true);
  assert.equal(await evaluate(g, "document.getElementById('recording-controls').offsetHeight"), 0);
  await request();
  report.tab_audio = await read("!!" + share + ".audio");
  assert.equal(report.tab_audio, browser.kind === "chrome");
  report.video_ms = await elapsed();
  await delay(3000);
  assert(await read(share + ".ready"));
  if (browser.kind === "firefox") {
    // The shorter native-controls layout can fit in the viewport. Make room
    // to scroll the actual player partly offscreen, then restore normal layout.
    await read("document.body.style.paddingBottom='100vh'");
    await read(
      "document.getElementById('video-player-host').scrollIntoView({block:'start',behavior:'instant'})",
    );
    await until(() => read("!" + share + ".ready"), "unverified view rejected", 5000);
    await read("document.body.style.paddingBottom=''");
    await read(
      "document.getElementById('video-player-host').scrollIntoView({block:'center',behavior:'instant'})",
    );
    await until(() => read(share + ".ready"), "visible player recovered", 5000);
    report.scroll_recovery = true;
    // Check fresh random corner patterns at the actual display scale.
    report.scale = await read("devicePixelRatio");
    report.recalibrations = 0;
    for (let i = 0; i < 8; i++) {
      await read(share + ".removeMarkers()");
      await until(() => read(share + ".markers?.crop && " + share + ".ready"), "fresh marker check", 4000);
      report.recalibrations++;
    }
    console.log("Verified fresh markers at " + report.scale + "x");
  }
  await read("window.originalShare=" + share + ".track.id");
  await selectLocal(host, join(output, "fixture.mp4"));
  assert(await read(share + ".track.id === originalShare && !" + share + ".active"));
  await delay(1500);
  await youtube();
  await until(() => read(share + ".ready"), "Player reacquired");
  assert(await read(share + ".track.id === originalShare"));
  await delay(1800);
  await read("(()=>{const t=" + share + ".track;t.stop();t.dispatchEvent(new Event('ended'));})()");
  await wait("recording-resume");
  assert.equal(await read("document.getElementById('recording-resume').textContent"), "Resume Video Capture");
  report.stopped_ms = await elapsed();
  await delay(2000);
  assert(await read("!" + share + ".ready && !" + share + ".stream"));
  await request();
  await delay(2000);
  await read("(window.testTracks=" + share + ".stream.getTracks(),true)");
  await click("recording-finish");
  await click("recording-confirm");
  await wait("recording-saved");
  assert(await read("testTracks.every(t=>t.readyState==='ended')"));
  const meta = await read("ReviewRecording.saved.meta");
  report.bytes = meta.export.bytes;
  report.duration_ms = meta.duration_ms;
  const file = await verifyDownload(dir, meta);
  for (const key of ["video_ms", "stopped_ms"]) {
    const time = report[key] + 600;
    const audio = (report[key + "_audio"] = await measureAudio(file, time));
    assert(audio[440] > 0.005 && audio[660] > 0.005, "host and guest voice");
    const {stdout} = await command("ffmpeg", [
      "-v",
      "error",
      "-ss",
      String(time / 1000),
      "-i",
      file,
      "-vf",
      "crop=1200:220:40:80,scale=160:30",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "pipe:1",
    ]);
    // Sample away from the placeholder text. Compression and color range
    // conversion can change the exact background color across browsers.
    assert.equal(stdout.length, 160 * 30 * 3);
    const distinct = new Set(stdout).size;
    report[key + "_levels"] = distinct;
    assert(key === "video_ms" ? distinct > 40 : distinct < 24);
  }
  await click("recording-saved");
  report.result = "pass";
} catch (error) {
  console.error(error);
  if (host)
    console.error(
      await read(
        "({player:ReviewPlaybackNative.read(),status:ReviewRecording.run?.capture?.share.status,area:document.getElementById('video-player-host')?.getBoundingClientRect().toJSON(),height:innerHeight,errors:__recordingFixture.errors.slice(-4)})",
      ).catch(String),
    );
  report.error = error.stack;
}
await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
process.exit(report.result === "pass" ? 0 : 1);
