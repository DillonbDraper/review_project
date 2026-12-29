# Browser recording

The [release contract](release-contract-v1.md#browser-local-session-recording)
defines the supported sources and recovery behavior. Only the connected room
owner can record. Guests see an indicator. Playback handoff leaves recording
with the owner.

## Where the work happens

- [RecordingPanel](../lib/review_project_web/hologram/recording_panel.ex)
  renders the controls. RecordingState handles confirmations, leaving a room,
  recovery and space warnings. RecordingPresentation supplies the messages.
- RecordingBrowser connects those controls to the
  [workspace adapter](../assets/js/recording/workspace.mjs). The host browser
  composes the player, drawings and voices, encodes with WebCodecs and exports
  a VP8/Opus WebM using Mediabunny. Media streams, file handles and the
  IndexedDB journal stay in the browser.
- A disconnect stops capture. Reopen the same site with the same account and
  browser profile to recover the committed portion. The tail can be missing.
  Confirming the save or discarding the copy clears the pending entry.
- YouTube requires a browser sharing grant. Chrome can include tab audio.
  Firefox verifies a crop of the selected window and records voices only.
  An unverified or stopped share leaves a placeholder while voices continue.

## Regression tests and vendor builds

Run from the repository root with Node 24, FFmpeg and ffprobe on PATH.
The tests import production modules and use the committed browser bundles.
The [Firefox cadence test](../test/js/recording_local_cadence_test.mjs)
replays [captured traces](../test/fixtures/recording/).

```sh
node --test --test-concurrency=2 test/js/recording_*_test.mjs scripts/recording.test.mjs
```

Only rebuild the bundles when changing a dependency or metadata patch.
Use the project esbuild version recorded in
[build.json](../assets/vendor/recording/build.json). The build checks patch
contexts, copies notices and updates the artifacts in `assets/vendor/recording/`.
Review the generated patch, checksums and bundle changes together.

```sh
npm ci --ignore-scripts --prefix scripts/vendor/recording
npm run build --prefix scripts/vendor/recording
```

## Linux browser checks

Use the development environment with PostgreSQL tools, Xvfb, PulseAudio,
dbus-run-session, Chrome and the media tools above. Firefox checks also
need Firefox, Python 3, libX11 and libXtst. The runner accepts absolute
paths via `RECORDING_CHROME`, `RECORDING_PULSE`, `RECORDING_PYTHON`,
`RECORDING_X11` and `RECORDING_XTST` when needed.

Build the development assets first. Run one scenario at a time with a new
directory under an existing parent. These examples use a systemd user scope
to limit memory for the runner and its children. Use a video you have
permission to record. The YouTube check uses the real embed and defaults
to Big Buck Bunny. Set `YOUTUBE_VIDEO_ID` to change it.

```sh
HOLOGRAM_START=1 mix assets.build
systemd-run --user --scope -p MemoryMax=4G node scripts/recording/run.mjs room chrome /tmp/room-chrome
systemd-run --user --scope -p MemoryMax=4G node scripts/recording/run.mjs room firefox /tmp/room-firefox
systemd-run --user --scope -p MemoryMax=4G node scripts/recording/run.mjs youtube chrome /tmp/youtube-chrome
systemd-run --user --scope -p MemoryMax=4G node scripts/recording/run.mjs youtube firefox /tmp/youtube-firefox
```

The [runner](../scripts/recording/run.mjs) starts a disposable database,
the Phoenix endpoint on loopback, a private display, audio sink and fresh
browser profiles. Firefox input automation requires the private display
`:103` to be free. The driver uses the regular login flow, room invitations
and source picker. Guests use isolated Chrome contexts with synthetic
microphones. Audio travels over WebRTC. The recorder and display capture
are real.

| Scenario | What it checks |
| --- | --- |
| [Room](../scripts/recording/room.mjs) | One host and four guests, confirmation and cancellation, guest indicators, file → Slippi → file, drawings, five voices and file audio, tab closure and recovery, empty player, leaving, retry and discard |
| [YouTube](../scripts/recording/youtube.mjs) | Host and guest, browser picker, verified player area, retained grant across a file switch, stopped sharing, placeholder, voice continuity, resumption and track release |

Both checks inspect the downloaded WebM with ffprobe and decode it with
FFmpeg. Inspect `report.json`, `downloads/` and the scenario log. If setup
fails, inspect the service logs, especially `server.log`. Keep the directory
private and remove it after review. It contains profile data, a login fixture
and the disposable database.

## Limits and evidence

These are short Linux checks. A Chrome audio track proves the grant includes
audio, but the tone measurements only verify the synthetic voices during
YouTube playback. Long sessions, real microphones, low storage, unsupported
devices, Windows and macOS still need separate verification. Firefox picker
automation depends on the native dialog geometry.

The [Linux trials](archive/recording/research-handoff.md#linux-recording-reliability)
and [measurements](validation/local-recording-reliability-2026-12-18.json)
document the accepted Firefox transition dips and Chrome hidden-tab gaps.
The [December 26 checks](validation/recording-hologram-2026-12-26.json)
predate the microphone-only harness. The [research archive](archive/recording/)
preserves the original experiments and their limitations.
