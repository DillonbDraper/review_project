# Bounded Firefox recording timestamp repair

Research follow-up, 2026-11-30. This does not enable recording in the application
or change the first-release contract. Native capture and the original recording
journals remain unchanged. The existing remuxer still preserves timestamps by
default; repair is an explicit experimental export option.

## Approach

`remuxWebM(source, writer, {timestampPolicy: "bounded-video-ms-v1"})` separates
equal native VP8 video timestamps during the existing Mediabunny remux. The pinned
WebM writer rounds timestamps to integer milliseconds, so submillisecond nudges
would not reliably survive export.

An equal run at `1000, 1000, 1033 ms` becomes `1000, 1001, 1033 ms`. A three-frame
run can use `1000, 1001, 1002 ms`. The default maximum adjustment is 2 ms per
affected frame. All real recordings in this experiment require only 1 ms.

- Keep encoded payloads, packet order, keyframes, audio timestamps, decoder
  configuration and packet side data. Do not decode/reencode or drop video frames.
- Buffer at most three equal-timestamp packets and one following packet under
  the default bound. The existing bounded input/output paths remain in use.
- Require space before the following distinct timestamp. Leave that following
  timestamp and all later distinct timestamps unchanged; preserve genuine gaps.
- Refuse backwards timestamps, non-millisecond video input, excessive duplicate
  runs, crowded runs, duplicate runs at EOF, and unqualified codecs. The policy
  is restricted to VP8. Refusing a repair must not overwrite the original file.
- Keep bookmark objects, original event times, seek targets and unavailable
  status unchanged. Only export filename, byte count and repair metadata change
  in the copied sidecar. Repairing again makes no further timestamp changes.

The repair code is separate from the existing local Mediabunny Opus metadata
patch. No new external dependencies or additional library patches are needed.

## Experiment

The file harness reads seven retained recordings: the webcam-free Firefox
background run, camera-enabled Firefox, the long native Firefox capture,
five-participant direct capture, two actual crash-recovered recordings, and a
Chrome control without duplicate timestamps. Re-exports are separate files.
Historical validation reports are retained rather than relabeled as passes.

Independent FFprobe checks compare every encoded packet's SHA-256, side data,
PTS/DTS and decoder configuration. Full FFmpeg decoding compares every decoded
video frame hash and all decoded audio samples. Only the *original file's
discarded diagnostic output* gets a frame-index clock to permit hashing duplicate
timestamps. Repaired files must decode using their actual exported timestamps,
without that workaround. Original files are hashed again to check preservation.

The raw native capture has `eng` language tags that the existing remuxer omits.
The first broad track-metadata comparison flagged this difference. A separate
preserve-only control establishes that timestamp repair adds no further change;
decoder configuration remains identical. This pre-existing container metadata
behavior is recorded separately, not attributed to timestamp repair.

The browser harness serves the existing research lab on loopback with a blank
workspace and disposable headless Firefox/Chrome profiles. It reopens repaired
files with copied sidecars, clicks each available bookmark, checks the presented
frame timestamp and encoded recording clock, and verifies unavailable bookmarks
remain disabled. Each browser also remuxes the original eight-minute recording
into OPFS using the shared repair code, then reopens it and repeats its bookmark
checks. This is an export/readback experiment, not a new hardware/capture test.
Chrome's old recording already failed content quality, so its no-op file check
does not claim to resolve its original bookmark/content failures.

Synthetic tests cover duplicate pairs/triples, genuine long gaps, unsafe repair
refusals, full native fixture export, five truncation depths, default preservation,
repeat-repair idempotence and failed-output removal.

## Results and limits

**Bounded timestamp repair passes; existing cross-browser bookmark accuracy
failures remain separate.** All seven file comparisons pass. There are 47,194
video packets/decoded frames, and 19 duplicate timestamps across five files.
Every adjustment is exactly +1 ms. Repaired files have no equal or backwards
timestamps and pass full strict decoding without replacing the output clock.
All encoded payloads, side data, decoded frame hashes, decoded audio samples,
audio timestamps and final native timestamps match the originals. Both files
without duplicates remain unchanged at the packet/timestamp level.

| Retained recording | Video packets | Repaired timestamps |
| --- | ---: | ---: |
| Firefox webcam-free/background | 11,804 | 12 |
| Firefox camera-enabled | 4,077 | 4 |
| Firefox long native capture | 19,672 | 1 |
| Firefox five-participant direct | 3,524 | 1 |
| Firefox actual 3-GiB crash recovery | 5,160 | 0 |
| Firefox earlier crash recovery with lost media | 994 | 1 |
| Chrome no-duplicate control | 1,963 | 0 |

Firefox 160.0.1 passes all 206 available bookmark seeks across the six Firefox
files. Its in-browser remux of the original 94.9 MB, eight-minute recording takes
about 811 ms on this host and passes another 37 bookmark seeks. Chrome
158.0.8127.36 completes that same in-browser remux in about 645 ms. These are
single warm-host measurements, not weaker-machine export benchmarks.

Chrome passes 116 strict seeks across three files, but times out in the strict
presentation test for three other files, including the 3-GiB recovered export
that needed no timestamp repair. **Untouched originals reproduce those same
three failures.** At one webcam-free bookmark, the target is 76,700.1 ms and
Chrome presents the frame at 76,437 ms, inside an existing 265 ms capture gap.
The first timestamp adjustment in that file is at 118,925 ms. The direct and
recovered recordings likewise have gap targets outside the 150 ms tolerance.

A separate Chrome comparison visits all 90 available bookmarks across those
three original/repaired pairs. Every returned frame has identical RGBA SHA-256
and an identical presentation timestamp before and after repair. This establishes
seek-behavior equivalence; it does **not** turn the strict accuracy failures into
passes. The first comparison driver attempt stalled when its fixed preroll
coincided with the previous seek position. The corrected driver requires a
distinct preroll; both attempts are retained.

The bookmark whose media was lost remains present and unavailable. All bookmark
objects and seek targets are preserved. Original recordings are unchanged, and
normal timestamp preservation remains the default. All owned browser/server
processes are stopped. JavaScript regression checks pass **108 tests** and
`mix precommit` passes **523 Elixir tests**.

See the [validation artifact](validation/local-recording-timestamp-repair-2026-11-30.json)
for final file/browser results and verification counts. Raw evidence and original
attempts are under `tmp/local-recording-spike/timestamp-repair-20261130/`.

This policy addresses rare equal timestamps in the tested native VP8 recordings.
It does not recover missing frames, fill suspension gaps, improve source-switch
cadence, fix stereo/mono cancellation, qualify YouTube permissions, or make the
earlier weak-machine Chrome capture pass. Broader player/editor imports, Safari,
VP9 and pathological streams remain unqualified. Production integration still
needs an explicit failure/fallback path when a file cannot be repaired within
the bound; the original journal must remain available.

## Reproduction

```sh
node --test scripts/local_recording_spike/timestamp-repair.test.mjs \
  scripts/local_recording_spike/mediabunny-remux.test.mjs
node scripts/local_recording_spike/timestamp-repair-harness.mjs \
  tmp/local-recording-spike/timestamp-repair-20261130/cases.json \
  /tmp/recording-timestamp-repair-fresh
node scripts/local_recording_spike/timestamp-repair-browser.mjs \
  /tmp/recording-timestamp-repair-fresh/report.json \
  /tmp/recording-timestamp-browser-fresh
```

Use fresh output directories. The archived cases file selects local recordings
from prior spikes and is not a portable media fixture. FFmpeg/FFprobe are test
tools; neither is required by the browser remuxer. The browser driver owns and
stops its loopback server and disposable browser processes.
