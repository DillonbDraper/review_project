# Animated singles recording: pacing and replay memory

Status: tentatively accepted by the project owner on 2026-11-29 to advance
research to YouTube, with the measured frame-gap, hardware and platform limits
retained. Singles clears the existing 24 fps phase floor after the two fixes.
Isolated recording research; no
recording feature is enabled in the first free release. Singles-only recording
qualification does not remove doubles support from ordinary replay playback.

## Controlled comparison

All measurements use the actual two-player `FodPlatforms.slp` fixture, five mesh
participants and the same 1280×720 VP8/Opus compositor. The recording path includes
pause, a real drawing, chat, backward seek, hidden/restored phases and three
repetitions of the same source interval. Camera/microphone sources are synthetic;
the actual app's conferencing and playback transport are used.

`singles-harness.mjs` wraps composition with bounded timing histograms. It records
callbacks discarded before painting, fresh/duplicate replay-frame indices,
frame gaps and paint wall time. Quality failures accumulate so every run still
preserves a complete export and tests bookmarks; they are never relabeled passes.
SHA-256 checks detect source/bundle changes during a run.

Diagnostic runs collect heap before and after explicit garbage collection between
phases using CDP, plus DOM counters. This measures retained heap in the recorder's
renderer, not aggregate browser RSS or a platform-independent memory ceiling.
Explicit GC can cause gaps outside the measured phases. The final continuous run
is identified separately and uses no forced GC during capture.

The unchanged baseline, scheduler-only change, and scheduler plus replay storage
change separate the contribution of each fix.
Raw manifests, logs, source snapshots and media are under
`tmp/local-recording-spike/singles-20261129/`.

## Baseline findings

Animated singles also misses the 24 fps phase floor: 23.64 fps in its first
90-second hidden phase. Of 2,605 callbacks in that phase, 458 were rejected before
painting. Foreground was 26.02 fps. These rejected callbacks provide direct
evidence of the additional compositor timing gate losing usable ticks.

After explicit GC, prepared heap was 53.93 MB and first-pass heap was 78.97 MB.
After three repeats it reaches 89.03 MB, with only 0.26 MB added on the last
repeat. This is consistent with accumulating state associated with visited
frames; it does not establish an unbounded leak.

The scheduler-only candidate passes every phase: hidden/repeated rates
28.26–29.42 fps, with no discarded compositor callbacks. Prepared retained heap
is 53.62 MB; first-pass heap is 82.10 MB; final repeated-interval heap is 96.24 MB.
Faster sampling visits more replay frames, so scheduler improvements alone do
not eliminate reactive replay bookkeeping.

## Candidate changes

The corrected scheduler uses one timer and one outstanding frame. It waits for
the next deadline when work is early and starts the next due frame promptly when
work is late. It never queues catch-up frames after a suspension. Deterministic
tests cover acknowledgment, late work, duplicate messages and cancellation.

The replay-storage change keeps immutable replay/animation corpora outside
deep reactive storage, while retaining a signal for current-frame presentation. Real
fixture regression tests preserve raw identity, backward seeks, consumer
notifications and release behavior. Native SVG/Canvg parity and normal singles/
doubles/optional-field playback are verified separately.

The combined measurement retains 55.95 MB after playback from a 53.64 MB prepared
heap: about 2.32 MB growth versus 28.48 MB with the scheduler and old storage.
Subsequent repeats measure 55.51, 55.88 and 55.77 MB. Every phase passes;
hidden/repeated rates are 28.85–29.20 fps. Final retained heap is about 42% lower
than the scheduler-only run (55.77 versus 96.24 MB). This controlled comparison
supports the proxy/tracking-node explanation for most observed retained growth.

The baseline and combined-fix files pass independent FFmpeg source/camera checks
and full decode. One scheduler-only sample at 221.557 s selects a frame with clock
221.820 s and fails the existing 160 ms freshness bound. This is a local frame gap,
not evidence of uniform timeline drift; the original failed validation is retained.
The successful scheduler phase benchmark is not presented as a complete file
validation pass. Its viewer bookmarks did pass. The final no-forced-GC run passes
the independent checks below.

These are changes to the existing SVG renderer's data ownership and recording
clock. There is no Canvas renderer rewrite, worker encoding migration, new npm
dependency or doubles-removal change. The shared renderer bundle is rebuilt from
the pinned local sources; normal playback gets the storage improvement too.

## Regression checks

73 JavaScript tests pass, including deterministic clock tests and three actual
replay fixtures exercising raw identity, reactive frame/geometry notifications,
forward/backward frame selection and release. `node build.mjs --check` verifies
the rebuilt vendor artifact. `mix precommit` passes with 523 Elixir tests.

All nine final Chrome native-SVG/Canvg comparisons pass (all six stages, doubles,
actual singles and optional-field fixture). Mean RGB differences are below
0.001/255. Ordinary solo playback also passes source replacement, invalid-file
preservation and play/pause checks. Production source selection/authentication
routes are unchanged. Research assets remain in the loopback-only wrapper.

The initial combined setup attempt failed to initialize the workspace while a
development asset build/reload was finishing; no recording began. Restarting the
research server after the completed build resolved setup. Its failed report stays
in `combined/`; the completed measurement is in `combined-verified/`.

## Continuous validation

The final run uses twelve 150-second hidden phases, with source seeks to repeat
seconds 5–155 of the actual 176.4-second singles fixture. The recording remains
active across those phases and foreground restoration. No forced GC is used
during the recording.
The run and its saved file both pass. The exact source and application bundle
hashes remain unchanged through capture.

| Measurement | Final result |
| --- | --- |
| Total recording | 1,841.858 seconds (30 minutes 41.858 seconds); 451,366,844-byte WebM. |
| Hidden phase rates | All twelve pass: 28.986–29.133 fps. |
| Distinct source frames | After subtracting duplicate replay-frame indices, hidden phases measure 28.854–29.075 fresh source frames/second. |
| Final foreground restoration | 30.067 fps; all five tiles remain present throughout sampled phases. |
| Natural heap samples | 57.95–84.12 MB after playback begins; final 63.82 MB. No forced GC during capture. These are usage samples, not retained-after-GC or aggregate browser RSS. |
| Full-file decode | Clean independent FFmpeg decode. |
| Saved source/camera freshness | 19 FFmpeg samples across the file pass geometry/replay-frame, recording-clock and five camera-clock checks. |
| Bookmarks | 40 reopened bookmarks; maximum measured event-to-frame error 64.8 ms. |
| Encoded video | 53,509 VP8 packets; 29.052 fps overall; 912 keyframes. |
| Video packet cadence | Median 33 ms, p95 48 ms, maximum 832 ms. Occasional stutter remains. |
| Audio | All five distinct participant tones present at 3 s, 20 s and 1,836.858 s; clean decode. Slippi has no game audio. |
| Journal integrity | All 53,509 video and 30,697 audio packets preserve native encoded bytes, PTS/DTS, decoder configuration and packet side data exactly. |
| Stop to export | Approximately 7.56 seconds. |

The 24 fps threshold is the existing spike phase floor, not a product commitment
to fixed 30 fps or stutter-free capture. The rare 832 ms gap is retained as a
remaining limit. This test uses one real singles fixture repeated on this powerful
Linux desktop (i7-12700KF, 20 logical CPUs, about 47 GiB RAM), with all five
participant instances on this machine. It does not qualify other characters,
minimum hardware, physical cameras, other browser/OS combinations, long distinct
replay corpora, or browser/OS suspension.

A subsequent [GPU configuration probe](validation/local-recording-gpu-configuration-2026-11-29.json)
recreated the same Chrome/headless launch configuration. `SystemInfo.getInfo`
reports SwiftShader, software Canvas/compositing/rasterization, software video
encode/decode, and no advertised hardware codec capabilities. Thus these results
describe a software-rendering/encoding configuration, not hardware-GPU-accelerated
recording. The diagnostic is a recreation, not a historical per-frame GPU trace.
Hardware acceleration in a normal browser could change performance, but remains
unmeasured and depends on browser, driver and codec support. Replay state, SVG
cloning/serialization and Canvg parsing remain JavaScript work.

The two targeted fixes address the observed singles failures without a Canvas
backend rewrite or worker encoder migration. Production recording UI is still
outside the first release. Doubles recording performance remains unqualified.

The compact [validation evidence](validation/local-recording-singles-2026-11-29.json)
preserves baseline failures, candidate results, final measurements and artifact
paths. `progress-singles.mjs` reads long-run progress without modifying capture.
An [actual exported drawing frame](validation/local-recording-singles-2026-11-29.png)
shows the singles scene, recorded annotation and all five participant tiles.

## Reproduction

Use the existing local recording wrapper with a disposable
`review_recording_spike_...` database, `HOLOGRAM_START=1`, development assets and
a separate loopback port. Build `assets/vendor/slippi-player` with `npm run build`
and complete `mix assets.build` before starting/restarting the research server.
Each output folder must contain or link the owned `fixture.mp4` used by room
setup; the actual replay is loaded from the committed gzipped fixture.

Diagnostic comparison:

```sh
SINGLES_GC=1 SINGLES_SECONDS=90 SINGLES_REPEATS=3 SINGLES_REPEAT_SECONDS=45 \
PERSISTENT_HOST=1 LOCAL_RECORDING_APP=http://localhost:4500 \
LOCAL_RECORDING_OUTPUT=/absolute/path/to/output CHROME_DEBUG_URL=http://127.0.0.1:9276 \
node scripts/local_recording_spike/singles-harness.mjs
```

The continuous run uses `SINGLES_GC=0 SINGLES_SECONDS=150 SINGLES_REPEATS=11
SINGLES_REPEAT_SECONDS=150`. `launch-background.mjs singles <output>` detaches the
driver and records its PID/log; source hashes must remain unchanged while it runs.
Avoid competing browser/test workloads during performance measurement. Use
`SOURCE_REPORT=<output>/singles.json` with the existing file/audio validators,
then `INTEGRITY_INPUT_REPORT` with `journal-integrity.mjs`. The summary tool reads
the preserved comparison/final directories and produces the compact JSON.
