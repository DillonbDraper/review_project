# Recording research handoff — updated 2026-12-02

Research only: recording remains outside the free first release. **Firefox
support is required** for future recording (owner decision 2026-12-02, recorded
in [the release contract](docs/release-contract-v1.md)); a Chromium-only path was
considered and not adopted, so the Firefox-specific gaps below must be solved,
not avoided. Start with [the gap follow-up](docs/local-recording-gap-followup-2026-12-01.md),
then [the earlier Firefox findings](docs/local-recording-firefox-compatibility-followup.md).
Code lives in `scripts/local_recording_spike/`; native MediaRecorder remains the
default, with direct Mediabunny/WebCodecs encoding selected experimentally.

## Plan for the Linux recording pilot

On 2026-12-02 the owner selected a Linux pilot for shared local files and
Slippi, followed by Windows and macOS. Record the source, voices and drawing.
Participant cameras continue to work in the call and stay out of the export.
The free release still excludes recording. See the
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
4. **Qualify the room workflow.** Before integration, settle who can start a
   recording, how participants are informed, and what a switch to YouTube does
   to an active recording. Proposed switch behavior: finalize the current file
   and explain why recording stopped. Exercise start, stop, download, reopen,
   source departure, room exit and storage failure from the ordinary room UI.
   Repeat the short and long checks through that UI. Verify the free release
   still exposes no recording capability. Use the pilot results for an explicit
   ship decision.
5. **Expand by platform.** Repeat the supported-source checks on Windows and
   macOS hardware, including Firefox, before advertising support there. Schedule
   the embedded-source track separately: restore a reliable paint baseline,
   compare cold and warm transitions, and resolve OS audio routing and YouTube
   export permission before proposing that capability for release.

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
Slippi phases stayed above 29.6 distinct pictures/s. The Firefox pilot still
misses the >24 distinct-picture gate with either device workload. Repeatability
on modest physical hardware and the hour-long call and same-profile recovery
remain pending.

A Firefox camera-on comparison using the earlier audio clock and identical MP4
fixtures also missed the gate at 22.70 distinct pictures/s. The weakest phase
moved from the second file to the initial file. This single comparison shows
that the earlier clock can reproduce the cadence failure. Determining why
Firefox offers or captures fewer distinct local pictures still needs
presentation-level measurements. [Earlier-clock report](tmp/pilot-linux-firefox-legacy/firefox-cameras/quality-validation.json).

The first Firefox attempts hit a viewport setup timeout before capture. The
runner now uses the lab's native X11 window and focus setup. The initial
Chromium trial exposed a validator coordinate error when changing from a
960px source area to the 1280px canvas. The full matrix above used the corrected
local-file barcode coordinates. [Initial matrix](tmp/pilot-linux-matrix/pilot.json).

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

### Five-person YouTube seeks on Linux

**The 80-second forward seek remains a release blocker for five-person YouTube
playback on this setup.** On the second clip (`eRsGyueVLvQ`), five plain embeds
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

## Status at a glance

| Gap | Status |
| --- | --- |
| 1. Firefox embedded-source transitions | Passed once (`final-1`); **blocked on this host** by a new embed-painting regression |
| 2. Firefox capture/helper productization | Partly addressed; Windows/macOS embed audio unsolved |
| 3. Long-session/crash qualification | A/V sync fixed, memory bounded; 60-min call, own-profile recovery and one cadence question open |
| 4. Stereo cancellation | Fixed for voices |
| 5. Broader qualification | Unchanged |

## Host blockers (this machine, since the 2026-12-02 system update)

- **Embed painting regression.** After the reboot into a new NixOS generation
  (2026-12-02 07:32), Firefox paints the cross-origin embed at only ~7–9
  distinct pictures/s (was 24–29 in `final-1`), although the fixture presents
  30/s and capture delivers ~28 callbacks/s. Warm and cold runs, and the old
  audio path (`cold-legacy-1`), are equally affected; only recorder-side files
  changed since `final-1` and Firefox is the same build. The graphics/X stack
  is the leading suspect, **not confirmed**. All embedded-phase measurements on
  this host are invalid until it is explained.
- **PostgreSQL collation.** glibc 2.40 → 2.44 makes `template1` refuse to be
  copied. The spike database was created from `template0`; the user's other
  databases still need `REINDEX` and `ALTER DATABASE … REFRESH COLLATION VERSION`.

## Gaps, in priority order

1. **Firefox embedded-source transition dips — passed once, now blocked.**
   Delivery is instrumented per stage (fixture presentation, capture delivery,
   composition, saved file). Fixed: crop re-calibration gaps at switches and
   embedded composition aliasing (opt-in `frameDriven` composition on the direct
   engine). The worst dip is the **first** switch to a cross-origin embed
   (19–24 fps cold, a new content process and decoder). `final-1` (frame-driven,
   embed played briefly before recording, `QUALITY_PREWARM_EMBED=1`) passed every
   gate once with a thin margin (24.33). A product-shaped alternative, keeping a
   paused, never-played player per added embed (`QUALITY_WARM_EMBEDS=1`), costs
   +147–253 MiB for two embeds and no new processes, but its benefit could not
   be measured because of the host regression above. Local-file phases vary
   between runs; 60-Hz capture is not affordable. Next: explain the painting
   regression (or move to other hardware), repeat the warm/cold A/B and the
   `final-1` configuration several times, then decide whether the product warms
   embeds when they are added. Keep the **>24 fps** gates; duplicates never count.

2. **Firefox capture/helper productization — partly addressed.** An opt-in
   `source-priority` layout captures the source at 1181×663 instead of 590×331,
   but costs cadence and fails closed when the larger region is obscured or
   scrolled (one unfocused phase lost the source; cause unconfirmed); compact
   stays the default. Firefox exposes no per-tab audio for an embed, and OS-level
   per-tab isolation is unreliable (one parent PID; `media.name` inconsistent), so
   the dedicated Firefox instance remains the isolation boundary and the loopback
   must be acquired in the recording window (item 4). Because Firefox stays
   required, **embedded-source audio on Windows and macOS needs an OS route**:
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
   43-ms reopen miss). **Open:** (a) local-file cadence dips (≤24 fps) occur
   with both clocks, but the new clock's worst phases average ~1.6 fps lower
   (22.8 vs 24.4, 5 vs 3 runs, equal CPU) — not yet separable from variance;
   (b) a ≥60-minute call with the final code (the start-up wait and shared
   composite time came after `long-2`); (c) recovery in the user's own restarted
   profile (automation recovered only via a fresh profile holding the journal).

4. **Stereo cancellation — fixed for voices.** Cause: a voice track created in
   another window's audio graph slips between channels in 4-sample steps when
   it crosses into the recording graph (not the encoder). Voices keep channel 0
   and are re-centred; verified over the 21-minute call (mono ratio 1.000).
   Rule: stereo program audio must be captured in the recording window (from
   another window it cancels within minutes). Explicit mono remains a fallback.

5. **Broader qualification — unchanged.** The browser budget is simulated on an
   i7-12700KF; mixed-source tests use five voices, no webcams and owned embeds;
   the YouTube proof is a separate shorter case. Still needed: modest physical
   hardware, Windows and macOS (Firefox included), webcams.

## Open owner decisions

- Should the product warm an embed when it is added (memory, provider contact
  before playback, provider terms), once its benefit can be measured?
- Which operating systems get embedded-source audio in Firefox, and by which
  route (virtual audio device or native helper)?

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

Last checks (2026-12-02): 85 recording JavaScript tests and `mix precommit`
(523 Elixir tests) passed before the pilot work. The pilot changes pass all
86 recording JavaScript tests and all 523 Elixir tests. Revalidating the
archived 21-minute recovery file reproduced its existing 43.2 ms bookmark
miss against the 40 ms gate. Its packet timing gates and A/V measurements
were preserved.
