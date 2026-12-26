import {WindowCrop} from "./window-crop.mjs";

export function isYouTube(sample) {
  return !sample?.live && /^[a-zA-Z0-9_-]{11}$/.test(sample?.video_id ?? "");
}

export function mode() {
  if (!navigator.mediaDevices?.getDisplayMedia) return null;
  if (globalThis.CropTarget?.fromElement && globalThis.BrowserCaptureMediaStreamTrack?.prototype.cropTo) return "tab";
  return /Firefox\//.test(navigator.userAgent) ? "window" : null;
}

function stop(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function visible(rect) {
  return !document.hidden && rect.top >= 12 && rect.bottom <= innerHeight - 12 &&
    rect.left >= 0 && rect.right <= innerWidth;
}

function overlapsPlayer(rect, element) {
  const box = element.getBoundingClientRect();
  return box.width && box.height && box.left < rect.right && box.right > rect.left &&
    box.top < rect.bottom && box.bottom > rect.top;
}

function obstructed(rect) {
  if (document.querySelector("dialog[open], #profile-menu[open], [popover]:popover-open")) return true;
  const overlays = document.querySelectorAll(".workspace-flash-group, #recording-indicator, #recording-notice");
  return [...overlays].some(element => overlapsPlayer(rect, element));
}

export class YouTubeShare {
  constructor(update) {
    this.update = update;
    this.mode = mode();
  }

  get status() {
    if (!this.active || this.closed) return null;
    if (this.ready) return {audio_off: this.mode === "tab" && !this.audio, problem: null};
    if (this.pending || performance.now() < this.checkingUntil) return null;
    return {audio_off: false, problem: this.problem || "waiting", attempted: !!this.attempted};
  }

  // Only a host gesture can open the browser picker. Never send this stream
  // to the conference or attach an uncropped track to the output encoder.
  async request() {
    if (!this.active || !this.mode || this.pending || this.closed) return;
    this.release();
    this.attempted = this.pending = true;
    this.update();
    const region = document.getElementById("video-player-host");
    const tab = this.mode === "tab";
    try {
      if (!tab) region.scrollIntoView({block: "center", behavior: "instant"});
      const stream = await navigator.mediaDevices.getDisplayMedia(tab ? {
        video: {frameRate: 30}, audio: {echoCancellation: false, noiseSuppression: false,
          autoGainControl: false, suppressLocalAudioPlayback: false, restrictOwnAudio: false},
        preferCurrentTab: true, selfBrowserSurface: "include", surfaceSwitching: "exclude", systemAudio: "exclude"
      } : {video: {frameRate: 30, displaySurface: "window"}, audio: false});
      if (this.closed) return stop(stream);
      this.stream = stream;
      const track = this.track = stream.getVideoTracks()[0];
      track.addEventListener("ended", () => {
        if (stream === this.stream) this.release("ended");
      }, {once: true});
      const surface = track.getSettings().displaySurface;
      if (tab) {
        if (surface !== "browser" || !track.cropTo) throw Error();
        await track.cropTo(await CropTarget.fromElement(region));
      } else if (surface && surface !== "window") throw Error();
      if (stream !== this.stream) return;
      const video = this.video = document.createElement("video");
      video.muted = true;
      video.srcObject = new MediaStream([track]);
      await video.play();
      if (stream !== this.stream) return;
      this.region = region;
      // Keep the recovery panel out of the first calibration frames.
      this.checkingUntil = performance.now() + 750;
    } catch (error) {
      this.release(error.name === "NotAllowedError" ? "denied" : "invalid");
    } finally {
      this.pending = false;
      this.update();
    }
  }

  get audio() {
    if (this.ready && this.mode === "tab") {
      return this.stream.getAudioTracks().find(t => t.readyState === "live" && !t.muted);
    }
  }

  // Return only a verified source rectangle. The caller closes its VideoFrame
  // after drawing, so pixels cannot change between checking and compositing.
  frame(active) {
    this.active = active;
    this.ready = false;
    if (!active) {
      this.removeMarkers();
      return null;
    }
    if (!this.region) return null;
    const {region, track, video} = this;
    if (track.readyState !== "live" || document.getElementById("video-player-host") !== region) {
      this.release("ended");
      return null;
    }
    const rect = region.getBoundingClientRect();
    const windowMode = this.mode === "window";
    this.problem = "hidden";
    if (track.muted || video.readyState < 2 || !region.querySelector("iframe#youtube-player") ||
        !rect.width || !rect.height || obstructed(rect) || (windowMode && !visible(rect))) {
      this.clearAfter = performance.now() + 150;
      return null;
    }
    let image;
    try {
      image = new VideoFrame(video);
      let x = 0, y = 0, w = image.displayWidth, h = image.displayHeight;
      if (windowMode) {
        this.markers ??= new WindowCrop(region);
        const crop = this.markers.locate(image, rect);
        if (!crop) {
          this.problem = "crop";
          this.lostAt ??= performance.now();
          if (performance.now() - this.lostAt > 6000) this.release(this.problem);
          return null;
        }
        // Inset past sub-pixel layout and color conversion rounding.
        x = crop.x + 3;
        y = crop.y + 3;
        w = crop.w - 6;
        h = crop.h - 6;
      } else if (Math.abs(w / h - rect.width / rect.height) > .04) return null;
      this.lostAt = null;
      this.ready = true;
      this.checkingUntil = 0;
      // If the recovery panel covers part of the player, dismiss it before
      // sampling the next frames. Allow the capture stream to catch up.
      const warning = document.getElementById("recording-share");
      if (warning && !warning.hidden && overlapsPlayer(rect, warning)) {
        this.clearAfter = performance.now() + 150;
        this.update();
      }
      if (performance.now() < this.clearAfter) {
        image.close();
        return null;
      }
      return {image, x, y, w, h};
    } catch {
      this.release("failed");
      return null;
    } finally {
      if (!this.ready) image?.close();
    }
  }

  removeMarkers() {
    this.markers?.close();
    this.markers = this.lostAt = null;
  }

  release(problem) {
    const stream = this.stream;
    this.stream = this.region = this.track = null;
    this.ready = false;
    this.checkingUntil = 0;
    this.problem = problem;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.removeMarkers();
    stop(stream);
    if (problem && !this.closed) this.update();
  }

  close() {
    this.closed = true;
    this.release();
  }
}
