# Recording gaps follow-up (RECORDING_GAPS.md items 1–4)

Research date: 2026-12-01 (second session). Recording remains outside the free
first release; the release contract, production routes, authentication and
camera controls are unchanged. Everything here is research code under
`scripts/local_recording_spike/`. No package was added.

Evidence index: [validation JSON](validation/local-recording-gap-fixes-2026-12-01.json).
Raw cases: `tmp/local-recording-spike/firefox-compat-20261201/{probe-baseline-1,probe-baseline-2,fd60-1,track-1,fd30-1,long-1,layout-1,layout-2,layout-3,prewarm-1,fdlocal-1,final-1,avsync-1,avsync-2,avsync-3,avsync-4,avsync-legacy-1,avsync-5,long-2,avsync-6,avsync-7,avsync-legacy-2,avsync-legacy-3,warm-1,cold-1,warm-2,cold-2,cold-legacy-1}`
(journal copy of the killed recording: `long-1-journal-backup/`)
and `tmp/local-recording-spike/stereo-crossgraph-20261201/`. Failed attempts are retained.

| Item | Status after this session |
| --- | --- |
| 4. Stereo cancellation | **Root cause found and fixed for voices.** Pre-encoder cause, not the encoder. |
| 1. Embedded transition dips | **Full matrix passed once** (`final-1`) with embedded frame-driven composition, faster crop recovery and a pre-warmed embed. Thin margin; repeat runs and a product warm-up decision are needed. |
| 3. Long-session/crash qualification | **A/V sync fixed and memory bounded (2026-12-02, `long-2`).** One audio-sample clock for both tracks; 21-minute call with SIGKILL passes A/V sync (median +12 ms, no drift) and memory (anon +3.2 MiB/min). One bookmark-reopen tolerance miss (43 ms) traced and fixed; see below. |
| 2. Capture/helper productization | **Partly addressed.** Opt-in layout captures 1181×663 instead of 590×331; costs cadence and fails closed when obscured. Per-tab OS audio isolation shown unreliable. Windows/macOS untouched. |

## Item 4 — Stereo cancellation

### Archived failure

`stereo-phase-file.mjs` measures each pilot's complex amplitude per channel, so
inter-channel phase is visible (independent L/R magnitudes cannot show it).
On the archived eleven-minute window/loopback export
(`firefox-modest-20261130/.../review-a3ea3b87-....webm`):

- The 440-Hz **host** pilot keeps full level (≈0.0120) in each channel, but the
  right channel slips against the left in discrete **13.2° steps — exactly
  4 samples at 48 kHz** — reaching 145° (mono ratio 0.30) by 605 s.
- The 660-Hz guest voice and the 330-Hz source, both delivered through the OS
  loopback, stay at 0° for the whole file.

### Mechanism and reproduction

The host voice was a track created by an `AudioContext` in the **workspace
iframe's window** and connected into the recorder's `AudioContext` in the lab
window. The loopback was acquired in the recorder's own window. The earlier
encoder controls generated every tone inside one context, so they never crossed
windows; that is why they could not reproduce the failure.

`audio-crossgraph-runner.mjs` reproduces this in headless Firefox 160 with a
private PulseAudio null sink. A child window's context feeds tracks into a
parent recording graph; a phase probe snapshots left/right **before** the
encoder every 30 s, and the saved Opus file is measured at the same times.
Two 660-s runs (unloaded, and with a 60% main-thread duty cycle):

| Route (pilot) | Pre-encoder minimum mono ratio (plain / loaded) | Post-encoder |
| --- | --- | --- |
| Cross-window stereo voice, historical routing (440 Hz) | 0.77 / 0.69 (up to 92°) | identical |
| Cross-window stereo voice, **channel-0 voice policy** (550 Hz) | **1.000 / 1.000** | 1.000 |
| One-channel voice track (660 Hz) | 1.000 / 1.000 | 1.000 |
| Same-context control (330 Hz) | 1.000 / 1.000 | 1.000 |
| Cross-window genuinely stereo program (990 Hz) | **0.016 / 0.016** (178°) | 0.015 |

Every slip is a whole 4-sample step, only in one direction per connection, at
irregular times (first steps within 1–2 minutes). The encoder preserved every
measured phase. **No encoder change is indicated.** The cause is consistent with
Firefox's per-channel drift correction on cross-graph `MediaStream` audio; that
internal attribution is an inference, but the routing dependence is measured.

### Fix

`recordingInput()` (`recording-audio.mjs`) gives each recorder input a role:

- **voice** (microphones, WebRTC voices): a gain node with `channelCount: 1`,
  `explicit`, `discrete`, which keeps channel 0 only. A drifted duplicate channel
  is discarded rather than averaged (averaging would comb-filter the voice).
  The stereo bus re-centres it. Voices are mono signals in practice.
- **program** (shared tab audio, OS loopback, display adapter audio): unchanged
  channel layout.

`LiveRecorder.connectInput` and `syncDisplayAudio` assign the roles. The
stereo default is retained; explicit mono remains available. Research option
`legacyStereoVoices` reproduces the historical routing for A/B tests.

Program audio must be acquired **in the recorder's own window**: a stereo
program track that crosses windows cancels almost completely within minutes,
and channel 0 cannot be taken for genuine stereo. The current loopback already
satisfies this; a production design must keep it so. The validator now records
interchannel phase for every pilot (`quality-validate.mjs`, `audio[].interchannel`).

## Item 1 — Firefox embedded-source transition dips

### Instrumentation

Each embedded phase is now split into four stages, all on the fixture's frame
barcode (`delivery-probe.mjs`, `QUALITY_DELIVERY_PROBE=1`):

1. Fixture presentation: `presentedFrames` from the player's own frame callbacks
   (its distinct-picture counter undercounts at ~24.5/s because callbacks
   coalesce; use it only as a lower bound).
2. Capture delivery: every `requestVideoFrameCallback` on the capture video, with
   the barcode read from the delivered frame. Firefox 160 fires these on the
   detached capture element.
3. Composition: the barcode actually drawn by each composite.
4. Saved file: the existing source-cadence validator.

### Findings (distinct source pictures per second)

| Run | Configuration | Weakest embedded transient | Embedded steady | Local-file phases (weakest transient / steady) | Overall |
| --- | --- | ---: | --- | --- | --- |
| `direct-vfr-1` (earlier) | handoff baseline | 19.33 | 25.49–28.03 | 25.00 / 27.20 | transition fail |
| `probe-baseline-2` | + instrumentation | 23.00 | 25.13–27.63 | 25.67 / 27.50 | transition fail |
| `fd60-1` | + 60-Hz capture, frame-driven | 22.33 | 23.78–25.60 | 26.00 / 21.80 | **rejected** (ceiling exceeded) |
| `track-1` | + adaptive crop re-search | 24.00 | 24.85–27.70 | 24.00 / 22.03 | steady fail (local) |
| `fd30-1` | + frame-driven composition | 21.00 | 26.18–28.45 | 25.67 / 25.92 | transition fail (first embed) |
| `prewarm-1` | + embed pre-warmed before recording | **26.33** | **27.29–29.03** | 24.00 / 23.52 | fail (local only) |
| `fdlocal-1` | + local files element-driven | 24.33 | 26.87–28.13 | 21.67 / 23.92 | **rejected** (local worse) |
| **`final-1`** | final code: pre-warm + embedded frame-driven | **24.33** | **26.83–28.32** | 26.67 / 28.70 | **pass (full matrix)** |

Saved and composited counts agree within 0.33 picture/s in every instrumented
interval: encoding loses no pictures. Retained failed attempts: `probe-baseline-1`
(new module missing from the research-server allowlist), plus every run above.
Fixture `presentedFrames` is ≈30/s from the first second of each phase.

Four distinct effects were found:

1. **Crop re-calibration gaps at switches (fixed).** A source swap or the
   harness's `scrollIntoView` invalidated the marker crop; the full search ran at
   most every 500 ms, so snapshots were unavailable for up to ~480 ms at the start
   of a measured phase. The search interval is now adaptive (`max(100 ms, 8×` the
   last search time), keeping full scans under ~1/8 of wall time): unavailable
   snapshots fell from 26 to 1–6 per compact-layout run. A rect-translated / previous-crop
   re-verification path was also added; it fired only in the larger-layout runs.
   Every candidate still passes the four nonce markers; validation stays
   fail-closed.
2. **Composition aliasing, ~1 picture/s (fixed for embedded sources).** A
   free-running 30-Hz composition clock sampled a ~30-Hz capture stream.
   Research option `frameDriven` (direct variable-timestamp engine only)
   composites when a new picture is delivered, gated by a 48×27 thumbnail change
   test, capped at 1.1× nominal with one deferred composite, and falls back to the
   worker clock when delivery stops (paused, static, hidden). Composited pictures
   equal delivered pictures in every embedded interval of `fd30-1`, `prewarm-1`,
   `fdlocal-1` and the final run. Extending it to local files through the room
   video element's frame callbacks made them worse (`fdlocal-1`: those callbacks
   arrive only ~25/s under the budget), so it was reverted; local files stay on
   the worker clock.
3. **Cold start of the first cross-origin embed (avoidable).** The first switch
   to the embed was the weakest transient in every cold run (19.33, 23.00, 24.00,
   21.00): capture delivered only ~22 frames/s while Firefox started the embed's
   content process and decoder. Loading the embed once before recording
   (`QUALITY_PREWARM_EMBED=1`, research harness only) removes it: every embedded
   transient and steady interval passes in `prewarm-1` and `fdlocal-1`. A product
   would need an equivalent warm-up (for example loading the provider before
   recording starts); that is a design decision, not implemented in the app.
4. **Capture sampling and local-file aliasing (remaining).** Firefox window
   capture samples the screen on its own ~30-Hz timer and can repeat one picture
   and skip the next near phase alignment (e.g. delivered barcodes
   `9,11,11,13,13,15,15,17`); 60-Hz capture is not affordable under this budget.
   Local-file phases, composed from the room video element on the worker clock,
   vary between runs (each run’s weakest local interval: 21.7–25.7).

**Result.** With the final code, `final-1` passes the complete transition-quality
matrix for the first time: every phase exceeds 24 distinct source pictures/s in
both its first three seconds and its steady interval, output cadence stays under
the 33-fps ceiling, all content checks pass, video and audio timestamps are
strictly increasing (0 equal among 4,635 video and 7,958 audio packets), all 33
fresh-file bookmarks reopen within 48 ms, voices stay centred and the CPU/memory
placement audit passes. **This is one passing run with a thin margin** (first
embedded transient 24.33), and it depends on the harness pre-warming the embed.
Local-file phases varied between runs. Treat it as a candidate configuration:
repeat it several times, and decide whether the product will pre-warm the
provider, before calling the gate qualified.

Duplicated pictures are not counted as improvements anywhere above.

### Warm-on-add experiment (2026-12-02) — inconclusive; new environment regression

Option tested (`QUALITY_WARM_EMBEDS=1`, harness only): when an embed is added
to the session, a paused, never-played player for it stays loaded off-screen
for the rest of the session; switching still creates the visible player.
Runs alternated warm/cold with `final-1`'s configuration minus its
play-and-discard pre-warm: `warm-1`, `cold-1`, `warm-2`, `cold-2`.

- **Cost (measured):** +147 to +253 MiB anonymous memory for the two warm
  embeds; no new browser processes (Firefox assigned the embed site an existing
  process); peak anonymous memory over the run unchanged (1.90–2.00 GiB warm
  and cold), since cold runs load the same embeds when switched to.
- **Benefit: not measurable.** Every embedded phase in all four runs — warm and
  cold, transition and steady — saved ~15 distinct source pictures/s
  (`final-1`: 24.3–29.0). The stage split puts the loss before the recorder:
  the fixture presents 30/s and window capture delivers ~28 callbacks/s, but
  only **~7–9 distinct pictures/s** (`final-1`: 24–29). Firefox's on-screen
  painting of the cross-origin embed slowed; warming cannot show an effect
  under that floor.
- **Not caused by the A/V-sync work:** a cold control with the old audio reader
  (`cold-legacy-1`, `QUALITY_AUDIO_CLOCK=legacy`) shows the same ~8 distinct
  pictures/s. Since `final-1`, only recorder-side files changed (none touch
  capture), Firefox is the same build (160.0.1, 20261116130455), and CPUs 0–3
  are idle outside runs. The host rebooted at 2026-12-02 07:32 into a new NixOS
  generation (the same update that changed glibc); no embed run happened
  between that update and these runs. The graphics/X stack is the leading
  suspect but is **not yet confirmed**.

Item 1 measurements on this host are blocked until that painting regression is
explained; the warm/cold A/B should be repeated afterwards.

## Item 2 — Firefox capture/helper productization

**Source resolution.** Research option `captureLayout: 'source-priority'`
(`QUALITY_CAPTURE_LAYOUT=source-priority`) makes the workspace fill the lab
viewport and collapses its grid to one column inside that frame only. The
captured source region grows from about **590×331 to 1181×663** device pixels
on this 1280×909 window: the 960×540 source pane is now downscaled instead of
upscaled 1.63×, with about four times the source pixels. Marker validation is
unchanged and saved geometry still matches (MAE 1.2–2.1). Permission prompts
are unchanged. The layout keeps the lab's record/stop controls reachable above
the frame. (`layout-1` failed before recording because the frame covered
those controls; it is retained.)

It is **not** made the default:

- **CPU.** Rendering and cropping the larger video costs CPU under the 4-thread
  budget. In `layout-3`, embedded steady motion was 24.9–27.9 (compact `fd30-1`:
  26.2–28.5) and one local-file phase fell to 23.4.
- **Exposure.** The larger region is easier to obscure. In both layout runs the
  unfocused phase failed closed (markers not found, so no source was composited),
  first with the guest window overlapping (`layout-2`) and again with that
  overlap removed (`layout-3`: Firefox spans x 0–1324, guest window from 1360).
  The likely remaining cause, not yet verified, is that this one harness path
  does not re-centre the source after switching, so a scroll offset hides the
  top or bottom markers of the taller region. Fail-closed behaviour itself
  worked as intended: no unvalidated pixels were recorded.

A production layout must keep the whole source region and its markers on
screen (for example a pinned recording stage) and stay within the CPU budget.

**Audio isolation.** The run's PulseAudio sink-input list shows every Firefox
stream opened by the **same parent-process PID** (cubeb is remoted). Some streams
carry the page title in `media.name` ("Local recording lab"), others `(null)`.
A helper therefore cannot reliably route individual tabs at the OS level; titles
are neither stable nor trustworthy. The isolation boundary remains the Firefox
instance (a dedicated profile/instance with its own sink). Item 4 adds a second
constraint: the loopback must be acquired in the recording window, or its stereo
image smears and can cancel. Windows/macOS routing and installers remain
unqualified.

## Item 3 — Long-session/crash qualification of direct encoding

`long-1` is a five-person Firefox call (host plus four Chrome guests, webcams
off) recorded by the direct Mediabunny/WebCodecs backend under the same
two-P-core/3-GiB budget. After local and Slippi phases it records a 20-minute
soak of an owned 240-s A/V pulse file (white flash plus 220-Hz beep every 2 s),
alternating visible and hidden every 240 s, seeking every 120 s and adding a
bookmark every minute. It then commits a final bookmark, adds one bookmark that
cannot reach the journal, and the runner **SIGKILLs every process in the
Firefox scope** at 1284.2 s. The CPU/memory placement audit passes.

| Gate | Result |
| --- | --- |
| Recovery from the committed journal (1262 chunks, 436.6 MB, still `recording`) | **Pass**: rebuilt file in 8.1 s |
| Clean full decode; strictly increasing timestamps (38,464 video / 64,150 audio packets) | **Pass**: 0 non-increasing; video max gap 182 ms |
| Audio continuity | **Pass**: every gap 20 ms (no dropped audio) |
| Media lost at the kill | **Pass**: 1.21 s |
| Bookmark identity and event times unchanged | **Pass**: 62 of 63; the one missing is the deliberately uncommitted bookmark made 76 ms before the kill |
| All available bookmarks reopen in a fresh tab | **Pass**: 62/62 within 33 ms |
| Recording continues while hidden | **Pass**: 30.00 fps encoded in both hidden periods; source position advanced in every sample |
| Visible source motion | **Pass**: 26.1–27.2 distinct pictures/s |
| Voices centred for the whole call (item 4 fix) | **Pass**: mono ratio 1.000 in all 20 checks |
| Program (room media element) audio centred | **Pass**: mono ratio 1.000 in all 14 measurable checks |
| **A/V sync within ITU-R BT.1359 detectability** (585 pulses) | **Fail**: audio starts 45–58 ms *early*, then drifts at −2.4 ms/min to ≈+5 ms at 21 min (range −19 to +83 ms, median +21 ms) |
| **Memory growth** | **Fail (unattributed)**: peak 1.89 GiB under the 3-GiB cap, but `memory.current` rises ≈29 MiB/min in the second half |

No bookmark target fell inside lost media in this run, so the
"present but unavailable" rule was not exercised here; its existing unit
coverage and earlier OOM recovery remain the evidence for it.

**A/V sync mechanism.** In Firefox, Mediabunny's `MediaStreamAudioTrackSource`
falls back to a ScriptProcessor (no `MediaStreamTrackProcessor` on the window)
and timestamps audio by counting samples from zero. The first sample is
stamped 0 although it is captured after the encoder's own context starts; video
frames are stamped from `performance.now()`. Nothing re-anchors the two clocks,
so the start offset (audio early) and the audio/system clock drift (≈−40 ppm on
this private null sink) both reach the file. Physical audio devices commonly
drift more. A fix should timestamp both tracks on one clock: for example stamp
video from the recording `AudioContext`'s output timestamp mapping, or feed
audio through an `AudioSampleSource` whose timestamps are anchored to the
capture time and periodically re-anchored. Bookmark times must stay on the
same clock as whichever track is the reference.

**Memory.** `memory.current` includes page cache; the journal writes about
0.33 MB/s to IndexedDB, so part or all of the growth may be reclaimable. The
harness now samples `memory.stat` `anon` and `file`, and the gate uses the
anonymous slope when present. Until a run separates them, bounded memory over
a long call is **not** established.

**Automation notes.** WebDriver BiDi user-context IDs do not survive a restart;
Firefox re-exposes the crashed container under a new ID and the recovery searches
all contexts. Three later relaunches of the reused profile (headless and headful)
and a diagnostic probe could not open any tab over BiDi, even in the default
context (the first in-run restart stopped at the stale ID before trying one), so recovery ran from a fresh profile holding the crashed
container table and a copy of the journal storage (`direct-recover-runner.mjs`
with `RECOVER_TRANSPLANT_FROM`; the runner's crash mode now does the same). This
is a test-automation limitation, not a measured user-facing defect; recovery
from the user's own restarted profile is therefore not yet demonstrated by
automation. The original attempt failures and logs are retained, and the
journal backup is in `long-1-journal-backup/`.

## Item 3 continued — A/V sync fixed (2026-12-02)

**Cause (confirmed).** Firefox has no `MediaStreamTrackProcessor` on a window,
so Mediabunny's `MediaStreamAudioTrackSource` opened a *second* `AudioContext`
with a 4096-sample ScriptProcessor and stamped its first sample zero whenever it
arrived. Video used `performance.now()`. Two unrelated clocks: a start offset
plus the audio-device/system drift (measured here at 36–52 ppm, 2–3 ms/min).

**Fix (direct engine; `media-clock.mjs`).** One reference clock, the recording
`AudioContext`'s sample clock:

- An `AudioWorklet` on the recording context taps the mixing bus
  (`recordingAudioBus`) and posts planar blocks with their absolute
  `currentFrame`. The recorder feeds them to Mediabunny's `AudioSampleSource`
  with timestamp `(frame − zeroFrame) / sampleRate`: no second context, no
  ScriptProcessor, contiguous by construction. Frames before recording zero are
  trimmed; any hole/overlap is filled/trimmed and counted (none occurred).
  Encoder backpressure is bounded (10 s) and fails the recording rather than
  dropping audio.
- Video frames and bookmarks map `performance.now()` onto that clock through
  `AudioContext.getOutputTimestamp()` (an output sample position paired with its
  presentation time), smoothed (median of 5, then a 5-s EMA) and updated every
  250 ms, so drift is tracked rather than accumulated. One mapping method per
  recording (an early build mixed the fallback with output timestamps; the 37-ms
  jump it caused in `avsync-3` is why).
- Each direct-engine composite takes one whole-millisecond time after its source
  snapshot; the frame timestamp, its painted counter and any bookmark it creates
  (`source_capture`, `drawing_*`) share it, so such a bookmark lands exactly on
  the frame that shows it (see `long-2` below).
- Diagnostics (`meta.media_clock`: mapping, readings, offset-change trace = the
  measured drift, audio alignment audit) are written every 5 s, so they survive
  a crash. `QUALITY_AUDIO_CLOCK=legacy` keeps the old reader for A/B only.

**Measurement correction (applies to old and new files alike; `av-sync.mjs`).**
The earlier detector biased "audio early" upward: the beep onset was taken when
a 50-ms window reached ⅓ of the plateau (≈8 ms early), and the flash at the
first bright frame (0–33 ms late). The onset is now the window centre at half
the plateau (1-ms steps), and the flash the midpoint of the last dark and first
bright frame. The old estimator is still reported (`legacy_estimator`); on
`long-1` it reproduces the published numbers exactly.

| Run (Firefox, same host/budget) | Clock | Median | Range (early … late) | Drift | Detectability / drift gates |
| --- | --- | --- | --- | --- | --- |
| `long-1` (21 min, crash) | old | +4.5 ms | +58 … −37 ms | −2.34 ms/min | **fail / fail** |
| `avsync-legacy-1` (6 min) | old | +27.5 ms | +46 … +6 ms | −3.41 ms/min | **fail / fail** |
| `avsync-4` (6 min) | new | +12.5 ms | +31 … −17.5 ms | −0.19 ms/min | pass / pass |
| `long-2` (21 min, five-person call, hidden periods, SIGKILL, recovery) | new | +12 ms | +39 … −20.5 ms (584 pulses) | +0.005 ms/min | pass / pass |

(Positive = audio early; ITU-R BT.1359 detectability: >45 ms early or >125 ms
late. Under the old estimator `long-2` reads median +29, max +78 — the bias,
not the clock: its drift is still nil.) Firefox CPU during the soak is unchanged
(0.66 vs 0.65 cores of the 4-core quota); composite cost 3.2 ms either way.

**`long-2` (new clock, otherwise identical to `long-1`).** 16 of 17 gates pass:
recovery (1185 chunks, 435 MB, 340 ms lost), clean decode, strict timestamps,
no dropped audio, bookmark identity, hidden-tab recording (30 fps), visible
cadence, voices and program audio centred, A/V sync and drift, and — first
measurement with the page cache excluded — **memory bounded**: anonymous memory
grows 3.2 MiB/min (peak 1.41 GiB); the 22 MiB/min `memory.current` slope is page
cache from the journal writes. The clock tracked 46 ms of audio/system drift
over the call (output-timestamp mapping, 5129 readings, zero discontinuities).
**One gate failed:** a `source_capture` bookmark reopened 43.2 ms from its
event (limit 40). It was stamped mid-composite, 1.8 ms before the frame that
showed it, so the reopen showed the previous frame. The mechanism predates this
change (old-clock runs happened to stay at ≤33 ms); the one-time-per-composite
change above removes it, and `validate-av-sync.mjs` now gates that every such
bookmark equals a video timestamp exactly (pre-fix `avsync-4`: 10/10 miss).

**After `long-2` (6-minute pulse soaks, same setup as above).**

| Run | Change | Median | Range (early … late) | 6-min slope | Mapping | Composite bookmarks on their frame | Max reopen error |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `avsync-5` | one time per composite | −46 ms | −19.5 … −67 ms | +1.22 ms/min | **fallback** | 10/10 | 36 ms |
| `avsync-6` | + wait for output timestamps | +3.5 ms | +29 … −21.5 ms | +0.42 ms/min | output timestamp (101 ms wait) | 10/10 | 26 ms |
| `avsync-7` | + 4096-frame audio blocks | +2.5 ms | +32.5 … −17.5 ms | **−1.51 ms/min** | output timestamp (105 ms wait) | 10/10 | 33 ms |

- `avsync-5` exposed a start-up race: recording zero was chosen ~60 ms after
  the clock was created, before the first valid output timestamp, so the
  recording locked into the fallback mapping (main-thread `currentTime`
  pairing) — audio ~46 ms late and a 1.2 ms/min residual. `avsync-4` and
  `long-2` had won that race by one reading. The recorder now waits for five
  valid output timestamps (up to 2 s; fallback only if none arrive), and
  `validate-av-sync.mjs` fails any sample-clock recording that used the
  fallback. Two unit tests cover both paths.
- Drift over 6 minutes is at the measurement's noise floor: per-pulse values
  carry ±15 ms frame quantization, per-minute means wander by ±7 ms with no
  monotone trend, and the new-clock slopes disagree in sign (+0.55, −0.19,
  +0.42, −1.51 ms/min). `avsync-7` nevertheless fails the 1 ms/min gate as
  written and is recorded as such. The 21-minute `long-2` (+0.005 ms/min, 584
  pulses) is the meaningful drift result; the old clock's −2.3 to −3.4 ms/min
  is clear in both durations.
- The block size (1024 → 4096 frames, ~85 ms) only changes the main-thread
  message rate (to match the replaced reader); timestamps are unaffected.

**Old vs new clock, same 6-minute setup (local phases + pulse soak).**

| Clock | Runs | A/V detectability gate | 6-min slopes | Runs with a local phase ≤24 fps | Mean worst local phase | Firefox CPU (soak) |
| --- | --- | --- | --- | --- | --- | --- |
| old (`avsync-legacy-1..3`) | 3 | **0/3 pass** (max early 46–53 ms) | −3.41, −2.60, −2.11 ms/min | 2/3 (24.0, 23.0) | 24.4 fps | 0.654–0.666 cores |
| new (`avsync-3..7`) | 5 | 5/5 pass (`avsync-5` on the fallback: late, still inside) | +0.55, −0.19, +1.22, +0.42, −1.51 ms/min | 4/5 | 22.8 fps | 0.658–0.670 cores |

Local-file cadence dips occur with either clock (as in item 1's earlier runs).
The new clock's worst phases average ~1.6 fps lower, but the ranges overlap,
CPU is identical, and 3 + 5 runs cannot separate that from run-to-run
variance. It is an **open question**, not a demonstrated cost; repeated
interleaved runs (or a run with local phases only) would settle it.

Other notes: every pulse run, old clock included, fails the matrix validator's
"source stopped advancing during soak" check (it expects a forward-moving
source; the pulse soak seeks back every 120 s); local-file cadence is
discussed above. `avsync-1` (database creation: glibc
2.40→2.44 collation mismatch on `template1`; the spike database was then created
from `template0`, other databases untouched) and `avsync-2` (fixture login
timeout while a validator ran on the helper CPUs) failed before recording.

## Reproduction

Use fresh directories; the compat runner still requires the configured host
(Nix tools, PostgreSQL, prepared fixtures, free display `:103`).

```sh
# Item 4: cross-window stereo reproduction (headless Firefox, private PulseAudio)
CROSSGRAPH_SECONDS=660 node scripts/local_recording_spike/audio-crossgraph-runner.mjs tmp/local-recording-spike/stereo-crossgraph-20261201/fresh
CROSSGRAPH_SECONDS=660 CROSSGRAPH_LOAD=0.6 CROSSGRAPH_CPUS=18-19 node scripts/local_recording_spike/audio-crossgraph-runner.mjs tmp/local-recording-spike/stereo-crossgraph-20261201/fresh-loaded
node scripts/local_recording_spike/stereo-phase-file.mjs SAVED.webm 30

# Item 1: final configuration (instrumented, frame-driven, embed pre-warmed)
QUALITY_ENGINE=webcodecs QUALITY_DELIVERY_PROBE=1 QUALITY_FRAME_DRIVEN=1 QUALITY_PREWARM_EMBED=1 taskset -c 4-15 node scripts/local_recording_spike/firefox-compat-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/fresh-fd30

# Item 2: larger source crop
QUALITY_ENGINE=webcodecs QUALITY_DELIVERY_PROBE=1 QUALITY_FRAME_DRIVEN=1 QUALITY_CAPTURE_LAYOUT=source-priority QUALITY_GUEST_WINDOW_X=1300 taskset -c 4-15 node scripts/local_recording_spike/firefox-compat-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/fresh-layout

# Item 3: 20-minute soak, hidden periods, SIGKILL, restart, recovery
node scripts/local_recording_spike/generate-av-pulse.mjs tmp/local-recording-spike/direct-long-20261201/av-pulse-240.mp4 240 26
QUALITY_ENGINE=webcodecs QUALITY_DIRECT=1 QUALITY_CRASH=1 QUALITY_SOAK_SECONDS=1200 QUALITY_SOAK_SOURCE=pulse \
  QUALITY_PULSE_FIXTURE=$PWD/tmp/local-recording-spike/direct-long-20261201/av-pulse-240.mp4 QUALITY_SOAK_HIDDEN_PERIOD_SECONDS=240 \
  taskset -c 4-15 node scripts/local_recording_spike/firefox-compat-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/fresh-long

# Item 3: A/V sync A/B (6-minute pulse soak; QUALITY_AUDIO_CLOCK=legacy for the old reader)
QUALITY_ENGINE=webcodecs QUALITY_DIRECT=1 QUALITY_LOCAL_ONLY=1 QUALITY_SOAK_SECONDS=360 QUALITY_SOAK_SOURCE=pulse \
  QUALITY_PULSE_FIXTURE=$PWD/tmp/local-recording-spike/direct-long-20261201/av-pulse-240.mp4 QUALITY_SOAK_HIDDEN_PERIOD_SECONDS=120 \
  taskset -c 4-15 node scripts/local_recording_spike/firefox-compat-runner.mjs tmp/local-recording-spike/firefox-compat-20261201/fresh-avsync
SOURCE_REPORT=$PWD/tmp/local-recording-spike/firefox-compat-20261201/fresh-avsync/quality.json node scripts/local_recording_spike/validate-av-sync.mjs

node scripts/local_recording_spike/summarize-gap-fixes.mjs
```

## Changed and added research files

- Item 4: `recording-audio.mjs` (`recordingInput` roles), `recorder.mjs`,
  `display-audio-router.mjs`; new `stereo-phase.mjs`, `stereo-phase-file.mjs`,
  `audio-crossgraph-{runner,bench,child}.mjs`.
- Item 1: new `delivery-probe.mjs`; `window-capture.mjs` (probe, change test,
  adaptive re-search, crop tracking), `recorder.mjs` (frame-driven composition),
  `switching-source.mjs`, `controlled-media.mjs`, `source-controls.mjs`,
  `quality-harness.mjs` (probe options, `QUALITY_PREWARM_EMBED`), `quality-validate.mjs`,
  `tagged-crop.mjs` (`translateCrop`), `http.exs` allowlist, new `composition-clock.test.mjs`.
- Item 2: `window-capture.mjs` `layout: 'source-priority'`, `app.mjs`, runner `QUALITY_GUEST_WINDOW_X`.
- Item 3: `quality-harness.mjs` soak/crash options, `firefox-compat-runner.mjs`
  crash/recovery mode (fresh-profile recovery), new `direct-recover.mjs`,
  `direct-recover-runner.mjs`, `validate-direct-long.mjs`; harness samples `memory.stat`; `generate-av-pulse.mjs` duration argument.
- Item 3 A/V sync: new `media-clock.mjs` (+ test), `av-sync.mjs`,
  `validate-av-sync.mjs`; `direct-recorder.mjs` (`AudioSampleSource` path,
  `addAudio`), `recorder.mjs` (sample clock, one time per composite),
  `recording-audio.mjs` (`recordingAudioBus`), `validate-direct-long.mjs` (shared
  analysis), `quality-harness.mjs` (`QUALITY_AUDIO_CLOCK`), `http.exs` allowlist.
- Evidence: `summarize-gap-fixes.mjs`.

## Last checks

2026-12-02: 85 recording JavaScript tests pass (79 earlier plus six media-clock
tests: sample alignment, offset estimation, output-timestamp readiness and
fallback). `mix precommit` passes with 523 Elixir tests. These do not override
the open item-3 questions above (local-file cadence A/B, ≥60-minute call,
recovery in the user's own profile) or the single-run status of item 1.
