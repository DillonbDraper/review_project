# Recording across source switches

Status: research demonstration passed on desktop Chrome 158/Linux, 2026-11-29
local time. Continuous recording works across all nine directed source-type
transitions using local files, Slippi singles and owned cross-origin media.
The real local-file/YouTube/Slippi playback matrix also passes, with recording
off. **Actual YouTube audiovisual export remains unqualified.** Recording remains
outside the free first release.

## Transition results

Rows identify the previous source and columns the next source. Every cell in
the real playback matrix passed through the normal room selection controls,
with two participants and advancing inbound camera/audio traffic.

| Real playback | Local file | YouTube | Slippi singles |
| --- | --- | --- | --- |
| Local file | Pass | Pass | Pass |
| YouTube | Pass | Pass | Pass |
| Slippi singles | Pass | Pass | Pass |

The official YouTube embeds used `M7lc1UVf-VE` and `aqz-KE-bpKQ`.
Both participants followed the selected source; the largest observed reported
position spread among ten settled phase samples was 0.176 seconds. This is
a small switching probe, not a statistical synchronization or ad qualification.
The probe never started a recorder, screen capture or audiovisual export.

The exported-media matrix instead used two local videos, two real singles
replays and two owned cross-origin videos with different pictures/audio pilots.
The cross-origin fixture occupies the workspace player container and instruments
its playback facade in the harness. It exercises actual Region Capture without
accessing the iframe DOM. It does not emulate YouTube's API, ads, networking or
protected playback, and does not qualify those.

| Exported recording | Local file | Owned cross-origin embed | Slippi singles |
| --- | --- | --- | --- |
| Local file | Pass | Pass | Pass |
| Owned cross-origin embed | Pass | Pass | Pass |
| Slippi singles | Pass | Pass | Pass |

One recorder ID persists through local A, local B, embed A, embed B, replay A,
replay B, embed A, local A, replay A, local B. This covers every directed edge,
including same-type replacements and returning to an earlier embedded video.

## Capture and audio handoffs

`switching-source.mjs` keeps the output canvas/mixed audio track stable while
replacing input renderers. Local files supply a video element, Slippi the existing
Canvg renderer, and embedded content the previously selected native workspace
crop. Player reset invalidates pending work; a renderer prepared or painted for
a superseded selection is released and its result rejected.

With tab capture selected before recording, the same tab-audio mix stays connected
across source types. It already contains remote voices; only local microphone
capture is added. The direct route needs no screen-sharing permission and mixes
local-file audio separately from participant tracks. Leaving a local video
disconnects its source-audio branch. No capture permission request occurs inside
the background composition loop.

Loading/recoverable source failures show an unavailable panel while the call
continues recording. Embedded sources without capture permission also show that
panel. Ending an existing display capture remains fatal to that recording;
navigation/room end retain their previous stop behavior. Region Capture follows
the rendered target rectangle and can include occluding UI; the region must remain
available. See [Chrome Region Capture](https://developer.chrome.com/docs/web-platform/region-capture).

Bookmarks carry source visit ID, source identity and recording time. Returning
after another source creates a separate visit. Empty intervals have their own
visit and null source position/frame. The recording timestamp remains the seek
target, independent of original-source availability. The source journal is sampled
context, not frame-accurate source timing. Consecutive reloads of identical content
without an observed identity change are not distinguished as separate visits.

## Saved media verification

| Check | Result |
| --- | --- |
| Nine-edge export | 41.246 seconds, 8,759,191 bytes; one VP8 video and one Opus audio track. |
| Settled composition | 29.96–30.35 fps across ten visits. |
| Saved imagery | All ten phase counters/geometry match the expected source; both camera clocks advance. |
| Saved audio | Selected source pilot present, previous-source pilots absent, no source pilot during Slippi, both voices present without duplicated remote voice. |
| Fresh reopen | All 30 bookmarks seek; maximum absolute event/frame difference 48.5 ms. |
| Native mux integrity | All 1,199 video and 687 audio packet hashes, PTS/DTS, decoder configurations and side data match the committed native journal. |
| Decode | Clean full FFmpeg decode; maximum video packet gap 202 ms, audio gap 66 ms. |
| Focus loss | Replay advances from frame 4 to 304 over five seconds; captured document remains visible with focus false. |

A second export covers all four local-file/Slippi transitions without tab capture.
It lasts 29.130 seconds, reopens 21 bookmarks with maximum 29.5 ms event/frame
difference, and passes independent picture/audio/decode checks. Its largest video
packet gap is 214 ms. The normal chooser rejects an invalid file while preserving
the previous source. An instrumented native source clear creates an unavailable
panel and null bookmark source position/frame; normal file selection restores
capture. A truly hidden tab subsequently advances replay frame 2 to 305 over five
seconds.

A further direct run saves drawings over a local video and a Slippi replay,
then changes source. Both Drawing Bot bookmarks are exported and reopen; old
overlays are hidden after every replacement. Its 30.446-second recording contains
27 reopened bookmarks. This uses the final renderer-retry backoff implementation;
the nine-edge export preceded that isolated error-path fix.
Independent imagery/audio/decode checks pass; this drawing follow-up's largest
video packet gap is 227 ms and its largest event/frame difference is 46.4 ms.

These short runs establish functioning handoffs, not gap-free transitions or
long-session memory bounds. Doubles, other browsers, minimum hardware, browser/OS
suspension, capture denial/reacquisition UX and actual YouTube capture retain
their separate qualification gaps.

The [Firefox and constrained-hardware follow-up](local-recording-firefox-and-modest-hardware-spike.md)
now extends this evidence with native Firefox window cropping/OS loopback and
budgeted host tests. Its measured failures and support limits supersede any
inference here that switching qualification alone establishes minimum hardware
or browser parity.

## Recovery after source changes

Two simulated damaged prefixes recover cleanly at 14.186 and 26.421 seconds.
They retain respectively 11 and 22 playable bookmarks, marking 19 and eight lost
targets unavailable. Original event times, source identities and visit IDs remain
unchanged. The original journal and complete export are retained.

Actual CDP `Page.crash` immediately after a local-file replacement recovers a
2.966-second committed prefix in a fresh page. An earlier bookmark seeks; the
handoff bookmark retains its new source identity/time but is unavailable because
its media was not durable. This isolated-renderer test uses one synthetic host;
it does not repeat browser-process crash or OS suspension tests. Source visits
can extend beyond the recovered tail; normalized bookmark availability remains
authoritative.

## Evidence and reproduction

The [validation JSON](validation/local-recording-source-switches-2026-11-29.json)
keeps owned-media export, real YouTube playback, direct capture, mux integrity and
recovery verdicts separate. The [contact sheet](validation/local-recording-source-switches-2026-11-29.png)
contains actual exported frames from the ten owned-media/replay visits.

All implementation changes are in the isolated recording lab. The loopback wrapper
adds exact asset/fixture names; deployed router scopes, pipelines and LiveView
sessions are unchanged. Workspace authentication retains the existing Hologram
middleware. No external libraries were added.

The final JavaScript suite passes 91 tests, including renderer replacement/race,
retry backoff, audio-branch cleanup and bookmark-context regressions.
`mix precommit` passes with 523 Elixir tests.

Raw evidence/videos are under `tmp/local-recording-spike/switching-20261129/`.
Initial failed runs remain retained: missing asynchronous chooser/modal waits;
incorrectly requiring a captured tab to become hidden; and a 2.817-second replay
ending before an overlong playback/background assertion. Corrected probes retain
the media/audio/bookmark thresholds. The first crash probe lacked an earlier
playable bookmark; the repeated probe creates one explicitly before handoff.
The first drawing follow-up exposed a driver race with an old file input after
the drawing-save barrier. Removing the old input before waiting for the new
chooser fixes the probe; no application source-selection behavior was changed.

Use the dev-only server with `HOLOGRAM_START=1`, a disposable
`review_recording_spike_...` database, separate port 4502 and server output root.
The harness currently resolves that root as
`tmp/local-recording-spike/switching-20261129/server`. Provide `fixture.mp4`,
`local-b.mp4`, `embedded-a.mp4`, `embedded-b.mp4`, with distinct source pilots at
220, 280, 330 and 770 Hz. The embedded files are exact additional media names
served by the wrapper. Use a headed research Chrome endpoint and native tab
selection; the automation-only title-selection flag was used here.

Run `switching-harness.mjs` with `LOCAL_RECORDING_APP`, `LOCAL_RECORDING_OUTPUT`,
`CHROME_DEBUG_URL` and `PERSISTENT_HOST=1`; `SWITCH_MODE=direct` selects the direct
four-edge matrix. Run `validate-switching.mjs` with `SOURCE_REPORT` pointing to
`switching.json`. `youtube-switching-probe.mjs` runs the actual playback-only
matrix. `journal-integrity.mjs`, `recover-switch-prefix.mjs` and
`switching-renderer-crash.mjs` provide mux/recovery checks; the crash driver refuses
any endpoint other than the dedicated 9280.

YouTube media export still depends on the platform/content permission work in the
[permission brief](youtube-recording-permission-brief.md). Browser sharing consent
does not establish a copying/offline exception under the
[YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies).
