# Firefox recording and constrained host hardware

Status: research follow-up, 2026-11-30. Recording remains outside the
[free first release](release-contract-v1.md). All capture controls and supporting
code are in the isolated recording lab; deployed routes, pipelines, LiveView
sessions and Hologram authentication are unchanged.

CPU-affinity correction (quality follow-up, 2026-11-30): this machine enforces
`CPUQuota` and `MemoryMax` in user scopes, but does not delegate the cpuset
controller. `AllowedCPUs` was accepted as configuration without constraining
threads. Treat this report's historical two-core labels as **quota-only CPU
budgets**, not proof of execution on those physical cores. The packet, content,
OOM and recovery observations remain valid within that narrower scope. The
[quality follow-up](local-recording-quality-and-readback-spike.md) adds explicit
`taskset` and verifies actual thread affinities; its verified cases supersede
physical-core claims here.

Firefox capture is feasible without Region Capture, including real tab/focus
changes. This is **not a full readiness pass**: constrained five-person mixed
capture misses some encoded-frame floors, and native equal timestamps plus
stereo-to-mono compatibility remain open. Browser-only direct capture and the
two-person native/loopback path have stronger measured results than the full
five-person hybrid matrix.

2026-12-01 follow-up: [explicit mono recording](local-recording-mono-audio-spike.md)
passes an isolated eleven-minute encoder check and short two-/five-person
application checks. It folds source stereo to mono and remains opt-in. The
historical stereo failure below is unchanged; a stereo-preserving fix remains
unproven. The [bounded timestamp repair](local-recording-timestamp-repair-spike.md)
separately addresses equal video timestamps in exported copies.

The [Firefox compatibility follow-up](local-recording-firefox-compatibility-followup.md)
adds a real YouTube recording with verified same-window tab changes and OS
loopback audio, plus direct WebCodecs experiments for source-switch dips. It
distinguishes output frame rate from actual changing source pictures; refer to
that report for the remaining embedded-source performance limit.

This follows the [source-switching spike](local-recording-source-switching-spike.md).
The owner authorized exploring optional OS loopback/desktop helper support for
Firefox. That authorizes this experiment, not shipping a required installer or
selecting a production platform support policy.

## What Firefox needs

Local files and Slippi have direct source adapters. They do not require Region
Capture, browser window sharing or OS loopback. Local-file audio comes from its
media element; Slippi currently has no game audio. Conference inputs still enter
the recording mixer.

An official cross-origin embed is a different case. Firefox 160.0.1 returned
zero audio tracks from an actual, user-approved `getDisplayMedia` capture.
[MDN's browser compatibility data](https://github.com/mdn/browser-compat-data/blob/main/api/MediaDevices.json)
also lists Firefox shared-audio capture as unsupported. Requesting `audio:true`
does not supply a missing native capability.

The new lab fallback uses ordinary window capture and crops its pixels in a
canvas for embedded sources; local files/replays continue using their direct
adapters. Four app-owned color/nonce strips surround the source region, outside the
exported picture. The adapter locates and verifies all four, their alignment and
the expected aspect ratio. It verifies the small strips every frame and only
rescans the whole surface when calibration is missing, at most twice per second.
It handles measured display scaling, including fractional zoom. The actual
captured embedded source in this layout is approximately 588×330 pixels, upscaled into
the 960×540 source area of the existing 1280×720 export.

There is no `CropTarget`/Region Capture call, iframe DOM extraction, video
downloader or browser-debugging dependency in that adapter. Automation protocols
are used only by the test driver. The normal Firefox picker selects the owned
“Local recording lab” window, with a visible browser sharing indicator. Permission
is not persisted or bypassed by the proposed capture path.

The lab pins the workspace in a visible player surface during capture. Missing
or moved calibration yields the existing unavailable-source panel; it never
substitutes a whole-window image into the recording. The test-only full-window
debug PNG is explicitly gated to the owned fixture and never enters the export.
Application markers are a crop check, not an OS-enforced capture boundary: the
browser still has permission to capture the selected window. A production UX
must explain that scope and keep unrelated content outside that window.

For embedded audio the lab explicitly selects an OS loopback input. This proof
uses a private PulseAudio null sink and remapped monitor, routing only the test
Firefox to it. The monitor contains the selected source and remote conference
playback. The recorder therefore adds only the local microphone; mixing remote
receivers again would duplicate the other participants. Missing/ended sharing
or loopback is an error, and cancellation/denial releases tracks and restores
the prior layout. The user's system audio defaults were not changed.

No npm/Hex library was added. The proof uses the already installed PulseAudio
17.0 tools, Xvfb, systemd and Python/X11 for research infrastructure. PulseAudio
is an external OS component of this tested helper setup. Users would need an
available loopback input or a separately engineered native helper for this path.

## Native helper options

The Linux loopback path is executed here. Windows/macOS support is a documented
design option, not a tested claim:

| Platform | Candidate | Remaining implementation work |
| --- | --- | --- |
| Linux | Dedicated PulseAudio/PipeWire playback sink and monitor exposed as an input | User routing, supported audio stacks, monitoring/headphones, portal/Wayland capture and installation UX. Only PulseAudio/X11 is tested here. |
| Windows | WASAPI loopback, preferably a selected browser process tree | Microsoft's [application-loopback sample](https://github.com/microsoft/Windows-classic-samples/tree/main/Samples/ApplicationLoopback) demonstrates include/exclude process trees and requires build 20348 or later. A helper must supply that audio to the browser or own the capture pipeline. Ordinary endpoint loopback can include other applications. |
| macOS | ScreenCaptureKit audio in a native helper | Apple's [sample](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-in-macos) and [`capturesAudio`](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration/capturesaudio) expose native capture audio. Firefox does not automatically receive that stream as a microphone; a bridge or virtual input is still needed. |

A product helper would need explicit user consent, constrained browser pairing,
device/process selection, signed packaging, disconnect handling, clock/latency
calibration and support across the selected OS versions. A system-wide loopback
may capture notifications or unrelated playback. Keeping the source audible and
isolating its routing are part of the workflow. The experiments verify source
and voice presence/deduplication, not precise cross-platform lip-sync latency or
acoustic echo cancellation with physical microphones/speakers.

Actual YouTube audiovisual export remains unqualified. The capture matrices use
owned cross-origin videos and real Slippi singles. The existing
[YouTube permission brief](youtube-recording-permission-brief.md) remains a
separate production gate; this Firefox mechanism does not grant platform or
content permission.

## What the hardware simulation means

The host is an Intel i7-12700KF with about 47 GiB RAM. It is not representative
low-end hardware. Whole-browser systemd cgroups constrain CPU time and memory;
the requested CPU affinity was not enforced, as corrected above; remote participants run in another browser outside that budget, as
they would on other users' devices. The app server is also outside the recording
host's budget. Xvfb and the small OS audio service are separate infrastructure.
These are browser budgets, not a claim that the entire OS runs in 2–3 GiB RAM.

The strict Chrome profile enforces CPU quota 200% and 2 GiB browser memory.
The broader Firefox profile enforces quota 400% and 3 GiB. Requested core masks
were not enforced. Tests also retain stricter Firefox failures at 2 GiB. Neither cgroups nor CPU affinity
reproduce an old CPU's architecture/cache, slow storage, thermal behavior,
integrated GPU, limited total RAM, or a real WAN.

A separate 4× DevTools throttle is only a main-thread diagnostic. Its fixed-work
benchmark slows about fourfold while its worker benchmark stays approximately
unchanged. It is not a whole-machine quarter-speed simulation.

## Results and interpretation

Final measured results and independent media checks are recorded in
[the validation artifact](validation/local-recording-firefox-modest-2026-11-30.json).
Raw reports, failed attempts, exports and logs are retained under
`tmp/local-recording-spike/firefox-modest-20261130/`.
An [actual saved five-person Firefox frame](validation/local-recording-firefox-modest-2026-11-30.png)
shows the owned embedded source and five camera tiles. That successful embedded
phase does not imply that the local-file phases met the cadence floor.

| Browser budget / workload | Measured result |
| --- | --- |
| Chrome, 200% CPU quota / 2 GiB, five-person five-minute singles | Encoded phases 28.3–30 fps; saved content, five voices, bookmarks and packet integrity pass. |
| Same Chrome budget, all nine source transitions | Encoded phases approximately 29–30 fps; saved imagery/audio pass. |
| Same Chrome budget, approximately 30 minutes | Completes and passes media/mux/repair checks, but final phases fall to 23.3 and 19.2 encoded fps. |
| Firefox, 200% CPU quota / 2 GiB, mixed-source capture | Actual cgroup OOM in one run; clean repeat also misses the cadence floor. |
| Firefox, 400% CPU quota / 3 GiB, five-person direct capture | Encoded phases 26.3–30 fps, including 90 seconds hidden; native timestamp caveat remains. |
| Same Firefox budget, two-person mixed capture + ten-minute focus soak | Approximately 30 painted / 29.5 encoded fps overall; actual source motion and voice content pass. Equal-timestamp and mono-fold gates remain failed. |
| Same Firefox budget, five-person mixed capture | Embedded phases near 30 encoded fps; some brief local-file phases near 20 fps. Resource-control candidates do not close this gap. |

The five-minute Chrome five-person singles test passes every phase above 24 fps,
including background tabs, repeated replay visits, a paused drawing, camera
freshness, all five voices, fresh-file bookmark seeking and native encoded packet
integrity. The nine directed local-file/Slippi/owned-embed switch matrix also
passes in the 200%-quota/2-GiB Chrome profile; actual core affinity was unqualified.

The 30-minute run completes with a playable export and unchanged implementation,
but fails the existing per-phase cadence floor near its end: final hidden phase
23.44 painted / 23.30 encoded fps, final restored phase 19.20 fps. Earlier playing phases range from
26.07 to 29.49 fps. Its saved geometry, source/camera counters, all five audio
pilots, 40 reopened bookmarks and native packet/hash/timestamp/configuration
checks pass separately. The largest event/frame difference is 60 ms. This is
not a long-session performance pass. Firefox capture diagnostics overlapped its
last portion on the same physical host, while the requested browser CPU affinities were not enforced. This does not establish an intrinsic 30-minute regression or a memory
leak. An isolated repeat is needed to assign the cause; this run remains failed.

The 4× main-thread experiment fails at roughly 10–13 fps during play. A trial
that handed a DOM document directly to Canvg instead of serializing/parsing SVG
also fails and was reverted. The paused scene stays near 30 fps. There is no
measured basis for claiming the current animated replay path meets the quality
floor on arbitrarily slow hosts.

Firefox's strict 2-GiB window-capture attempt is killed by an actual cgroup OOM.
A clean repeat avoids OOM but misses the frame-rate floor. A four-thread/2-GiB
repeat completes all nine switches and produces a valid source/audio/bookmark
export, but one short phase is 23.88 fps. These failures are retained; increasing
the test budget or passing file integrity does not retroactively pass them.

The final four-thread/3-GiB Firefox direct-adapter run completes a 124.200-second
five-person recording with two local files, two singles replays and restoration.
Its 90-second hidden replay phase paints at 29.31 fps; other phases range from
29.70 to 29.96 fps. Sixteen saved bookmarks reopen, with a largest event/frame
difference of 165 ms. No native sharing or OS loopback is used by that run.

The final two-person Firefox mixed-source run completes 666.860 seconds. All
nine directed source-type switches and its focus trial paint around 30 fps. The
ten-minute owned-embed soak averages 29.992 fps; 540 one-second samples report
actual native focus loss, advancing source time, active recording and available
capture. Fifty-nine saved bookmarks reopen, with a largest event/frame difference
of 84 ms. Hiding/restoring the source region also produces an unavailable panel
and then recovers without ending the recording.

These are live-capture/cadence and bookmark passes. The existing stricter file
gates reveal two additional qualification issues, retained as failures:

1. Each of those two Firefox exports contains one pair of video packets with an
   equal millisecond timestamp, at 55.971 and 180.438 seconds respectively. There
   are no backwards timestamps. FFmpeg's output muxer rejects the equal DTS,
   so the original full-file checks fail. Browser reopen/seek succeeds. Separate
   diagnostics decode every video/audio frame using a frame-index clock only
   for the discarded decode output, then independently inspect the untouched
   file timestamps. They do not repair, retime or drop any saved packet, nor
   relabel the strict gate as passed.
2. In the ten-minute file the mono-downmixed 440-Hz host pilot falls below its
   floor near the end. Individual stereo channels retain approximately 0.012
   amplitude both near 60 seconds and 600 seconds; the mono sum near 600 seconds
   falls to approximately 0.0036 through phase cancellation. The embedded-source
   and remote-voice pilots remain present. This is a stereo/mono compatibility
   issue rather than evidence that microphone samples disappeared. Opus has
   documented [phase-inversion controls affecting mono downmix quality](https://opus-codec.org/docs/opus_api-1.6/group__opus__genericctls.html);
   attributing this exact case to that mechanism remains an inference, not a
   proven cause. Mono recording or an encoder with explicit phase control are
   candidates to test, not selected production defaults.

Separate saved-content checks pass for both files: source geometry and counters,
camera freshness, all participant pilots in individual stereo channels, source
audio handoffs and full decode. The ten-minute file's largest video packet gap
is 236 ms; the direct five-person file's is 231 ms. Audio gaps are 20 ms. The
original strict-timestamp and mono-downmix failures remain alongside these
diagnostic passes. This follow-up demonstrates Firefox recording feasibility;
it does not close those compatibility gates for production.

The ten-minute Firefox export preserves all 19,672 native VP8 and 33,343 Opus
packets exactly, including PTS/DTS, decoder configuration and packet side data.
The equal video timestamp is therefore present in Firefox's native recording,
not introduced by Mediabunny. No packet was retimed or dropped to pass a check.

A five-person native-window/loopback run completes 219.860 seconds, including
all nine handoffs and a 150-second owned-embed focus soak. Its live counters
paint at 28–30 fps and all source/voice/camera content checks succeed. Independent
packet counts, however, put three local-file phases at only 19.6–19.7 encoded
fps. It therefore **fails the saved-frame quality floor**, despite passing the
live counter. The embedded phases stay near 30 fps. The existing per-phase RGB
reference check also runs out of early references after adaptive reference
thinning; the separate content probe checks retained geometry plus actual
source counters for every visit. That probe limitation is distinct from the
real encoded-frame-rate failure.

Two bounded resource experiments fail the same saved-frame floor and are
reverted: disabling native video tracks while direct adapters are selected;
then also pausing/detaching their video consumer and resuming it for embeds.
The latter still encodes local-file phases around 20–22 fps. The raw reports,
per-phase packet rates and detached-consumer candidate source are retained.
These tests do not establish a single root cause. In particular, the direct
five-person run measures six-second local phases while the matrix measures
approximately 2.2-second post-switch phases; startup transients and sustained
rates need an equal-dwell comparison before attributing the difference solely
to unused native sharing. There is no justified performance fix from these
experiments to retain in the final adapter.

The same-window tab probe passes in this Linux/Firefox build: changing to an
owned unrelated tab keeps the originally selected embed in the capture and
continues its motion. Saved source-relative bookmark counters differ from their
expected source times by at most 52 ms across hiding and restoration. This is
an observed provider behavior, not a promise that every OS/window picker retains
the same surface. The crop guard remains necessary when a provider follows
visible window contents instead.

## Actual crash recovery

The actual 2-GiB Firefox OOM journal recovers a 50.760-second committed prefix
from 49 durable chunks in approximately 421 ms. All 25 durable bookmark event
times and source/visit identities remain unchanged. Twenty-four targets reopen
and seek in a fresh browser context; the one whose media was not committed is
retained with a disabled/unavailable target, matching the owner's selected
behavior. Original chunks are retained.

The recovered file also contains an equal video timestamp, so its original
strict FFmpeg output-DTS check remains failed. A separate full-content decode
and explicit bookmark-identity/availability check pass. The recovery result is
reported with that native timestamp caveat, not as an unconditional strict-file
pass. The constrained long Chrome damaged-tail copy also recovers, preserving
all retained per-track payload hashes and timestamps and reopening 40 bookmarks.

## Test-environment corrections

The normal native picker is used for each window test. An earlier microphone
permission-bypass preference was removed; the final profile uses explicit
WebDriver microphone permission for the owned origin, and a real OS input.

Firefox's recommended automation preferences include `focusmanager.testmode`,
which can conceal native focus loss. The final profile disables that mode and
recommended preferences, restoring only the WebDriver file-input preference.
Mozilla documents these preferences in its
[source](https://github.com/mozilla-firefox/firefox/blob/main/remote/shared/RecommendedPreferences.sys.mjs).
The private minimal X11 manager was corrected to publish native active-window
changes. Native focus loss/restoration is independently observed as
`document.hasFocus(): true → false → true`. A test-only activation wrapper avoids
redundant BiDi activation of an already selected visible tab on this minimal
desktop. No recorder policy or quality threshold is relaxed.

Firefox-supplied local-file playback in a Chrome guest hit a readiness timeout
during setup. Firefox recording tests therefore explicitly mark guest source
playback as unqualified, while still requiring actual advancing inbound camera
and audio RTP. They demonstrate host-source recording and conference capture;
they do not qualify every Firefox↔Chrome source-sharing/synchronization path.

Browser freezes and OS suspension remain outside this acceptance scope. None of
the worker, crop or native audio paths can create source frames while the source
browser or operating system is suspended.

## Reproduction and remaining decisions

`launch-research.mjs` records detached process IDs/logs for the private display,
server, browsers and audio service. Following the affinity correction,
`limited-chrome` now explicitly launches through `taskset -c 16-17` with a 200%
quota and 2-GiB limit. `limited-firefox` now uses `taskset -c 0-3`, a 400% quota
and 3-GiB limit. These corrected launch defaults differ from the historical runs
above. `quality-affinity.py` verifies actual thread masks and kernel resource
limits. Setting `AllowedCPUs` alone is insufficient in this user's systemd tree.

The Firefox harnesses use `RECORDING_BROWSER=firefox`,
`FIREFOX_DEBUG_URL=ws://127.0.0.1:9283/session`, `FIREFOX_NATIVE_WINDOW=1`,
`FIREFOX_NATIVE_FOCUS=1`, and the native download directory saved in the dedicated
profile. `LOCAL_RECORDING_APP=http://localhost:4504` selects the isolated dev
wrapper. `GUEST_CHROME_DEBUG_URL=http://127.0.0.1:9282` puts remote participants in
another browser. `RECORDING_SKIP_GUEST_SOURCE_READY=1` explicitly retains the
separate source-delivery qualification gap; it does not bypass conference RTP.

- `portable-direct-harness.mjs`: five-person local/replay capture, hidden phase,
  saved-file reopen/bookmarks; no native sharing or loopback.
- `firefox-window-harness.mjs`: all nine source-type handoffs, explicit native
  picker/loopback, actual OS focus trial, unavailable-region recovery.
  `FIREFOX_WINDOW_PARTICIPANTS=5` selects a full call and distinct source/voice
  pilots. `FIREFOX_WINDOW_SOAK_SECONDS` selects the additional focused/unfocused
  capture duration.
- `firefox-tab-policy.mjs`: controlled same-window tab change and restoration;
  saved source counters are compared against source-relative bookmark times.
- `validate-switching.mjs`, `validate-source-export.mjs`,
  `validate-source-audio.mjs`, `validate-window-soak.mjs`: original stricter gates,
  with `SOURCE_REPORT` selecting a completed capture report.
- `validate-firefox-content.mjs`: separate decoded-content, per-channel audio,
  saved-frame-rate and equal-timestamp diagnostics. This does not pass or rewrite
  the original failed strict timestamp/mono tests.
- `encoded-phase-rates.mjs`: packet-count cadence for every measured phase,
  including the constrained Chrome runs and rejected Firefox candidates.
- `journal-integrity.mjs`: exact native encoded payload/timestamp/configuration
  comparison, including Firefox's native download directory and saved container.
- `repair-long.mjs`: damaged-tail copy of the long Chrome journal; original
  journal/export retained.
- `recover-firefox-oom.mjs`: selects the actual interrupted recording in this
  dedicated Firefox profile and exports its committed prefix.
- `validate-firefox-recovery.mjs`: completes the independent decoded-content and
  immutable-bookmark checks while retaining the original strict-DTS failure.
- `summarize-firefox-modest.mjs`: regenerates the compact validation artifact
  after the raw cases have completed.

Production still needs a capture/setup/recovery UX, a supported helper/OS policy,
actual low-end hardware checks and device quality selection. The Firefox native
timestamp and mono-downmix cases need an explicit compatibility policy and
follow-up validation. Native sharing and a routed audio input must be monitored
as independent resources. A dedicated audio route may include every tab/process
routed to it; a dedicated capture window alone does not isolate its audio.
Minimum hardware cannot be derived from a painted-frame counter or one short
successful export. Actual encoded frames, voices, saved imagery and bookmarks
must be part of a preflight and sustained-load gate.

Final checks: **102 JavaScript tests** pass and **`mix precommit` passes all 523
Elixir tests**, compilation and formatting. The first precommit run missed an
existing chat-channel test's 100-ms reply deadline; its focused retest and final
full run pass. Failed test and experiment logs remain retained.

All temporary research browsers, constrained scopes, loopback servers, private
PulseAudio, Xvfb and the private window manager are stopped. Ports 4503–4504 and
9281–9284 are closed. Test profiles, journals, exports and evidence are retained;
the project's database service is left running.
