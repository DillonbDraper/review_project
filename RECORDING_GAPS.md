# Recording research handoff — updated 2026-12-26

The [release contract](docs/release-contract-v1.md) now includes free
browser-local recording for YouTube, shared files and Slippi. The results below
cover the research harness unless marked as integrated room checks.
Firefox support is required. Start with [the gap follow-up](docs/local-recording-gap-followup-2026-12-01.md),
then [the earlier Firefox findings](docs/local-recording-firefox-compatibility-followup.md).
The app uses direct Mediabunny/WebCodecs encoding in `assets/js/recording/`.
The lab in `scripts/local_recording_spike/` shares those modules and also
supports comparison with native MediaRecorder.

## Integrated room checks

In the Hologram workspace, `RecordingPanel` renders the controls and guest
indicator. `RecordingState` handles confirmation, recovery, storage thresholds
and the decision to continue leaving a room. `RecordingPresentation` supplies
labels, notices and sharing instructions. `RecordingBrowser` connects these
to `assets/js/recording/workspace.mjs`. Keep account keys, file objects,
storage locks and media streams in the browser adapter. Only status and
display metadata should enter the component. The source picker likewise
passes a temporary handle and filename to Hologram.

The [December 26 Hologram checks](docs/validation/recording-hologram-2026-12-26.json)
passed in Linux Chrome 159 and Firefox 162 for both the five-person room
and the YouTube recording scenarios below. Both browsers recovered about
three seconds of playable video after the host tab closed.

Build the usual development assets with `HOLOGRAM_START=1 mix assets.build`.
To refresh the vendored encoders and SVG renderer, run `npm ci`,
`npm run prepare:media`, `npm run prepare:svg` and `sh vendor-recording.sh`
in `scripts/local_recording_spike/` before rebuilding. This needs esbuild on PATH
and the dependencies in `assets/vendor/slippi-player/` installed with `npm ci`.
The room uses the
checked-in bundles and requires no lab server in production.

With the [Linux prerequisites](#running-the-short-linux-benchmark), run
these checks from the project root using a fresh output directory.

```sh
node --test test/js/*.mjs scripts/local_recording_spike/*.test.mjs
PILOT_CHECK=room node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/verify-room both cameras
```

The room check uses a host and four guests with synthetic devices. It
exercises confirmation and cancellation, guest indicators,
file → Slippi → file recording, download, browser cleanup,
tab abandonment and recovery, recording with an empty player, leaving with
a pending download and confirming or cancelling discard. FFmpeg
decodes the downloaded files. The test measures all five voices, file audio
and the drawings in both source types. It checks that export clears the
chunk store and that confirming save removes the pending entry.
[December 20 results](docs/validation/room-recording-2026-12-20.json) passed
on Linux Firefox and Chrome. Closing the host tab after 3.5 seconds yielded
2.02 s and 3.00 s of decodable video respectively. Chrome’s second room
setup needed the harness’s usual navigation retry before the recording began.
These short runs do not qualify hour-long sessions or other operating systems.

### YouTube room recording

Run this check on the disposable Linux display with a clip you have
permission to record. The test uses the official embed, a host, a guest
and two synthetic microphone tones. The default clip is Big Buck Bunny.
Browser automation interacts only with the runner’s private profiles and
display. No display or audio helper runs in the application.

```sh
PILOT_CHECK=capture YOUTUBE_VIDEO_ID=YE7VzlLtp-4 node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/verify-youtube both voices
```

The check starts playback through the Hologram controller action, uses
the host recording controls, grants capture through the browser picker,
switches to a file and back, and checks that the grant survives. It simulates
the browser ending the track, grants capture again and finishes. FFmpeg
decodes the downloaded WebM. The driver checks picture detail away from
the placeholder text and measures both voice tones during video and the
interruption. It checks for tab audio in Chrome and its absence in Firefox.
The [December 20 integrated checks](docs/validation/youtube-room-recording-2026-12-20.json)
passed on Linux Chrome 159 and Firefox 162. Chrome needed a setup reload
before entering the room. Early Firefox runs sometimes rejected the correct
window at fractional scale. Calibration now checks the original pixels
without resampling the marker strips. Firefox recovered after scrolling
and verified eight fresh marker sets at 1.034× scaling. These short checks
do not measure long-run sync or prove the soundtrack is audible for every
embed.

For the Linux pilot, start with the [reliability checks](#linux-recording-reliability)
and [Firefox local-file results](#firefox-local-file-cadence).
Earlier embedded-source research below predates the integrated recorder.

## Plan for the Linux recording pilot

On 2026-12-02 the owner selected a Linux pilot for shared local files and
Slippi, followed by Windows and macOS. Record the source, voices and drawing.
Participant cameras continue to work in the call and stay out of the export.
Recording is included in the free release. See the
[release contract](docs/release-contract-v1.md).

The following sequence and acceptance checks are proposed. The numbered
research gaps below retain their original measurements and priorities for the
broader recorder.

1. **Build a pilot-specific benchmark.** Exercise file → file, file → Slippi,
   Slippi → file and Slippi → Slippi, with five joined participants, seeks,
   drawing and bookmarks. Use direct access to the room media and replay
   renderer. The benchmark should require neither a window picker nor OS
   loopback. Inspect the saved export for legible source and drawings, all five
   voices, file audio exactly once, and silent replay program audio. Include
   both a microphones-only call and a call with cameras sending and receiving.
   Verify camera pictures never appear and the source uses the available canvas.
2. **Qualify short runs on Linux Firefox and Chromium.** Freeze the candidate
   build and record engine, browser version, hardware and profile for each run.
   Compare local-file cadence under the sample clock against the earlier clock
   on identical inputs to distinguish a regression from run-to-run variation.
   Preserve the working sample clock, voice routing and variable frame timestamps
   in the candidate. For the 30-fps profile, require >24 distinct source
   pictures/s in the first three seconds and the steady part of each moving
   phase. Proposed repeatability check: three consecutive full passes on each
   pilot browser, including on a physical modest Linux machine. Keep failed
   attempts in the report.
3. **Qualify a full hour and a real restart.** The long validator now scans
   packet gaps without spreading them into a function call. A regression test
   covers 180,000 audio packets, including a duplicate and an oversized gap.
   The same scanner checked 180,001 packets in a generated one-hour Opus file,
   with no non-increasing timestamps and a 21 ms maximum gap.
   Exercise five participants on the final candidate, switching focus, seeking
   and bookmarking. Verify both
   normal stop/export and forced termination followed by reopening the same
   recording profile. Validate saved bytes for clean decode, strictly increasing
   timestamps, existing A/V and memory gates, at most three seconds of crash
   loss, and available bookmarks reopening within the long-run 40 ms limit.
   Exercise a committed bookmark whose target was lost and verify it is preserved
   and marked unavailable. Treat a fresh-profile journal copy as diagnostic only.
4. **Qualify the room workflow.** The [release contract](docs/release-contract-v1.md)
   defines host authority, participant notification and source switching.
   Extend the [integrated checks](#integrated-room-checks) to supplier departure,
   real disk exhaustion and longer sessions before broad platform qualification.
5. **Expand by platform.** Repeat the supported-source checks on Windows and
   macOS hardware, including Firefox, before advertising support there.
   Include YouTube player visibility, tab audio and participant voices.
   The owner authorized implementation on the assumption of permission to
   record. The application does not determine rights to individual videos.

### Running the short Linux benchmark

Run the following from the project root with the dev assets and recording
lab bundles prepared. The runner generates both MP4 test inputs, uses the
repository's Slippi fixture, and creates a disposable PostgreSQL cluster,
isolated browser profiles, a private Xvfb display and a playback-only
PulseAudio sink. The runner uses no screen capture or OS audio loopback.
It needs local socket access.

```sh
node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/pilot-fresh both both
```

Use a new output directory for each run. The second argument accepts
`firefox`, `chrome`, or `both`. The third accepts `voices`, `cameras`,
or `both`. If Python or PulseAudio is outside PATH, set `PILOT_PYTHON` to
the Python executable and `PILOT_PULSE_BIN` to the directory containing
`pulseaudio`. Set `PILOT_FIXTURES` to reuse the earlier benchmark's
`fixture.mp4` and `local-b.mp4`, or `PILOT_AUDIO_CLOCK=legacy` for a
diagnostic comparison. Each case retains the capture report, its saved-file
validation, and the export. The Firefox run uses four Chromium guests.

### Linux recording reliability

The [December 18 measurements](docs/validation/local-recording-reliability-2026-12-18.json)
cover the development lab on Linux with five participants, synthetic devices
and direct WebCodecs capture at 720p30. Each test saves WebM and JSON, opens
them in a fresh browser context and checks the picture shown for each enabled
bookmark against the original event time. FFmpeg decodes the whole export.
FFprobe checks increasing VP8 and Opus packet timestamps and a maximum Opus
gap of 100 ms. The visible recording counter has 10 ms resolution.

Run one command at a time, using a fresh directory and the prerequisites above.

```sh
PILOT_CHECK=crash node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/check-crash both voices
PILOT_CHECK=storage node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/check-storage both voices
PILOT_CHECK=formats node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/check-formats both voices
PILOT_CHECK=sync node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/check-sync both cameras
```

Each case writes `reliability.json` under its browser and device directory.
The top-level `pilot.json` records the platform and overall result. Profiles,
database files and media stay in the private output directory. Keep this
directory local. Run the checks separately from other performance tests.

**Browser termination.** The driver waits for a late bookmark to reach
IndexedDB, kills the disposable host browser process group and restarts it
on the same profile and origin. The lab opens the surviving journal through
the recovery controls. In short calls with seven committed chunks, Firefox
162 lost 1.18 s and Chrome 159 lost 1.13 s from termination to the last
recoverable picture, within the 3 s limit. Both files retained a playable
chat bookmark and a disabled bookmark for the lost tail. Event timestamps
remained intact. Another Firefox restart lost 246 ms, leaving both bookmarks
playable. That run failed to exercise the lost-target condition. The driver
now timestamps the late event when a chunk becomes available, just before
the matching journal commit. The final rerun lost 1.12 s on Firefox and
1.09 s on Chrome. Each retained a disabled lost target and reopened the
earlier bookmark within 18 ms. This covers a browser crash with the server
still running.
Power loss, profile eviction and recovery after a long call remain untested.

**Storage.** Chrome enforced a 2 MiB origin quota set before the first write.
Lowering the quota after capture began had allowed writes to continue for
at least ten seconds. Firefox used an injected chunk failure. Both browsers
also received an injected quota error when writing the export to the origin
private file system. The lab preserved committed chunks. Firefox automatically
exported the prefix after the injected chunk failure. Chrome needed space
restored and a manual retry. Both recovered the complete recording after
an export failure. The final rerun exercised both recovery messages and all
four downloads reopened within 14.4 ms of their saved bookmarks. The tests
leave the machine's disk space intact and do not cover OS-level disk exhaustion.

**Source formats.** The room now accepts the missing chroma field that the
bundled MediaInfo returns for VP8. [RFC 6386 §2](https://www.rfc-editor.org/rfc/rfc6386.html#section-2)
defines 8-bit 4:2:0 as the only VP8 image format. An explicit incompatible
value still fails validation. The test switches through H.264 MP4 and VP8,
VP9 and AV1 Main WebM, each with audio and again without it. It measures
distinct source pictures during the first three seconds and the remainder
of each sample. A 700 ms mono sample checks the five voice tones and the
presence, gain or absence of the source tone. All exports use VP8 and Opus.

Firefox cleared all eight cases, with a minimum of 26.00 distinct pictures/s
and a maximum 17.1 ms error across 23 bookmarks. Chrome without the pacing
adjustment dipped to 22.00 in an isolated run, including misses on VP8 with
Opus and silent VP9. All five voices and expected source audio passed.
With pacing enabled Chrome cleared all eight cases twice at 27.67 or better.
The first file needed a separate reopen after the automation timed out.
The verifier now handles frame presentation preceding the browser's
`seeked` event. The repeat passed end to end, including all 23 bookmark
seeks within 28.23 ms. These runs predate the Chrome timing change below.

**Background playback.** The 4 min 20 s test includes two 43 s hidden-tab
intervals and one backward seek with five cameras active. The exported
flash and beep pairs measure video time minus audio time. The checks require
at least 100 pairs, offsets between −125 and +45 ms, and drift below 1 ms/min
in magnitude. They exclude the initial warmup and a window from 0.5 s before
through 3 s after each transition. Hidden tabs exercise browser scheduling.
System sleep and tab suspension remain separate risks.

| Browser | Matched pairs (hidden) | Offset range | Drift in ms/min | Hidden distinct pictures/s |
| --- | ---: | ---: | ---: | ---: |
| Firefox 162, paced | 119 (39) | −6 to +13.5 ms | +0.045 | 28.59 and 28.60 |
| Chrome 159, control | 119 (39) | −71.5 to +11 ms | −0.853 | 27.01 and 24.99 |
| Chrome 159, paced | 120 (40) | −66 to +1 ms | **−3.290** | 24.64 and 24.18 |

Firefox and the Chrome control passed the timing checks. The original paced Chrome
run passed every individual offset check and failed the drift limit.
Its median offsets across the six successive intervals were −40.5, −14.5,
−39.5, −35.5, −34.5 and −55 ms. These shifts make it hard to distinguish
sustained drift from changes in playback latency. A single paired trial
cannot attribute the difference to pacing.

**Chrome local-file timing follow-up.** The [Chrome measurements](docs/validation/chrome-local-sync-2026-12-18.json)
include the original paced run, a diagnostic repeat and the corrected exports.
In 7,678 diagnostic samples the audio render position led estimated speaker
output by about 49 ms in both states. The median selected picture trailed
the player's position by 23.2 ms while visible and 1.6 ms while hidden.
The probe took an extra snapshot after drawing, so these figures describe
the player's behavior. The exported flashes and beeps provide the sync check.
The diagnostic run measured +0.614 ms/min but missed cadence at 23.70 fps.

For a playing local file connected to the recording audio context, the Chrome
pilot now takes a `VideoFrame` and draws that same picture. It converts the
difference between its timestamp and the player's position to elapsed time
at the current playback rate, then adds it to the audio render position.
This preserves the existing audio samples. Pauses, seeks, other sources and
corrections over 100 ms use the ordinary recording clock. Both paths keep
video timestamps strictly increasing. The manifest counts mapped frames,
fallbacks and adjustments to keep timestamps increasing.

| Chrome 159, pacing and picture timestamps | Matched pairs (hidden) | Offset range | Drift in ms/min | Hidden distinct pictures/s |
| --- | ---: | ---: | ---: | ---: |
| First run | 119 (39) | −26.5 to +10.5 ms | −0.566 | 24.24 and 24.22 |
| Repeat | 120 (40) | −28.5 to +7 ms | −0.746 | 24.59 and 24.79 |
| Final default, silent files excluded | 119 (39) | −45 to +8 ms | −0.623 | 24.62 and 24.56 |

All three corrected exports passed the same checks. Across the six sections
of each recording the median offsets stayed between −11.5 and −8.5 ms.
All files decoded cleanly with no audio discontinuities and bookmark errors
below 26 ms. The longest video packet gaps were 305, 305 and 322 ms, all
while hidden. They began at 186.103 s, 72.764 s and 189.596 s respectively.
The earlier runs had 333–337 ms gaps. A separate earlier control overlapping
other calls reached +122.5 ms. Uneven video spacing, concurrent load and
longer recordings remain open.

The five-person camera run with file and Slippi singles switches also
passed. Across all five phases the minimum was 27.33 distinct pictures/s
in the first three seconds and 28.59 afterwards. Both drawings, the five
voices and source audio passed. All 22 bookmarks reopened within 27 ms.

The first format sweep with this change missed steady cadence for silent
VP9 at 20.21 pictures/s. A separate VP9 with Opus bookmark measured
40.60 ms early on the painted counter. Its actual frame was 32.60 ms
early. The pilot now skips the correction when Chrome reports zero
decoded audio bytes. A silent file has no source audio to align. The repeat
used the correction in all four audio cases and none of the four silent
cases. It passed all eight, including 29.57 pictures/s during steady silent
VP9 playback and all 23 bookmarks within 33 ms. The repeat alone cannot
establish the cause of either miss.

The picture clock is on by default for the Chrome pilot with sample-clock
audio. Firefox and the legacy audio comparison keep their previous timing.
To repeat, use the `PILOT_CHECK=sync` command above with `chrome cameras`.
Set `PILOT_PICTURE_CLOCK=off` for the original timing with pacing enabled.
Add `PILOT_CLOCK_PROBE=1` only for diagnostics. The column names for
`clock-samples.json` are in `reliability.json`.

**Bookmark accuracy.** The first Firefox run missed the 40 ms limit by
0.31 ms. The old fixed-rate target of 44766.77 ms landed just before the
44768 ms picture. The WebM remux now matches each event to the nearest
encoded video timestamp while streaming packets, storing only the bookmark
positions. The original event times and lost-tail rules are unchanged.
Chrome sometimes showed a preceding picture despite an exact seek. The
preview checks the presented frame and allows two 25 ms corrections on an
early landing. Starting playback, scrubbing or choosing another bookmark
cancels that adjustment.
Reopening the original Firefox video with seven recomputed seek targets
reduced the largest event-to-picture error to 19.28 ms. This used the same
video bytes and did not repeat the capture.

On the Chrome file from the overlapping workloads, the correction brought
the maximum error across 23 bookmarks from 71.59 to 27.40 ms with the
original JSON. A separate Chrome quota trial still missed the 40 ms check.
The event at 1322.60 ms lay between frames at 1288 and 1359 ms. The browser
showed the nearest frame, 34.60 ms early. Its visible counter reads 1280 ms,
giving a 42.60 ms error by the existing test. The report retains this failure.

**CPU and memory stress.** Run the following on a Linux host with a systemd
user session. The runner verifies the disposable Firefox scope's CPU quota
and memory limit before and after capture.

```sh
PILOT_LIMIT_FIREFOX=1 node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/check-limited firefox cameras
```

With a 200% CPU quota and a 3 GiB memory limit, Firefox peaked at 1.79 GiB
in its scope. It passed content checks for files and Slippi singles, both
drawings, five voices, clean decoding and 24 bookmark seeks. The largest
bookmark error was 25.06 ms. The first three seconds after file → file
and Slippi → file measured 23.67 and 23.00 distinct pictures/s, below the
strictly greater than 24 target. The same phases then reached 29.02 and
28.66. All steady phases passed. On 2026-12-18 the owner accepted these
brief Firefox dips under the simulated constraint for now. They do not
block the pilot. Keep the original results and the regular cadence target.
The quota limits aggregate CPU time on an i7-12700KF. Guests and services
ran outside that quota. Real modest hardware, repeated trials, other
operating systems and longer calls remain open.

### First Linux benchmark results

These are 720p30 direct WebCodecs recordings on an unconstrained i7-12700KF,
using a private Xvfb display, synthetic WebRTC devices, H.264/AAC MP4s and a
real Slippi singles replay. The candidate used the recording AudioContext's
sample clock. Each case made a complete export through all four source
transitions.

| Recording browser | Call devices | Lowest distinct source fps | Result |
| --- | --- | ---: | --- |
| Chromium 158 | Cameras and microphones | 27.00 | [Pass](tmp/pilot-linux-matrix/chrome-cameras/quality-validation.json) |
| Chromium 158 | Microphones | 25.71 | [Pass](tmp/pilot-linux-matrix/chrome-voices/quality-validation.json) |
| Firefox 160.0.1 | Cameras and microphones | 22.33 | [Local-file cadence fail](tmp/pilot-linux-firefox-retry/firefox-cameras/quality-validation.json) |
| Firefox 160.0.1 | Microphones | 22.53 | [Local-file cadence fail](tmp/pilot-linux-firefox-retry/firefox-voices/quality-validation.json) |

All four files passed saved-content checks, including both drawings, all five
voices, one copy of file audio, silent replay program audio, source imagery
across the full canvas, and reopening 22–24 bookmarks. In both camera-on runs,
video RTP advanced in both directions for all five participants. Firefox's
Slippi phases stayed above 29.6 distinct pictures/s. The original Firefox pilot
missed the >24 distinct-picture gate with either device workload. Repeatability
on modest physical hardware and the hour-long call remain pending.
The [short restart check](#linux-recording-reliability) now covers both browsers.

A Firefox camera-on comparison using the earlier audio clock and identical MP4
fixtures also missed the gate at 22.70 distinct pictures/s. The weakest phase
moved from the second file to the initial file. This single comparison shows
that the earlier clock can reproduce the cadence failure.
[Earlier-clock report](tmp/pilot-linux-firefox-legacy/firefox-cameras/quality-validation.json).

The first Firefox attempts hit a viewport setup timeout before capture. The
runner now uses the lab's native X11 window and focus setup. The initial
Chromium trial exposed a validator coordinate error when changing from a
960px source area to the 1280px canvas. The full matrix above used the corrected
local-file barcode coordinates. [Initial matrix](tmp/pilot-linux-matrix/pilot.json).

### Firefox local-file cadence

On 2026-12-17 the five-person Firefox 160.0.1 camera-on control reproduced the
dip after switching from Slippi back to MP4. In the steady interval Firefox
reported no dropped frames and the recorder submitted about 30 pictures/s.
Of 271 submissions, 59 observed the same playback counter as the previous
submission and 60 saw it jump by more than one. The saved video contained
23.99 distinct pictures/s. The two clocks can land on either side of successive
frame changes, repeating one picture and missing the next. Using only
`requestVideoFrameCallback` would also lose pictures here. The callbacks ran
at about 24/s while the browser's presented-frame count advanced by about 30/s.

The Firefox pilot now checks `getVideoPlaybackQuality().totalVideoFrames` on
moving local files. When a previously advancing counter repeats, the worker
delays that capture by a quarter interval (about 8 ms at 30 fps) and schedules
subsequent ticks from there. The retry always paints. A four-tick cooldown
limits adjustments on slower material. Pauses, seeking, missing counters and
source replacement reset the check. Slippi retains its existing timer. The
audio sample clock, variable video timestamps and saved-file checks are unchanged.

The [regression test](scripts/local_recording_spike/local-cadence.test.mjs)
replays [two six-second traces](docs/validation/firefox-local-cadence-traces-2026-12-17.json)
at 33 different initial timer offsets each. With fixed timing, 21 of 66
simulated cases missed the >24 distinct pictures/s target. With the adjustment
all 66 cleared it, with a minimum of 28.17. These simulations isolate sensitivity
to timing. See the [separate live runs](docs/validation/firefox-local-cadence-2026-12-17.json)
for decoded WebM results, file hashes and measurement limits.

Minimum distinct pictures/s across all initial and steady playback phases
in the five-person runs on the same i7-12700KF with synthetic devices and
four Chrome 159 guests, using the original MP4 inputs and Slippi singles:

| Firefox host | Devices | Control | Adjusted |
| --- | --- | ---: | ---: |
| 160.0.1 | Cameras and microphones | 23.99 | 27.00 |
| 162.0 | Cameras and microphones | 26.00 | 27.67 |
| 162.0 | Microphones | 25.00 | 27.67 |

All three adjusted exports passed the pilot checks, including five voices,
source audio, drawing, strict timestamps, clean decoding and reopening 24
bookmarks each. The 160.0.1 runs and 162.0 camera-on control included the
diagnostic probe. Each cell represents one run. Initial timing varies, so
these differences do not estimate a typical speedup. The largest video
packet gaps in the adjusted runs occurred during MP4 to Slippi switches
(163–247 ms). Within local playback phases the largest was 67 ms.
Repeatability, modest hardware and the long-session checks remain open.

Use the short benchmark above with `firefox both`. The Linux pilot now
enables the adjustment in both browsers following the [format checks](#linux-recording-reliability).
For a control, set `PILOT_LOCAL_PACING=off`.
Set `PILOT_PROBE=1` to log per-phase callbacks and submissions in
`quality.json` under `local_probe`. Reuse the same inputs with `PILOT_FIXTURES`.
The X11 focus helper now also honors `PILOT_PYTHON`.

### Firefox YouTube playback stall

On this Linux host, automatic drift corrections sustained a buffering loop
with recording off. The plain Firefox embed played the same clip in 38 of 40
polls. The solo app reported playing in 2 of 40 polls on the first run and
0 of 40 on a repeat. Suppressing only the app's seeks raised that to 36 of
40. In a joined room, withholding five automatic seeks let the same player
run continuously for almost six seconds. Restoring the seeks returned it to
buffering within 6 ms.

The shared clock advances during buffering. When the player reports playing,
the app compares its position to that clock and seeks if the difference
exceeds 0.2 seconds and the one-second correction interval has elapsed. In
the first solo trace, the app issued a seek 2 ms after playback began.
Firefox took 1.87 seconds to resume, by which point the requested position
was already behind the clock. The next correction arrived 5 ms later.
The same 0.85-second forward seeks in plain embeds took 1,873 and 1,868 ms
to resume in Firefox 160.0.1 and 276 and 282 ms in Chrome 158.
[Playback correction](lib/review_project_web/hologram/playback_state.ex)
and [player event handling](assets/js/playback_native.mjs).

In a one-host room experiment, advancing the second correction by the
measured cost of the first seek (1.87 seconds) yielded 20.9 seconds of
continuous playback through the final sample.
[Diagnosis and event traces](docs/validation/firefox-youtube-seek-loop-2026-12-02.json).

The playback client now measures each player's seek delay and uses it for
automatic corrections during YouTube playback. In two fresh Firefox runs
of the original reproducer, both players settled after the second seek
and played continuously for the remaining 11 seconds. In a two-person
Firefox-host/Chrome-guest room, play, a playing seek to 25 s, pause, a paused
seek to 12 s, and resume all settled within two seconds. Across those phases,
the highest p95 absolute drift was 0.110 s and the highest p95 participant
spread was 0.096 s. Both players landed at 12 s on the paused seek.
Two longer-position runs encountered YouTube error 5 near 60 s. A single
seek to 55 s in a plain embed also left both browsers buffering near 60 s
through the final sample. Playback beyond that point remains unverified for
this clip. These measurements cover official player positions on one Linux machine.
[Fix verification and limits](docs/validation/firefox-youtube-seek-fix-2026-12-02.json).

### Firefox embedded rendering retest, December 20–21

The historical 7–9 distinct pictures/s result did **not** reproduce in two
fresh profiles. Both five-person runs passed all saved-file checks on Firefox
162.0.1 with four Chrome 159 guests. Each run used the existing cross-origin
numbered 30 fps fixture, native Firefox window sharing, the frame-driven
WebCodecs compositor, a 3 GiB memory limit and four logical CPUs. Neither run
preloaded or played the embed before recording.

| Run | Weakest first 3 s | Steady embedded range | Unfocused steady |
| --- | ---: | ---: | ---: |
| Dec 20 | 24.33 | 28.58–28.70 | 28.60 |
| Dec 21 UTC | 25.33 | 27.24–28.47 | 28.35 |

Rates count distinct source pictures per second decoded from the WebM.
The capture-stage counters also showed 27.24–28.60 distinct pictures/s
in steady phases. The first run's weakest transition has little margin.
This qualifies the controlled embed in these runs only. It does not establish
a cause for the historical drop or measure the live YouTube service.

To reproduce, use the [compatibility runner](docs/local-recording-gap-followup-2026-12-01.md)
with `QUALITY_ENGINE=webcodecs QUALITY_DELIVERY_PROBE=1 QUALITY_FRAME_DRIVEN=1`
and no prewarm settings. The runner accepts `PILOT_PYTHON` and `PILOT_PULSE_BIN`.
The private X11 manager now advertises managed windows to Firefox. This
restored the window choice in the test picker. No end-user Firefox preferences
or production rendering code were changed.

### Five-person YouTube seeks on Linux

**Manual playback passed in Firefox and Chrome. Five-person synchronization
remains unverified in ordinary browser sessions.** On December 20 the owner
tested the same clip (`eRsGyueVLvQ`) directly on YouTube, in a standalone
privacy-enhanced iframe and in Review. All six combinations played smoothly,
including larger jumps and longer waits. The owner also reported no issues
in earlier local YouTube tests. These observations cover playback and seeking
without recording or measuring drift across five participants.

**Automated playback still fails at 80 seconds.** In the
[December 20–21 follow-up](docs/validation/youtube-retest-2026-12-20.json),
the five-person room failed with Firefox in both roles. All five independent
official embeds failed with error 5 in each of three controls outside the room.
A single Firefox player failed as well. In a separate run with no seeks, two
players reported error 5 around 44 s (Firefox) and 47 s (Chrome).
[YouTube defines error 5](https://developers.google.com/youtube/iframe_api_reference#onError)
as a general HTML5 playback failure. The automated tests used disposable
profiles, a virtual display and browser automation. The successful manual
checks make those differences worth investigating before changing playback
logic or testing another network. The cause remains unknown.

For five-person verification, repeat the shared seeks with ordinary browser
sessions and measure recovery, drift and spread against the original limits.
Keep the automated failures separate from the manual results.

When the controller changes position during a stalled rebuild, the affected
players now follow the new position without waiting for the obsolete load.
They offer a local retry after three seconds of waiting on the replacement.
The correction calculation subtracts media time already played after
buffering. Each revision still permits at most one automatic rebuild.

We requested 10 s while all five players were still waiting on the 80 s
seek. All five displayed retry in both runs. With Firefox hosting, they
settled in 2.17 s (previous timing calculation 5.76 s). With Chrome hosting,
they settled in 1.81 s (previously 3.62 s). No follow-up seeks were needed
in either settled window. These are single runs per role. In the full test, both rooms
also returned to 35 s within five seconds (4.82 s and 4.86 s). Both failed
the 80 s and 125 s checks. The Chrome host setup required the existing
harness reload before measurement.

#### December 4 baseline

On the second clip (`eRsGyueVLvQ`), five plain embeds
each received one seek. Two Chrome players reported YouTube error 5. Starting
five fresh embeds directly at 80 seconds also produced error 5 on one Firefox
and one Chrome player. Spacing the seeks by 650 ms per seat and advancing each
destination to match the moving timeline again produced error 5 on two seats.
This reproduces the failure outside the shared room.

The app now rebuilds an affected embed once per playback revision, using the
current shared position. The host retains room controls during recovery.
An earlier version passed all six actions in both roles once, then missed the
80-second seek in both roles on a fresh run. The final version also resets the
replacement's seek-delay estimate and waits for a paused frame during paused
recovery. In its five-person run, two Chrome guests in each room remained
at 82 seconds as the other players passed 103 seconds.

| Final run | 80 s seek | Backward seek to 35 s | Paused seek to 125 s | Resume | Worst settled p95 drift / spread |
| --- | --- | --- | --- | --- | --- |
| Firefox host | Never settled | 1.55 s | 0.78 s | 1.43 s | 0.185 / 0.337 s |
| Firefox follower | Never settled | 3.10 s | Never settled | 14.50 s | 0.209 / 0.334 s |

The limits remain 5 seconds for recovery and 0.5 seconds each for p95 drift
and participant spread. Phases that never settled have no settled percentiles.
Across the final run, the Firefox host made one additional correction after
pause settled. No further automatic seeks occurred in any settled playing
window. [Results by phase](docs/validation/youtube-five-person-seek-recovery-2026-12-04.json)
and [raw traces, including failures](docs/validation/youtube-five-person-seek-traces-2026-12-04.tar.gz).

## Repeating the YouTube checks

With the Linux pilot prerequisites above and freshly built development
assets, use a new output directory per run. The tests start a temporary
database and one Firefox and four Chrome players. The first two run with
each browser hosting in turn. The third issues one simultaneous seek in
independent players outside the room. Only playback telemetry is saved.

```sh
PILOT_CHECK=youtube node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/yt-full firefox voices
PILOT_CHECK=youtube YOUTUBE_RETARGET=1 node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/yt-retarget firefox voices
PILOT_CHECK=youtube YOUTUBE_PLAIN=1 node scripts/local_recording_spike/linux-pilot-runner.mjs tmp/yt-plain firefox voices
```

The default clip is `eRsGyueVLvQ`. Set `YOUTUBE_VIDEO_ID` for a different
prerecorded video longer than 145 seconds. The first test retains the
original five-second recovery and 0.5-second drift and spread limits. The
second tests a new host seek to 10 s while the previous seek to 80 s may
still be buffering. Inspect `before_retarget` in `firefox-voices/reliability.json`
to distinguish a stalled player from one that was already playing.

## Broader research status

| Gap | Status |
| --- | --- |
| 1. Firefox embedded-source transitions | Two cold runs passed on Firefox 162.0.1, including unfocused playback |
| 2. Firefox capture/helper productization | Source audio optional for the initial Firefox version |
| 3. Long-session/crash qualification | Short same-profile recovery passed on both browsers. Repeat with the final candidate and a long call. |
| 4. Stereo cancellation | Fixed for voices |
| 5. Broader qualification | Unchanged |

## Historical host issues after the 2026-12-02 system update

- **Embed painting regression.** After the reboot into a new NixOS generation
  (2026-12-02 07:32), Firefox painted the cross-origin embed at only ~7–9
  distinct pictures/s (was 24–29 in `final-1`), although the fixture presents
  30/s and capture delivers ~28 callbacks/s. Warm and cold runs, and the old
  audio path (`cold-legacy-1`), were equally affected. Only recorder-side files
  had changed since `final-1` and Firefox was the same build. The graphics/X stack
  was suspected. The root cause was never confirmed. See the newer measurements above.
- **PostgreSQL collation.** glibc 2.40 → 2.44 makes `template1` refuse to be
  copied. The spike database was created from `template0`; the user's other
  databases still need `REINDEX` and `ALTER DATABASE … REFRESH COLLATION VERSION`.

## Gaps, in priority order

1. **Firefox embedded-source transitions.** The repeated results above
   supersede the December 2 blocker for this setup. Retain the >24 distinct
   pictures/s gate in both the first three seconds and steady playback.
   Verify other hardware separately before considering a preload strategy.
   Earlier experiments keeping two idle embeds cost 147–253 MiB.

2. **Firefox capture/helper productization — partly addressed.** An opt-in
   `source-priority` layout captures the source at 1181×663 instead of 590×331,
   but costs cadence and fails closed when the larger region is obscured or
   scrolled (one unfocused phase lost the source; cause unconfirmed); compact
   stays the default. Firefox exposes no per-tab audio for an embed, and OS-level
   per-tab isolation is unreliable (one parent PID; `media.name` inconsistent), so
   the dedicated Firefox instance remains the isolation boundary and the loopback
   must be acquired in the recording window for the old research setup.
   The owner accepted missing YouTube audio in Firefox on December 20, with
   advance notice and Chromium suggested to hosts wanting source audio.
   Possible routes for optional future audio on Windows and macOS include
   a user-installed virtual audio device or a native helper (Windows
   per-process loopback, macOS per-app capture). Neither is built or qualified;
   which platforms to support is an open owner decision. Linux uses the
   qualified private-sink/monitor route. Voices, local files and Slippi need no
   helper on any OS.

3. **Long-session/crash qualification of direct encoding — A/V sync fixed,
   memory bounded.** Both tracks use the recording `AudioContext`'s sample
   clock (`media-clock.mjs`): an AudioWorklet feeds sample-stamped audio to
   `AudioSampleSource`, and video/bookmarks map `performance.now()` onto that
   clock through `getOutputTimestamp()`, after waiting for valid output
   timestamps. `long-2` (21-minute five-person call, hidden periods, seeks,
   SIGKILL, recovery) passes A/V sync (median +12 ms, +39…−20.5 ms, drift
   0.005 ms/min; old clock +58…−37 ms, −2.3 ms/min) and memory (anonymous
   +3.2 MiB/min; the rest was page cache), with 340 ms lost and no dropped audio.
   Same 6-minute setup: old clock fails A/V 3/3, new passes 5/5 (6-minute drift
   slopes are at the noise floor; one new run fails that gate as written). Each
   composite now has one time shared by its frame and its bookmarks (fixes a
   43-ms reopen miss). The earlier clock comparison predates the
   [local-file timing adjustment](#firefox-local-file-cadence). Verify the
   adjustment in repeated runs and a ≥60-minute call with the final code.
   The start-up wait and shared composite time also came after `long-2`.
   The [short restart check](#linux-recording-reliability) now recovers the
   original disposable profile. The long run used a fresh profile holding
   the journal.

4. **Stereo cancellation — fixed for voices.** Cause: a voice track created in
   another window's audio graph slips between channels in 4-sample steps when
   it crosses into the recording graph (not the encoder). Voices keep channel 0
   and are re-centred; verified over the 21-minute call (mono ratio 1.000).
   Rule: stereo program audio must be captured in the recording window (from
   another window it cancels within minutes). Explicit mono remains a fallback.

5. **Broader qualification.** See [local pilot results](#linux-recording-reliability).
   For embedded-source research the browser budget is simulated on an
   i7-12700KF; mixed-source tests use five voices, no webcams and owned embeds;
   the YouTube proof is a separate shorter case. Still needed: modest physical
   hardware, Windows and macOS (Firefox included), webcams.

## Open owner decisions

- Whether to revisit embed preloading if other hardware shows slow transitions.
- Whether to add optional Firefox source audio if native tab audio becomes available.

## Preserve the working baseline

- `direct-vfr-1`: zero duplicate timestamps. Do **not** restore nominal
  video-track `frameRate` metadata: Mediabunny snaps timestamps to that grid and
  can create duplicates. Keep actual gaps.
- `frameDriven` composition requires the direct VFR engine (enforced).
- Voice inputs are `role: 'voice'`; tab/loopback audio is `role: 'program'`
  (`recording-audio.mjs`). `legacyStereoVoices` only reproduces the old routing.
- Direct engine: audio, video and bookmarks share the recording
  `AudioContext`'s sample clock; do not reintroduce `MediaStreamAudioTrackSource`
  on Firefox (`QUALITY_AUDIO_CLOCK=legacy` exists for A/B only). Each composite
  has one whole-millisecond time shared by its frame and its bookmarks.
- A/V sync is measured with the bias-corrected estimator in `av-sync.mjs`; the
  old estimator is still reported for comparison.
- Existing Mediabunny 1.66.5 is sufficient; no new package was added.
- Evidence: `docs/validation/local-recording-gap-fixes-2026-12-01.json` (this
  follow-up, including the 2026-12-02 runs) and
  `docs/validation/local-recording-firefox-compatibility-2026-12-01.json`.

Reproduction commands for every item are in the follow-up document. Harness
notes: new lab modules must be added to the `http.exs` allowlist; files hashed by
`quality-harness.mjs` must not be edited while a run is in progress; do not run
heavy validators on the helper CPUs while a run is starting.

Earlier checks (2026-12-02): 85 recording JavaScript tests and `mix precommit`
(523 Elixir tests) passed before the pilot work. The pilot changes pass all
86 recording JavaScript tests and all 523 Elixir tests. Revalidating the
archived 21-minute recovery file reproduced its existing 43.2 ms bookmark
miss against the 40 ms gate. Its packet timing gates and A/V measurements
were preserved.
