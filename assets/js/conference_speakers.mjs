// Read existing microphone tracks without routing them to an output or owning capture.
export function speakerMonitor({thresholdDb = -35, releaseMs = 350, intervalMs = 100} = {}) {
  const threshold = 10 ** (thresholdDb / 20);
  const meters = new Map();
  let context, interval;

  function resume() {
    if (context?.state === "suspended") context.resume().catch(() => {});
  }

  function change(meter, speaking) {
    if (meter.speaking === speaking) return;
    meter.speaking = speaking;
    meter.report(speaking);
  }

  function sample() {
    const now = performance.now();
    for (const [key, meter] of meters) {
      const {track, analyser, samples} = meter;
      if (track.readyState !== "live") {
        remove(key);
        continue;
      }
      if (context.state !== "running" || track.muted || !track.enabled) {
        meter.until = 0;
      } else {
        analyser.getFloatTimeDomainData(samples);
        let power = 0;
        for (const value of samples) power += value * value;
        if (Math.sqrt(power / samples.length) >= threshold) meter.until = now + releaseMs;
      }
      change(meter, now < meter.until);
    }
  }

  function shutdown() {
    if (!context || meters.size) return;
    clearInterval(interval);
    globalThis.removeEventListener("pointerdown", resume);
    globalThis.removeEventListener("keydown", resume);
    context.close().catch(() => {});
    context = null;
  }

  function remove(key) {
    const meter = meters.get(key);
    if (!meter) return;
    meters.delete(key);
    meter.source.disconnect();
    meter.analyser.disconnect();
    change(meter, false);
    shutdown();
  }

  function watch(key, track, report) {
    if (meters.get(key)?.track === track) return;
    remove(key);
    if (!track || track.readyState !== "live" || !globalThis.AudioContext) return;

    try {
      if (!context) {
        context = new AudioContext();
        globalThis.addEventListener("pointerdown", resume);
        globalThis.addEventListener("keydown", resume);
        interval = setInterval(sample, intervalMs);
        resume();
      }
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      const samples = new Float32Array(analyser.fftSize);
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(analyser);
      meters.set(key, {source, analyser, samples, track, report, speaking: false, until: 0});
    } catch {
      // An unavailable analyser must never interfere with playback or recording.
      shutdown();
    }
  }

  return {watch, remove};
}
