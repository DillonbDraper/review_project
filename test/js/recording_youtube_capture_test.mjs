import test from "node:test";
import assert from "node:assert/strict";
import {YouTubeShare, isYouTube} from "../../assets/js/recording/youtube.mjs";

function fixture(t, surface = "browser", firefox = false) {
  function set(object, name, value) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, {configurable: true, value});
    t.after(() => (descriptor ? Object.defineProperty(object, name, descriptor) : delete object[name]));
  }
  const track = () =>
    Object.assign(new EventTarget(), {
      readyState: "live",
      stop() {
        this.readyState = "ended";
      },
    });
  const audio = track(),
    video = track();
  const region = {
    scrollIntoView() {},
    getBoundingClientRect: () => ({width: 800, height: 450}),
    querySelector: () => true,
  };
  video.getSettings = () => ({displaySurface: surface});
  video.cropTo = async (target) => assert.equal(target, region);
  const stream = {
    getTracks: () => [video, audio],
    getVideoTracks: () => [video],
    getAudioTracks: () => [audio],
  };
  const devices = {getDisplayMedia: async () => stream};
  set(navigator, "mediaDevices", devices);
  set(globalThis, "document", {
    getElementById: (name) => (name === "video-player-host" ? region : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({play: async () => {}, readyState: 2}),
  });
  if (firefox) set(navigator, "userAgent", "Firefox/162");
  set(globalThis, "CropTarget", firefox ? undefined : {fromElement: async (el) => el});
  set(
    globalThis,
    "BrowserCaptureMediaStreamTrack",
    class {
      cropTo() {}
    },
  );
  set(globalThis, "MediaStream", class {});
  set(
    globalThis,
    "VideoFrame",
    class {
      displayWidth = 960;
      displayHeight = 540;
      close() {}
    },
  );
  const share = new YouTubeShare(() => {});
  assert.equal(share.frame(true), null);
  return {share, stream, audio, video, devices};
}

test("only prerecorded YouTube player IDs select the display path", () => {
  assert(isYouTube({video_id: "YE7VzlLtp-4"}));
  assert(!isYouTube({video_id: "YE7VzlLtp-4", live: true}));
  assert(!isYouTube({video_id: "local_file:1234"}));
  assert(!isYouTube(null));
});

test("neither picture nor sound can escape a failed crop or wrong surface", async (t) => {
  for (const surface of ["browser", "window", "monitor"]) {
    const {share, stream, video} = fixture(t, surface);
    video.cropTo = async () => {
      throw Error("other tab");
    };
    await share.request();
    assert.equal(share.frame(true), null);
    assert(!share.audio);
    assert(share.status.attempted);
    assert(stream.getTracks().every((track) => track.readyState === "ended"));
  }
});

test("Firefox refuses an entire screen and never requests window audio", async (t) => {
  const {share, stream, devices} = fixture(t, "monitor", true);
  let options;
  devices.getDisplayMedia = async (value) => {
    options = value;
    return stream;
  };
  await share.request();
  assert.equal(options.video.displaySurface, "window");
  assert.equal(options.audio, false);
  assert(!share.frame(true));
  assert(!share.audio);
  assert(stream.getTracks().every((track) => track.readyState === "ended"));
});

test("a modal over the player drops the picture and selects direct voices", async (t) => {
  const {share} = fixture(t);
  await share.request();
  assert(share.frame(true));
  document.querySelector = () => true;
  assert(!share.frame(true));
  assert(!share.audio);
  share.close();
});

test("canceling the picker allows retry and a late grant is released after finish", async (t) => {
  const {share, stream, devices} = fixture(t);
  devices.getDisplayMedia = async () => {
    throw new DOMException("cancel", "NotAllowedError");
  };
  await share.request();
  assert.equal(share.status.problem, "denied");
  assert(share.status.attempted);
  const grant = Promise.withResolvers();
  devices.getDisplayMedia = () => grant.promise;
  const pending = share.request();
  share.close();
  grant.resolve(stream);
  await pending;
  assert(stream.getTracks().every((track) => track.readyState === "ended"));
  assert.equal(share.status, null);
});

test("tab audio requires a verified picture and a live audio track", async (t) => {
  const {share, video, audio} = fixture(t);
  await share.request();
  assert(!share.audio);
  assert(share.frame(true));
  assert.equal(share.audio, audio);
  assert.equal(share.frame(false), null);
  assert(!share.audio);
  assert.equal(video.readyState, "live");
  assert(share.frame(true));
  audio.muted = true;
  assert(!share.audio);
  assert(share.status.audio_off);
  audio.muted = false;
  video.muted = true;
  assert.equal(share.frame(true), null);
  assert(!share.audio);
  video.dispatchEvent(new Event("ended"));
  assert.equal(audio.readyState, "ended");
  assert(share.status.attempted);
});
