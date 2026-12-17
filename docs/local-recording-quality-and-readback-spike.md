# Recording quality presets and reference readback

Status: isolated research, 2026-11-30. This follows the
[Firefox/constrained-host spike](local-recording-firefox-and-modest-hardware-spike.md).
The [release contract](release-contract-v1.md) still excludes recording from the
free first release. These presets are experimental, not selected product defaults.

The presets reduce work, but **do not establish a weak-machine readiness pass**.
In the final affinity-verified Firefox comparison, 540p24 reduces measured CPU
use by about 18% and completes an eight-minute recording, including five minutes
unfocused, with fresh content and usable bookmarks. Its saved cadence still
misses the explicit floor. Two pinned E cores fail more severely in Chrome.
A CPU-affinity setup error was also found and corrected; historical physical-core
claims are retracted below and in the preceding report.

The experiment separates three questions: whether smaller readbacks help at the
same quality, whether lower-resolution/cadence profiles help constrained hosts,
and whether post-switch transients differ from settled playback. It does not
change camera quality, replace the encoder, introduce a native video helper or
rewrite the replay renderer.

## Controlled changes

The legacy reference check reads the whole 960×540 source area to retain a 24×12
RGB grid. The alternative copies the exact same 288 pixel locations to a tiny
scratch canvas before reading it. A single nearest-neighbour downscale initially
chose different boundary pixels in Firefox; that failed preflight is retained.
The corrected sampler matches the original samples byte-for-byte on opaque test
patterns at both output scales. This proves grid equivalence, not a speedup.

At 720p, JavaScript reads 2,073,600 bytes per full reference versus 1,152 bytes
per tiny reference. Hidden canvas/GPU/driver transfers are not measured by those
byte counts. The alternative also makes more canvas draw calls, so only measured
timings and saved-frame rates can establish a performance benefit.

| Fixed profile | Output | Replay/source raster | Compositor cadence | Saved-frame floor |
| --- | --- | --- | --- | --- |
| 720p30 | 1280×720 | 960×540 | 30 fps | >24 fps, existing gate |
| 720p24 | 1280×720 | 960×540 | 24 fps | >22 fps, new preset gate |
| 540p30 | 960×540 | 720×405 | 30 fps | >24 fps |
| 540p24 | 960×540 | 720×405 | 24 fps | >22 fps |

Scaling happens in the replay rasterizer and compositor. The native Firefox
crop intermediate also uses the selected source raster size. Native sharing
requests the selected frame rate; actual returned settings and encoded packets
are retained rather than assuming that request was honored. Output dimensions
remain fixed for a recording. The 540p24 profile has 55% fewer nominal output
pixel updates than 720p30; that is not a prediction of CPU savings.

The recording origin, received event times, source identities and source visit
IDs remain unchanged. Nominal seek rounding uses the chosen cadence, while
actual fresh-file seeks are checked against presented frames and encoded clocks.
Older sidecars retain their original 30-fps default. Crash-lost targets continue
to retain their event timestamps and unavailable status.

## Method

Each measured call has five participants using actual WebRTC/RTP, with synthetic
camera clocks and distinct voice pilots. Camera inputs are synthetic 320×180
frames at approximately 30 fps. The owned H.264 video fixture is 640×360/30,
scaled into the recording source area. Real high-entropy HD cameras, 1080p/60
source decoding and hardware codec behavior are not qualified here. Remote
participants run in another browser outside the recording host's budget. In the controlled second round,
the remote browser, server, private audio service and virtual display are pinned
to CPUs 4–15. The later affinity-verified recording hosts use separate CPUs;
the quota-only round does not establish that separation. Test source files and
cross-origin embedded videos are owned fixtures; replay tests use real Slippi singles.
Actual YouTube audiovisual export is not part of this experiment.

The initial Firefox rounds enforce a 400% CPU quota and 3-GiB browser memory
limit. Their requested `AllowedCPUs=0–3` setting was not applied: this user's
systemd subtree lacks cpuset delegation. `systemctl show` alone was insufficient
to verify affinity. Those are **quota-only** results across the host's available
cores. Earlier two-core claims are corrected in the linked preceding report.

The later Chrome comparisons explicitly pin every host thread to two E cores
(CPUs 16–17), with a 200% quota and 2-GiB memory limit. The final Firefox controls
use `taskset` inside the scope to pin two P cores/four logical threads (CPUs 0–3),
with a 400% quota and 3-GiB memory limit. `quality-affinity.py` reads every thread's
actual `sched_getaffinity` mask and the kernel's CPU/memory controls. Begin/end
snapshots are retained separately from merely requested configuration. These
unequal per-browser budgets cannot rank browser efficiency. The physical host
is the previously documented i7-12700KF with about 47 GiB RAM. These are browser resource budgets,
not hardware minimums or a claim that the entire OS runs in that memory.

Every ready source receives twelve seconds. The first three seconds and the
remaining nine seconds get independent **encoded-packet** cadence measurements.
The source-choice request-to-ready delay is retained separately. There is no
hidden 900-ms settling delay. Direct-source runs use the same dwell times and
add an actually hidden replay phase. Mixed runs retain a live native display
stream throughout, including local-file and replay visits that still use their
direct adapters; this preserves the existing seamless source-switching design.
The direct control omits that display stream entirely. Mixed-source runs cover all nine directed
type transitions and an actual unfocused embedded phase. Both replay selections
reload the same sufficiently long singles fixture with distinct source IDs;
the prior short replay cannot sustain a twelve-second measurement.

The benchmark implementation is hashed before recording and checked afterward.
One host performance run executes at a time; full-file validation runs between
recordings. There is no forced garbage collection. Fresh rooms and synthetic
devices are recreated for each case. Synthetic camera motion starts during RTP
warm-up. All five incoming camera counters must be less than 1.5 seconds old
before capture can begin. One normal camera off/on recovery is allowed before
recording, with both attempts retained; failure then stops the run. The cameras
are recalibrated to the recording origin at capture start.

Independent saved-file checks cover dimensions, source and recording clocks,
all five camera clocks, geometry references retained per phase before thinning,
source audio handoffs, all five voice pilots, fresh-context bookmark seeks, and
full decoded content. A paused replay raster is also compared to browser-native
SVG rendered at its original dimensions and scaled to the target size.

Native equal video timestamps and stereo-to-mono cancellation remain separately
reported compatibility gates. Discarded decoder output uses a frame-index clock
to inspect all frames; the saved file's timestamps are never rewritten. Audio
analysis uses an equivalent Goertzel evaluation of the original narrow DFT pilot
grid; tests verify the same amplitudes and duplicate-voice boundary.

The existing `paint_cpu_ms` and `reference_cpu_ms` counters measure elapsed wall
time, including waits, rather than CPU cycles. Whole-browser cgroup CPU deltas
provide the separate CPU-use measurement, summed across the measured
ready-source dwell intervals. That ratio excludes preparation waits, final muxing
and any appended soak; those are retained separately. Memory figures are sampled residency,
not per-case guaranteed peaks.

## Measured findings

The first exploratory, equal-dwell Firefox baseline preserved imagery/audio and
33 fresh-file bookmark seeks. Local-file replacements encoded only 16–18.3 fps
in the first three seconds, then settled at 28.1–29.5 fps. One replay visit still
missed the steady floor at 23.37 fps. This identifies a substantial post-switch
transient, without retroactively passing the previous shorter matrix.

The second, quota-only round uses fixture CPU affinity and the camera
freshness preflight. Its first full-readback baseline failed saved-content
validation: one camera became about three seconds stale after passing warm-up.
That case is retained and excluded from a passing performance comparison. The
small-readback counterpart passed content validation. The final full-readback baseline repeat passes content checks but still has a
weakest steady phase of 19.90 fps (14 fps during a switch), using 2.860 CPU
seconds per wall second. This supports the preset result rather than a general
later-run improvement.

The two direct 720p30 controls both pass all steady-playback gates, including an
actually hidden replay phase. Their weakest steady phases are 28.79 and 28.23
encoded fps. Whole-browser CPU use is 1.577 versus 1.572 CPU seconds per wall
second. Tiny readback reduces reference elapsed time from 1.15 to 0.30 ms/sample,
without a meaningful end-to-end CPU or saved-frame improvement. Keep the full
sampler as the default; the tiny variant remains an optional measured experiment.
Reference collection is occasional and becomes less frequent as metadata thins.

With native window capture alive throughout the mixed sequence, the quota-only
small-readback profile comparison is:

| Profile | Weakest steady encoded fps | Weakest first-three-second fps | Browser CPU seconds / wall second | Steady/content result |
| --- | ---: | ---: | ---: | --- |
| 720p30 | 18.94 | 13.67 | 2.903 | Steady floor missed; content passed |
| 540p30 | 22.46 | 17.33 | 2.793 | Steady floor missed; content passed |
| 720p24 | 18.71 | 14.33 | 2.658 | Steady floor missed; content passed |
| 540p24 | 22.45 | 16.67 | 2.331 | All steady/content checks passed; transition floor missed |

These are individual runs, not confidence intervals or a universal hardware
ranking. The 540p24 candidate uses about 20% less browser CPU than 720p30 under
this test and preserves every steady phase above its explicit 22-fps floor.
Lowering cadence alone did not solve the mixed-source replay bottleneck. The
fixed profile changes provide useful headroom, not seamless 24/30-fps switches.
All four mixed small-readback runs preserve fresh source/camera imagery, geometry,
source audio handoffs and voice pilots. Reopened bookmarks retain their original
event times; maximum event/frame differences are 124–296 ms in these four runs.

Memory does not show a comparable saving. Sampled browser residency in these
mixed runs reaches approximately 2.78–2.88 GiB under the 3-GiB Firefox limit.
The test therefore does not establish that this path fits a 2-GiB browser budget.
Lower output resolution also does not lower original-file decode resolution or
remote participants' camera quality.

Native equal video timestamps still occur in some successful content/steady
runs. They are never silently rewritten or counted as a fix to the previous
Firefox compatibility gate. Short recordings without mono cancellation do not
close the late stereo-to-mono failure observed in the earlier long test.

## Longer-run memory and recovery

The full-readback 540p24 attempt completed the switch matrix, then the browser
hit its 3-GiB cgroup limit about 73 seconds into the appended background segment.
Systemd records `Result=oom-kill` and a 3-GiB peak. The browser had been reused
for about 72 minutes across multiple experiments and many isolated user contexts
retained by the fixture. This does not isolate per-recording growth from browser/
fixture retention, or prove a production memory leak. It is a failed five-minute soak.

The dedicated profile was restarted outside the recording memory cap for
recovery only. The committed prefix recovered to 243.120 seconds, decoded in full
and reopened with all 37 saved bookmarks seeking correctly. Original event times
and source/visit/frame identities were checked against the durable journal.
Recovery preserves useful work; it does not qualify the failed memory budget.
The earlier attempt stopped before capture because one participant never sent
video RTP; that setup failure is retained separately.

## Verified physical-core controls

The Chrome 720p30 run verifies actual thread masks on CPUs 16–17, with a 200%
CPU quota and 2-GiB cap. Native recording completes, but the export saves roughly
2 fps after the first phase and has video gaps up to 1.01 seconds. Some saved
source/recording-clock checks fail. Bookmark presentation times out both during
the active call and after call cleanup. At least one requested bookmark has no
encoded packet within 352 ms, beyond the existing 150-ms presentation gate.
The browser has no memory-cap hits in this run.

The verified Chrome comparison is:

| Profile, full sampler | Weakest steady encoded fps | Browser CPU seconds / wall second | Maximum sampled browser GiB | Result |
| --- | ---: | ---: | ---: | --- |
| 720p30 | 1.52 | 1.957 | 1.80 | Content, cadence and bookmark gates failed |
| 540p24 | 4.41 | 1.815 | 1.48 | Content, cadence and bookmark gates failed |

The lower preset improves throughput and reduces sampled resource use, but does
not make this two-E-core path viable at the existing quality floors. Both
recordings are independently decoded and inspected even though their driver
stopped at bookmark verification. No memory-cap hits occurred in either run.

The affinity-verified Firefox 720p30 control passes source/camera imagery,
geometry, audio and all 33 fresh-file bookmarks (maximum event/frame difference
165 ms). Its weakest steady phase is 16.09 fps and weakest transient is 12.33 fps,
using 2.855 CPU seconds per wall second and reaching 2.81 GiB sampled residency.
Four equal native video timestamps remain separately flagged. The lower-preset
retry starts from a fresh browser process to limit fixture retention as a cause.

The fresh-process Firefox comparison is:

| Profile, full sampler | Weakest steady encoded fps | Weakest transient fps | Browser CPU seconds / wall second | Saved content/bookmarks |
| --- | ---: | ---: | ---: | --- |
| 720p30 | 16.09 | 12.33 | 2.855 | Passed; 33 bookmarks |
| 540p24 | 20.77 | 15.00 | 2.350 | Passed; 37 bookmarks |

The 540p24 run completes about 473 seconds of recording, including the requested
five-minute unfocused replay segment. Source frames advance in every sampled
interval; all sampled focus states are unfocused during the soak. Periodic
encoded-frame checks keep all five cameras current, verify source frame and
recording clocks, and preserve all voice pilots. All 37 fresh-file bookmarks
retain their event times; maximum event/frame difference is 278 ms. The native
video/audio packet clocks are strictly increasing in this run, with video gaps
up to 286 ms and audio gaps of 20 ms. No mono-fold failure is observed here.

It still fails cadence: two steady replay visits fall to 20.77 and 21.97 fps,
and the background segment averages 20.08 fps, below the unchanged >22-fps
profile floor. It is not relabeled a passing 20-fps recording. The CPU reduction
is about 18% in the ready-source dwell intervals. Peak cgroup memory, including
post-recording export/verification, is 2.64 GiB, with no limit hits or OOM.
This clean-start result narrows the earlier cumulative-browser OOM finding; it
does not qualify repeated recordings or a 30-minute session under the cap.

The compositor is substantially faster than the export in some phases. This
establishes a capture/encoding throughput problem under this budget, not its
specific internal cause. It does not establish a general minimum hardware spec.
The later runs stop the measured call's media devices and pause the source
**after capture ends**, before independent export seeks. The five-participant
recording workload and its cadence/content thresholds remain unchanged.

## Recommendation

Keep fixed quality presets as a useful future control, with 540p24 a measured
candidate for reducing CPU use. Do not choose it as a production fallback on the strength
of the quota-only pass: the affinity-verified repeat misses the floor. Tiny RGB
readback is not a material end-to-end optimization and can remain experimental;
these RGB references are research diagnostics rather than a user feature.

The next useful performance spike is the capture/encoding delivery path under
verified affinity, especially the gap between painted and encoded frames and
the cost of retaining native capture while directly rasterizing replay frames.
Memory profiling should distinguish fresh-session behavior from fixture/user-
context retention across repeated runs. Neither a library replacement nor a
hardware-encoder guarantee follows from this experiment.

Actual YouTube audiovisual export/permissions, Firefox's native timestamp and
late mono-fold compatibility, representative physical GPUs/inputs/networking,
and production lifecycle/UI integration remain separate gates. Recording remains
outside the first release contract.

## Evidence and reproduction

The [validation artifact](validation/local-recording-quality-2026-11-30.json)
keeps every case and gate separate. Raw files, exports and failed setup attempts
are under `tmp/local-recording-spike/quality-20261130/`.

`quality-harness.mjs` accepts `QUALITY_PROFILE`, `QUALITY_READBACK`,
`QUALITY_DIRECT`, `QUALITY_DWELL_SECONDS` and `QUALITY_SOAK_SECONDS`, using the
existing browser/app/download environment variables. `quality-runner.mjs` runs
JSON-listed jobs sequentially and invokes `quality-validate.mjs` between them.
Use fresh job names; the runner refuses to overwrite an existing job log.
On the owned private X11 display it uses the normal native Firefox picker and
waits for the native dropdown and expanded permission preview to be mapped.
Hidden GTK windows retain old geometry, which cannot establish picker readiness. `quality-summary.mjs`
regenerates the compact artifact from the retained raw results. Failed completed
exports receive file validation even when a prior driver check failed; the
original failure remains a failed gate. Early Chrome failures had their original
before/after implementation hashes independently checked before driver changes.

A fresh Firefox profile opened a first-run Mozilla notice tab, displacing the
expected lab picker entry. The crop guard rejected that wrong source before
recording. That notice was closed in the dedicated profile. Other retained setup
failures include the original inexact downsample grid and a camera warm-up race;
they are not counted as performance samples.

All recording changes remain in `scripts/local_recording_spike/`. The exact
research-wrapper whitelist adds the quality and reference-sampler modules.
Deployed router scopes, pipelines, LiveView sessions and Hologram authentication
are unchanged. No npm or Hex dependency was added.

Final regression checks: **105 JavaScript tests passed**, and `mix precommit`
passed with **523 Elixir tests** (compile with warnings as errors, unused-lock
check and formatting included). Quality-module/Python-driver syntax checks
passed. These regression passes do not override the failed recording cadence
and compatibility gates above. Owned browser scopes, server, virtual display,
window manager and private audio service were stopped; research ports 4505 and
9282–9284 are closed. Profiles, exported recordings, journals and logs remain for
review; the existing project Postgres service was left running.
