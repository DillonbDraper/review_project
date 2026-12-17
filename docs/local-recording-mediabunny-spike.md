# Local recording with Mediabunny

Follow-up: [decoder metadata and end-bookmark fixes](local-recording-metadata-and-bookmark-fixes.md)
resolves both findings below using a version-pinned local library patch and the
owner's recovery policy. This document retains the original unpatched evidence.
The current lab also requires `npm run prepare:media` after installing its pinned dependency.

Research follow-up, 2026-11-29. This evaluates Mediabunny as the WebM export and
crash-recovery implementation, following the [background/recovery spike](local-recording-background-and-recovery-spike.md).
Recording remains excluded from the free [release contract](release-contract-v1.md).
This is a standalone loopback lab, not a production feature or scope change.

## Acceptance and current status

The owner asked to prioritize tab/focus changes. Browser lifecycle freezing and
OS sleep are outside this experiment's capture acceptance: either can stop
capture itself. Interruption markers and an advisory progress watchdog are
possible future UX; they cannot reconstruct missing frames/audio. No suspension
workaround was added.

The experiment requires playable, indexed WebM exports; working drawing/chat
bookmark seeks after reopening; continued moving source/camera content while
hidden; recovery of strictly committed chunks after browser-process termination;
and no whole-recording JavaScript buffer. Sampled event-to-recorded-frame error
must stay below 150 ms, hidden composition above 25 fps, and per-track packet
timestamps must increase. Five-person and solo background cases are separate.
Exact native-packet and audio-trimming preservation are checked separately from
playability. Passing a sampled check does not bound every possible timestamp.

**The capture, tab/focus and recovery gates pass on the tested paths. Full
production readiness remains open**, principally the Firefox Opus metadata issue
below, stop-boundary bookmark handling, and unverified browser/device coverage.
Mediabunny is a viable replacement for the bespoke container implementation;
the evidence does not justify calling the complete recording product ready.

The final run recorded **30 minutes and 1.874 seconds**, five simulated people
and an original 31-minute source. It included two nine-minute hidden intervals,
the second with source muted and every microphone off, guest device toggles,
guest leave/replacement, and restored foreground audio. It stopped and exported
normally. Startup hashes of the capture/export modules, driver, lockfile and
installed library still matched after completion.

| Check | Final observation |
| --- | --- |
| File | 438,824,685 bytes; 1280×720 VP8/Opus WebM |
| Bookmarks | All 36 reopened; maximum sampled event-to-recorded-frame error **55.3 ms** |
| Seek latency | p95/max **148.2 ms** |
| Video | 51,768 packets, **28.73 fps** against a requested 30; maximum packet interval **470 ms** |
| Finalization | **6.35 seconds** from Stop through final capture writes and indexed export |
| Indexes | 895 video keyframes and 895 clusters; Mediabunny SeekHead/Cues |
| Native journal parity | Every encoded packet, PTS/DTS, decoder configuration hash and packet side-data field matches the output |
| Audio | Source and all five tones present before/after the silent phase; exactly zero decoded RMS at 1,170 seconds |
| Storage | Largest capture write backlog 302,268 bytes; no quota failure or multi-second background capture gap |
| Long-tail damage | Removed 137 bytes from a separate journal view; discarded one incomplete video packet |
| Repair | **4.31 seconds**; all 81,798 retained packet hashes and timestamps match original per-track prefixes; all 36 bookmarks reopen; full decode clean |

The embedded clock resolves 10 ms. Event-to-presented-media-time error was at
most 74.8 ms and clock-versus-media-PTS error at most 35 ms. These measure
different things. Occasional frame stalls and an average below requested 30 fps
remain quality limits. The largest parser source request was 48,975 bytes and
largest output write 1 MiB. The runtime assembled no whole-recording JS buffer.

Renderer JS heap ranged about 17–51 MB, with 20.2 MB in the first sample and
35.3 MB in the last. Summed profile RSS grew from 4,437,908 to 4,761,872 KiB
(about 316 MiB), with all five simulated clients still present. Shared pages can
be counted repeatedly; these figures include conferencing, file delivery and
native storage. They do not prove bounded whole-browser memory or recording-only
resource cost.

See the [compact evidence](validation/local-recording-mediabunny-2026-11-29.json)
and [frame from the final silent hidden phase](validation/local-recording-mediabunny-2026-11-29.png).

## Integration

The isolated [package manifest](../scripts/local_recording_spike/package.json)
and lockfile pin **Mediabunny 1.66.5**, the registry release checked for this run.
Its two transitive dependencies are TypeScript browser API declarations, not
additional browser media engines. The installed package declares MPL-2.0; retain
its license/notices when packaging a distribution. No Mix dependencies or
production application bundles were changed. Registry audit reported zero known
vulnerabilities at test time; this is not a security audit.

The existing native Canvas/Web Audio/worker/MediaRecorder capture and strict
IndexedDB journal remain in place. The new [adapter](../scripts/local_recording_spike/mediabunny-remux.mjs)
uses Mediabunny's public APIs:

1. A `CustomSource` reads saved journal byte ranges. The shared journal reader
   materializes bounded bytes, avoiding the earlier Chrome BlobRegistry failure.
2. `Input`, restricted to WebM, reads track configuration and encoded packets.
   The adapter accepts one VP8/VP9 video track and at most one Opus audio track;
   unsupported codecs, unexpected tracks, missing chunks and empty declared
   tracks are refused.
3. Per-track `EncodedPacketSink` iterators feed encoded video/audio packet sources
   in interleaved timestamp order. Packet timestamps and data are passed through;
   no decoder, encoder or WebCodecs capability is needed for this remux.
4. `WebMOutputFormat` builds the container and indexes. `StreamTarget` sends
   position-aware writes to the OPFS writer, including header backpatches.
   The existing manifest and bookmark filtering use the retained video boundary.

The public [input documentation](https://mediabunny.dev/guide/reading-media-files)
and [output documentation](https://mediabunny.dev/guide/writing-media-files)
describe these extension points. The pinned package source is included by npm;
inspect that version when reproducing the metadata finding below.

Mediabunny's cache is set to 2 MiB and its output chunks to 1 MiB. Source stream
pulls copy at most 1 MiB, individual saved blobs are capped at 8 MiB, and parser
read requests exceeding 8 MiB fail visibly. Maximum actual requests/writes are
recorded in the export manifest. These are I/O limits, not a proof of bounded
total browser RSS: clusters, packet prefetch queues, native browser memory and
the cue index also consume memory. Journal offsets and seek indexes grow with
recording duration. OPFS, the journal and downloaded copies consume separate disk
space.

Mediabunny prefetches tracks concurrently. Extracting the former sequential
journal reader exposed a possible cache race: one read could return another
read's offset window. Each request now retains its own window through the await.
The [concurrency regression](../scripts/local_recording_spike/journal-source.test.mjs)
forces reads to resolve out of order and checks their returned bytes.

The handwritten WebM parser is retained as a historical/reference implementation
for independent comparisons; the lab's WebM runtime path imports Mediabunny.
Native MP4 output remains its existing browser-produced file path. **MP4 crash
repair, H.264/AAC encoding and general arbitrary-file conversion are not accepted
by this spike.**

The wrapper listens on **127.0.0.1:4495** for this run. It serves an exact
Mediabunny package asset path and explicitly listed lab modules. There is no
arbitrary node_modules directory exposure. No Phoenix router scope, pipeline or
`live_session` was added. Ordinary application requests still use their existing
authentication, including Hologram middleware.

## Completed short checks

- Chrome drawing/chat smoke: local capture, paused drawing, automated drawing
  message, backward source seek, download, fresh-context reopen and bookmark seeks.
- Native Chrome journal parity: every encoded packet, PTS/DTS, decoder configuration
  hash and packet side-data field matches the Mediabunny export.
- Native Chrome formats: VP8/Opus and VP9/Opus use Mediabunny; the supported native
  MP4 case uses the unchanged MP4 path. Explicit H.264/AAC was unsupported in this
  installed build. Deliberately slow preparation, storage quota failure and page
  reload recovery passed.
- Actual process crashes: solo capture, SIGKILL of the verified dedicated Chrome
  process after 1, 2 and 7 strict commits, restart of the same profile, recovery,
  reopen, indexed bookmark seek and clean full decode. Recovered durations were
  approximately 0.89, 1.89 and 7.00 seconds. All checkpointed chunks survived.
  This is not a machine power-loss test. Five-person capture is checked separately.
- Firefox: audible 12-second and silent 42-second hidden phases passed moving
  source/camera barcode checks, export/reopen, bookmark seeks and independent full
  decode. Its VP8/Opus format, slow preparation, quota-failure recovery and page
  reload recovery cases also passed. This is a short two-person fixture, not a
  Firefox five-person long soak.
- Headed Chrome: foreground capture, same-window tab selection, loss of focus to
  another window while still visible, and **six silent hidden minutes without a
  WebRTC connection** all sustained roughly 28–30 compositor fps. The preserved
  405-second export retains 13 bookmarks; every retained bookmark passed fresh
  seeks with moving source/camera barcodes. Native packet/configuration/side-data
  parity and clean full decoding passed. The independent validation records
  `pass-after-verifier-correction`, preserving the original verifier failure.
- Independent generated-media matrix: VP8/Opus, VP9/Opus and VP9 without audio,
  each complete and cut at five tail lengths. All **18 variants** retained every
  complete packet found by the separate reference parser. Per-track hashes and
  PTS/DTS match the original prefix, and all outputs decode cleanly. Awkward
  997-byte journal chunks force headers and payloads across durable boundaries.

## Audio metadata finding

The exact metadata gate **fails for native Firefox Opus**. Its recorded first
packet requires 312 skipped samples; the Mediabunny output signals 48. Both files
contain the same 717 audio packets with identical hashes and PTS/DTS, but FFmpeg
decodes 688,008 samples from the original and 688,272 from the remux: **264 extra
samples, or 5.5 ms at 48 kHz**. The native Chrome smoke passes this stricter gate.
Playable output and unchanged encoded packets do not establish identical decoded
audio trimming.

The independent FFmpeg-generated 2-second Opus fixtures expose both priming and
end-trim differences: 96,000 original samples become 96,624, **13 ms longer**.
The compatibility report explicitly records metadata differences rather than
calling these files sample-identical.

Inspection of the installed, unmodified library explains the finding. Its
Matroska reader rounds `CodecDelay` to the container timestamp resolution; the
writer derives a new codec delay from the first negative audio packet timestamp.
Firefox's first packet timestamp does not encode the complete decoder preskip.
The Opus header remains unchanged, but the new container delay changes how FFmpeg
trims decoded samples. Discard-padding information is also not carried by the
packet interface used here. No private library state or patched vendor bundle
was used to hide the difference.

This is a concrete production follow-up for faithful audio preservation. A fix
should preserve original decoder delay and end padding through the container
layer, then pass the existing native-journal comparison and decoded-sample tests.
Any adapter/upstream fix must avoid shifting recording timestamps. A hardcoded
Firefox offset would not cover arbitrary first-packet positions or other encoders.
The current evidence supports bookmark/capture viability, not an unqualified
sample-exact production acceptance.

## Evidence and test boundaries

Full artifacts are under ignored `tmp/local-recording-spike/mediabunny-20261129/`.
Directories retain failed setup/validation attempts as well as successful reruns:

- `smoke/`: initial conference-camera readiness failure before recording;
  `smoke-retry/`: successful smoke and exact Chrome journal comparison.
- `long/`: early capture stopped deliberately to harden concurrent journal reads;
  `final-long/`: final full-duration capture and follow-up validation.
- `crashes/`: first successful recovery initially flagged by the verifier's coarse
  null-output timebase; `final-crashes/`: unavailable dedicated browser endpoint;
  `crash-verified/`: a successful first crash followed by a conference setup failure;
  `crash-final/`: completed solo 1/2/7 matrix with direct increasing-DTS checks.
- `firefox-background/`: export succeeded but the profile lacked the expected
  native-download folder; `firefox-final/`: download-configured background results,
  the failed exact-metadata comparison and quantified Opus finding.
- `headed-focus/`: room setup failed before capture with missing Hologram component
  action targets; `headed-focus-final/`: headed solo focus/background verification.
- `chrome-cases/`, `compatibility/`: format/failure matrix and independent generated
  media comparisons.

The decoder verifier now retains variable-frame-rate timestamps with
`-fps_mode:v passthrough -enc_time_base:v demux` and independently checks input
packet DTS. Different muxers may interleave tracks differently; packet equality
is compared in each track's decode order, not by total cross-track file order.
Original failed reports remain available.

The headed verifier exposed a second driver issue: adjacent bookmarks can round
to the same target frame. A paused browser can reuse its already displayed frame
without another `requestVideoFrameCallback`, so waiting for that callback alone
incorrectly times out. The separate recheck seeks to a different position first,
then measures a new presentation for each bookmark. No video bytes were changed.
The original `focus.json` remains failed and `focus-validation.json` records the
independent checks. Its last direct phase probe occurred after the last video
PTS and was filtered by the existing manifest policy, leaving nine of ten phase
probes. Production should define clamping bookmarks at the stop boundary rather
than silently assuming every last-moment event has a later captured frame.

An isolated browser bundle of the adapter, built with the repository's existing
esbuild, is **211,553 bytes minified / 57,148 bytes gzip**. The lab directly serves
the unminified package bundle; this size check does not integrate production assets.

This machine is the same i7-12700KF Linux desktop with approximately 47 GiB RAM.
Chrome is 158.0.8127.36 and Firefox 160.0.1. GPU acceleration is disabled in the
Chrome experiments, and no background-throttling exemption flags are used.
Headed Chrome runs on a private Xvfb display; it is useful real-window lifecycle
evidence, not proof of physical desktop occlusion/minimization, laptop battery
behavior or OS sleep. Other lab browsers run concurrently, so these results are
not an isolated CPU/power benchmark. No Edge, Safari, physical cameras/microphones,
WAN/TURN or representative laptop acceptance follows.

## Reproduce

Install only the spike's pinned dependencies:

```sh
cd scripts/local_recording_spike
npm ci --ignore-scripts --no-audit --no-fund
```

From the repository root, use the original lab's disposable-database setup and
normal application assets. Start a separate loopback lab with
`LOCAL_RECORDING_PORT=4495`, and point drivers at
`LOCAL_RECORDING_APP=http://localhost:4495`. Use new absolute output directories
to preserve previous reports. The [earlier instructions](local-recording-background-and-recovery-spike.md#reproduce)
describe the source generator and dedicated browser launch flags.

```sh
export LOCAL_RECORDING_APP=http://localhost:4495
export CHROME_DEBUG_URL=http://127.0.0.1:9260
export LOCAL_RECORDING_OUTPUT="$PWD/tmp/local-recording-spike/mediabunny-new-run"
node scripts/local_recording_spike/long-source.mjs

PERSISTENT_HOST=1 SOAK_BACKGROUND=1 SOAK_CONTINUOUS_SOURCE=1 \
  SOAK_SECONDS=1800 SOAK_PARTICIPANTS=5 node scripts/local_recording_spike/soak.mjs
node scripts/local_recording_spike/validate-long.mjs
PERSISTENT_HOST=1 node scripts/local_recording_spike/journal-integrity.mjs
PERSISTENT_HOST=1 REPAIR_INPUT_REPORT="$LOCAL_RECORDING_OUTPUT/soak.json" \
  node scripts/local_recording_spike/repair-long.mjs

node --test scripts/local_recording_spike/mediabunny-remux.test.mjs \
  scripts/local_recording_spike/journal-source.test.mjs \
  scripts/local_recording_spike/remux.test.mjs \
  scripts/local_recording_spike/observer.test.mjs scripts/local_recording_spike/webm.test.mjs
direnv exec . mix precommit
```

`focus.mjs` requires headed Chrome on an isolated display, a long original source,
and `FOCUS_PARTICIPANTS=1 FOCUS_SILENT_SECONDS=360` for the six-minute solo case.
The original driver can time out at adjacent equal-target bookmarks; preserve
its capture report, run `recheck-bookmarks.mjs` with
`RECHECK_INPUT_REPORT=.../focus.json RECHECK_OUTPUT_NAME=bookmark-recheck-fresh-seeks.json`,
then `validate-focus.mjs` to independently validate the same artifact.
`crash-matrix.mjs` is restricted to the verified disposable Chrome profile on 9254.
Firefox must have native downloads configured to the output directory's
`downloads/` subdirectory. `journal-integrity.mjs` can select a Firefox background
case with `INTEGRITY_INPUT_REPORT=.../background.json INTEGRITY_CASE_INDEX=0`;
it searches only that dedicated profile's test containers. Retain its failed
exact-metadata result until the audio issue is resolved.

The focused Node suite passes **12 tests**. The final `mix precommit` passes
**523 Elixir tests**. `summarize-mediabunny.mjs` regenerates the compact evidence
from the full reports; it deliberately records `production_ready: false` and
retains the failed exact Firefox audio-metadata gate.
