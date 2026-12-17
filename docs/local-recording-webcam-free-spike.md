# Recording shared sources without participant webcams

Status: isolated research, 2026-11-30. The owner clarified that this test keeps
the shared source and removes participant webcams. It follows the
[quality/preset spike](local-recording-quality-and-readback-spike.md).
Recording remains outside the [first release](release-contract-v1.md).

## Scope and implementation

Five participants use the existing microphone-only call controls. The recording
still contains shared local videos, real Slippi singles, owned embedded video
and discussion audio. Drawing support is unchanged; this run adds no drawing
coverage. This experiment does not remove the
production camera feature or select a new release scope. The owner explicitly
selected keeping webcams in the application and implementing this test only.

`QUALITY_CAMERAS=0` selects the new benchmark path. The default retains the old
camera-enabled benchmark. `devices(..., {cameras: false})` never enables a camera
and waits for four incoming audio RTP streams. The synthetic device fixture logs
requested device kinds. Before and after capture, every participant must have
zero camera requests, zero local camera tracks and zero camera RTP bytes. This
checks actual stream removal, rather than hiding camera elements.

The existing recorder already supports calls with microphones and no cameras.
Its renderer, mixer, muxer, recovery and bookmark implementation are unchanged.
The validators expect empty camera panes in the saved file for these cases;
source imagery/clocks, geometry, all five voice pilots and source audio handoffs
retain their existing checks. Post-capture bookmark verification releases the
call's devices before opening the export, as in the final preceding tests.

Output dimensions, source raster sizes, requested cadence, bitrate and layout
remain identical to the corresponding camera-enabled profiles. The camera column
stays empty, so this isolates removing webcam work without also shrinking the
recording or enlarging the source. Both 720p30 and 540p24 are measured.
No new library or production route is introduced.

## Workload and controls

Each mixed run covers all nine directed transitions among local-file, Slippi and
owned embedded sources, including replacements within each type and revisits.
Ready-source visits last twelve seconds. The first three seconds and remaining
nine seconds receive separate encoded-frame-rate checks. Native source capture
stays alive throughout, including visits that use direct local/replay adapters.
An actual unfocused embedded phase is included; the longer Firefox 720p30 run
adds five minutes of unfocused replay with periodic seeks to keep it advancing.

The 30-fps floor remains **>24 encoded fps** and the 24-fps floor **>22 encoded
fps**. Removing cameras does not lower either threshold or relax source/audio/
bookmark checks. Five distinct voice pilots still traverse actual WebRTC.

The physical host is an i7-12700KF with about 47 GiB RAM. Chrome is limited to
CPUs 16–17 (two E cores), a 200% CPU quota and 2 GiB browser memory. Firefox uses
CPUs 0–3 (two P cores/four threads), a 400% quota and 3 GiB memory. In the final fully isolated cases, remote
participants, the server, Xvfb and private audio services run on CPUs 4–15.
Only one host records at a time; offline validation runs between recordings.

CPU affinity is checked for every browser thread. Chrome's GPU process can
expand its inherited mask during startup; preflight now pins escaped threads
before recording. End checks only verify and never repair affinity, so an
escape cannot be silently counted as a passing constrained run. The rejected
startup snapshot and final masks remain in the raw evidence. A later audit also
found one remote compositor thread with a broader mask. Initial camera-free
cases are exploratory for strict fixture isolation. Final Chrome and Firefox
runs pin and verify all fixture threads before and after recording.

These are simulated browser budgets, not physical low-end devices. The owned
source fixture is H.264 640×360/30. Slippi tests use the same sufficiently long
singles replay with fresh identities. Embedded media is owned test content;
actual YouTube audiovisual export and platform permissions remain unqualified.

## Evidence

Raw jobs, profiles, exports, masks and measurements are retained under
`tmp/local-recording-spike/quality-20261130/webcam-free/`. Each `quality.json`
records the camera policy and both five-participant camera audits. Its adjacent
`quality-validation.json` contains independent saved-file checks.

The preceding affinity-verified camera-enabled measurements are the comparison
points: Chrome `ch2-full-720p30` / `ch2-full-540p24`, Firefox
`ff3-full-720p30` / `ff3-full-540p24-soak-v2`. These are historical single runs
with the same budgets and source workload, not randomized confidence intervals.

Use the existing `quality-runner.mjs` with job property `"cameras": false`.
Use fresh job names. `QUALITY_FIXTURE_ROOT` selects the fixture directory and
the existing browser/server environment variables select the private services.
`quality-summary.mjs` accepts `QUALITY_REPORT_ROOT` and `QUALITY_REPORT_PATH` to
generate a separate artifact without overwriting the preceding spike.

## Results

The [validation artifact](validation/local-recording-webcam-free-2026-11-30.json)
retains every attempt and independent gate. The final runs verify both recording
browser affinity and all helper/remote-browser thread masks:

| Browser / webcam-free profile | Weakest steady encoded fps | Weakest first-three-second fps | Browser CPU seconds / wall second | Result |
| --- | ---: | ---: | ---: | --- |
| Chrome, 720p30 | 3.71 | 3.00 | 1.817 | Content, cadence and bookmark gates fail |
| Firefox, 720p30 with five-minute background segment | 25.52 | 16.67 | 2.441 | Steady/background and content/bookmarks pass; transition floor fails |

Firefox completes approximately eight minutes of recording. Its five-minute
unfocused replay averages **24.50 encoded fps**, above the unchanged >24-fps
floor, with source motion in every sampled interval. All nine source transitions
and the unfocused embedded visit preserve imagery, geometry, the five voice
pilots and source audio handoffs. All 37 reopened bookmarks retain their original
event times and seek successfully; maximum event/frame difference is 252 ms.
All five participants have zero camera requests, tracks and video RTP bytes in
both audits. Peak browser cgroup memory is 2.87 GiB, with no limit hits or OOM.

This is conditional success, not a full readiness pass. Local-file switching
still causes short cadence dips. Firefox emits twelve equal native video
timestamps; this existing compatibility gate remains open. The saved file is
not rewritten to conceal them. No mono-fold failure is observed in this run.

The fully isolated Chrome repeat still has video gaps up to 1.122 seconds and
fails saved source/recording-clock checks and the existing bookmark-presentation
gate. Removing webcams improves live rendering but does not fix this two-E-core
capture/encoding path. This does not prove equivalent behavior on an actual
N-series laptop with different graphics, codec acceleration and thread sizing.

Compared with the preceding historical camera-enabled runs, measured CPU use
falls from 1.957 to 1.817 in Chrome (about 7%) and 2.855 to 2.441 in Firefox
(about 14%). Firefox's weakest steady phase rises from 16.09 to 25.52 fps at the
same profile. These figures are approximate cross-run comparisons, not isolated
measurements of camera codec cost: delivered video throughput also changes.

A fresh camera-enabled Firefox control was attempted twice. Both attempts
stopped before recording because synthetic video/RTP readiness was incomplete.
They are retained as setup failures and provide no matched performance
measurement. Their failure does not establish behavior with physical webcams.
The successful final webcam-free run stands on its own verified quality checks.

Earlier camera-free runs, before every fixture thread was checked, also remain
in the artifact. The exploratory Chrome 540p24 run misses the cadence/content/
bookmark gates; a short Firefox 720p30 run passes steady/content/bookmarks but
misses transition cadence. They do not replace the final isolated results.

## Assessment

Removing webcam streams is a meaningful improvement for the tested Firefox
budget while retaining shared-source recording and five-person voice. It does
not eliminate the weak Chrome bottleneck, source-switch transients, native
Firefox timestamp compatibility, or actual YouTube export/permission work.

This test keeps the recording canvas/layout unchanged. A compact source-only
export would be a separate optimization, with its own geometry and bookmark
checks. The results do not qualify physical low-end hardware, HD/60-fps input,
a 30-minute session, or application-wide removal of the camera feature.

## Verification and cleanup

`mix precommit` passed, including **523 Elixir tests**, and all **105 JavaScript
tests** passed. The seven changed JavaScript test/summary modules and both Python
affinity drivers passed syntax checks. Recorder, application lab UI, storage,
muxer and bookmark-core hashes remain identical to the preceding spike. No npm
or Hex dependency was added; no router scope, pipeline, LiveView session or
Hologram authentication entry point changed.

Owned browser scopes, guest browser, research server, private audio service,
window manager and Xvfb were stopped. Ports 4506 and 9282–9284 are closed. Raw
exports, journals, logs, profiles and failed attempts remain available for
review. The existing Postgres service was left running.
