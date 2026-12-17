# Standalone exports involving YouTube: first integration spike

Status: standalone exports are the owner's preferred research direction,
2026-11-29. Workspace capture mechanics pass with owned media; official YouTube
playback passes a read-only probe. **Actual YouTube audiovisual export remains
unqualified, and platform/content permissions remain open.** No recording feature
is enabled in the free first release.

2026-12-01 follow-up: [actual YouTube audiovisual recording](youtube-recording-real-source-spike.md)
now passes a short two-person Chrome test with Blender's licensed source, native
tab audio, focus changes and fresh-file bookmarks. The results below remain the
earlier owned-media/read-only evidence. Production permission review and broader
browser/OS/hardware qualification remain open.

Follow-up: [recording across source switches](local-recording-source-switching-spike.md)
demonstrates the nine directed transitions with owned cross-origin exports and a
separate real YouTube playback matrix. Actual YouTube audiovisual export remains
unqualified.

## Concrete implementation

The isolated lab now has a workspace-source capture action. It captures
`#video-player-host` inside the actual application iframe, using that frame's
`CropTarget` realm. This is distinct from the earlier controlled test iframe.
An embedded cross-origin player can remain opaque to application JavaScript:
the browser supplies user-selected tab pixels. No private YouTube interfaces or
media URLs are accessed.

The lab keeps the workspace source visible, requests the current tab plus audio,
then crops to the app-owned source rectangle. Source recording requires an audio
track; a video-only selection is rejected and every acquired track is released.
A crop failure also releases tracks. Source audio ending stops recording; a muted
video capture track produces an unavailable source image instead of presenting a
stale frame as current. The original workspace styling/scroll is restored on close.
The capture target must remain rendered and unobscured. Ordinary app dialogs and
other occluding UI can appear in a Region Capture; this is not invisible/offscreen
iframe extraction or an isolated source-audio API. Audio contains the selected
tab's mix. Remote conference playback stays audible and is included once, with
the local microphone mixed separately.

Recording metadata now includes source identity on each bookmark and a sparse
source-state journal: recording time, source ID, player-reported position/state,
rate, ready/blocked/error, mute and volume. Sampling occurs during composition at
most four times/second. Transitions, reported discontinuities and 10-second
checkpoints are retained. This is not frame-accurate source timing or an ad detector;
it cannot infer unobserved YouTube state. A full production event journal would
need its own persistence/retention design for arbitrarily long sessions.
Entries are observed context, not recovered-media availability claims. After a
crash they may describe time beyond the retained media tail; existing normalized
bookmark availability remains authoritative. No external-embed session viewer is
implemented here.

All code is under `scripts/local_recording_spike/`; deployed Phoenix routes,
pipelines and LiveView sessions are unchanged. The wrapper serves the new exact
asset names only on the explicit loopback research server. The real workspace's
existing Hologram authentication middleware is retained. No production YouTube
player or drawing policy was changed.

## Owned-media proof

`workspace-capture-harness.mjs` creates a real two-person mesh room, selects the
owned local video through normal source controls, enables cameras/microphones,
and chooses native tab capture. It exercises play, pause, backward seek, another
tab, restoration, chat and a second source identity. This proves workspace capture
and exported context; it does not simulate a passing actual YouTube capture.

| Check | Result |
| --- | --- |
| Native nested crop | Pass; browser-tab source, 600×338 pixels in this research layout, rendered into the existing 960×540 source area. This includes upscaling, not original-resolution extraction. |
| Compositor rates | Approximately 30 fps across play, pause, another focused tab, restoration and replacement. |
| Actual file decode | Clean FFmpeg decode; 923 video packets, 29.857 fps overall, p95 packet gap 39 ms, maximum 79 ms. |
| Saved source and cameras | 30 independent FFmpeg source/camera samples pass. |
| Bookmarks | Six reopened bookmarks; maximum event-to-frame error 25.6 ms. Source IDs change correctly after replacement. |
| Source movement | Independent owned-video barcodes agree with source context within 53 ms at five phase probes, including pause and replacement. |
| Source/voice audio | Correct source silence while paused; source and both participant tones present during playback; no doubled remote voice. |
| Journal | Source/state, paused position, backward discontinuity, checkpoints and replacement identity retained. |
| Nested-workspace A/V pulse | A second owned-media run passes; 13 detected flashes align with beeps within 54 ms. One beep during source replacement lacks a detected flash; transition continuity remains unqualified. |

The generic exact-frequency tone validator flagged the initial audio probe. The
original failure is retained. Rechecking those exact timestamps with a +/-1%
frequency search, at the same amplitude floors, passes: for example the 220 Hz
source pilot is near 218.8 Hz at 3 seconds, and the remote 660 Hz pilot near
663.4 Hz. Independent phase probes also pass. This is a fixture-analysis change,
not a lowered amplitude threshold or a claim about arbitrary speech recognition.
Tests cover shifted tones, silence and rejecting a microphone harmonic as source.
The two-person continuous-tone capture lasts 30.914 seconds and exports an
8,254,026-byte WebM. The additional pulse run exercises the same actions; the
audio-onset detector uses a 50 ms window and 10 ms step, rather than claiming
sample-accurate synchronization.

## Actual YouTube playback probe

`youtube-playback-probe.mjs` uses the official Google developer demo video
`M7lc1UVf-VE` through the application's official `youtube-nocookie.com` embed and
documented player facade. The probe records state values only; display capture,
MediaRecorder and YouTube audiovisual export are never started.

The player became ready at zero, advanced approximately five seconds after Play,
paused near 5.011 seconds, and reported a paused position of 10 seconds after a
seek. Drawing remained disabled. This establishes visible playback/API access in
this environment. It does not qualify actual-frame seek accuracy, ads, buffering,
protected content, source changes, background playback or YouTube recording.

## Remaining gate for the preferred export

The [review brief](youtube-recording-permission-brief.md) describes the exact
standalone export for permission review. No request has been sent. A content-owner
test URL and resolution of the platform permission requirement are outstanding.
Both are distinct from browser capture consent. The owner prefers the standalone
file; the interactive official-embed session viewer has not been substituted as
an approved product decision or implemented in this spike.

After the necessary source/permission questions are resolved, actual YouTube
capture must test saved pixels/audio, ads and buffering as observed, mute/volume,
source changes, consent/end-sharing and tab/focus/minimized behavior. Record the
browser/OS matrix and fresh export/bookmark results. The previous 30-minute
Slippi pass and owned-media capture pass do not establish those results.

Raw evidence is under `tmp/local-recording-spike/youtube-20261129/`. The compact
validation artifact preserves each scope/verdict separately. No external library
was added. Existing Mediabunny and its accepted Opus metadata patch are reused.

82 JavaScript tests pass, including the new source journal, required-audio/crop
cleanup and pilot-tone checks. `mix precommit` passes with 523 Elixir tests.

Use the existing research server with `HOLOGRAM_START=1`, a disposable
`review_recording_spike_...` database, a separate loopback port and an isolated
output root containing the owned `fixture.mp4`. The workspace harness output
folder also needs that fixture. Run `workspace-capture-harness.mjs` with
`LOCAL_RECORDING_APP`, `LOCAL_RECORDING_OUTPUT`, `CHROME_DEBUG_URL` and
`PERSISTENT_HOST=1`. Use a headed browser and native tab-selection flow (the
automation-only title-selection flag was used for repeatable tests here).
`youtube-playback-probe.mjs` performs the separate read-only probe; its default
video is the official developer demo, not an authorized export test source.

The compact [validation evidence](validation/youtube-recording-export-2026-11-29.json)
keeps owned-media exports and actual YouTube playback in separate result fields.
An [exported owned-media frame](validation/youtube-recording-owned-workspace-2026-11-29.png)
shows what the workspace-source composite contains. The short demo WebM remains
in the raw evidence's `workspace/downloads/` folder; it contains no YouTube media.
