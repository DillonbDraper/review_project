import {isYouTube, YouTubeShare} from "./youtube.mjs";
import Conference from "../conference_native.mjs";
import Player from "../playback_native.mjs";
import Drawing from "../drawing_native.mjs";
import {Canvg} from "../../vendor/recording/canvg.mjs";
import {createReplaySvgSnapshotter} from "./svg-snapshot.mjs";
import {DirectRecorder} from "./direct-recorder.mjs";
import {frameClock, localFramePacer} from "./frame-clock.mjs";
import {outputClock, audioAligner, localPictureClock, recordingTap} from "./media-clock.mjs";
import {recordingAudioBus, recordingInput} from "./recording-audio.mjs";
import {checkSpace} from "./workspace-store.mjs";

const width = 1280, height = 720;

// A media element can be attached to a single source node for its lifetime.
// Keep its speaker connection intact across recordings of the same video.
let audio;
const elements = new WeakMap();
export function activateAudio() {
  if (!navigator.storage?.getDirectory || !window.indexedDB || !navigator.locks ||
      !window.VideoEncoder || !window.AudioEncoder || !window.AudioWorkletNode) {
    throw Error("Recording requires browser storage and WebCodecs. Try a current desktop Chrome or Firefox window.");
  }
  audio ??= new AudioContext({sampleRate: 48000});
  return Promise.all([
    audio.resume(),
    VideoEncoder.isConfigSupported({codec: "vp8", width, height, framerate: 30, bitrate: 2500000}),
    AudioEncoder.isConfigSupported({codec: "opus", sampleRate: audio.sampleRate, numberOfChannels: 2, bitrate: 128000})
  ]).then(([, video, sound]) => {
    if (!video.supported || !sound.supported) throw Error("This browser cannot encode VP8 and Opus video. Try desktop Chrome or Firefox.");
  });
}

export function available(sample = Player.read()) {
  return !!sample?.ready && !sample.blocked && !sample.error &&
    (/^(local_file|slippi_replay):/.test(sample.video_id) || isYouTube(sample));
}

function canvas(w, h) {
  const surface = document.createElement("canvas");
  surface.width = w;
  surface.height = h;
  return surface.getContext("2d", {alpha: false});
}

export function fit(w, h) {
  const scale = Math.min(width / w, height / h);
  return [(width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale];
}

class ReplayFrames {
  constructor(shot) {
    this.id = shot.video_id;
    const {width: w, height: h} = shot.svg.viewBox.baseVal;
    this.rect = fit(w, h);
    const [, , rw, rh] = this.rect;
    this.ctx = canvas(Math.round(rw), Math.round(rh));
    this.snapshot = createReplaySvgSnapshotter(window, {width: this.ctx.canvas.width, height: this.ctx.canvas.height});
  }

  async draw(shot, ctx) {
    if (this.index !== shot.frame_index) {
      const svg = new XMLSerializer().serializeToString(this.snapshot(shot.svg));
      const renderer = Canvg.fromString(this.ctx, svg, {
        ignoreAnimation: true, ignoreMouse: true,
        fetch: () => Promise.reject(Error("External replay resources are disabled."))
      });
      this.ctx.fillStyle = "#f8fafc";
      this.ctx.fillRect(0, 0, width, height);
      try { await renderer.render({ignoreAnimation: true, ignoreMouse: true, ignoreClear: true, ignoreDimensions: true}); }
      finally { renderer.stop(); }
      this.index = shot.frame_index;
    }
    ctx.drawImage(this.ctx.canvas, ...this.rect);
    return this.rect;
  }
}

export class Capture {
  constructor(store, onFailure, onLowSpace, update) {
    this.share = new YouTubeShare(update);
    this.store = store;
    this.onFailure = onFailure;
    this.onLowSpace = onLowSpace;
    this.meta = {
      id: crypto.randomUUID(), status: "recording", mime: "video/webm;codecs=vp8,opus",
      bytes: 0, chunks: 0, saved_through_ms: 0, bookmarks: [], quality: {fps: 30}
    };
    this.pending = 0;
    this.writes = Promise.resolve();
    this.inputs = new Map();
    this.pace = localFramePacer();
    if (/Chrom(e|ium)\//.test(navigator.userAgent) && window.VideoFrame) this.pictures = localPictureClock();
    this.ctx = canvas(width, height);
    this.encoder = new DirectRecorder(this.ctx.canvas, null);
    this.encoder.addEventListener("dataavailable", event => this.persist(event.data));
    this.encoder.addEventListener("error", event => this.fail(event.error ?? Error("Video encoding failed.")));
    this.drained = new Promise(resolve => this.encoder.addEventListener("stop", resolve, {once: true}));
  }

  async prepare() {
    await this.store.save(this.meta);
    this.bus = recordingAudioBus(audio);
    this.clock = outputClock(audio);
    this.tap = await recordingTap(audio, this.bus, {channels: 2, onBlock: block => {
      if (!this.align) return;
      for (const part of this.align.push(block)) {
        this.encoder.addAudio(part.data, part.frames, part.frame / audio.sampleRate,
          {channels: 2, sampleRate: audio.sampleRate});
      }
    }});
    await this.clock.ready();
  }

  async start() {
    // Only attach media after the server has authorized and announced capture.
    this.silence = audio.createConstantSource();
    this.silence.offset.value = 0;
    this.silence.connect(this.bus);
    this.silence.start();
    this.syncAudio(Player.recordingVideo());
    const anchor = this.clock.anchor(performance.now());
    this.align = audioAligner(anchor.zero_frame, 2);
    this.meta.started_at = new Date().toISOString();
    await this.encoder.start();
    this.stopClock = frameClock(now => {
      const video = Player.recordingVideo();
      if (this.pace(video)) return "retry";
      this.painting = this.paint(now, video);
      return this.painting;
    }, error => this.fail(error));
  }

  elapsed() {
    return this.clock?.anchored ? this.clock.recordingMs() : 0;
  }

  bookmark(kind, id, at = this.elapsed()) {
    if (!this.align || this.stopping) return;
    this.meta.bookmarks.push({kind, id, recording_ms: at});
  }

  syncAudio(video, tab) {
    // Chromium already plays the remote participants into the tab mix.
    this.tab = tab;
    const voices = new Set(Conference.recordingVoices({localOnly: !!tab}));
    if (tab) voices.add(tab);
    for (const [track, input] of this.inputs) {
      if (voices.has(track)) continue;
      input.disconnect();
      this.inputs.delete(track);
    }
    for (const track of voices) {
      if (!this.inputs.has(track)) this.inputs.set(track, recordingInput(audio, track, this.bus,
        {role: track === tab ? "program" : "voice"}));
    }
    if (this.video === video) return;
    this.detachVideo();
    if (!video) return;
    if (!elements.has(video)) {
      const source = audio.createMediaElementSource(video);
      source.connect(audio.destination);
      elements.set(video, source);
    }
    this.video = video;
    this.program = audio.createGain();
    this.program.gain.value = .2;
    elements.get(video).connect(this.program).connect(this.bus);
  }

  detachVideo() {
    if (!this.video) return;
    elements.get(this.video).disconnect(this.program);
    this.program.disconnect();
    this.video = null;
  }

  async paint(now, video) {
    if (this.stopping) return;
    const sample = Player.read();
    const youtube = !video && isYouTube(sample);
    const shared = this.share.frame(youtube && available(sample));
    const tab = this.share.audio;
    if (video !== this.video || tab !== this.tab || !this.lastAudio || now - this.lastAudio >= 200) {
      this.syncAudio(video, tab);
      this.lastAudio = now;
    }
    const ctx = this.ctx;
    ctx.fillStyle = "#101815";
    ctx.fillRect(0, 0, width, height);
    let rect, picture, time;
    if (shared) {
      const {image, x, y, w, h} = shared;
      rect = fit(w, h);
      try { ctx.drawImage(image, x, y, w, h, ...rect); }
      finally { image.close(); }
    } else if (!video) {
      const shot = available(sample) && Player.captureReplayFrame();
      if (shot?.svg) {
        if (this.replay?.id !== shot.video_id) this.replay = new ReplayFrames(shot);
        rect = await this.replay.draw(shot, ctx);
        if (this.stopping || Player.read()?.video_id !== shot.video_id) return;
      }
    } else if (available(sample) && video.readyState >= 2 && video.videoWidth) {
      this.replay = null;
      rect = fit(video.videoWidth, video.videoHeight);
      if (this.pictures && !video.paused && !video.seeking && video.webkitAudioDecodedByteCount !== 0) {
        try { picture = new VideoFrame(video); } catch { /* decoder reset during seek */ }
      }
      try {
        if (picture) time = this.pictures.stamp(this.elapsed(), this.clock.renderMs(),
          video.currentTime * 1000, picture.timestamp / 1000, video.playbackRate);
        ctx.drawImage(picture ?? video, ...rect);
      } finally { picture?.close(); }
    }
    time ??= this.pictures?.stamp(this.elapsed()) ?? Math.floor(this.elapsed());
    if (!rect) {
      ctx.fillStyle = "#e4eee7";
      ctx.font = "28px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(youtube ? "Waiting for YouTube video" : "Waiting for shared media", width / 2, height / 2);
    }
    const overlay = rect && !youtube && Drawing.recordingOverlay();
    if (overlay && !overlay.canvas.hidden) {
      ctx.drawImage(overlay.canvas, ...rect);
      if (overlay.id && this.drawing !== overlay.id) this.bookmark("drawing", overlay.id, time);
      this.drawing = overlay.id;
    } else this.drawing = null;
    await this.encoder.addFrame(time / 1000);
  }

  fail(error) {
    this.error ??= error;
    if (!this.stopping) this.onFailure(error);
  }

  persist(blob) {
    if (!blob.size || this.writeFailed) return;
    const through = this.elapsed();
    if (this.pending + blob.size > 8 * 1024 * 1024) {
      this.writeFailed = true;
      this.fail(Error("Storage couldn’t keep up. The last saved portion may be recoverable."));
      return;
    }
    this.pending += blob.size;
    this.writes = this.writes.then(async () => {
      if (this.writeFailed) return;
      const index = this.meta.chunks;
      const next = {...this.meta, chunks: index + 1, bytes: this.meta.bytes + blob.size, saved_through_ms: through};
      await this.store.commit(next, index, blob);
      this.meta = next;
      if (!this.stopping && index % 5 === 0) {
        const space = await checkSpace(next.bytes);
        if (space === "stop") this.fail(Error("Recording stopped to leave space for your download."));
        if (space === "low") this.onLowSpace();
      }
    }).catch(error => {
      this.writeFailed = true;
      this.fail(error);
    }).finally(() => { this.pending -= blob.size; });
  }

  async stop() {
    this.stopping = true;
    this.share.close();
    this.stopClock?.();
    const duration = Math.max(this.elapsed(), this.pictures?.lastMs ?? 0);
    for (const input of this.inputs.values()) input.disconnect();
    this.inputs.clear();
    this.detachVideo();
    this.silence?.stop();
    this.silence?.disconnect();
    this.clock?.stop();
    await this.painting?.catch(error => this.fail(error));
    await this.tap?.stop().catch(error => this.fail(error));
    if (this.encoder.started) {
      this.encoder.stop();
      await this.drained;
    }
    await this.writes;
    this.replay = null;
    this.ctx.canvas.width = 0;
    if (!this.meta.chunks) {
      await this.store.remove(this.meta);
      throw this.error ?? Error("No video was saved. Try recording for a few seconds.");
    }
    this.meta.status = this.error ? "interrupted" : "complete";
    this.meta.duration_ms = duration;
    if (!this.writeFailed) await this.store.save(this.meta);
  }
}
