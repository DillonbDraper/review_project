// Drive the integrated recording controls. The fixture supplies only the room,
// media and synthetic devices. All recording and download actions are in-app.
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {
  connect,
  createRoom,
  guest,
  enableMicrophones,
  page,
  drawMarker,
  playRoomSource,
  clickRoom,
  evaluate,
  selectLocal,
  selectReplay,
  until,
  delay,
  output,
} from "./workspace.mjs";
import {measureAudio, verifyDownload, command} from "./media.mjs";

const browser = await connect();
const report = {browser: browser.version, result: "fail"};
const dir = join(output, "downloads");

let host;
const read = (code) => evaluate(host, code);
const click = (id) => clickRoom(host, id);
const visible = (id) => "document.getElementById('" + id + "')?.getClientRects().length > 0";
const wait = (id) => until(() => read(visible(id)), id, 15000);
async function storedCounts() {
  return read(`(async () => {
    const readRequest = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await readRequest(indexedDB.open("review-recordings-" + ReviewRecording.room.account));
    const counts = await Promise.all(["recordings","chunks"].map(store =>
      readRequest(db.transaction(store).objectStore(store).count())));
    db.close();
    return counts;
  })()`);
}
async function begin() {
  await click("recording-toggle");
  await click("recording-begin");
  await wait("recording-finish");
  console.log("Recording started");
}

try {
  const fixture = await createRoom(browser);
  host = fixture.host;
  const guests = [];
  for (let i = 1; i <= 4; i++) guests.push(await guest(browser, fixture.invitation, i));
  await enableMicrophones(host, guests);
  await playRoomSource(host);
  await click("recording-toggle");
  await click("recording-cancel");
  assert(!(await read(visible("recording-finish"))));
  await begin();
  for (const g of guests) {
    assert(!(await evaluate(g, visible("recording-toggle"))));
    assert(await evaluate(g, visible("recording-indicator")));
  }
  await delay(4000);
  assert.notEqual(await read("document.querySelector('.recording-time').textContent"), "00:00:00");
  const sample = async () => ({at: await read("ReviewRecording.run.capture.elapsed()")});
  report.drawings = [await drawMarker(browser, host, sample, "local")];
  await click("recording-finish");
  await click("recording-cancel");
  await click("leave-room");
  await wait("recording-confirm");
  await click("recording-cancel");
  assert(await read(visible("recording-finish")));
  await selectReplay(host, "FodPlatforms");
  await delay(1500);
  report.drawings.push(await drawMarker(browser, host, sample, "slippi"));
  await selectLocal(host, join(output, "fixture.mp4"));
  await delay(2500);
  await click("recording-toggle");
  await click("recording-confirm");
  await wait("recording-saved");
  const meta = await read("ReviewRecording.saved.meta");
  assert.deepEqual(await storedCounts(), [1, 0]);
  report.bytes = meta.export.bytes;
  report.duration = meta.duration_ms;
  const file = await verifyDownload(dir, meta);
  report.audio = await measureAudio(file, 2000);
  assert(Object.values(report.audio).every((value) => value > 0.005));
  for (const row of report.drawings) {
    const red = async (time) => {
      const {stdout} = await command("ffmpeg", [
        "-v",
        "error",
        "-ss",
        String(time / 1000),
        "-i",
        file,
        "-vf",
        "crop=152:18:500:278",
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ]);
      let count = 0;
      for (let i = 0; i < stdout.length; i += 3) {
        if (stdout[i] > 140 && stdout[i] > stdout[i + 1] + 65 && stdout[i] > stdout[i + 2] + 65) count++;
      }
      return count;
    };
    row.red_pixels_added = (await red(row.after_ms)) - (await red(row.before_ms));
    assert(row.red_pixels_added > 250, "missing " + row.kind + " stroke");
  }
  console.log("Verified video, voices and drawings");
  await click("recording-saved");
  await until(() => read("!document.getElementById('recording-dialog').open"), "cleanup");
  assert.deepEqual(await storedCounts(), [0, 0]);
  await begin();
  await delay(3500);
  // Abandon this document without pressing Stop. The fresh page has only
  // the committed browser journal and cannot use the old recorder object.
  if (browser.kind === "chrome") await browser.send("Target.closeTarget", {targetId: host.context});
  else await browser.send("browsingContext.close", {context: host.context, promptUnload: false});
  host = await page(browser);
  await wait("recording-pending");
  await click("recording-pending");
  await click("recording-retry");
  await wait("recording-saved");
  const recovered = await read("ReviewRecording.saved.meta");
  await verifyDownload(dir, recovered);
  report.recovered_ms = recovered.duration_ms;
  await click("recording-saved");
  await until(() => read("!document.getElementById('recording-dialog').open"), "partial cleanup");
  console.log("Recovered after tab close");
  host = (await createRoom(browser, {empty: true})).host;
  assert(await read(visible("video-empty")));
  await begin();
  await delay(3000);
  await click("leave-room");
  await click("recording-confirm");
  await wait("recording-saved");
  await click("recording-later");
  await until(
    () => read("location.pathname === '/watch' && document.getElementById('room-panel')?.dataset.ready==='true'"),
    "room exit",
  );
  await wait("recording-pending");
  await click("recording-pending");
  await click("recording-retry");
  await wait("recording-saved");
  await verifyDownload(dir, await read("ReviewRecording.saved.meta"));
  report.empty_player = true;
  await click("recording-later");
  await click("recording-pending");
  await click("recording-discard");
  await click("recording-cancel");
  await click("recording-discard");
  await click("recording-delete");
  await until(() => read("document.getElementById('recording-pending').hidden"), "discarded copy");
  await until(() => read("!document.getElementById('recording-dialog').open"), "cleanup");
  report.result = "pass";
} catch (error) {
  console.error(error);
  if (host)
    console.error(
      await read(
        "({dialog:document.getElementById('recording-dialog')?.textContent, button:document.getElementById('recording-toggle')?.outerHTML, modal:document.getElementById('recording-dialog')?.open, running:!!ReviewRecording.run, errors: __recordingFixture.errors?.slice(-4)})",
      ).catch(String),
    );
  report.error = error.stack;
}
await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
process.exit(report.result === "pass" ? 0 : 1);
