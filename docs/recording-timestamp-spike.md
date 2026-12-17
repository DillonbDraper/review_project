# Recording timestamps and post-session composition spike

Research only, 2026-11-28 (America/Chicago). This does not change the
[first release contract](release-contract-v1.md): recording remains outside the
free release. The older [composition ADR](adr/0001-proposed-recording-export-composition-strategy.md)
remains proposed. No production recorder, subscription feature, migration,
application route, or dependency was introduced.

## Question and approach

Can an actual room's chat messages and Drawing Bot entries seek to the right
moment in a recording, including a long drawing pause, a backward source seek,
and a later edit of the same annotation?

The harness uses the normal authenticated host, invitation guest, direct-file
sharing, conference connection, chat composer, drawing toolbar and playback
controls. CDP supplies synthetic camera/audio devices and operates those controls.
The host records its own media and the guest's **received WebRTC tracks** into
separate VP8/Opus WebM files using MediaRecorder. It never captures the screen or
the source player. A generated original MP4 supplies source video and audio;
YouTube is never contacted.

A separate Elixir script starts the app on loopback port 4490 against a disposable
database. A sidecar on 4491 observes the room coordinator using a private OTP
trace session. Its send filter permits only accepted `room_state`,
`room_chat_message` and `room_drawing` notifications. Duplicate fan-out messages
are collapsed by ID/revision. SDP, ICE and account/session data are excluded.
The sidecar API requires a random bearer token, with CORS limited to the isolated
app origin. Its artifact viewer exposes only the synthetic MP4 and public reports.

These endpoints belong to the standalone research sidecar, outside Phoenix's
router, pipelines and LiveView `live_session`s. The app uses its existing Hologram
authentication middleware and membership-authorized room channel.

After recording, Node orchestrates FFmpeg to recompose:

1. The pristine generated video, with accepted playback pauses/resumes/seeks.
2. The accepted drawing history, including intermediate previews and revisions.
3. Both participant recordings in a side column.
4. Source audio during playback, plus participant audio throughout the discussion.

The result is a 960 × 360, 30-fps H.264/AAC MP4 with a 640 × 360 source region and
two 320 × 180 participant tiles. FFmpeg performs composition/encoding as well as
muxing. This does not establish a Membrane-native or Smelter recording path.

## Timing and measurement

Recording zero is captured on the server's monotonic clock when the observer
attaches. The coordinator is briefly suspended while its initial source/drawing
state is read and tracing is enabled, then immediately resumed. Subsequent event
times come from the runtime's send timestamps, so observer scheduling delays do
not become event times. They represent server publication after acceptance;
they are not the user's keystroke/pointer time or each browser's display time.

Each browser calibrates `performance.now()` to that server clock using eight
HTTP midpoint samples, selecting the smallest RTT. The recording retains each
MediaRecorder start-request time, start-event time, chunk-delivery metadata and
container A/V start offsets. Composition uses the start request plus container
timestamps. Chunk delivery time and chunk count are not used as a media clock.
Camera startup gaps appear as black tiles. The camera time codes are used only
for independent verification; recordings are not shifted to make them pass.

Synthetic camera frames encode calibrated recording time in 10-ms units. The
original source separately encodes its source frame number. The test clicks
every bookmark in the standalone viewer, waits for `seeked` and a presented-frame
callback, reads the decoded MP4 into a measurement canvas, and decodes these
markers. Checking `video.currentTime` alone would not establish media alignment.

Spike thresholds, chosen for this experiment and not new release requirements:

- Requested recording seek: within 50 ms of the requested offset.
- Presented output frame: within 70 ms of the requested offset.
- Either participant's encoded clock: within 500 ms of the presented output time.
- Source frame: within 100 ms of the reconstructed source position.
- A later marker edit adds visible ink without rewriting the earlier explanation.

Bookmarks retain their exact accepted event time. The viewer seeks to the first
complete 30-fps output frame after that time, plus 0.1 ms to avoid floating-point
rounding onto the preceding frame. This matters at drawing reopen/pause boundaries.

The audio check measures three distinct tones in decoded output: source at
220 Hz, host at 440 Hz, guest at 660 Hz. Both participant tones must remain
present during a source pause; the source tone must disappear. This proves
the tested mixing/pause behavior, not speech intelligibility or acoustic echo
handling with physical devices.

The implementation follows the runtime's
[isolated trace-session API](https://www.erlang.org/doc/apps/kernel/trace.html)
and the [MediaStream Recording specification](https://www.w3.org/TR/mediastream-recording/).
In particular, MediaRecorder chunk delivery is distinct from recorded media time.

## Findings and evidence

The machine-readable [recorded result](validation/recording-timestamp-chromium-2026-11-28.json)
contains the exact timings, resource samples, audio measurements, stream probe
and check scope. Generated media and private login fixtures live in the ignored
`tmp/recording-spike/run-20261128/` directory.

**Result: pass for the measured local scenario.** Chrome 158.0.8127.36 on an
Intel Core i7-12700KF, 20 available logical CPUs, 46.9 GiB system RAM.

| Measurement | Observed |
| --- | --- |
| Final recording | 22.8 seconds, 684 video frames |
| Accepted chat / drawing updates / playback states | 6 / 28 / 9 |
| Bookmark links clicked and measured | 8 |
| Largest presented-frame difference from accepted event | 23.5 ms |
| Largest participant clock difference, local / WebRTC received | 56.7 / 46.7 ms |
| Largest source-position difference | 28.5 ms |
| Drawing start / bot posting / revisit | 3.76 / 10.32 / 16.70 seconds into recording |
| Final FFmpeg render wall time / CPU time | 0.74 / 3.23 seconds |
| Peak FFmpeg RSS | 528 MiB |
| Browser CPU during capture, both app contexts and recording | 1.01 CPU cores on average |
| Browser summed RSS before / after capture | 2050 / 2189 MiB; shared pages counted repeatedly |
| Final MP4 / participant WebM inputs | 2.04 / 1.29 MB |

At this test's observed output size, the final MP4 corresponds to about
**5.4 MB/minute**, or **0.32 GB/hour** by straight-line extrapolation. This is a
synthetic-content storage baseline, not a bitrate or capacity commitment. Original
media, raw participant tracks and intermediate files require additional temporary
storage. The generated 30-second original is 4.84 MB.

The spectral check passed for source playback, source silence while paused, and
both participant tones continuing. The decoded drawing comparison retained the
original thin pencil and the later wider marker in their respective historical
intervals.

Validation: `mix precommit` completed with **521 passing Elixir tests**, including
the trace collector test. The four Node timeline tests passed. The complete
browser/capture/composition/bookmark command passed.

The source pause does not pause the recording. The Drawing Bot's posting time
lands after the explanation has begun, while its source position is a separate
timeline entirely. Reopening and editing preserves the same bot entry and adds
a distinct recording visit. An event history preserves the original geometry;
the final saved drawing row alone would lose that history.

Post-session rendering was faster than elapsed recording time in this small test.
That supports further investigation of capture-during-session plus finalization
afterward. It does **not** establish production live composition, time-to-download,
five-person capacity or a service cost. Render wall time includes the final FFmpeg
process, excluding preparation, vector rasterization, file transfer and browser
bookmark verification. `-benchmark` provides CPU time and peak FFmpeg RSS.
Only the video encoder is limited to two threads; filter threads retain defaults.

Browser resource samples cover the whole isolated Chrome process tree with both
app contexts and the recorder. Summed RSS double-counts shared pages; before/after
samples are not a peak-memory measurement. CPU cannot be attributed solely to
recording because both synthetic senders, both receivers and both app UIs run on
the same workstation. There is no control run without recording.

## Reproduce

Requires the existing project environment, OTP 27+, FFmpeg/ffprobe, Node 24,
Google Chrome and local PostgreSQL. No new packages are installed. Use a dedicated
Chrome profile/debugging port: the runner closes page targets in that profile
before measuring. Keep normal application development on its usual port/database.

```sh
export PGDATABASE=review_recording_spike_20261128
export RECORDING_OUTPUT="$PWD/tmp/recording-spike/run-20261128"
export CHROME_DEBUG_URL=http://127.0.0.1:9246

direnv exec . mix ecto.create --no-compile
direnv exec . mix ecto.migrate --no-compile --quiet

# Terminal 1. Use a fresh server process for each capture run.
HOLOGRAM_START=1 direnv exec . mix run --no-compile --no-start --no-halt scripts/recording_spike/server.exs

# Terminal 2.
google-chrome-stable --headless=new --no-sandbox --disable-gpu \
  --disable-dev-shm-usage --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9246 \
  --user-data-dir="$PWD/tmp/recording-spike/chrome" \
  --autoplay-policy=no-user-gesture-required \
  --disable-background-timer-throttling --disable-renderer-backgrounding \
  --disable-backgrounding-occluded-windows --mute-audio about:blank

# Terminal 3. In a fresh checkout, build normal development assets first with
# direnv exec . mix assets.build. Existing generated assets were used here.
node scripts/recording_spike/run.mjs
```

Open `http://localhost:4491/` to review the synthetic recording and clickable
conversation. Playback in this viewer is local and independent of the room.
`RECORDING_APP_PORT` and `RECORDING_API_PORT` can override the two server ports.

The server refuses a database name outside `review_recording_spike_*`. Every run
creates an account with an `@example.test` address and a login token directly in
that disposable database; it sends no email. The private fixture is mode 0600.
Use a different output directory and restart the server to preserve earlier runs.
Stop the two terminal processes when finished; remove the generated directory
and disposable database when their evidence is no longer needed.

The retained `journal.json`, `media.json`, original `source.mp4` and participant
WebM files can be recomposed and measured again while the sidecar/Chrome are up:

```sh
node scripts/recording_spike/recompose.mjs
node scripts/recording_spike/recompose.mjs --verify-only
node scripts/recording_spike/timeline.test.mjs
direnv exec . mix precommit
```

`--verify-only` rechecks the current MP4's bookmarks without rerendering or
rechecking audio; it does not promote a previously failed complete run to passing.
`composition.ffgraph`, `drawings.ffconcat`, `events.jsonl`, `ffmpeg.log`, the PNG
vector renders and `report.json` make the derivation inspectable.

## Remaining questions

- A short two-browser Chromium run on one workstation is not WAN/TURN,
  cross-browser, five-person, physical-device, or long-session evidence.
- Real speech, independent device clocks, long-term drift, tab suspension,
  lost recording chunks, track replacement and reconnects remain untested.
- The prototype buffers encoded chunks until stop and transfers them through
  CDP. Production needs bounded streaming/storage and failure recovery.
- Trace observation and full immutable drawing snapshots are research tools.
  A production event journal needs deliberate persistence, ordering, retention,
  and recording lifecycle guarantees. Here, edits are preserved only because
  the observer captured each accepted revision during the session.
- Arrow/eraser rendering uses the existing server-produced shape model, but this
  scenario exercises pencil and marker only. Replay rendering, source replacement,
  room/coordinator restarts, recording pauses, trimming and multiple recordings
  need their own cases. The compositor explicitly refuses source replacement.
- Obtaining original source bytes for server-side export is an additional feature;
  current direct-file sharing does not provide durable server media. The spike
  already has its generated original locally. YouTube downloading, overlays and
  exports are outside this experiment.
- Smelter/Membrane server ingest and composition, pricing, concurrency, durable
  storage and operational limits remain undecided. The observed render speed
  alone does not settle whether continuous live composition is the right design.
