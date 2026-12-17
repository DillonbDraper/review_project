# Browser-local session recording spike

The current lab uses the later [Mediabunny follow-up](local-recording-mediabunny-spike.md).
Run `npm ci --ignore-scripts` in `scripts/local_recording_spike` before starting it.
Then run `npm run prepare:media` for the later
[metadata/bookmark fixes](local-recording-metadata-and-bookmark-fixes.md).

Follow-up: [background execution and WebM recovery](local-recording-background-and-recovery-spike.md)
records the 2026-11-29 changes and validation. Measurements below describe the
initial 2026-11-28 implementation; the lab code has since advanced.

Explored 2026-11-28, America/Chicago; some machine reports have 2026-11-29 UTC
timestamps. This is future-product research. The [release contract](release-contract-v1.md)
still excludes recording from the free release. No production recording feature,
route, dependency, migration, YouTube downloader, or release-scope change is included.

## Recommendation

Continue with browser-local recording, using foreground VP8/Opus WebM as the
initial reference implementation. The central idea works: capture the host's
composed review, mix the source and conference audio, save incrementally on that
device, and attach message IDs and drawing IDs to recording-relative bookmarks.
Downloaded video and JSON bookmarks can be reopened without the original room.

The hardest remaining questions are background execution, complete container
finalization/recovery, output compatibility, and performance on ordinary hardware.
Timestamp linking itself is no longer the largest uncertainty. These measurements
justify another focused spike; they do not establish production readiness.

## What the lab does

The standalone [lab](../scripts/local_recording_spike/index.html) embeds the real
application in a same-origin iframe. A development-only wrapper serves it at
`http://localhost:4494/__local_recording/`. Ordinary requests delegate to the
existing endpoint. There are **no changes to Phoenix router scopes, browser
pipelines or live sessions**. Existing login routes and Hologram authentication
middleware continue to apply to the embedded workspace and room commands. The
wrapper is loopback-only, refuses nondevelopment environments, and requires a
disposable `review_recording_spike_*` database. Its test-host login helper is
available only in this explicitly started research process.

Recording uses a 1280×720 canvas: a 960×540 source/drawing area, five camera slots,
and a visible recording clock. This fixed research composition is not a proposed
product design. It currently accepts **shared local-file video only**. YouTube
and Slippi recording were not implemented or measured.

The [recorder](../scripts/local_recording_spike/recorder.mjs) copies the actual
video and drawing canvas, and observes the application's existing microphone and
received WebRTC audio tracks. Web Audio produces one stable mixed audio track;
canvas capture produces one stable video track. Device changes replace mixer
inputs rather than altering MediaRecorder's track set. Recording does not request
additional camera/microphone capture or stop application-owned tracks. The
observer hooks native prototype methods without replacing WebSocket or
RTCPeerConnection constructors. A production integration should supply explicit
application events and media access instead of this research instrumentation.

MediaRecorder creates roughly one-second chunks. The [store](../scripts/local_recording_spike/storage.mjs)
commits each chunk and checkpoint metadata together in IndexedDB, using strict
durability in the final version. Pending writes are serialized and capped at
8 MiB; excess backlog or storage failure stops recording visibly. Finalization
reads one chunk at a time into an origin-private filesystem (OPFS) file, then
uses ordinary browser downloads for the video and its JSON bookmarks. There is
no JavaScript array accumulating the entire recording.

The runtime recording/export path uses no Node, CDP, server muxer, FFmpeg, or
media upload. Those tools automate the experiments, generate original synthetic
input, and independently decode/probe the results. Normal application signaling,
chat and original-file sharing continue to use their existing transports.

## Timestamp meaning

Each recording has its own monotonic origin, established immediately before
`MediaRecorder.start()`, **after** initial local-storage preparation. Each new
chat or automated drawing message records:

- Its ID, room sequence and original server UTC timestamp.
- The recorder's local receipt time relative to that origin.
- The current source-media position, plus drawing ID/position where available.

The manifest also distinguishes when a drawing first becomes visible from when
its automated chat message arrives. Reopening an already observed drawing has a
separate `drawing_revisited` bookmark in the final code. A production chat item
can offer “message posted” and “drawing started” as distinct seek destinations.
These should not be collapsed: saving a drawing can happen seconds after drawing
and discussion begin. The [earlier server-muxing spike](recording-timestamp-spike.md)
demonstrated that distinction too.

For this native recorder, bookmarks describe **the host's rendered experience and
local receipt of messages**, not exact server acceptance or another participant's
experience. Subtracting server UTC timestamps from a client wall-clock start would
reintroduce clock skew and network delay. Keep server timestamps for ordering and
provenance, and use the recorder's event-to-media mapping for seeks. Separate
recorders would have separate positions for the same message ID. Existing chat
history is not retroactively assigned positions by this prototype.

Recording time keeps increasing while the source pauses or seeks backward. Thus
several discussions of source second 12 can have different recording offsets.
Source replacement, navigation and explicit room end/restart stop this capture;
multi-source/segmented session handling remains future work.

We found and fixed a significant start-time bug: counting storage preparation as
recording time could shift bookmarks about 1.6 seconds ahead of the video under
load. A deliberate 900 ms preparation delay now passes the final regression
within 7 ms of the independent recorded clock. The fix sets the origin after
preparation rather than widening the acceptance threshold.

## Measured results

Compact retained evidence: [validation JSON](validation/local-recording-2026-11-28.json).
The [lab screenshot](validation/local-recording-lab-2026-11-28.png) shows a saved
synthetic recording reopened with its bookmarks. Larger raw reports and downloaded
media remain under ignored `tmp/local-recording-spike/` directories on this machine.

All measurements used synthetic canvas cameras and generated tones, with actual
browser WebRTC, playback, MediaRecorder, storage, downloads and file reopening.
Chrome was headless on Linux with GPU disabled, on an i7-12700KF/20 logical CPUs
and approximately 47 GiB RAM. These are not physical-device, WAN/TURN, laptop,
Safari, Edge, or cross-platform acceptance results.

| Experiment | Observed result | Scope |
| --- | --- | --- |
| Five-participant foreground run | 1,801.64 s; 435.75 MB; all 31 downloaded/reopened bookmarks passed, maximum recorded-clock error 33 ms | Chrome 158.0.8127.36; private browser contexts; earlier prototype revision |
| Final viewer opens the long recording | All 31 seeks passed again; seek latency 22–178 ms, p95 177 ms | Fresh Chrome context; automation/open-to-metadata took 414 ms on this machine |
| Long-run writing/finalization | Largest pending write 354,781 bytes; Stop to ready file 2.29 s | Does not include download-prompt/user interaction time |
| Long-run frame delivery | 52,636 canvas paints; 50,505 encoded video packets, approximately 28.0 fps; largest paint gap 366.6 ms | Requested rate was 30 fps; sustained encoded 30 fps was not achieved |
| Final normal-profile exercise | 61.14 s, 15.80 MB; camera/mic off/on and guest leave/replacement; both reopened bookmarks within 16 ms | Two participants; persistent host; final timing/storage/observer changes |
| Final drawing/chat exercise | 9.75 s; five reopened bookmarks within 20 ms; paused drawing, save, resumed playback and backward source seek | Two participants; final code; measured short seeks took 30–165 ms |
| Mixed audio | Decoded source 220 Hz plus host 440 Hz and guest 660 Hz; pausing the source removed its tone while voices continued | Fixed synthetic levels; no speech intelligibility, echo or clipping acceptance |
| Source audio/video alignment | Six flash/beep pairs; audio followed video by 24–45 ms | Includes 20 ms audio-analysis windows/filter delay; not a long-run drift bound |
| Offline replay | Downloaded files reopened and bookmarks sought after network disabled | Viewer page was loaded before going offline; no installable offline app was built |
| Storage exhaustion | Injected QuotaExceededError stopped capture visibly and retained committed chunks | Controlled failure injection, not an actually filled disk |
| Reload recovery | Unclean page reload recovered previously committed chunks and bookmark seeks | Both Chrome and an earlier Firefox prototype |
| Browser-process termination | Four of four committed chunks survived a dedicated normal-profile Chrome SIGKILL/restart; recovered ~4.09 s prefix reopened and sought | **Partial:** FFmpeg also reported premature EOF; clean crash repair is unresolved |
| Hidden tab | Zero new composed video frames during a measured 6.52 s hidden interval | A blocking limitation for promises of uninterrupted background recording |

The long run deliberately toggled a guest's devices at about 601 seconds and
replaced a guest at about 1,201 seconds. It had four progressing inbound video
streams, but an early observer version left one camera tile waiting/black until
the first device toggle. It therefore does **not** prove five visible camera
pictures throughout. The final observer preserves native constructors, and final
short runs require visible camera tiles before starting.

The long run also preceded strict transaction durability and the preparation-clock
fix. The final normal-profile exercise, delayed-preparation regression and separate
process-crash experiment cover those changes; a full final-revision, normal-profile
five-person soak has not been completed. An attempted normal-profile 30-minute
controller terminated with SIGTERM after roughly 90 seconds. Browser recording
continued independently, but guest private contexts disappeared and it became a
one-participant partial observation, not another successful five-person soak.

The long run's renderer JavaScript heap varied approximately 17–61 MB and ended
below its 15-second sample (29.9 MB versus 41.0 MB). That is encouraging evidence
against accumulating the whole recording in JS. **It does not establish bounded
whole-browser memory.** Summed profile-process RSS increased from 4,622,092 to
6,007,176 KiB; shared pages can be counted multiple times and private storage,
native allocations, other tabs and caching contribute. The short persistent run's
RSS sum grew too. A controlled recording-on/off comparison is still needed.
`paint_cpu_ms` is wall time inside painting, despite its historical field name;
renderer/profile CPU samples include conferencing and playback. Exited guest
processes also complicate before/after CPU totals. No recording-only CPU cost or
ordinary-laptop headroom is claimed. Long-run source dropped-frame counters were
not captured correctly and cannot be inferred from the recorder's paint count.

## Formats and container work

Capability results are empirical for these installed builds, not general browser
compatibility promises. Support flags were followed by actual encode/export tests.

| Requested native format | Chrome 158 Linux | Firefox 160.0.1 Linux |
| --- | --- | --- |
| VP8/Opus WebM | Recorded, downloaded and reopened | Recorded, downloaded and reopened in earlier short cases |
| VP9/Opus WebM | Recorded, downloaded and reopened | Unsupported in this build |
| H.264/AAC MP4 | Unsupported by MediaRecorder in this build | Unsupported in this build |
| Generic MP4 | Recorded **VP9/Opus in MP4**, confirmed by ffprobe | Unsupported in this build |

An `.mp4` extension therefore does not establish the conventional H.264/AAC
compatibility users may expect. Separate WebCodecs probes actually encoded 30
H.264 frames, but its AAC encoder was unsupported here; Opus encoding worked.
This suggests another possible encoding path, not a completed H.264/AAC muxer.
[WebCodecs](https://www.w3.org/TR/webcodecs/) exposes codecs rather than a full
container authoring/export pipeline.

Chrome's captured WebM needed a bounded EBML Duration-header fix for convenient
seeking after reopening. [webm.mjs](../scripts/local_recording_spike/webm.mjs)
adds/updates Duration using TimestampScale, reads at most 128 KiB of the first
chunk, and leaves encoded media unchanged. It refuses indexed or CRC-protected
headers and unsafe layouts. Firefox's indexed output was deliberately left
unpatched and normal short-file seeking worked. Native MP4 was left untouched.
The [Matroska element definitions](https://www.matroska.org/technical/elements.html)
describe Duration and the indexing structures involved.

This is a duration fix, **not a general muxer, cue/index builder or truncated-file
repair implementation**. The [MediaStream Recording specification](https://www.w3.org/TR/mediastream-recording/)
does not require each individual dataavailable chunk to be independently playable.
Checkpoint times describe chunk receipt, not an independently verified final
decodable sample. Recovery must be tested for each container, codec and failure
point. The real process-kill test's EOF warning is retained as a partial result.
Long-file seek latency across other players, keyframe spacing and proper indexing
still need investigation; the fast seeks measured in Chrome do not settle those
issues.

Firefox evidence is limited to short format/quota/reload experiments on an earlier
revision. A longer Firefox attempt failed during workspace/invitation setup,
before recording, and guest local-file delivery was not validated in its recording
cases. A forced Chrome page-freeze experiment timed out during Runtime.evaluate;
it supplies no successful freeze/resume result. Normal hiding was measured
separately and clearly froze the video.

## Persistence and product implications

The browser working copy is not the user's permanent archive. Clearing site data,
private browsing disposal, eviction or lost storage can remove it. OPFS is required
by this exporter. It currently retains IndexedDB chunks plus an OPFS export, and
downloaded files add another copy; allow for more than the final video's size.
There is no working-copy deletion UI, retention policy, storage reservation, or
guarantee against a full-disk failure during finalization. Save both downloaded
files to keep the timestamp mapping. The manifest/video pair is matched only by
size in this lab, not cryptographically or by an embedded recording identifier.

A warning currently appears when the tab becomes hidden, and visibility events
are bookmarked. That makes the gap observable but does not prevent it. Users
reasonably switch windows during long sessions, so a production “keeps recording”
promise requires another design or a clearly chosen foreground-only policy.
OS sleep, browser suspension and disk exhaustion remain separate failure modes.

The next experiments, in order, should be:

1. **Resolve background behavior.** Test a worker-based compositor/encoder with
   real track transfer and actual hidden/minimized windows. Measure whether source
   decoding and camera delivery continue too. A worker alone is not proof. If this
   cannot be made dependable, evaluate an explicit pause/stop-on-hidden policy or
   an optional desktop capture helper, rather than silently exporting frozen video.
2. **Use a complete local container pipeline.** Compare native recording followed
   by browser-local remuxing with a maintained browser muxer/WebCodecs path. Measure
   cue/keyframe seeking near the end of an hour-long file, write speed, peak memory
   and recovery after termination at many chunk boundaries. Keep media on device.
   Select the actual output codecs alongside the container.
3. **Repeat a final-revision normal-profile soak on representative machines.**
   Use five visible physical cameras/microphones, 30–60 minutes, speech, screen
   changes, guest replacement, recording-on/off controls, and per-process memory.
   Then exercise current Edge, Firefox and Safari on their actual platforms.

Packaging bookmarks with the video in one user-manageable local session bundle
would reduce accidental separation. That is worth exploring after the lifecycle
and container questions; no permanent archive or paid entitlement behavior has
been selected here.

## Reproduce and inspect

Requires the existing project environment, local PostgreSQL, Node 24, Chrome,
and FFmpeg/ffprobe for synthetic input and independent validation. No dependencies
were added. Use a dedicated browser profile and new output directories for runs
whose evidence should be preserved. The default scripts overwrite their named
report in the chosen output directory.

```sh
export PGDATABASE=review_recording_spike_browser_20261128
export LOCAL_RECORDING_OUTPUT="$PWD/tmp/local-recording-spike/run-20261128"
export CHROME_DEBUG_URL=http://127.0.0.1:9254

mkdir -p "$LOCAL_RECORDING_OUTPUT"
direnv exec . mix ecto.create --no-compile
direnv exec . mix ecto.migrate --no-compile --quiet
# In a fresh checkout, build normal assets first: direnv exec . mix assets.build
node --input-type=module -e 'import {generateSource} from "./scripts/recording_spike/compose.mjs"; await generateSource(process.env.LOCAL_RECORDING_OUTPUT+"/fixture.mp4");'

# Terminal 1: standalone research endpoint, default port 4494.
HOLOGRAM_START=1 direnv exec . mix run --no-compile --no-start --no-halt scripts/local_recording_spike/server.exs

# Terminal 2: dedicated synthetic-test browser; leave normal browser profiles alone.
google-chrome-stable --headless=new --no-sandbox --disable-gpu \
  --disable-dev-shm-usage --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9254 \
  --user-data-dir="$PWD/tmp/local-recording-spike/chrome" \
  --autoplay-policy=no-user-gesture-required --mute-audio about:blank

# Terminal 3: foreground functional checks, formats, failures, audio and visibility.
node scripts/local_recording_spike/smoke.mjs
node scripts/local_recording_spike/cases.mjs
node scripts/local_recording_spike/behavior.mjs
node scripts/local_recording_spike/capabilities.mjs

# Final-revision normal-profile soak. Not claimed as already passing for 30 minutes.
PERSISTENT_HOST=1 SOAK_SECONDS=1800 SOAK_PARTICIPANTS=5 node scripts/local_recording_spike/soak.mjs

node --test scripts/local_recording_spike/observer.test.mjs scripts/local_recording_spike/webm.test.mjs
direnv exec . mix precommit
```

For flash/tone alignment, use a **separate output directory** with `sync.mjs`; it
generates its own different `fixture.mp4`. The lab's fixture-download link serves
the server's output directory, so restart the server if that path changes.

For manual inspection, open the lab in a regular browser. “Sign in as test host”
opens the normal confirmation form; complete sign-in, create a room, and choose
an original local video (or the generated video from the download link). Enable
devices with the ordinary workspace controls. Click Record, interact, Stop, then
save both files. Select both in “Open a saved video and its bookmarks together”
and click a bookmark. This flow needs no debug protocol or automation process.
Normal devices are used for manual capture; synthetic-device installation belongs
only to the automation preloader.

`crash-recovery.mjs` is a separate two-phase test: `--interrupt` deliberately kills
the verified dedicated 9254 browser process after four strict commits, then the
same profile must be restarted before running it without that flag. It requires
`PERSISTENT_HOST=1`, checks the profile command line, and must never be pointed at
a regular browsing session. No general process-kill command is part of normal use.

Final checks: **523 Elixir tests passed via `mix precommit`; seven focused Node
tests passed.** The HTTP tests cover the lab's trailing-slash redirect/serving
behavior. Browser evidence retains both successful checks and the limitations
described above.
