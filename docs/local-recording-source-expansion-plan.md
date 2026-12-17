# Recording source expansion: Slippi and YouTube

Status: proposed exploration, 2026-11-29. The owner intends future recording to
include shared local videos, Slippi and YouTube, and selected exploring **both**
YouTube export forms below. This records research scope, not a production-ready
capture path or a change to the free first release.

The [existing recorder](local-recording-metadata-and-bookmark-fixes.md) supplies
the composited stream, audio mixer, durable journal, indexed export and bookmarks.
The next experiments concern where source pixels/audio come from, and what a
saved YouTube session actually contains. The initial source audit was followed by the
[Slippi and controlled capture spike](local-recording-source-adapters-spike.md).
That report distinguishes measured results from remaining product work.
The owner tentatively accepted the subsequent
[singles pacing/memory follow-up](local-recording-singles-spike.md) on 2026-11-29
and selected moving research to YouTube. Both YouTube forms remain in scope for
exploration; neither is selected or approved for production.
The owner subsequently expressed a strong preference for form A (YouTube media
inside the standalone export). Prioritize its technical and permission questions;
retain form B as an alternative rather than treating it as the selected product.
The [standalone-export integration spike](youtube-recording-export-spike.md)
now proves nested workspace capture using owned media and official YouTube
playback separately. Its [permission-review brief](youtube-recording-permission-brief.md)
describes the preferred proposed workflow. Actual YouTube audiovisual export is
not yet qualified and no platform approval is established.

2026-12-01 follow-up: [real YouTube recording](youtube-recording-real-source-spike.md)
passes a short two-person Chrome capture/export/bookmark test with Blender's
licensed movie. Earlier results below retain their original scope. Platform
approval, broader browser/OS coverage and production integration remain open.

The [source-switching spike](local-recording-source-switching-spike.md) now covers
all nine directed source-type transitions in a continuous owned-media/replay
export, plus the separate real YouTube playback matrix. This extends the earlier
adapter spikes, which intentionally stopped on source replacement.

The [Firefox and constrained-hardware follow-up](local-recording-firefox-and-modest-hardware-spike.md)
explores direct Firefox recording, native window capture without Region Capture,
explicit OS playback loopback, and reduced CPU/memory budgets. It keeps capture
feasibility, saved-file integrity and cadence/memory failures separate; it does
not establish universal minimum hardware or qualify actual YouTube export.

## Slippi: renderer-to-recording adapter

The current [replay player](../assets/js/replay_native.mjs) controls an
[SVG renderer](../assets/vendor/slippi-player/src/entry.tsx). It exposes time,
pause/seek and frame updates internally, rather than an HTML video element.
At the initial audit, the recording spike copied an HTML video element and refused other
source kinds. An adapter must turn replay rendering into capturable frames.

The replay player's normal update loop uses `requestAnimationFrame`. Merely
putting a worker clock on the recording canvas would still permit stale replay
imagery in a hidden tab. The adapter must be able to render the appropriate
replay frame when the recorder requests it, independent of page visibility,
while following the application's existing playback authority.

The first spike should:

1. Expose an explicit render/snapshot interface keyed by replay identity and
   frame number. Reuse the same renderer, stage, characters and camera as the UI.
2. Try rasterizing its SVG into the recording canvas. Explicitly include dimensions,
   background, text styles and required assets. Measure serialization, rasterization
   cost and asynchronous frame ordering. If that is too costly, investigate a
   Canvas rendering target rather than silently accepting low frame rate.
3. Reuse the drawing overlay and conference camera/audio composition. Current
   Slippi playback has no game audio; this experiment does not create it.
4. Preserve the 60 Hz replay frame identity and existing pre-game offset alongside
   recording-relative bookmark time. A nominal 30 fps video does not retain every
   original replay frame. Measure 60 fps separately if that becomes an export goal.
5. Exercise singles/doubles, all six supported stages, camera movement, HUD/text,
   rapid action, paused drawings, revisits, backward seeks and source replacement.

Acceptance should inspect actual exported pixels and replay frame identifiers,
including hidden intervals and five-participant load. A counter advancing in the
recorder is insufficient evidence that the source animation advanced. Reuse the
existing decode, timestamp-seek, audio-integrity and crash-recovery checks.

## YouTube: policy and browser boundary

The application uses the official cross-origin YouTube iframe. Its
[documented API](https://developers.google.com/youtube/iframe_api_reference)
provides playback controls, state and time. It does not supply the app with raw
video frames or an audio track to feed the existing compositor/mixer.

YouTube's [developer policies](https://developers.google.com/youtube/terms/developer-policies)
restrict storing audiovisual copies without prior written approval and offering
offline playback. They also restrict alterations to components/player behavior
and background-player features. These make export containing YouTube media a
platform-policy question as well as an engineering question. Browser capture
permission alone does not establish product-policy compliance. The exact proposed
workflow needs qualified review and any necessary platform/content permissions.
The official [compliance guidance](https://developers.google.com/youtube/terms/developer-policies-guide)
provides a route for requesting review when applicability is unclear.

### A. YouTube video/audio inside the saved file

A technical candidate is an explicit user-selected browser-tab or window capture,
feeding the resulting stream into local composition and export. It would change
the current recording UX by adding a browser capture picker.

Use a controlled cross-origin iframe containing test media we own for the initial
mechanics experiment. This separates browser feasibility from permission to copy
actual YouTube playback. It does not use yt-dlp, CDN extraction, private iframe
internals or browser-debugging privileges as a proposed production mechanism.

Test:

- User selection, cancellation, denial, stopping sharing and selecting the wrong
  surface. Detect video/audio actually returned, rather than assuming the requested
  options were honored.
- Capturing the full source region with correct resizing/aspect ratio; avoid
  recording the preview recursively. Any region-capture dependency requires its
  own browser capability checks.
- Source sound and conference voices without recording conference playback twice.
  Establish how local mute and the captured tab's audible mix affect the result.
- Foreground, different focused window, another selected tab, and minimized-window
  behavior. The previous canvas-based background result does not establish this
  display-capture path's behavior.
- Source changes, network buffering, full-screen transitions, changing capture
  permissions, missing audio, and release of every capture track.

The [screen-capture specification](https://www.w3.org/TR/screen-capture/) requires
user surface selection and does not guarantee audio will be returned. Permissions
are not permanently remembered. Browser/OS capture behavior must be measured on
the intended platforms. An unattended first-use capture workflow cannot simply
select a YouTube iframe using the existing player API.

Passing this controlled test would prove display-capture mechanics, not permission
to ship a YouTube-recording product. Keep those conclusions separate. The effect
of YouTube's background-player rules on the desired tab/focus experience also
needs resolution before promising continuous YouTube footage while hidden.

### B. Recorded discussion plus synchronized official YouTube playback

This produces an interactive session viewer. The saved media contains discussion
audio/cameras and application-owned material; YouTube is presented separately by
the official embed when the session is replayed. YouTube media must be excluded
from the recorded mix, not just omitted visually.

The spike should:

1. Journal the mapping from recording time to YouTube video ID, source position,
   playback state, seeks and rate changes through documented APIs. Preserve source
   identity for each segment across video switches.
2. Reopen recorded media and the official embed together. A chat/drawing bookmark
   seeks the recording and selects/seeks the corresponding external source state.
3. Measure reported source alignment, seek settling, buffering and autoplay recovery.
   Preserve separate recording time while the original source was paused or sought
   backward. Do not assume commands completed merely because the API accepted them.
4. Test ads when served, removed/private/unembeddable videos, network loss and source
   unavailability. Keep discussion and bookmarks usable when YouTube cannot load.
5. Preserve the official player's controls/branding and review the synchronized
   commentary experience against applicable policies. This is a candidate design,
   not an assertion that an official embed automatically approves every use case.

This form needs internet and continued YouTube availability to reproduce the
source. It is not a standalone video with YouTube imagery baked in. The official
API documents keyframe-dependent seeking; assess achieved alignment rather than
promising the local recording's sampled millisecond accuracy for the external
player. The current YouTube drawing exclusion remains unchanged.

## Order and outputs

Slippi singles recording is tentatively accepted as a research milestone. The
controlled owned-media harness has demonstrated Chrome capture mechanics,
including consent, cropping, source/conference audio routing and tab changes;
its Firefox Region Capture limitation and all other measured limits remain.

Remaining work is to design/test the official-embed session timeline and resolve
the platform-policy gate for YouTube media embedded in exported files. Actual
YouTube playback under ads, buffering, source changes and background transitions
has not been qualified by the owned-media test. The current YouTube drawing
exclusion remains in effect. The product must still distinguish keeping the
discussion recorder active from promising continued YouTube background playback.

For each route, produce a short sample, an offline/open-later demonstration where
the route supports it, measured bookmark/timing results, actual source-motion
checks and a capability/failure matrix. Then repeat the long five-person
background/recovery exercise for viable capture adapters. Edge and Safari remain
unverified until exercised on their actual platforms.

The final product decision should explicitly state which of these it promises:
an exported video containing the source, or an interactive session that depends
on external YouTube playback. Both may share the recording/bookmark infrastructure,
but they have different portability, permission and availability properties.
