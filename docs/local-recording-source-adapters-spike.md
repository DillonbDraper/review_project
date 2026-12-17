# Slippi recording adapter and controlled cross-origin capture

Follow-up: [animated singles pacing and memory](local-recording-singles-spike.md)
fixes the duplicate pacing gate and deep reactive replay storage, then passes a
30-minute singles capture. The original measurements below remain historical
results for the original adapter; doubles recording is still unqualified.

Status: feasibility demonstrated, with performance and platform qualification
still open; 2026-11-29. This is isolated research. The first release still has
**no recording**. No recording interface, Phoenix route, router pipeline or
LiveView session was added to the deployed app. Hologram continues to use its
existing authentication middleware.

The requested “controller capture harness” is interpreted here as the controlled
cross-origin capture harness in [the expansion plan](local-recording-source-expansion-plan.md).
This does not record physical gamepad inputs.

## Conclusion

Slippi can supply pixels to the existing local recorder independently of the
visible tab's animation callbacks. The exported video includes replay geometry,
drawings and participant tiles; chat/drawing bookmarks reopen and seek in a
fresh viewer. Five-person hidden-tab recording, native packet preservation and
recovery of a damaged journal tail are demonstrated.

This is **not production performance acceptance**. The 30-minute generated
positional replay averaged 26.2 fps hidden but 23.0 fps during its six-second
return to the foreground. The final real-doubles adapter averaged 23.8 fps hidden
in an isolated short test. Both missed the harness's 24 fps phase floor; their
raw reports remain failures. Whole-browser heap also grew during the long test.
There is no locked 30 fps, 60 fps, unlimited-duration or minimum-hardware claim.

The controlled cross-origin harness proves Chrome can capture owned iframe
pixels/audio through a user-approved tab stream. It does not establish actual
YouTube capture permission or behavior. Firefox lacks the required Region Capture
APIs in this test and receives an explicit unsupported result.

## Adapter and pipeline

`createReplayPlayer.captureFrame()` explicitly paints the authoritative replay
position and returns the live SVG, source ID, 60 Hz array frame index and position.
`ReviewPlaybackNative.captureReplayFrame()` exposes it only for a ready, current
Slippi resource. A regression test advances it without running rAF, then exercises
pause, seek, end clamp and disposal. These two accessors are the only changes to
production application JavaScript.

The research consumer copies the SVG synchronously before yielding. It pins
960×540 dimensions and SVG default paints, copies the current renderer's class
paint styles, resolves CSS Color 4 colors through a native one-pixel Canvas, and
normalizes the producer's HUD `scaleY(-1)` to an equivalent SVG transform.
Unsupported new CSS transforms fail visibly. Static class paints/colors are
cached per source. Canvg paints directly into a persistent Canvas; paused replay
frames reuse that canvas. Playback authority, seeks, room transport and the
approximate visualization remain the actual app's implementation. Slippi has no
game audio in this application.

A worker sends approximately 30 ticks/second with at most one outstanding tick.
The main thread acknowledges only after asynchronous composition finishes, so
slow raster work cannot accumulate an unbounded queue. The compositor adds the
actual drawing canvas and five conference tiles to a 1280×720 frame. Existing
MediaRecorder VP8/Opus capture, strict IndexedDB journal commits, patched
Mediabunny 1.66.5 packet remuxing and OPFS export handle persistence. No recording
media is uploaded to the application server.

Recording time remains separate from replay time during pause and backward seek.
A 30 fps target samples a 60 Hz replay; it cannot preserve every replay frame.
Array index zero corresponds to Slippi raw frame -123. Research-only binary frame
and recording-clock markers, plus geometrically thinned RGB references (at most
64), permit independent checks of the actual saved video.
The generic seek checker's legacy decoded `source_seconds` field assumes the
local-video fixture's barcode and is not meaningful for Slippi. Replay freshness
is verified using the separate replay-frame marker in the file-only validator.

## Measured evidence

The compact [validation report](validation/local-recording-source-adapters-2026-11-29.json)
links measurements to raw files under
`tmp/local-recording-spike/source-adapters-20261129/`.

| Check | Observed result |
| --- | --- |
| Long Slippi capture | Five synthetic mesh participants; 1,800 seconds continuously hidden; total saved duration 1,820.509 s; 417,441,254-byte WebM. |
| Long phase rates | Foreground 27.14, paused 29.13, hidden 26.20, restored 22.96 fps. **Benchmark failed** at restored phase; exported file remains complete. |
| Independent full-file decode | Clean FFmpeg decode; 47,680 video packets; overall encoded 26.19 fps. |
| Frame cadence | Median 34 ms, p95 62 ms, maximum 819 ms between video packets. Visible stutter is possible. |
| Fresh-viewer bookmark seeks | 14 chat/drawing/system/probe bookmarks; maximum measured event-to-video-clock error 60.4 ms. Normal tail bookmark clamps to final available frame. |
| Actual saved source/cameras | 19 independent FFmpeg samples throughout the file pass source RGB/frame checks and all five camera-clock freshness checks. |
| Native journal versus export | All 30,341 Opus and 47,680 VP8 packet hashes, PTS/DTS, decoder configuration and packet side data match exactly. |
| Whole decoded audio | All 87,382,080 mono 48 kHz samples match before/after remux, SHA-256 `063af2662b8d3c13e137ab0bc1ad4e447b9059d017db0547e5350fa0284e09ce`. All five distinct voice tones are present near start/end. |
| Damaged-tail recovery | A copy with 137 input bytes removed remuxed in 4.07 s; 78,020 of 78,021 packets retained with exact original per-track hashes/timestamps; clean full decode and reopened seeks. This is simulated truncation, not a new 30-minute process-crash test. |
| Recovered tail bookmark | Original bookmark retained, `seek_status: unavailable`, `seek_ms: null`; earlier bookmarks remain available, matching the owner's decision. |
| Replay-only silent capture | Six minutes continuously hidden with no devices/peers; total 380.217 s; clean decode, digital silence, source motion and reopened bookmarks pass. |
| Final visual fidelity | Firefox 160.0.1, three real singles/doubles/platform fixtures plus all six competitive stages: nine passes. Mean RGB error against native SVG 0.057–0.185 out of 255. |
| Final real doubles + five participants | Complete 59.462 s export; foreground 26.36, paused 27.47, hidden 23.77 fps. **Benchmark failed** below 24 fps; file/bookmark checks are reported separately. |
| Final real-doubles file checks | Clean full decode, 19 saved source/camera samples pass, all five voice tones present; 11 reopened bookmarks with maximum event/frame error 53.9 ms. Overall encoded 24.42 fps does not override the failed hidden-phase floor. |
| Controlled source A/V pulse check | 24 unfocused one-second samples while capture advances; 13 detected flashes align with source beeps within 87 ms. One beep near the fixture's loop boundary lacks a detected flash; loop continuity is not qualified. |
| Automated checks | 67 JavaScript tests; `mix precommit`: 523 Elixir tests, compilation and formatting pass. |

The long fixture contains 111,600 generated frames with Ice Climbers/Nana and
Zelda positional fallback geometry. It does **not** prove 30-minute rich
character animation. Actual animated fixture geometry is exercised separately.
The synthetic fixture omits meaningful match-timer metadata, so its native HUD
timer is invalid; timing assertions use the independent barcodes, not that HUD.
The earlier real-doubles bitmap path passed an 85-second five-person test but
was subsequently rejected after sustained performance declined.

Long-run implementation hashes were checked unchanged before the final
stylesheet and display-audio follow-ups. Those follow-ups have their own final
short/fidelity/audio checks; the report does not present the final source bytes
as 30-minute tested. A concurrent final short run averaged 22.35 fps hidden; a
separate isolated repeat averaged 23.77. Neither is relabeled a pass.

The monitor observed all five camera tiles throughout, with at most 62 retained
RGB references. Measured heap grew from approximately 265 MB at 81 seconds to
673 MB at 1,791 seconds, peaking at 738 MB between samples. This includes the app,
large replay and fixtures; the cause is not isolated. Bounded mux I/O and a bounded
frame queue do not establish bounded whole-browser memory. Normal long export
finished approximately 8.25 seconds after Stop.

## Controlled capture and audio

The lab at `localhost` embeds its owned video from `127.0.0.1`. Direct iframe DOM
access throws `SecurityError`. Native `getDisplayMedia` obtains a selected-tab
stream and Region Capture crops the iframe's containing region. Preview is
outside the crop. No actual YouTube video, yt-dlp, extraction API or private
iframe interface is used.

Passed checks include selecting another tab while capture advances; browser
picker Cancel, retry and Allow with tab audio; Chrome's own Stop sharing button;
video-only capture; wrong-tab rejection with acquired tracks released; crop
resizing; and actual source play/pause/mute behavior in the saved audio. The
normal consent test used native pointer input on a private Xvfb display, without
auto-selection flags. Other repeatable fixture runs use explicit tab selection.

The target must remain within the rendered viewport. The lab pins it visibly in
a corner, and the crop follows resizing. Occluding pixels can enter the capture;
this is not invisible/offscreen iframe extraction. See
[Chrome's Region Capture documentation](https://developer.chrome.com/docs/web-platform/region-capture).

Speech processing initially suppressed source audio. Capture now requests echo
cancellation, noise suppression and automatic gain control off, and requests
normal local playback. The initial deduping experiment muted the recorder's
conference elements, which also silenced live voices for that participant. The
final route leaves those elements untouched, records remote playback within the
tab mix, and adds the local mic once. When usable tab audio is absent, direct
conference-track mixing preserves discussion. Missing tab audio still means
missing iframe source audio; it cannot be recovered from the cross-origin DOM.
The integrated two-person test observes unmuted, playing conference elements,
only two mixed inputs, and separate source/host/guest tones in the export.
The final flash/beep fixture also passes fresh-viewer seeks and a full decode.
Its audio-onset detector uses a 50 ms window and 10 ms step; the offset measurement
does not claim sample-accurate A/V synchronization or absence of dropped frames.

Browser/user selection determines the returned audio tracks. Firefox's missing
Region Capture is reported explicitly, with no whole-tab fallback. Edge, Safari,
other operating systems, protected content, actual YouTube/ads/buffering and the
external official-embed session viewer remain unverified. The
[Screen Capture specification](https://www.w3.org/TR/screen-capture/) describes the
user selection and optional-audio boundary.

## Problems found and remaining work

An audio-free replay with every microphone off initially produced zero recorder
chunks despite advancing pixels. An explicit zero-valued ConstantSource now
feeds clocked silence to the stable audio destination; the six-minute silent
recording proves that fix.

The original SVG-as-Image path progressively slowed to roughly 10–11 fps. Its
1,207-second diagnostic recording was stopped and preserved; its journal, export,
bookmarks and decode remain reviewable. Switching to explicitly released
ImageBitmaps improved short tests but still declined in a longer test. Canvg
avoids creating a browser SVG image document per recording frame. Failed runs,
GC/profiling interventions and setup failures remain in the raw evidence.

Independent research servers also shared an ephemeral replay directory: their
cleanup workers deleted one another's files. Each server now uses its own
replay-storage root. Separately, a pre-existing Hologram navigation race sometimes
requires a normal iframe reload before room setup. The bounded fixture watcher
logs that action and never reloads an active recorder. Neither issue is presented
as a recording crash/recovery result.

Before production integration, profile the final rich-animation workload and
whole-browser growth; set an explicit capture cadence/memory budget and qualify
it. A direct Canvas backend for the replay renderer could avoid SVG cloning,
serialization and reparsing if Canvg cannot meet that budget. Reusing a recent
visible UI frame may reduce duplicate foreground rendering, but has not been
implemented or validated. Keep source identity boundaries explicit; source loss
currently stops capture rather than silently recording a replacement replay.

Chrome 158.0.8127.36 and Firefox 160.0.1 were exercised on Linux, i7-12700KF,
20 logical CPUs and about 47 GiB RAM. This is a powerful desktop running all five
participant instances, not representative minimum hardware. Cameras/microphones
are synthetic but traverse real mesh peer connections. Private Xvfb tests do not
establish physical device/compositor behavior. Browser freezes or OS suspension
can still lose uncaptured media; recovery only preserves committed media.

## Dependencies and reproduction

Added **Canvg 4.0.3** (MIT) to the isolated spike package, with six transitive
packages pinned by its lockfile. Its local browser bundle is 108,516 bytes.
Production package dependencies were not changed. Existing Mediabunny 1.66.5 and
the previously accepted Opus metadata patch remain unchanged. No new automation
library was added: drivers use Node/CDP/BiDi, FFmpeg, standard-library Python
ctypes and the machine's existing X11/XTest libraries.

From the repository root:

```sh
npm --prefix scripts/local_recording_spike ci --ignore-scripts
npm --prefix scripts/local_recording_spike run prepare:media
npm --prefix scripts/local_recording_spike run prepare:svg
HOLOGRAM_START=1 direnv exec . mix assets.build
```

Start `scripts/local_recording_spike/server.exs` with `MIX_ENV=dev`,
`HOLOGRAM_START=1`, a disposable `PGDATABASE=review_recording_spike_...`, an absolute
`LOCAL_RECORDING_OUTPUT` and a separate loopback `LOCAL_RECORDING_PORT`. The root
needs `fixture.mp4`, copied or linked from the existing owned fixture. Each test
output directory also needs that fixture because the room driver shares it
before selecting the test replay. Missing file paths now fail immediately.

Use `SOURCE_MODE=slippi`, `SOURCE_PARTICIPANTS=5`, `SOURCE_SECONDS=1800`,
`SOURCE_REPLAY=/absolute/path/to/replays/long-1860s.slp`, `PERSISTENT_HOST=1`,
`LOCAL_RECORDING_APP`, `LOCAL_RECORDING_OUTPUT` and `CHROME_DEBUG_URL` for
`source-harness.mjs`. `generate-source-replays.mjs` makes stage fixtures and adds
the long fixture with `SOURCE_LONG=1`; `slippi-matrix.mjs` checks real fixtures,
stages and native visual parity.
`launch-background.mjs` logs owned PIDs for long jobs. Avoid running other browser
validation workloads during a performance measurement.

`revalidate-source.mjs` creates a separate analysis view of an exported failed
benchmark without changing its raw verdict. `validate-source-export.mjs`,
`validate-source-audio.mjs`, `journal-integrity.mjs` and `repair-long.mjs` perform
the independent checks. `display-cases.mjs`, `manual-picker.mjs` and
`display-audible.mjs` exercise controlled capture. `summarize-source-adapters.mjs`
builds the compact evidence artifact. Large media/journals stay in `tmp`.

Final-renderer artifacts: [stage geometry matrix](validation/local-recording-slippi-stage-matrix-2026-11-29.png)
and [actual exported doubles drawing frame](validation/local-recording-slippi-drawing-2026-11-29.png).
