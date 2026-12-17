# Firefox recording compatibility follow-up

Research date: 2026-12-01. Recording remains outside the first free release.
These are research adapters and harnesses, not a shipped recording feature.

## Current result

Actual YouTube recording works in Firefox on this Linux/X11 host with an
explicit OS playback loopback. The final native-recorder test includes both a
same-window tab switch and focus on another application window. Local-file
switch dips can be bypassed with direct realtime WebCodecs encoding through
Mediabunny. Mixed embedded-source motion still needs separate qualification;
a 30-fps output alone does not establish 30 changing source pictures per second.

Reducing the captured viewport did not resolve embedded-source cadence. No
stereo-preserving fix is claimed from these short tests.

Evidence index: [validation JSON](validation/local-recording-firefox-compatibility-2026-12-01.json).
Detailed successful and failed attempts remain under
`tmp/local-recording-spike/firefox-compat-20261201/`.

## Actual YouTube proof

`youtube-9` records the official Blender Foundation Big Buck Bunny embed
(`YE7VzlLtp-4`), two synthetic participant cameras, and 440/660-Hz discussion
pilots. The native display picker selects the application. App-owned nonce
markers validate the crop; no private iframe access or media download is used.

The 96.8195-second standalone VP8/Opus export passes:

- Strict timestamps and complete decode: 2,846 video packets; maximum video gap
  93 ms and audio gap 20 ms.
- Saved phase cadence: at least 29.24 fps across playback, pause, backward seek,
  mute/unmute, tab changes, application focus changes and restored focus.
- Independent visible-player screenshots, saved source imagery, camera clocks,
  source audio and both discussion voices.
- All 15 fresh-file bookmarks, retaining their event times. Maximum event/frame
  difference: 56 ms.
- Twenty seconds in another tab in the same window: the recording document is
  hidden, its source stays available, and the movie advances 20.26 seconds.
- Native browser and fixture CPU-affinity audits. Peak browser cgroup memory is
  2.165 GiB, under its 3-GiB cap.

The browser supplies **zero native shared-audio tracks**. The selected OS
loopback supplies two channels with echo cancellation, noise suppression and
automatic gain control disabled. This is a Linux helper-assisted proof; it does
not implement or qualify a Windows/macOS installer or audio bridge.

The source crop is about 590 by 330 pixels, scaled into the 960-by-540 source
pane of the 1280-by-720 recording. This does not establish original-resolution
YouTube capture. A larger dedicated source layout remains a production task.

The movie is CC BY 3.0. Credit: (c) copyright 2008, Blender Foundation /
www.bigbuckbunny.org. See the [publisher's license statement](https://peach.blender.org/about/)
and [official video](https://www.youtube.com/watch?v=YE7VzlLtp-4).
The recording captures excerpts, scales them and adds synthetic participants.
Platform permission and wider publisher/live/ad/region cases remain separate
from this mechanism test.

## Audio-input and timestamp changes

`loopback-input.mjs` enumerates already-authorized devices without opening a
throwaway input. If a permission probe is necessary, it retains that stream and
transfers ownership only when the explicitly selected device matches. A different
selection is acquired explicitly; it never silently substitutes the probe.
Unused probes close on failure or page exit.

Earlier runs stalled at a second `getUserMedia` acquisition after closing the
permission probe. Subsequent capped runs initialize successfully with the new
ownership path. This narrows a device-lifecycle problem; it does not establish
Firefox's internal cause. The display video consumer also attaches before audio
acquisition, and failure to start video produces a bounded retry error.

The accepted bounded VP8 timestamp repair is now an opt-in recording policy
persisted with the journal. Normal export and recovery read the same policy.
`youtube-9` performs it inside browser export: three duplicate video timestamps
move by 1 ms. Audio and source/event timing are not retimed. An earlier
`youtube-4` copy experiment independently verifies that its two 1-ms repairs
preserve every encoded packet, all 2,330 decoded frames and every decoded audio
sample; all 14 repaired-file bookmarks reopen in fresh Firefox. That earlier
capture had an escaped thread and is not a constrained-hardware qualification.
Default research recording still preserves timestamps unless the policy is
explicitly selected.

## Source-switch investigation

The five-person tests retain the shared source and all five voices, with webcams
off. Normal controls load real local files and Slippi singles; two owned
cross-origin videos exercise the embedded capture path. The full sequence
covers all nine directed source-type transitions. Each ready phase lasts about
12 seconds; its first three seconds and remaining steady interval are checked
separately. The existing encoded floor remains **greater than 24 fps**.

| Candidate | Weakest first-three-second encoded fps | Weakest steady encoded fps | Result |
| --- | ---: | ---: | --- |
| Native, capture on canvas changes | 22.33 | 29.40 | Local-file transition dips remain |
| Native, 6-Mbit/s video | 22.33 | 28.26 | More bitrate does not remove the dips |
| Native, foreground refresh demand, targeted local test | 21.67 | 29.38 | No fix |
| Direct WebCodecs, quality mode, targeted test | 11.67 | 13.57 | Too slow under the budget |
| Direct WebCodecs, realtime mode, targeted test | 29.67 | 29.95 | Local output and source-motion gates pass; an embedded transient does not |
| Direct realtime, 60-Hz full-viewport input | 29.00 | 29.85 | Output passes; some embedded source-motion intervals fail |
| Direct realtime, 60-Hz compact viewport | 29.67 | 29.85 | Output passes; weakest embedded steady source motion is 20.61 fps |
| Direct realtime, variable timestamps, 30-Hz input | 29.33 | 29.80 | Local/Slippi motion and all steady intervals pass; first embedded transient is 19.33 fps |
| Direct realtime, variable timestamps, 540p30/tiny readback | 29.67 | 29.92 | Local/Slippi motion and all steady intervals pass; one embedded transient is 21.00 fps |

All rows above retain their failed overall gates. Completed tests pass saved
geometry, source/camera clock checks, discussion audio and fresh-file bookmarks.
Native equal timestamps remain separately flagged where observed. An earlier
native-only source-crop experiment also failed to remove local dips; it is not
promoted to the default source renderer.

The refresh-demand experiment observes about 13 animation callbacks per second
during a local switch, followed by about 59. Worker painting continues near
30 Hz. Direct realtime encoding explicitly snapshots the composed canvas into
Mediabunny's `CanvasSource`, uses native VP8/Opus WebCodecs encoders, and writes
append-only WebM into the existing bounded durable journal. It bypasses the
canvas-stream sampling step. Quality mode and realtime mode have materially
different CPU costs; the former is not a viable configuration here.

The targeted realtime test saves about 30 output frames per second and
27.67–29.49 changing local-source pictures per second. The all-combination
60-Hz test retains at least 26 changing local pictures per second during switches
and about 29.3 changing Slippi pictures per second. However, some embedded
steady intervals fall to 21.01 changing pictures per second despite a 30-fps
output. The new source-cadence validator decodes the fixture's actual saved frame
barcode so a moving recording clock cannot conceal repeated source images.
This is a stronger gate than the earlier packet-only cadence check. It is for
these 30/60-fps fixtures; real 24-fps movies cannot be required to supply 30 unique
pictures per second.

The direct recorder quantizes submitted times to WebM's 1-ms timebase and skips
an extra submission in the same tick. This alone did not prevent duplicate
exported timestamps: the compact experiment has 347 equal video timestamps
among 4,702 packets. The configured nominal track frame rate also causes
Mediabunny's WebM muxer to snap times onto a 30-Hz grid. `direct-vfr-1` omits that
optional track metadata and uses 30-Hz native input. All 4,645 video packets and
7,826 audio packets have strictly increasing timestamps, without export repair.
All 37 bookmarks reopen within 30 ms of their original event times. Every local
and Slippi source-motion interval passes, as do all embedded steady intervals
(25.49–28.03 changing pictures per second). One first-embedded transient remains
at 19.33 changing pictures per second, so the overall transition-quality gate
still fails. The unfocused embedded phase passes. The largest video packet gap
across the whole recording, including source preparation, is 302 ms; audio gaps
stay at 20 ms. CPU/memory placement audits pass.

The adapter does not invent intermediate pictures or compress genuine gaps.
The native recorder remains the default research backend; the direct backend
is explicitly selected for experiments.

`direct-vfr-540p-1` reduces the output to 960 by 540 and uses the existing tiny
reference readback. It also has zero equal timestamps, passes all content checks,
and reopens all 37 bookmarks within 19 ms. Embedded steady motion remains above
26 fps, but one embedded-to-embedded transient is 21 fps, so this is not a
reliable transition fix. Peak browser memory is 2.574 GiB, compared with
2.713 GiB in the final 720p case. Both budget audits pass. The existing 720p
acceptance target is unchanged.

## Hardware and isolation

The host is an i7-12700KF with about 47 GiB RAM. The browser budget is CPUs 0–3,
two physical P cores/four hardware threads, quota 400%, and memory limit 3 GiB.
Helpers and guest browsers use CPUs 4–15. This is a constrained modern host,
not a measured low-end laptop, GPU qualification or whole-machine 3-GiB budget.

Actual per-thread masks are audited. The final benchmark uses a small local C
interposer to clamp browser affinity requests to their allowed mask while
allowing codecs to request affinity. An earlier benchmark-only filter rejected
those requests outright; its cases retain that distinction. Neither helper is
part of the application or recording installation.

Each run owns its display, profiles, process groups and disposable research DB.
PulseAudio runs in a private D-Bus session with verified readiness. Firefox's
playback monitor is separate from guest Chrome playback, preventing the test
from mixing returned host voices into its loopback. Debugger endpoints are read
from each owned browser's listener log and verified against its identity.

The audio isolation boundary is the dedicated Firefox instance, not one tab.
The blank-tab test does not qualify recording while another tab in that same
instance plays unrelated audio. A production helper must preserve that boundary
or implement a narrower audio route. Windows/macOS routing, installer UX,
long-session recovery, actual modest devices and wider export/player support
remain production gates.

No new third-party package was installed. This work uses the existing Mediabunny
1.66.5/Canvg dependencies and installed system tools. Stereo remains the default;
short five-person tests retain the host when folded to mono, but do not close
the historical long-run stereo cancellation issue.

## Reproduction and remaining decisions

On this host, use a fresh output directory for each invocation:

```sh
QUALITY_ENGINE=webcodecs taskset -c 4-15 node scripts/local_recording_spike/firefox-compat-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/fresh-direct
taskset -c 4-15 node scripts/local_recording_spike/firefox-compat-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/fresh-youtube youtube
```

The runner is a host-specific research tool: it requires the installed Nix
tools, development PostgreSQL, prepared owned fixtures, private display `:103`
and the existing research assets. Its native-picker automation only accepts the
owned display/window geometry. It creates disposable browser profiles and a
research database, verifies its private audio backend, and stops its owned
browser scope and helper processes. It leaves development PostgreSQL running.

For implementation, keep these findings separate:

- Firefox embedded audiovisual recording has a helper-assisted Linux proof,
  including tab/focus changes. Other OS audio bridges and audio isolation still
  need an explicit supported design.
- Direct realtime encoding is a candidate solution for the local/Slippi switch
  dips. Its variable-timestamp configuration avoids newly introduced duplicates.
  The full mixed-source transition gate remains open, and this new recording
  backend still needs its own long-session/crash qualification.
- Stereo preservation is conditional follow-on work, not resolved by these
  successful short checks. The existing explicit mono fallback remains available.

The release contract, production routes, authentication and camera controls are
unchanged by this follow-up.

Final regression verification: **64 recording JavaScript tests pass**, including
real-file muxing and truncated-tail recovery. **`mix precommit` passes with 523
Elixir tests**, warnings-as-errors compilation and formatting. These regression
passes do not override the failed embedded transition-quality gates above.
The final owned browser/helper job leaders have exited, the private display
socket is gone and the Firefox benchmark scope is inactive.
