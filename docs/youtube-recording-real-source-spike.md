# Actual YouTube audiovisual recording

Research follow-up, 2026-12-01. This tests the preferred standalone export with
a real YouTube source, extending the earlier owned-media capture proof. Recording
remains excluded from the free release. No production feature, route, auth scope,
YouTube drawing support or dependency is introduced.

**Result: the actual YouTube capture/export path passes this short Chrome test.**
The saved file is 76.137 seconds and 19,287,909 bytes. It contains the movie,
both synthetic conference cameras and both discussion voices. All ten bookmarks
reopen successfully, with a maximum event-to-recorded-frame difference of 26.2 ms.

| Saved-file check | Result |
| --- | --- |
| Native tracks | VP8 video, Opus audio; 1280×720 composite |
| Video packets | 2,279, strictly increasing timestamps; largest gap 70 ms |
| Audio packets | 1,269, strictly increasing timestamps; largest gap 80 ms |
| Full decode | Pass, using native exported timestamps |
| Weakest steady phase | 29.86 encoded fps, above the unchanged >24-fps floor |
| Source geometry | All 23 sampled compositor-reference comparisons pass |
| Independent official-player references | All four pass; mean absolute RGB errors 7.66–11.31 against a ceiling of 45 |
| Discussion audio | Both pilots remain present; silence-phase amplitudes stay below the duplication ceiling |
| Source audio | Present in audible play/resume/unmute passages; below the silence floor during pause/mute |
| Other tab focused | Twenty samples all unfocused; source advances 20.03 seconds and saved source pixels change |
| Reopen/bookmarks | All ten pass, including real received host/guest chat messages |

The final viewport screenshots also pass a stricter single-instant comparison;
that passing report is retained as `youtube-recording-validation-instant-reference.json`.
The published validator registers moving screenshots within their measured
acquisition interval. It preserves the same pixel-error and recording-clock
limits. The final clean attempt is `run-5`; its owned browser, research server,
virtual display and private audio service are stopped.

Audio-infrastructure audit during the mono follow-up found that this archived
attempt's private PulseAudio process had exited on a D-Bus name collision. The
actual YouTube/voice audio was obtained through native browser tab capture and
passed the saved-file checks, but this run did not establish private OS audio
routing. The launcher now uses a private D-Bus session and verifies PulseAudio
readiness. This correction is not a claim of another YouTube capture run.

JavaScript regression checks pass **108 tests** and `mix precommit` passes
**523 Elixir tests**. No new library or additional library patch was required.

## Source and capture path

The test uses Blender's official [Big Buck Bunny upload](https://www.youtube.com/watch?v=YE7VzlLtp-4).
The upload description and Blender's [license statement](https://peach.blender.org/about/)
identify the film as Creative Commons Attribution material, with the project
licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

Attribution: **(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org**.
The export contains excerpts, scaled and combined with synthetic conference
participants. Attribution and the source/license links accompany the recording
in `attribution.txt` and the validation artifact. Content licensing does not
establish YouTube platform approval for a product feature.

The existing application loads the official `youtube-nocookie.com` iframe using
normal room controls. The existing research adapter requests browser-tab capture
with tab audio and crops the app-owned player rectangle using Region Capture.
Chrome's automation-only title-selection flag makes the native tab selection
repeatable. Production still requires the user's native picker selection.

No yt-dlp, media/CDN URL extraction, private iframe access, ad blocking, DRM
bypass, direct media download or browser-debugging capture fallback is used.
The browser supplies the selected tab's visible player pixels and audio mix.
The local microphone is added separately; remote conference playback is already
in the tab audio and must not be mixed a second time.

MediaRecorder creates VP8/Opus chunks, the existing durable local journal retains
them, and Mediabunny creates the indexed WebM. The latest timestamp repair stays
opt-in; this Chrome test uses the default timestamp-preserving export path.

## What is exercised

- A real two-person room with advancing synthetic camera and microphone tracks
  sent through the application's actual WebRTC connections.
- Real YouTube play, pause, backward seek while paused, resume, mute and unmute.
- Twenty seconds with another tab focused, followed by restoration and another
  seek to a known audible passage.
- Received guest/host chat messages, source-state journaling, export, a fresh
  browser-context reopen and every saved bookmark.

The native player rectangle is about 600×338 at acquisition and is scaled into
the source area of a 1280×720 composite. This is visible-player capture with
upscaling, not original-resolution YouTube extraction. The player and any normal
controls/overlays remain part of the captured rectangle.

## Independent checks

FFprobe inspects both tracks and every exported packet timestamp. Full FFmpeg
decoding uses the export's real timestamps, without a replacement frame clock.
Saved video cadence, recording/camera clock pixels and sampled source geometry
are checked independently of the live compositor's painted-frame count.

Test-driver viewport screenshots provide an additional reference for the actual
visible official player. They are cropped using DOM viewport bounds, including
the iframe border/scale, and compared with decoded export pixels within the
measured screenshot acquisition interval plus two capture ticks. Moving footage
cannot be matched to the instant before an asynchronous screenshot request.
Independent encoded recording-clock checks remain separate. Screenshots never
feed the recording pipeline. The source/reference
pixel error limits remain unchanged across the final checks.

Audio checks identify both synthetic discussion pilots and verify they are not
doubled during source silence. Two fixed 40 Hz band-reject filters centered on
440/660 Hz remove those known test pilots from discarded decoded audio, with
250 ms of filter startup discarded. The remaining energy checks real YouTube
sound during audible passages and its absence during pause/mute. This does not
filter or modify the saved recording. It is not a source A/V synchronization or
arbitrary-speech recognition measurement.

## Evidence and earlier attempts

The [validation artifact](validation/youtube-recording-2026-12-01.json) records
the final outcome, exact per-phase measurements, source/context, bookmarks,
implementation hashes and raw paths. The [exported frame](validation/youtube-recording-2026-12-01.png)
is extracted from the saved WebM, not a source screenshot.

All attempts remain under `tmp/local-recording-spike/youtube-recording-20261201/`:

- `run-1`: setup stopped because the local development database service was off.
- `run-2`: actual recording and bookmarks succeeded; the initial audio validator
  failed. Coarse sinusoid subtraction leaked discussion tones. A natural quiet
  film passage also made the initial post-focus audible-source stimulus unsuitable.
  The original audio gate and independent fixed-notch diagnostic are retained.
- `run-3`: recording and source audio were captured, but the independent clipped
  screenshot comparison failed after scrolling. That reference included a strip
  above the player; the export showed the full movie. The final driver captures
  the viewport before cropping its reference in the independent validator.
- `run-4`: reference setup stopped on an exact equality check for device scale;
  Chrome returned `0.9999999767`. The final scale precondition uses a `1e-4`
  floating-point epsilon. Media-quality thresholds were not changed.

These failures are not relabeled as successful end-to-end tests. Setup logs also
retain any normal idle workspace reload used to recover the existing Hologram
navigation race before recording begins.

## Limits

This is a short two-person Chrome/Linux/X11 test on the unrestricted desktop.
It does not qualify five-person YouTube capture, weaker computers, Firefox or
other OS/browser combinations, long recordings, ads, DRM, network interruptions,
minimized windows or OS suspension. It does not repeat the real-source switching
matrix or crash-recovery matrix. Earlier owned-media and local/replay results
remain separate evidence. Real speech and quantitative source A/V synchronization
also need further qualification.

No YouTube written approval has been obtained or requested through this test.
The [permission review brief](youtube-recording-permission-brief.md), production
setup/recovery UX and commercial feature review remain open. This test establishes
neither a permission exception nor universal YouTube capture support.

## Reproduction

With the existing development PostgreSQL service running, use a fresh output
directory and the existing project environment, Chrome, Xvfb, PulseAudio and
FFmpeg/FFprobe:

```sh
node scripts/local_recording_spike/youtube-recording-runner.mjs \
  tmp/local-recording-spike/youtube-recording-fresh
```

The runner uses a dedicated `review_recording_spike_youtube_20261201` database,
loopback application/debug ports 4510/9296, a new browser profile and a private
audio sink/display. It copies the earlier owned local fixture for room setup.
Its PulseAudio executable path is specific to this Nix environment. It owns and
stops its capture/server/audio/display child processes; the shared development
PostgreSQL service remains running. No new library or additional library patch
was added.
