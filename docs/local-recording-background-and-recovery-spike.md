# Local recording: background execution and WebM recovery

Research follow-up, 2026-11-29. The final end-to-end long run, independent decoding
and damaged-tail recovery passed. This extends the [initial browser-local spike](local-recording-spike.md).
The current lab subsequently switched to [Mediabunny](local-recording-mediabunny-spike.md);
install that follow-up's pinned npm dependency before reproducing these scripts.
The later [metadata/bookmark fixes](local-recording-metadata-and-bookmark-fixes.md)
also require `npm run prepare:media` before starting the current lab.
The [release contract](release-contract-v1.md) still excludes recording from the
free release. Production routes, authentication, dependencies and product scope
are unchanged. The lab remains a separately started, loopback-only development
process on port 4494 and a disposable database. No router scope, pipeline or live
session was added; ordinary workspace requests retain existing authentication.

## Final result

Ordinary background capture and bounded WebM finalization/recovery are viable in
this lab. The final run recorded a real **30 minutes and 2 seconds**, with a
persistent host, five simulated participants and an original 31-minute source.
It included two nine-minute hidden intervals, the second with all microphones off
and source audio muted, plus device toggles and guest replacement. It stopped and
exported normally, without a re-export or fixture warning. The implementation
checksums recorded at startup still matched after completion.

| Check | Final observation |
| --- | --- |
| Video | 1280×720 VP8/Opus WebM, 440.22 MB |
| Background behavior | Source and all five camera clocks remained fresh at every tested bookmark, including replacement-camera readiness |
| Timestamp seeks | All 36 bookmarks passed; maximum event-to-recorded-frame-clock offset 56 ms; seek latency p95/max approximately 133 ms |
| Frame delivery | 52,107 encoded video packets; approximately 28.91 fps; maximum packet interval 426 ms |
| Stop to ready file | 6.43 s, including final capture writes and remuxing |
| Local write backlog | Largest pending write 305,008 bytes, below the 8 MiB stop threshold |
| Audio | Source plus all five tones present before/after the silent phase; exactly zero decoded RMS at 1,170 s while hidden and muted |
| Container | Finite Segment/Clusters, 895 video-keyframe cues, rebuilt SeekHead, clean full decoding and increasing per-stream timestamps |
| Damaged final journal block | Removed 137 input bytes; discarded one incomplete video packet; all 82,141 retained packet hashes **and timestamps** matched the original prefix |
| Repaired output | Browser remux took 6.41 s; all 36 bookmarks reopened; full decoding clean |

The embedded clock resolves 10 ms. Its alignment with presented media time differed
by at most 40 ms; event-to-presented-media-time offsets were at most 76 ms, and
requested-seek-target offsets at most 98 ms. Those are different measurements.
The requested frame rate was 30 fps; the measured 28.91 fps and occasional frame
stalls remain quality limits. Bookmark checks are samples, not a bound on every
possible timestamp. Browser/OS suspension still causes real gaps, as measured
below; a valid repaired container does not mean missing media was recovered.

See the [compact evidence JSON](validation/local-recording-background-2026-11-29.json)
and [frame from the final silent hidden phase](validation/local-recording-background-2026-11-29.png).
Full reports, source input, downloaded videos and manifests remain under ignored
`tmp/local-recording-spike/final-soak-20261129/`. That directory's `soak.json`,
`independent-validation.json` and `long-repair.json` record the final checks.

The final renderer JS heap fluctuated about 16–49 MB. Summed profile RSS grew
from 4,365,664 to 4,701,292 KiB (about 328 MiB), with five simulated clients still
present at both snapshots. Shared pages may be counted repeatedly, and the values
include conferencing, file delivery and native storage. This does not establish
bounded total browser memory or recording-only cost.

## Changes

The recording clock no longer depends on the visibility of the page's animation
frames. A [dedicated worker](../scripts/local_recording_spike/frame-clock.mjs)
posts approximately 30 ticks per second, allowing only one outstanding tick.
The main document copies source video, drawings and camera tiles into the canvas,
then explicitly requests a captured frame. Audio mixing and MediaRecorder remain
native browser APIs. This is worker-driven scheduling, not a claim that DOM
composition runs in a worker or can survive arbitrary main-thread suspension.

Chrome uses `captureStream(0)` and manual `requestFrame()`. This follows the
[canvas capture API](https://www.w3.org/TR/mediacapture-fromelement/). The installed
Firefox build did not expose `requestFrame()` on its captured track. The lab now
detects that and falls back to automatic capture. Sampling at 60 Hz while painting
at approximately 30 Hz avoided missed paints observed with a 30 Hz sampling clock.
Compositor/worker errors stop capture visibly rather than continuing to export
partially painted frames. Synthetic camera fixtures use the same independent
clock so the fixtures themselves do not freeze merely because their tabs hide.

The [new remuxer](../scripts/local_recording_spike/remux.mjs) replaces the previous
duration-header patch for WebM export. It runs locally in the browser, reads the
IndexedDB journal incrementally, and writes an OPFS file. It:

- Parses complete metadata and blocks, including element headers crossing saved
  chunk boundaries. Encoded video/audio payloads are copied without transcoding.
- Rewrites finite Segment/Cluster lengths, rebuilds SeekHead and video-keyframe
  Cues, and writes a duration derived from retained samples. Old position indexes
  and affected checksums are not copied into the rewritten layout.
- Rebuilds a partial last cluster using complete blocks, discarding its incomplete
  tail. Recovered bookmarks are limited to the last retained video timestamp.
- Supports the tested VP8/VP9 and optional Opus native WebM layouts. It refuses
  encrypted tracks, unsupported codecs, laced blocks and malformed metadata rather
  than pretending to repair them. It is a bounded research implementation, not a
  general-purpose Matroska parser or an audited library.

The layout follows the [Matroska element definitions](https://www.matroska.org/technical/elements.html)
and [seek-index structure](https://www.matroska.org/technical/diagram.html).
Opus packet durations use its [TOC frame-duration fields](https://www.rfc-editor.org/info/rfc6716/).
The final video duration is estimated from DefaultDuration or the 30 fps capture
target where a packet supplies no duration. Crash recovery preserves decodable
samples; it cannot recover media that never reached a committed chunk.

Only chunk offsets and keyframe-index metadata grow with recording length. Media
reads use a bounded 1 MiB window, backed by reading one saved chunk at a time
(at most the 8 MiB capture limit). Copies use byte buffers instead of composed
IndexedDB Blob references. No whole-recording JavaScript buffer is assembled. Pending capture
writes remain capped at 8 MiB with strict IndexedDB chunk/checkpoint transactions.
OPFS export and IndexedDB journal still take separate disk space, and downloads
add a further copy. Persistence/retention caveats from the initial spike remain.

Native MP4 export remains unchanged, including its actual VP9/Opus codec choice
in this Chrome build. **Interrupted MP4 recovery is explicitly unsupported.**
Failed recovery retains saved chunks. No H.264/AAC encoding pipeline was added.

## Completed checks

Three actual normal-profile Chrome process terminations, after **1, 2 and 7 strict
chunk commits**, recovered approximately **0.90, 1.95 and 7.04 seconds** respectively.
The same profile was restarted; all committed chunks survived. Each recovered
WebM was remuxed, indexed, downloaded, reopened, sought and independently decoded
without an FFmpeg error. The earlier spike's crash file also remuxed and decoded
cleanly, removing its premature-EOF warning.

The independent Node remux test generates real VP8/Opus input, then exercises six
complete/truncated variants with deliberately awkward 997-byte journal boundaries.
Every retained encoded packet's SHA-256 matches the original prefix. FFmpeg decodes
each repaired file without errors and seeks near its end. Header-only input and
missing chunks are refused. Existing observer/duration tests also pass: **nine
focused Node tests total**. **`mix precommit` passes all 523 Elixir tests.**

A deliberate **five-second CDP lifecycle freeze** produced a **5,149 ms encoded
video gap**, followed by a cleanly decoded file. This successfully measures a
limit; it does not mean suspension is solved. Chrome's [page lifecycle documentation](https://developer.chrome.com/docs/web-platform/page-lifecycle-api)
distinguishes a hidden page from a frozen page, where scheduled tasks stop running.
The lab can survive/recover a prefix and produce a valid file containing a gap;
it cannot promise uninterrupted capture through browser suspension or OS sleep.

An earlier complete 30-minute, five-person continuous-source capture produced
**435.22 MB**, **51,129 video packets** (approximately **28.38 fps**), and **35
reopened bookmarks**, with at most **42 ms** of recorded-clock error. Seeks took
**102 ms at p95** and at most **116 ms**. The requested frame rate was 30 fps;
sustained encoded 30 fps was not achieved. The largest encoded-video interval
was 539 ms. Source-barcode positions at bookmarks matched local playback samples
within 102 ms. These are sampled bookmark results, not a bound for every possible
event or every instant of the recording.

Its first export attempt exposed a Chrome failure: composing many IndexedDB Blob
slices caused **`Bad blob references in BlobRegistry::Register`**, and Chrome
terminated the renderer. The complete capture journal survived. The finalizer now
reads bounded byte buffers and writes those bytes, avoiding Blob compositions and
slices in the media-copy path. Re-exporting that complete journal took **3.94 s**.
The original failure is preserved; this is not reported as a successful initial Stop.

Deliberately removing 137 input bytes from that long journal's final saved block
produced a repaired file that discarded one incomplete video packet. All **81,150
retained packet hashes** matched the original prefix, bookmark seeks succeeded,
and full decoding was clean. That is simulated long-tail damage, separate from
the three actual browser-process terminations described above.

There was one fixture warning: the replacement guest began capture before its
synthetic clock was calibrated, so its first recorded camera clock was zero.
All camera clocks were fresh 750 ms later. The failure and follow-up frame remain
in the report. The harness now calibrates before enabling replacement capture and
seeds synthetic cameras with a first frame before returning them. A final
five-person 62-second end-to-end regression passed all six bookmarks within 31 ms
and finalized normally in 265 ms. The final full-duration run above then exercised
these fixes together and passed the replacement-camera bookmark without a warning.

Independent audio decoding found the original-source tone and all five participant
tones at 30 seconds, exactly zero RMS during the silent hidden phase at 1,170
seconds, and all six tones restored at 1,620 seconds. Both streams had increasing
packet timestamps. A separate hidden, solo flash/beep check measured **10–50 ms**
of source audio/video offset over six pairs, including filter/window delay; it
does not establish a long-run speech/lip-sync bound.

Chrome short hidden-source checks, using the real 31-minute input, delivered about
29.2–29.4 compositor fps across 12-second audible and 42-second silent hidden
intervals. Both source and camera barcodes advanced and exported files decoded
cleanly. Firefox's short hidden exports also passed motion checks at about 26 fps.
Its original default null-output decoder warning came from rounding VFR packets
to a coarser output timebase: the input DTS was increasing, and preserving the
demuxed timebase decoded both files cleanly. The original failed verifier and
independent revalidation are retained separately.

## Evidence boundaries and harness corrections

The initial extended run used a looping 30-second source. Hidden-tab test-driver
seek commands did not restart that source, which reached its natural end even
while cameras kept advancing. Its paused-source/camera evidence is retained
separately. A second run uses an **original 31-minute source** to test 30 minutes
of continuous playback without hidden-tab seek commands.

The corrected five-person run uses a persistent host profile, actual browser
WebRTC, synthetic worker-driven camera clocks and distinct test tones. It includes
two nine-minute hidden periods, the second with all microphones off and source
audio muted; device toggles and guest leave/replacement are exercised too. Samples
record actual visibility, source progress, camera readiness, RTP, pending writes
and renderer heap. Exported bookmarks check the recorded clock, source-frame
barcode and all five camera clocks; frame counters alone are insufficient.

Occasional conference camera-readiness races occurred before recording. The
harness now uses bounded off/on retries through normal camera controls and still
requires every tile to display video before it starts. Setup failures are retained
separately. No production conferencing workaround or readiness requirement was
weakened.

The first Firefox manual-frame attempt exported very few frames because its
missing method raised paint exceptions. Its format-oriented checks were not
capture acceptance. That failure is retained. The corrected capability fallback
has a separately reported encoded-frame-rate check; hidden capture is evaluated
separately. Final Firefox format/quota/reload cases also passed with the bounded
byte-copy exporter. No Safari, Edge, physical-device or WAN/TURN claim follows from these
experiments.

This Linux desktop has an i7-12700KF, 20 logical CPUs and approximately 47 GiB RAM.
Chrome runs headless with GPU disabled and **no background-throttling exemptions**.
Multiple synthetic rooms/tests ran concurrently. This is useful stress evidence
on the requested machine, not a recording-only CPU benchmark or representative
laptop validation. Whole-profile RSS includes other simulated participants and
native media/storage; a flat JS heap is not a bound on total browser memory. The
earlier continuous run's renderer JS heap ranged approximately 16–46 MB. Its
post-recovery RSS snapshot was taken after guest contexts had closed and cannot
be compared with its pre-capture RSS. `paint_cpu_ms` remains a historical field
name for elapsed painting time, not recording-only CPU usage.

## Reproduce

Start the separate lab as described in the [initial instructions](local-recording-spike.md#reproduce-and-inspect).
Use a new output directory to preserve prior evidence. Generate a long original
source before the continuous soak:

```sh
export LOCAL_RECORDING_OUTPUT="$PWD/tmp/local-recording-spike/final-soak-20261129"
node scripts/local_recording_spike/long-source.mjs

# In another terminal, start a dedicated browser with default background policies.
google-chrome-stable --headless=new --no-sandbox --disable-gpu \
  --disable-dev-shm-usage --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9259 \
  --user-data-dir="$PWD/tmp/local-recording-spike/final-chrome-20261129" \
  --autoplay-policy=no-user-gesture-required --mute-audio about:blank

# In the runner terminal:
export CHROME_DEBUG_URL=http://127.0.0.1:9259
PERSISTENT_HOST=1 SOAK_BACKGROUND=1 SOAK_CONTINUOUS_SOURCE=1 \
  SOAK_SECONDS=1800 SOAK_PARTICIPANTS=5 node scripts/local_recording_spike/soak.mjs
node scripts/local_recording_spike/validate-long.mjs
PERSISTENT_HOST=1 REPAIR_INPUT_REPORT="$LOCAL_RECORDING_OUTPUT/soak.json" \
  node scripts/local_recording_spike/repair-long.mjs

# Same long fixture; preferably run sequentially when measuring performance.
PERSISTENT_HOST=1 node scripts/local_recording_spike/background.mjs
node scripts/local_recording_spike/cases.mjs

node --test scripts/local_recording_spike/remux.test.mjs \
  scripts/local_recording_spike/observer.test.mjs scripts/local_recording_spike/webm.test.mjs
direnv exec . mix precommit
```

`crash-matrix.mjs` deliberately kills and restarts **only** the verified dedicated
normal-profile Chrome on port 9254, using `tmp/local-recording-spike/chrome`. Set
`PERSISTENT_HOST=1`, use a disposable output directory containing the original
fixture, and keep it separate from the soak process. It runs the 1/2/7-commit
matrix. `freeze.mjs` measures deliberate lifecycle suspension; its direct stop/save
path avoids depending on animation-frame pointer positioning after forced resume.

The runtime recorder, remuxer and recovery path need no Node or FFmpeg. Those tools
generate test input, control browsers and independently verify artifacts. Video
recording bytes stay in the browser until the user downloads them.

The lab's fixture-download link serves the server's startup output directory.
Automation selects the file from `LOCAL_RECORDING_OUTPUT` directly; restart the
server if the manual download link should serve a different fixture.
