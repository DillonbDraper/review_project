# First release contract

Status: agreed product scope, recorded 2026-10-18.

This document is the authoritative scope for the first release. It records the
product decisions agreed with the project owner; it does not claim these features
are implemented or verified. Future sessions should use this contract when
planning work and evaluating research spikes. Earlier plans and proposed ADRs
provide historical context and do not override these decisions.

## Agreed scope

| Area | Decision |
| --- | --- |
| Release | Free tier only. |
| Video sources | YouTube, original prerecorded MP4/WebM files shared directly from a participant’s browser, and Slippi replays; integration approved 2026-11-27. |
| Participants | Five total per room, including the host. |
| Session duration | No application-imposed time limit. |
| Features | Synchronized YouTube/local-file/replay playback, solo local replay review, mesh voice/video conferencing, chat, and synchronized video/replay drawing. |
| Recording | Free host-only browser recording of YouTube videos, shared files and Slippi replays with local WebM download. Drawing annotations remain vectors. |
| Access | Hosts sign in. Guests can join by invitation without an account. |
| Browsers | Current desktop Chrome, Edge, Firefox, and Safari. Mobile support is deferred. |
| Playback authority | Host normally selects the video and controls shared playback; a connected guest takes control during host absence. |
| Handoff policy | After 10 seconds of host absence, the earliest-joined connected guest receives playback control. The returning host automatically reclaims control. |
| Guest admission and identity | Anyone with the invitation can join. Hosts and signed-in guests use their username when available. Everyone else chooses a display name. One browser identity occupies one seat across tabs; a disconnected guest seat is reserved for 30 seconds. |
| Future capabilities | Determined by the room owner's subscription, rather than individual guests' subscriptions. |

## Expected session experience

The favicon uses the owner's supplied magnifying-glass SVG, including its chosen
background and colors. The owner selected this on 2026-11-28 and subsequently
provided a replacement SVG with its own background.

Signed-in users have a profile dropdown in every application header, showing
their email beside the supplied silhouette icon. Clicking it reveals User
settings and Log out. Signed-in users can view settings without reauthentication;
email and password changes require authentication within the last 20 minutes.
Older sessions use the existing login flow and return to settings to re-enter
unsaved changes. Email-confirmation links retain their destination through this
flow. These choices were selected by the project owner on 2026-11-21.

1. An authenticated host creates a room and shares its invitation link.
2. Up to four guests join without registering, bringing the room to a maximum of
   five participants including the host.
3. The current playback controller selects a YouTube video, a locally inspected shared file, or a Slippi replay. Play, pause, and seek actions synchronize
   playback across participants. Participants can use chat and mesh voice/video
   conferencing during the session.
4. If the host disconnects, a connected guest receives playback control so the
   session can continue. This does not transfer ownership: the original
   authenticated host remains the room owner.
5. A session is not ended because it reaches an elapsed-time allowance. A room
   expires after three hours continuously empty, as described below.

Room expiry was selected by the project owner on 2026-11-22: the last participant
leaving or disconnecting starts a three-hour abandonment deadline. Any successful
join before that deadline cancels it. A room that has never been joined expires
three hours after creation. Occupied rooms have no time limit, including rooms
where only guests remain. Expiry closes admission, revokes invitations, removes
the room from the active room list, and stops its live coordinator; it preserves
stored chat. The deadline survives restarts and is checked on admission as well
as by a supervised worker at startup and every minute. Recovery of a previously
occupied room with no surviving coordinator begins a new three-hour grace period;
already-empty rooms retain their original deadline. Existing empty rooms receive
a full grace period when expiry is introduced. Chat deletion remains undecided.

Room creation begins in a modal on the main page. Invitations are shareable links
that people can distribute however they like; built-in invitation delivery is
not required. This entry flow was selected by the project owner on 2026-10-28.

Leaving a room releases the participant's session and returns them to the main
workspace at `/`, rather than leaving them on the room page. This behavior was
selected by the project owner on 2026-11-21.

The workspace has no drawing board section or placeholder. The project owner
selected its removal on 2026-11-21.

Video selection lives in the player header: a link input and adjacent load button
appear before selection. After selection, the header shows the current URL in a
read-only textbox, never a clickable link, and a switch-video button that opens
a modal for choosing a replacement. The numbered
video heading and separate link footer are removed. This presentation was selected
by the project owner on 2026-11-21.

Room chat loads the full stored conversation on entry and rejoin, without
manual pagination or a displayed-message cap. Incoming messages preserve the
reader's position when they have scrolled up. This presentation was selected by
the project owner on 2026-10-29; chat retention and storage remain open decisions.

While chat is connected, the message list uses the space previously occupied by
the “Connected” banner. Joining instructions, reconnection notices and connection
errors remain visible when applicable. The project owner selected this change
on 2026-12-25.

The chat composer uses one rounded, pale green field with comfortable internal
padding, a borderless multiline input, and focus and error treatment on the outer
field. The "Your message" label stays above it; the character count and an inset
Send message button sit inside it below the writing area. This presentation was
selected by the project owner on 2026-11-22.

The composer has no manual resize handle. New messages are limited to 1,000
Unicode codepoints, enforced in the composer and on the server. Previously stored
messages remain readable. These choices were selected by the project owner on
2026-11-22.

The participant panel has no visible header (the "In this room" and "Room call"
labels are removed), with padding above the participant tiles. Neither the
participant panel nor the Chat header shows a
numeric count badge. This presentation was selected by the project owner on
2026-11-22.

Conferencing must allow joining with camera and microphone, microphone only,
camera only, or neither. Missing, unavailable, or denied camera/microphone access
must not prevent room admission or receiving other participants' media. Joined
participants appear above the main video review section in separate square
tiles; a participant without video has a black tile. These requirements were
selected by the project owner on 2026-10-29. The immediate conferencing work
focuses on connecting participants; host moderation follows the Host Controls rules below. See the [conferencing implementation plan](conferencing-plan.md)
for proposed integration and verification steps, rather than additional agreed
product requirements.

After a brief signaling outage, the same page releases capture immediately and
automatically reacquires previously enabled camera/microphone after rejoining.
Device permission failures leave that device off with a retry action. Fresh page
loads, navigation, explicit leave, replacement, and logout start with devices
off. This recovery preference was selected by the project owner on 2026-10-30.

YouTube playback should use the supported embedded player. YouTube content that
is unavailable or disallows embedding may fail with an appropriate explanation;
the release does not promise playback of every YouTube URL. Direct downloads
of YouTube source files, scraping and rehosting remain outside this contract.
[Session recording](#browser-local-session-recording) uses browser-authorized
capture of the rendered player.

The local enable-playback button has an adjacent info icon whose popover explains:
"Some browsers may need explicit approval to allow syncing video playback".
This presentation was selected by the project owner on 2026-11-22.

On 2026-12-25 the project owner selected native controls for YouTube and shared
MP4/WebM videos. Only Slippi replays use the app's playback bar. The source
header identifies the room controller and shows a spinner after one second of
continuous buffering. Normal playback, solo review and routine updates have no
status line. Keep preparation, permission and error messages, local playback
enablement and retry available when needed.

Shared video controls were selected by the project owner on 2026-11-20:

- Provide video selection, play/pause, a seek bar, elapsed/duration display, and
  volume/mute. Volume, mute, and captions are local to each participant.
- The current playback controller uses native video controls to play, pause
  and seek. Confidently inferred native actions update the room;
  ambiguous changes stay local and reconcile. Follower actions do not control
  the room. Guest playback grants are described below.
- Support individual prerecorded videos and Shorts. A link containing a video
  ID and playlist context loads only that video. Playlist-only input and live/DVR
  playback are unsupported for this pass.
- A locally buffering, blocked, or failed player does not pause everyone. It
  catches up when available, with a local enable/retry action when necessary.
- Stop at the end; the controller can replay from zero or select another video.
- Target p95 absolute timeline drift and participant spread of at most 0.5
  seconds during settled playback. This measures player-reported position,
  rather than frame-accurate presentation. Preparation, buffering, autoplay
  blocks, and recovery are measured separately. Native-action inference and
  tighter synchronization must pass real-browser validation before production
  integration; the target must not be silently weakened.

The approved implementation plan defaults recovery acceptance to alignment
within five seconds once the transport and player are ready and local playback
is enabled. Verification is still required; these decisions do not claim that
any implementation currently meets these targets.

## Direct local-file sharing

On 2026-11-27, the owner approved replacing app-server uploads entirely with
original-file delivery over private WebRTC data channels. This supersedes the
same-day staging/rollout decisions preserved in the historical upload documents.
The approved plan is implemented without a database migration: source descriptors
and share sessions remain ephemeral. Implementation and verification are distinct.

- Retain YouTube. Share exactly one selected local file per room, up to **1 GiB
  (1,073,741,824 bytes)**. No server staging quota or concurrent-upload limit.
- Keep original quality. Support MP4 H.264/yuv420p Baseline, Main or High with
  AAC-LC or no audio, and native WebM VP8/VP9 or AV1 Main 8-bit yuv420p with Opus
  or no audio. Reject HEVC, AV1 MP4, 10-bit AV1 and unsupported tracks/containers.
  No transcoding or quality renditions. Recipient decoding depends on its browser
  and hardware; a local failure does not pause the room.
- The current playback controller selects a file, including the authorized guest
  during host absence. The file supplier and playback controller are separate:
  a guest can continue supplying while a returning host reclaims playback control.
  Retain epoch, seat connection, controller/authority and playback revision guards.
- Use Select a Video Source for YouTube, MP4/WebM and Slippi files.
  Outside a joined room it explains sharing and offers room creation. Inspect the
  file locally; publish a successful selection paused at zero and close the modal
  only after acceptance. Failed inspection/publication retains the previous source.
- Show preparation, connection, buffering and source-unavailable states.
  The source sends approximately one stream per receiver; four
  guests watching a 2.56 Mbps source need roughly 10.2 Mbps upstream plus overhead
  and conferencing.
- Video bytes travel from the supplier to admitted receivers over dedicated reliable,
  ordered WebRTC data channels, independently of cameras/microphones. TURN can relay
  traffic; the Fly application receives metadata/signaling and never media payloads.
  No guest redistribution, full-file hashing, media persistence or media library.
- Pause the authoritative shared-file timeline at its current position when the
  source leaves or loses signaling. Chat, calls and normal controller handoff continue.
  A brief same-page interruption can retain the File handle and restore delivery
  after admission. Playback stays paused until the controller explicitly presses Play.
  Never restore a superseded selection.
- Reloading/closing the supplier tab requires a new file selection, starting at zero.
  Explicit leave, logout, seat/source replacement, room closure and navigation release
  native resources. A reloaded document cannot reclaim another document's File handle.
- End a share session after **five continuous minutes empty OR one continuous hour
  without playback or deliberate user interaction**, regardless of conferencing.
  Chat/device/control actions reset idle; background packets, signaling, progress,
  polls and heartbeats do not. Cleanup releases only the share session and browser
  resources; it never deletes the device's original file, room, chat or call.
- Native controls, local volume/mute, autoplay approval, speed correction and the
  existing **0.5-second settled drift/spread** and **five-second ready-player recovery**
  targets remain. No live-broadcast fallback or screen capture is included.

See [direct-file operations and validation](direct-file-sharing.md). Prior upload
measurements do not establish acceptance of the replacement transport. Browser,
network, conferencing and performance checks must record their actual scope.

## Slippi replay integration

On 2026-11-27 the owner approved promoting the Slippi spike into the main
application as a third source, retaining the approximate SlippiLab-derived
visualization. The approved integration plan supersedes the earlier spike-only
scope. Implementation and release verification remain distinct.

- Support complete singles/doubles replays on the six competitive stages, using
  the spike's 60-frame timeline and pre-game offset. Visuals are approximate,
  with no game audio. Missing optional animation fields use a positional marker;
  malformed required data produces a clear error.
- Keep a separate .slp chooser, labeled **Open replay** outside rooms and
  **Upload replay** inside rooms. Solo review reads locally without an account
  or upload. A prepared selection starts paused at zero; a failed selection
  preserves the previous source. Entering a room releases solo playback and
  follows the room source. Sharing always requires explicit selection/upload.
- Only the current room controller selects a replay. Accepted uploads start
  paused at zero; participants follow automatically when ready without the video
  autoplay-enablement prompt. Retain epoch, seat connection, authority and playback
  revision guards. An accepted replay survives uploader departure; individual
  preparation failures do not pause everyone.
- Use the existing play/pause/seek controls. Stop at the end and offer Replay from
  zero. Hide audio controls while preserving each participant's video volume and
  mute preferences. Frame stepping and speed controls remain deferred.
- Replay uploads are a separate exception to direct video delivery. No fixed
  replay file-size cap is selected. Default operational safeguards are one upload
  per room, two per application node, and 1 GiB free disk headroom after
  reservations; all are configurable. Stream into private temporary storage and
  validate outside the coordinator. Session/CSRF-protected HTTP grants are issued
  through joined room channels and tied to epoch, seat and connection generation.
- Delete staged data on failure, cancellation or request death. Delete accepted
  data on replacement, room closure, five continuous minutes empty, or one
  continuous hour without playback or deliberate interaction. Background traffic
  does not extend retention. Cleanup releases the replay only, preserving the
  room, chat and call. Cancelled publication reconciles to an already accepted
  source, if any.
- Storage is ephemeral and single-node. Application/coordinator restarts require
  re-upload. No database migration, saved library, persistent volume or object
  store is included. Reclaim orphaned files and invalidate affected coordinators
  before storage reinitialization.
- Replay support is included in every environment. On 2026-11-28, the owner marked Slippi
  replay support ready for production, accepting the outstanding Safari,
  representative WAN/TURN and physical-device verification gaps. Broader browser
  roles and longer continuous-playback checks are nonblocking follow-ups; no
  minimum soak duration was selected. This supersedes the replay-specific
  requirement to wait for every verification entry before production approval.
  The recorded evidence remains unchanged; unperformed checks are not recorded
  as passing. The owner subsequently removed the replay feature gate on the same
  date; production deployment requires no replay opt-in. Deployment remains a
  separate operation. This approval
  applies to Slippi replay support, not other features' release decisions.
  The existing ≤0.5-second
  p95 absolute timeline drift/spread and five-second ready-player recovery targets
  apply. Preparation is measured separately; the historical two-participant spike
  does not establish release acceptance.

See [replay operations and validation](slippi-replays.md). The
[integration spike](slippi-integration-spike.md) remains historical evidence;
its results are not proof of the full integration's release targets.

## Host Controls

On 2026-12-26 the owner approved host moderation and collaborative drawing
for v1. These decisions supersede earlier deferrals and host-only drawing rules.

- Only the connected, authenticated owner sees the lock-key button to the right
  of recording and the controls panel over chat. Playback handoff never grants
  moderation, recording, or drawing rights.
- Playback Control and Drawing start off for guests. Microphone and Video start
  on as permissions. Room switches apply to all current and future guests,
  resetting individual exceptions for that capability. Exceptions follow the
  browser identity within the room until reset or room closure. Different
  browsers and devices remain separate identities.
- Playback grants allow play, pause and seek. Source selection and automatic
  handoff retain the existing controller rules. Drawing can pause the room.
- Disabling a device stops capture and blocks its use. Restoring permission
  leaves the device off until the guest chooses to enable it. Peers suppress
  prohibited media, including voices in the host recording.
- Confirming Kick participant immediately releases that seat and revokes its
  shared invitation for new admissions. Other participants stay connected and
  can recover their reserved seat in the same browser for 30 seconds. If no
  active link remains, the host's next Invite action creates one. A removed
  guest can return with a valid new invitation.

## Screen drawing and durable annotations

On 2026-11-28 the owner approved drawing over direct local-file videos and Slippi
replays, including in-memory solo replay drawing. This supersedes the earlier
drawing deferral and removal of the old workspace drawing-board placeholder.
Drawing is an overlay on the embedded player, with controls below playback;
YouTube drawing remains disabled. Implementation and verification are distinct.

- Everyone with Drawing permission may draw at once on a single shared paused
  frame. The first editor establishes the position. Others join the same
  annotation, each with independent tools, colors and live previews. Only
  the host can reopen an annotation from chat. Solo review remains local.
- Pencil, Marker, Arrow, section Eraser, whole-stroke Destroy, Undo, Save
  and Discard are included. Pencil/arrow width is 3 px and opaque marker width is 12 px at a
  720 px media-content height, scaling with the content. The initial color is red;
  an RGB picker chooses other colors. No pressure sensitivity, redo, text,
  export or additional shapes are included.
  On 2026-11-28, the owner revised Eraser to remove only the area swept over;
  Destroy retains whole-stroke/arrow removal. Eraser paths are vectors, preserve strokes drawn afterward, and Undo
  reverses an eraser gesture. The owner also requested a greyed-out YouTube
  toolbar with default cursors and an information popover explaining:
  "Youtube forbids drawing over the Youtube iframe.  We apologize for the inconvenience!"
  Save stays enabled during stroke synchronization and queues behind pending
  batches, becoming disabled only while its save or another lifecycle action runs.
  The owner subsequently requested a circular Eraser cursor and closing the color
  palette when clicking outside it; these interactions are included.
  The owner then removed Clear entirely, renamed Done to Save, and grouped Save
  and Discard separately on the right side of the drawing toolbar.
  The owner selected icon-only drawing buttons using Phosphor: Pencil uses
  pencil-line, Marker highlighter, Arrow arrow-down, Eraser eraser, Destroy bomb,
  Undo arrow-counter-clockwise, Save floppy-disk and Discard trash. All buttons
  show their current name/function on hover. The owner subsequently reverted
  the requested size increase, retaining compact padding without a minimum
  button width. Accessible names remain available to assistive technology.
- Choosing a tool establishes a shared paused position; input waits for the
  accepted pause and local alignment. Preserve the exact replay frame as well
  as timeline position. Normalize coordinates to media content, excluding bars.
- Save commits all completed operations, exits only the saving participant’s
  tools and retains other editors’ live strokes and the paused overlay. Play, seek,
  explicit source replacement and explicit room leave save completed draft
  strokes first, then hide it. Saving failures retain the draft and pause
  playback, with Retry and Discard. Manual pauses do not reopen drawings.
- Undo reverses only the caller’s recent unsaved actions. Eraser and Destroy
  may affect anyone’s completed marks. Discard withdraws only the caller’s
  unsaved changes. Save establishes a new checkpoint for everyone.
- A server-authored Drawing Bot timestamp lets the host pause and seek the room
  to that annotation. Reopening and editing updates it in place without another
  chat message or a change to its posting time. An empty new draft creates no
  annotation/message; emptying an existing annotation preserves its entry.
- Store vector geometry only, linked to source identity, room epoch, media
  position and optional replay frame. Do not persist screenshots, video frames
  or media bytes. Annotation creation and its ordered bot message are atomic;
  retries are idempotent and edits check revisions. Ordinary chat history and
  playback snapshots exclude geometry; active drawing synchronizes separately.
- Late joins and reconnects restore active drawing. Disconnect, replacement,
  removal and revocation drop only that editor’s unfinished stroke, preserving
  completed shared changes.
  Coordinator restart loses drafts, while saved entries remain durable.
- Reopening requires the original source identity and room epoch. Replacement,
  expiry or coordinator restart marks the entry Source unavailable. A temporary
  supplier interruption preserves the association if that source returns.
  There is no drawing-only preview or media reattachment flow.
- Retain saved drawings with chat, subject to future retention decisions and
  room deletion. Solo annotations remain in memory for the open replay; they
  have no chat entries and never transfer automatically into a room.
- Drawing uses the existing authenticated Hologram entry points and the
  membership-authorized room channel. Deliberate drawing extends media idle
  timers; background synchronization does not.

See [drawing operations and validation](screen-drawing.md) for implementation
bounds and recorded verification, including unperformed browser checks.

## Browser-local session recording

On 2026-12-20 the owner included recording in the free release without a
subscription check or feature flag. This supersedes earlier recording
exclusions. Joining and ordinary playback remain available on devices that
cannot record.

- Only the authenticated, connected owner may start or finish recording.
  Allow starting even with an empty or unavailable player. Record voices
  with a placeholder until media is ready. Playback handoff never transfers
  this permission. Group recording and Host Controls at the right of the source bar.
  Confirm the resource cost, local storage and risk of loss before starting.
  Notify everyone, including late joiners, and keep the recording indicator
  visible throughout capture.
- Record prerecorded YouTube videos, shared local files and Slippi replays,
  visible drawings and participant voices. Exclude camera images, workspace
  controls and chat. Continue in one file across supported switches and
  while a supplier is unavailable.
- For YouTube, assume the host has permission. Use the browser picker and
  capture only the player area. Player controls and overlays may appear.
  Chromium uses the current tab and its audio when shared. Firefox uses
  a verified player area in the selected window and records voices without
  YouTube audio. Explain the limitation up front and suggest Chromium.
- When the player area cannot be verified, the picker is canceled or sharing
  stops, show a placeholder and continue recording voices. Let the host
  resume video capture or finish. Keep the grant through source changes,
  use it only for YouTube and release it when capture ends. Never broadcast
  the display stream to participants.
- Offer a standalone WebM on confirmed finish, host leave or room closure.
  A host disconnect stops capture. Offer best-effort recovery in the same
  account and browser, with no automatic restart. Preserve bookmarks even
  when their media was lost, marking those targets unavailable.
- Keep recording bytes on the host device. Allow one unresolved recording
  per account per browser profile. Offer download retry and explicit cleanup.
  Never silently replace a recording. No server-side media library.
- Qualify Linux Chrome and Firefox first, followed by Windows and macOS.
  The brief constrained Firefox transition dips and occasional Chrome hidden
  tab gaps in the [Linux trials](../RECORDING_GAPS.md#linux-recording-reliability)
  are acceptable for now. Retain the measurements and normal cadence targets.

## Explicitly deferred

- Paid tiers, billing, and subscription purchase flows.
- A permanently saved media library, object storage, persistent media volumes,
  transcoding, and providers other than YouTube, the approved direct local-file path,
  or the approved Slippi replay path.
- General screen capture and OS audio helpers.
- Mobile browser support.

Chat belongs in every tier, including free. Its retention and storage
policy remain open decisions.

If paid tiers are introduced, the room owner's subscription determines the room's
capabilities. Giving a guest playback control does not make that guest the owner
or change the room's entitlement source. This future rule does not require billing
or paid infrastructure in the first release, and no paid feature set is promised
here.

## Decisions still open

These details need explicit decisions before their dependent implementation;
they must not be treated as already agreed:

- Identity continuity across different browsers/devices.
- Long-term retention and deletion of expired room records.
- Chat retention and storage.
- Additional YouTube player edge cases beyond the prerecorded single-video
  behavior and recovery target agreed above.

The handoff and browser-seat policies above were explicitly accepted by the
project owner on 2026-10-24 while starting spike 5. A reconnect within the guest
reservation period retains that seat and its join order. Separate browsers or
devices have separate guest identities. The owner remains the same authenticated
account throughout handoff; up to four guests can occupy the room.

## Verification required before release

The historical uploaded-video rollout exception does not establish verification
of the replacement direct-file delivery path. Record its browser and network evidence separately.

The implementation must demonstrate the agreed experience in the supported
desktop browsers, including synchronized YouTube playback, five-person mesh
conferencing, chat, enforcement of the participant limit, and guest playback
handoff without ownership transfer. Real-browser verification must cover the
YouTube integration and conferencing across representative networks, including
TURN relay where needed.

Existing interop or media echo spikes are evidence for the paths they exercise;
they do not establish that the complete release experience works. No application
session-duration cap should be introduced while resolving operational lifecycle
or cleanup requirements.

Changes to this scope should be recorded here following an explicit product
decision. Resolve open questions here as they are agreed, keeping proposed
implementation choices distinct from accepted requirements.
