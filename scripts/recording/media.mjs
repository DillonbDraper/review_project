import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {readdir, stat} from "node:fs/promises";
import {join} from "node:path";
import {until} from "../lib/spike_browser.mjs";
export const command = (bin, args) => promisify(execFile)(bin, args, {encoding: "buffer", timeout: 60000});
async function probe(file) {
  const {stdout} = await command("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file]);
  return JSON.parse(stdout);
}
// WebRTC can stretch playout. Use Goertzel to find the strongest tone within 1%.
export function tonePeak(samples, frequency) {
  let peak = {amplitude: 0, frequency: null};
  for (let f = frequency * 0.99; f <= frequency * 1.01; f += 0.25) {
    const coefficient = 2 * Math.cos((2 * Math.PI * f) / 48000);
    let previous = 0,
      before = 0;
    for (const sample of samples) {
      const next = sample + coefficient * previous - before;
      before = previous;
      previous = next;
    }
    const power = Math.max(0, previous * previous + before * before - coefficient * previous * before);
    const amplitude = (2 * Math.sqrt(power)) / samples.length;
    if (amplitude > peak.amplitude) peak = {amplitude, frequency: f};
  }
  return peak;
}
export async function measureAudio(file, at) {
  const {stdout} = await command("ffmpeg", [
    "-v",
    "error",
    "-ss",
    String(at / 1000),
    "-i",
    file,
    "-t",
    "0.7",
    "-vn",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "f32le",
    "pipe:1",
  ]);
  const pcm = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length / 4);
  assert(pcm.length >= 32000);
  return Object.fromEntries([220, 440, 660, 770, 880, 990].map((hz) => [hz, tonePeak(pcm, hz).amplitude]));
}
export async function verifyDownload(dir, meta) {
  let file;
  await until(
    async () => {
      for (const name of await readdir(dir)) {
        if (name.endsWith(".webm") && (await stat(join(dir, name))).size === meta.export.bytes) {
          file = join(dir, name);
          return true;
        }
      }
    },
    "download",
    30000,
  );
  const {streams} = await probe(file);
  assert.deepEqual(
    streams.map((s) => s.codec_name),
    ["vp8", "opus"],
  );
  assert.equal(streams[0].width, 1280);
  assert.equal(streams[0].height, 720);
  await command("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"]);
  return file;
}
