# Screen drawing operations and validation

The [release contract](release-contract-v1.md#screen-drawing-and-durable-annotations)
records the accepted product decisions. Drawing uses the existing Hologram video
panel and room socket; it introduces no HTTP route, pipeline or LiveView session.

## Storage and synchronization

Apply `mix ecto.migrate` before using room drawing. The migration adds vector-only
`room_drawings`, idempotency receipts in `room_drawing_commits`, and typed drawing
references on chat messages. Historical messages default to `user`. Creating an
annotation and Drawing Bot entry shares the room lock and ordered chat sequence.
Edits retain the entry's ID, sequence and posting time. Deleting a room cascades
its drawings, receipts and messages. Retention beyond the existing room lifecycle
remains undecided.

The coordinator validates seat permissions, epoch, connection,
source, authority, playback revision, drawing revision and paused state. Drawing
traffic increments its own revision. `drawing` channel operations are `sync`,
`begin`, `update`, `commit`, `discard` and `reopen`. Updates include ordered stroke
start/points/tip/finish/cancel, whole-element Destroy and Undo.
Each editor has an independent pointer buffer. The coordinator orders completed
operations, accepts concurrent batches for the same draft and deduplicates
retries per seat. Save checkpoints everyone's completed geometry and exits
only the caller. Undo and Discard replay the remaining operations over the
last saved geometry. Only the host may reopen a saved timestamp.
Eraser gestures are normalized vector paths rendered with destination-out
compositing in sequence: they remove swept sections of earlier strokes and
arrows while preserving later marks. Their width is 24 px at 720 px content
height. Destroy hit testing ignores erased gaps. Undo reverses an entire eraser
gesture; an eraser-only new draft remains empty. Geometry is
excluded from ordinary playback snapshots and chat history; history carries only
an annotation reference. A sync request restores active geometry on admission.

Defaults are 500 elements, 20,000 total points, 128 points per batch, 20 Undo
steps per editor, 240 drawing mutations per ten seconds, and a 256-operation client
queue (pointer input pauses at 192 queued operations). Points must be normalized to [0,1], tools are restricted to the approved
set, and colors are six-digit RGB hex. Canvas backing size follows device pixel
ratio, while widths follow displayed content height. The locally bundled RGB
picker is vanilla-colorful 0.7.2 (MIT); its element and listeners belong to the
native adapter and its UI stays in Shadow DOM.

Explicit playback/source/leave controls wait for pending stroke batches and a
commit acknowledgment. An uncertain commit retains its UUID for Retry. The
server also saves completed strokes before moving or replacing media. Pointer
input suspends on local native movement, rewinds to the annotation anchor while
saving, then follows the requested move. Leaving, disconnecting or losing drawing rights drops
the editor's unfinished stroke. Completed work remains visible. Coordinator restart
clears active geometry and changes the epoch. Saved chat references then show
Source unavailable. Brief file supplier interruptions retain source identity.

## Verification

Focused Elixir tests cover owner grants, overlapping edits, guest handoff, stale guards,
ordered previews, cancellation, erasing, Undo/Discard, atomic bot creation,
retry deduplication, edit conflicts, empty drawings, trusted attribution, late
join synchronization, disconnects, save-first movement, replacement and restart
survival. Client state tests cover exact replay-frame readiness and failed-save
continuations. Elixir presentation tests cover letterboxing, arrow scaling,
eraser-aware hit selection and RGB conversion; native tests cover pointer buffers,
Canvas hit forwarding, suspension and resource cleanup.

Run the local browser scenario with a Chrome DevTools endpoint and an isolated
login fixture:

```sh
PLAYBACK_FIXTURE=/tmp/review-drawing-fixture.json mix run --no-compile --no-start scripts/playback_fixture.exs
APP_URL=http://localhost:4127 node scripts/drawing_browser_test.mjs
# Generate a fresh login fixture before running the collaborative scenario.
PLAYBACK_FIXTURE=/tmp/review-drawing-fixture.json mix run --no-compile --no-start scripts/playback_fixture.exs
APP_URL=http://localhost:4127 node scripts/host_controls_browser_test.mjs
```

Set `DRAWING_VIDEO_FILE` to an absolute path to a supported prerecorded test
video (the default is the existing local `sample-30s-720p.mp4`). Test media is
not added to the repository. The scenario writes `/tmp/drawing-browser-report.json`. It covers real solo and
room Slippi drawing, a five-participant room, live host-to-guest strokes, host
revisit/edit, RGB Shadow DOM mounting/update/teardown, resize/letterboxing and
DPR, direct-file video drawing, native playback movement and YouTube exclusion.
The local test uses separate browser contexts and no camera/microphone capture;
it is not WAN/TURN, physical-device or conferencing-performance evidence.


## Recorded results — 2026-11-28

- `mix precommit`: 502 Elixir tests passed, with compilation warnings treated as
  errors and formatting applied.
- `node scripts/drawing_native.test.mjs`: six tests passed, including whole-element
  erasing, pointer cancellation, input suspension, fullscreen suppression and
  listener/observer cleanup.
- Chromium 157.0.8103.38: the complete drawing scenario passed with one host and
  four guests in separate local contexts. This included a simulated lost commit
  acknowledgment: playback stayed paused, Retry continued the requested Play,
  and the bot entry was not duplicated. Native video play and native seek both
  saved first. The RGB component passed Hologram mount, update and teardown;
  the fallback picker was unnecessary.
- Firefox 160.0.1: solo replay drawing passed, including tool selection during
  playback, exact-frame alignment, RGB Shadow DOM updates, Done, and overlay
  hiding on Play without reopening on a subsequent manual pause.
- The existing Chromium solo replay regression also passed: local preparation,
  source replacement, invalid-source preservation, playback and pause.
- Browser reports are retained in [Chromium evidence](validation/drawing-chromium-2026-11-28.json)
  and [Firefox evidence](validation/drawing-firefox-2026-11-28.json).

Firefox's first run logged a replay animation watchdog warning. The adapter now
skips rendering an unchanged frame while paused, while continuing timeline/end
notifications and exact-frame seeking. Firefox's automation process also logged
internal BiDi WeakMap and teardown watchdog diagnostics; the smoke assertions
passed, and these diagnostics are not recorded as full Firefox release approval.

Not performed: Edge or Safari drawing acceptance; full Firefox room/direct-file
roles; mixed-browser five-person drawing; physical devices, WAN/TURN and drawing
with five active camera/microphone streams; real native fullscreen transitions
on each supported browser; injected database outages; and prolonged maximum-size
geometry/rate stress. Coordinator/client/native tests cover the corresponding
policy boundaries where noted above, but do not establish those browser/network
or operational results. These remain verification gaps, not passing checks.

## Drawing revisions — 2026-11-28

The owner requested a clearer YouTube disabled state, section erasing plus a
separate Destroy tool, and removal of Done flicker during stroke synchronization.
The YouTube toolbar now has grey buttons and background, default cursors on
unavailable controls, and a native information popover with the requested text.
The RGB picker is absent for YouTube. The info button remains interactive.

Eraser records a 24 px vector path at 720 px content height and removes only
swept sections of earlier marks. New strokes can be drawn over an old erased
area. Destroy removes a whole visible stroke or arrow, ignoring erased gaps;
clicking and dragging are both supported. Eraser gestures, Destroy and Undo
synchronize with guests and persist as part of the same annotation. No database
migration is needed for this revision. Done remains enabled while stroke batches
are acknowledged, and clicking it queues a save behind the pending batches.
Only lifecycle actions disable it.

Current checks: `mix precommit` passes 509 Elixir tests, and the eight native
JavaScript checks pass. The expanded Chromium scenario checks pixel transparency
at the erased middle and surviving ends, whole-mark destruction, Undo, five-seat
synchronization, and absence of Done disabled-attribute changes while drawing.
It also checks the YouTube popover text, default cursor, viewport positioning
and native Escape dismissal. The prior browser verification gaps above remain;
the revised Eraser/Destroy behavior has not been rerun in Firefox, Edge or Safari.

The revised Chromium Chrome/157.0.8103.38 scenario passed all 13 checks,
including popover dismissal. See the [revision verification report](validation/drawing-revisions-chromium-2026-11-28.json).

## Cursor and palette refinements — 2026-11-28

The Eraser now uses a centered circular outline cursor, scaled with its 24 px
footprint at a 720 px content height. A white outline around the black ring
keeps it visible against light and dark media. Other tools keep their cursors.
Clicking outside the color palette closes it; clicks within its Shadow DOM keep
it open. The palette listener is removed on picker teardown and navigation.

The six [Chromium cursor/palette checks](validation/drawing-cursor-palette-chromium-2026-11-28.json)
passed, including content resizing at DPR 2, tool switching, inside/outside
clicks, and navigation. The existing eight JavaScript checks and all 509 Elixir
tests also passed. Other desktop browsers were not rerun for these refinements.

## Elixir ownership refactor — 2026-11-28

Drawing rules now live in `DrawingRules`: supported tools, widths, eraser
semantics, limits, batching defaults and the alignment tolerance. The existing
Elixir coordinator continues to validate all mutations. `DrawingPresentation`
owns letterbox fitting, normalized arrow geometry, RGB conversion, circular
cursor markup and selection policy. Canvas reports spatial hits; Elixir selects
the newest visible mark, respecting the order of eraser masks and later strokes.
`DrawingInput` constructs mutation packets from bounded pointer samples.

`DrawingBrowser` supplies these pure client-side Elixir callbacks and a compact
render model through Hologram's supported JavaScript interop. Completed native
paths are cached by element ID and viewport. The model updates only when the
drawing revision changes; it excludes saved versions and Undo history. A local
pointer preview is not copied back across interop while the native buffer
already renders it. Coalesced events share one content measurement, and the
cursor is regenerated only when its tool or content height changes.

The remaining native modules own browser resources: `drawing_native.mjs`
captures pointers, buffers immediate previews and bounded batches, and releases
resources; `drawing_canvas.mjs` measures DOM elements and uses Canvas/Path2D;
`drawing_picker.mjs` mounts and updates the pinned RGB web component. This keeps
per-sample browser work immediate without implementing a custom drawing engine
in Hologram. The palette uses the browser's `popover="auto"` behavior for outside
click and Escape dismissal, replacing the previous document listener. The small
popover-positioning adapter retains DOM measurement and viewport positioning.

Playback no longer calls the drawing adapter directly or consumes its samples.
Generic native lifecycle/sample events allow immediate pointer suspension using
an Elixir predicate; every sample still reaches the normal Hologram playback
action, which decides save-before-move behavior. A resize cannot re-enable
suspended input. `ReplayTimeline` supplies exact replay-frame conversion to the
native renderer and annotation validation. Chat drawing context now travels
through an explicit Hologram action continuation, replacing a JavaScript relay.
The native replay presentation cache also skips frame conversion at an unchanged
paused position; frame selection itself remains in Elixir.
There are no new routes, authentication scopes, dependencies or migrations in
this refactor.

Refactor verification:

- `mix precommit`: 518 tests passed, including warnings-as-errors and formatting.
- The native drawing, playback, local-file and replay-resource scripts passed
  19 JavaScript checks. These include coalesced measurements, suspension across
  resize, complete playback sample delivery and paused replay caching.
- The [Chromium room scenario](validation/drawing-elixir-refactor-chromium-2026-11-28.json)
  passed all 13 checks with five participants. It used a previously validated
  local VP9 WebM fixture and covered partial erasing, Destroy/Undo, Done stability,
  Drawing Bot edits, uncertain-save Retry, native video play/seek, source changes
  and the disabled YouTube toolbar/popover.
- The [cursor/palette scenario](validation/drawing-elixir-refactor-cursor-palette-2026-11-28.json)
  passed six checks, including circle size at DPR 2, Shadow DOM interaction,
  native outside-click dismissal and navigation cleanup.
- The existing [solo replay regression](validation/drawing-elixir-refactor-replay-regression-2026-11-28.json)
  passed local preparation, source replacement, invalid-source preservation and
  playback/pause checks after the frame-conversion change.
- The [Firefox solo smoke](validation/drawing-elixir-refactor-firefox-2026-11-28.json)
  covers drawing during playback, exact-frame pause, the RGB picker and hiding
  the overlay on Play. It does not establish Firefox room/direct-file acceptance.
  Its automation process again emitted internal BiDi WeakMap and animation
  teardown watchdog diagnostics despite passing the smoke assertions.

The [real Hologram benchmark](validation/drawing-elixir-refactor-benchmark-2026-11-28.json)
uses the compiled application over a solo replay. Ordinary input (240 points,
one per event) measured 0.7 ms p95 input handling and 16.9 ms p95 frame intervals.
A synthetic single-stroke limit test (20,000 points, 64 coalesced samples per
event) measured 0.9 ms p95 input handling, but 213.6 ms p95 frame intervals.
Synchronous pointer work remains small; maximum-size drawing still incurs
substantial Hologram update/render cost. The benchmark asserts normal input
latency, not maximum-size smoothness. It is local development evidence with no
conferencing, rather than a production throughput or WAN claim.

Run it with `APP_URL=http://localhost:4127 node scripts/drawing_refactor_benchmark.mjs`;
set `CHROME_DEBUG_URL` for a nondefault DevTools endpoint. The multi-tab test and
benchmark disable CDP Runtime console streaming because this Hologram development
runtime profiles every interpreted function. They retain in-page error,
unhandled-rejection and console-error capture; the framework itself is unchanged.
Source-chooser tests wait for the asynchronous save continuation to create a
fresh file input before assigning a fixture.

The broader verification gaps recorded above remain, including Edge/Safari,
five active conference streams, WAN/TURN and prolonged maximum-size/rate stress.

## Save and Discard workflow — 2026-11-28

The owner removed Clear entirely and renamed Done to Save. Save and Discard now
form a separate group on the right of the toolbar, separated visually from the
drawing tools and color picker. The group stays together and aligns right when
the toolbar wraps on narrower windows. YouTube disables and greys out both
groups. The subsequent icon selection is recorded below.

Save retains Done's behavior: it waits for pending stroke batches, saves the
annotation, exits editing and keeps the paused overlay visible. Discard still
abandons a new draft or restores the last saved version of an existing annotation.
Removing marks uses Eraser or Destroy; Undo can reverse those changes. The old
Clear mutation is no longer accepted by the geometry protocol. Existing saved
vector annotations need no migration.

`mix precommit` passes all 518 tests, including rejection of the removed Clear
operation. The drawing/playback/replay native checks also pass. The updated
[Chromium scenario](validation/drawing-save-discard-chromium-2026-11-28.json)
passes all 13 checks, including right alignment and no toolbar overflow at
1440 px and 1080 px viewport widths, Save/Discard behavior, stroke synchronization
and the five-participant room flow. Other browsers were not rerun for this change.

## Phosphor toolbar icons — 2026-11-28

The toolbar uses the owner's selected Phosphor Regular icons: pencil-line,
highlighter, arrow-down, eraser, bomb, arrow-counter-clockwise, floppy-disk and
trash for Pencil, Marker, Arrow, Eraser, Destroy, Undo, Save and Discard,
respectively. Each button retains its name as native hover text and an accessible
label. The decorative SVG masks are hidden from assistive technology. Color,
the YouTube explanation and Retry also have hover titles.

The initial icon revision used a 72 px minimum width and more horizontal padding. Save and
Discard retain their separate right-aligned group, and disabled controls retain
their grey appearance and default cursor. The eight SVGs and MIT license are
bundled locally under `assets/vendor/phosphor-icons`, with a pinned upstream
revision and hashes in `provenance.json`. The shared Hologram Icon component and
CSS masks add no runtime JavaScript package or remote icon requests.

Verification: `mix precommit` passes 518 tests. The updated
[Chromium scenario](validation/drawing-phosphor-chromium-2026-11-28.json) passes
all 13 checks, including all eight icon mappings, hover titles, accessible names,
loaded CSS masks, minimum button widths, right alignment, no overflow and the
full five-participant drawing workflow. Toolbar screenshots were visually
reviewed at [1440 px](validation/drawing-phosphor-toolbar-1440.png) and
[1080 px at DPR 2](validation/drawing-phosphor-toolbar-1080.png). All six
[cursor/palette checks](validation/drawing-phosphor-cursor-palette-2026-11-28.json)
also pass, including outside toolbar/stage dismissal after the layout change.
Existing broader browser verification gaps remain as documented above.

The owner subsequently reverted the size increase. Icon buttons now use the
original horizontal padding without the 72 px minimum width; the color control
also uses its original padding. Icons, hover titles, accessible labels and the
separate Save/Discard group are retained. The screenshots above show the earlier
wider version.

## Save-before-Play synchronization fix — 2026-11-28

The save reply and the room's drawing broadcast carry the same drawing revision.
When the reply arrived first, it closed the overlay and resumed Play. Applying
the duplicate broadcast could restore the saved overlay during that transition.
Drawing alignment then paused/rewound the player, or treated its resumed playback
as another native action and submitted a second save. The second request could
fail with `stale_revision` because the room had already started playing. This
left a synchronization error and could leave the displayed timeline advancing
while native playback waited for reconciliation.

`DrawingState.receive_sync/2` now applies only strictly newer revisions in the
current epoch. A duplicate reply/broadcast cannot restore an overlay already
closed by its save continuation; genuinely newer updates remain accepted. Save
errors still retain the draft and use the existing Retry/Discard flow.

The [controlled reproduction before the fix](validation/drawing-autosave-race-before-2026-11-28.json)
records the reported synchronization error and the pause/rewind after Play.
The regression test covers both reply-first and broadcast-first delivery.
`mix precommit` passes all 519 tests.

The expanded [Chromium scenario](validation/drawing-autosave-chromium-2026-11-28.json)
passes 15 checks in a five-participant local room. Replay and local-video Play
tests delay the first playing sample by 100 ms and newer playing/hide updates by
500 ms to exercise the race. Each saves once and issues one Play with no subsequent
Pause, no synchronization error and no Retry. Actual replay/video frames advance,
and displayed/native timeline gaps remain below 0.05 seconds in the recorded run.
Play was issued after approximately 72 ms for the replay and 109 ms for local video
in this local test; these are not WAN latency guarantees. Native video play/seek
and the uncertain-save acknowledgment/Retry checks also continue to pass.

## Eraser preview retirement fix — 2026-11-28

An eraser gesture on an empty draft is accepted as a no-op and adds no canonical
element. Previously its temporary native preview was removed only when a
canonical element with the same ID appeared. With no such element, that old
eraser remained buffered. Once later ink became canonical, the stale preview
could be composited after it and cut into the newer marks.

Finish packets now carry the completed stroke ID. After a successful finish,
client-side Elixir emits a preview-retirement effect for that ID, including for
an accepted no-op. The native adapter removes that specific buffered preview and
repaints. Newer pending strokes remain buffered, and an uncertain finish retains
its ID through Retry. Solo drawing uses the same completion effect. Canonical
eraser vectors and their chronological compositing are unchanged; this fixes
temporary resource cleanup without changing stored annotations or migrations.

Regression tests cover a no-op eraser followed immediately by newer pending ink,
the resulting paint order after synchronization, solo completion, and room
timeout/Retry. Browser coverage checks pixels in solo and five-participant rooms,
including a delayed no-op acknowledgment, and draws new marker ink over a real
erased gap through Undo, Save and Discard.

Verification: `mix precommit` passes 520 Elixir tests, and the drawing/native
playback/local-file/replay scripts pass 20 JavaScript checks. The expanded
[Chromium scenario](validation/drawing-eraser-preview-chromium-2026-11-28.json)
passes all 19 checks, including no-op erasers on shared replay and local video
with four guests and a 500 ms delayed finish acknowledgment. Pixel checks confirm
that newer ink survives synchronization and saving. The previous autosave,
native play/seek, retry and toolbar checks also continue to pass. The broader
browser/network gaps recorded above remain.
