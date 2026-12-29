// Only for a disposable Xvfb server created by the Linux recording check.
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {until} from "../lib/spike_browser.mjs";

export async function selectFirefoxWindow(env, guests) {
  assert.equal(env.DISPLAY, ":103");
  const native = (...args) =>
    promisify(execFile)(
      env.RECORDING_PYTHON || "python3",
      ["scripts/recording/x11-input.py", env.DISPLAY, ...args],
      {env},
    );
  async function popup(predicate) {
    let result;
    await until(
      async () => {
        const {stdout} = await native("windows");
        const rows = stdout
          .split("\n")
          .map((line) => line.match(/^\d+ \((-?\d+), (-?\d+), (\d+), (\d+)\) Firefox$/))
          .filter(Boolean)
          .map((m) => ({x: +m[1], y: +m[2], width: +m[3], height: +m[4]}));
        result = rows.find(predicate);
        return !!result;
      },
      "private picker panel",
      15000,
    );
    return result;
  }
  await native("raise-firefox");
  await delay(300);
  const initial = await popup((r) => r.width === 430 && r.height >= 160 && r.height < 300);
  await native("click", String(initial.x + 200), String(initial.y + 67));
  // Border rounding at fractional display scales changes the menu by a couple of pixels.
  const menu = await popup((r) => Math.abs(r.width - (initial.width - 36)) <= 2);
  assert(Math.abs(menu.height - (70 + 26 * (guests + 2))) <= 1, "Unexpected capture choices");
  await native("click", String(menu.x + 113), String(menu.y + 51));
  // Firefox expands the preview after the first frame. The Allow button
  // moves with the bottom edge, so measure it again after the focus delay.
  const isPreview = (r) => r.width === initial.width && r.height >= 400;
  await popup(isPreview);
  await delay(1500);
  await native("raise-firefox");
  const preview = await popup(isPreview);
  await native("click", String(preview.x + 381), String(preview.y + preview.height - 31));
}
