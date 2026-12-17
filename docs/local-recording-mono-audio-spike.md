# Mono-compatible recording audio

Research follow-up, 2026-12-01. **Explicit mono encoding is a viable option for
new recordings.** It passes an isolated eleven-minute Firefox recording and
short two- and five-person application tests. It folds shared-source stereo
audio to mono, so it remains opt-in; existing stereo defaults are unchanged.
Recording remains outside the free first release.

Regression checks pass **108 JavaScript tests** and **523 Elixir tests**, including
`mix precommit`.

## Implementation and tradeoff

`recordingAudioDestination` configures the Web Audio recording destination with
`channelCount: 1`, explicit channel-count mode and speaker interpretation before
encoding. Set `LocalRecordingLab.recorder.researchOptions.audioChannels = 1` to
use it. The default stays two channels. The manifest records the selected channel
count and actual context sample rate. No new library or library patch is needed.

This encodes one audio channel, rather than relying on a player to combine two
potentially cancelling decoded channels. Mono playback and expansion to stereo
retain the voices in the tests. Shared stereo source audio is folded before
encoding: spatial cues are lost, and inherently antiphase source material can
cancel in that fold. Mono cannot recover audio already cancelled upstream.

It is not a lossless repair for old stereo files. Their encoded data and original
failure evidence remain unchanged. A production stereo-preserving solution is
still unproven.

## The original failure and decoder control

The archived Firefox window/loopback recording still reproduces the failure.
At 600 seconds, the 440 Hz host pilot is about 0.0117–0.0118 in each stereo
channel but only 0.00356 in the arithmetic mono sum. At 60 seconds the mono
amplitude is about 0.01195.

Decoding with libopus intensity-stereo phase inversion enabled or disabled gives
the same measurements. The documented
[Opus phase-inversion control](https://opus-codec.org/docs/opus_api-1.6/group__opus__genericctls.html)
therefore does not fix this archived sample. The earlier attribution to that
specific mechanism remains unconfirmed. Neither
[MediaRecorder options](https://www.w3.org/TR/mediastream-recording/)
nor the current [WebCodecs Opus configuration](https://www.w3.org/TR/webcodecs-opus-codec-registration/)
exposes that phase-inversion control as a browser recording option.

## Evidence

The [validation artifact](validation/local-recording-mono-audio-2026-12-01.json)
keeps the independent gates and raw paths. Raw evidence is under
`tmp/local-recording-spike/mono-compat-20261201/`.

- The short generated-input comparison passes in Firefox and Chrome with stereo
  128 kbps, stereo 256 kbps and mono 128 kbps. Stereo inputs have independent
  330/770 Hz left/right source signals and two centered discussion pilots.
- The eleven-minute Firefox comparison encodes all three variants from identical
  generated PCM. The mono file lasts 660.2195 seconds. All 24 checked windows,
  including 659.199 seconds, retain both discussion pilots above the unchanged
  0.006 amplitude floor. Minimum mono amplitudes are about 0.01186 for both.
- Pre-encoder AudioWorklet snapshots verify the channel layout and input pilots.
  Both source tones survive the mono fold with the expected lower level.
- Native encoded packet payloads, timestamps, decoder configuration and packet
  trimming data match the remux per track. Whole decoded audio hashes match.
- The current stereo controls also pass. Because they do not reproduce the
  historical mix's failure, doubling bitrate is **not** established as a fix.
- A separate mono-only native recording passes after checking its private audio
  backend and waiting for the graph to provide the selected channel layout.
- The actual Firefox recording/export/reopen path passes with two people and
  with a Firefox host plus four Chrome guests. The five-person case records all
  five actual WebRTC voice tracks and local-file audio into one Opus channel,
  preserves pause/resume/source seek, and passes all four reopened bookmarks.
  Maximum event/frame difference is 27 ms. That case excludes webcams and does
  not qualify guest source-file delivery.

The long comparison is a low-load generated-PCM encoder test, not an eleven-minute
full-call test. Its private PulseAudio launcher had exited on a D-Bus name
collision, so it does not qualify OS audio routing; its pre-encoder PCM snapshots
and saved encoded files remain independently checked encoder evidence. The
later mono-only and full-application cases use a verified private audio backend.

## Test infrastructure corrections

The initial full-application attempts found an all-Firefox RTP readiness failure,
then pitch/timeline and recording-start failures. The private PulseAudio process
had exited on a shared D-Bus name collision. A rate diagnostic showed source and
remote pilots at the 44.1/48-kHz frequency ratio. Those failed attempts are
retained; they are not labeled successful mono integration tests.

The launchers now use a private D-Bus session and verify PulseAudio with `pactl`
before starting the browsers. Fresh two- and five-person cases then pass at the
existing 48-kHz context setting. The diagnostic device-rate option was removed;
this is not a claim of a Firefox sample-rate bug fix. The earlier YouTube report
also records that its private audio-backend isolation was not established,
without changing its passing native tab-capture/media results.

Validator corrections retain earlier logs: compare encoded order per track,
separate existing container language tags from decoder configuration, and sample
within the actual first/last audio packet bounds rather than graph-preparation
wall time. Media presence/amplitude thresholds are unchanged. One mono-only
driver ended before finalizing its report and was not counted as passing; its
owned leftover processes were stopped. Native graph warmup, bounded recorder
stop and parent-owned browser teardown are explicit in the current drivers.

## Assessment

For discussion-first recordings where mono source sound is acceptable, this is
the simplest tested approach. It avoids adding an encoder dependency and removes
the need for downstream stereo folding of the exported discussion mix.

If retaining stereo source sound is required, keep this as a fallback and
investigate the original mix with pre-encoder captures before selecting a
different encoder. The current controls do not justify claiming that a bitrate
increase, a decoder flag or a codec replacement solves that case.

Real microphone/speech quality, physical mono playback, other operating systems,
weaker hardware and long full-call behavior remain unqualified. No production
recording UI, format policy or first-release requirement is changed.

## Reproduction

Use fresh directories, the existing project tools and the Nix-specific PulseAudio
path used by the launchers:

```sh
AUDIO_SECONDS=660 AUDIO_BROWSERS=firefox node scripts/local_recording_spike/audio-mono-runner.mjs /tmp/mono-long-fresh
node scripts/local_recording_spike/audio-mono-validate.mjs /tmp/mono-long-fresh/report.json
AUDIO_APP_PARTICIPANTS=5 node scripts/local_recording_spike/audio-mono-app-runner.mjs tmp/local-recording-spike/mono-app-fresh
```

The application runner requires the existing development PostgreSQL service and
the earlier owned local fixture. It uses a disposable research database and
loopback ports 4512/9305/9306. The encoder comparison uses disposable browsers,
an ephemeral loopback server, and debug ports 9303/9304. Neither launcher changes
the user's system audio defaults. Shared development PostgreSQL is left running.
