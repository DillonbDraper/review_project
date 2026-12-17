# Recording: decoder metadata and end-bookmark fixes

Research follow-up, 2026-11-29. Both issues identified in the
[Mediabunny spike](local-recording-mediabunny-spike.md) now have working, validated
solutions in the lab. The [compact evidence](validation/local-recording-metadata-fixes-2026-11-29.json)
records the results. Recording remains outside the first release.

The owner resolved the recovery-policy ambiguity: **keep saved bookmarks whose
media was lost in a crash, and mark their recording targets unavailable**.
The [release contract](release-contract-v1.md) records this future behavior without
enabling recording in the free release. Normal completion retains end markers
and clamps their seek targets to the final available frame.

## Audio: preserve metadata, not a browser-specific offset

The solution retains the original container's decoder delay and per-packet
discard padding alongside the encoded audio. It does not re-encode audio or
apply a fixed Firefox adjustment.

Mediabunny 1.66.5's published [audio-track metadata](https://mediabunny.dev/api/AudioTrackMetadata)
and [packet-side-data API](https://mediabunny.dev/api/EncodedPacketSideData) do not
provide the complete path required by this remux. A small local patch adds:

- `InputAudioTrack.getDecoderDelay()`, returning the original decoder delay in
  seconds, when the container implementation exposes it.
- `AudioTrackMetadata.decoderDelay`, so the output uses that delay instead of
  inferring it from the first packet's negative timestamp.
- `EncodedPacketSideData.discardPadding`, preserving signed start/end trimming
  through Matroska BlockGroups.
- Accurate sub-millisecond delay conversion in the reader. Its advertised time
  resolution accounts for that precision instead of rounding a 6.5 ms delay to
  whole milliseconds.

The [adapter](../scripts/local_recording_spike/mediabunny-remux.mjs) passes these
fields through. It derives Opus packet duration from the encoded packet's TOC
rather than a gap between timestamps. A final video packet without a supplied
duration receives the recording's nominal 30 fps duration estimate; this makes
the final frame displayable and avoids treating its PTS as the exclusive end of
the file. Event time, media duration and capture-stop time remain separate.

The patch is specified in
[mediabunny-metadata-patch.mjs](../scripts/local_recording_spike/mediabunny-metadata-patch.mjs).
It changes six published ESM implementation modules and three declaration files.
The [preparation script](../scripts/local_recording_spike/prepare-mediabunny.mjs)
copies those modules into an ignored generated directory, checks the pinned
package version and exact replacement contexts, applies the patch, and bundles
the browser version with the package's normal Node-module exclusion. The npm
installation is untouched. It records original/patched file checksums, bundle
checksum, compiler version, a conventional unified diff, and a copy of the
original license. The runtime manifest identifies
`review-opus-metadata-v1` separately from the upstream package version.

This is a **locally maintained patch**, not a released upstream fix. The proposed
API should eventually be ported upstream or replaced by an upstream equivalent;
upgrading the pinned dependency requires reviewing and rerunning the tests.
On 2026-11-29, the owner accepted this local-patch approach and its maintenance
tradeoff for the recording implementation.
No upstream issue or PR has been submitted. Padded laced blocks are refused
because distributing their group padding correctly across multiple frames needs
separate support and validation. The tested native recordings use unlaced blocks.

## Bookmarks: retain event time and store the seek target separately

The [bookmark policy](../scripts/local_recording_spike/bookmarks.mjs) preserves
the original `recording_ms`, ID and other event fields. It adds a distinct
`seek_ms` and `seek_status`:

| Situation | Stored/rendered behavior |
| --- | --- |
| Event within the retained video | Available seek target, bounded by the playable media |
| Normal completion, event after the final frame | Original event retained; `clamped_to_end`; opens the final available frame |
| Recovery, event beyond the final retained video PTS | Original event retained; `unavailable`; `seek_ms: null`; disabled button and “Recording position unavailable” |

The normal capture-stop time is preserved in `capture_duration_ms`, even when
the encoded media's duration differs. The player never rounds a target beyond
the playable end. Older sidecars also receive bounded targets on open.
Re-export recomputes availability from event time and retained media, so an
earlier target annotation does not replace the original timestamp.

Recovery uses the last retained video PTS as its conservative availability
boundary. A nominal final-frame duration is not proof that later footage reached
durable storage. This handles lost tails; it does not implement internal-gap
detection for browser freezes or OS suspension.

The end-of-recording test deliberately stops requesting canvas frames before
creating two real bookmarks and stopping capture. In Chrome, events at
3,227.5/3,227.6 ms correctly opened the last frame at 3,111 ms. Their original
timestamps remain in both saved sidecars. In a shorter recovered prefix, both
events remain visible with unavailable targets. Firefox passes the same case,
including two events sharing an identical event time and seek target.

An independent decoder extracts the final frame's embedded clock and compares
it with the pixels presented by each browser after clicking the late bookmarks.
This verifies the displayed frame, not just the assigned `currentTime` or a
presentation callback's reported time.

## Validation

| Check | Result |
| --- | --- |
| Preserved native Firefox recording | All packet hashes, PTS/DTS, decoder configuration and packet trimming metadata match; **688,008 decoded samples on both sides**, identical whole-audio PCM hash |
| Preserved 30-minute Chrome recording | Same exact metadata checks; **86,489,280 decoded samples on both sides**, identical PCM hash; full decode clean |
| Preserved headed Chrome recording | Same checks; **19,440,000 decoded samples on both sides**, identical PCM hash; full decode clean |
| Fresh Firefox browser export | Native-journal packet/configuration/trimming comparison passes |
| Generated matrix | **24 variants** pass: VP8/Opus, VP9/Opus, VP9 without audio, and delayed-start Opus, each complete and at five truncated-tail lengths |
| Generated complete Opus audio | Decoded PCM is sample-identical; the earlier 13 ms difference is gone |
| Normal end bookmarks | Chrome and Firefox each retain both late events and display the actual final encoded frame |
| Lost-media bookmarks | Chrome and Firefox retain all three saved test events; both lost targets are unavailable; original timestamps unchanged |
| Long recording reopen | All **36 original bookmarks** pass after remuxing with the patch |
| Automated checks | **15 focused Node tests** and **523 Elixir tests via `mix precommit`** pass |

PCM comparison streams mono 48 kHz float samples through SHA-256 rather than
accumulating the 30-minute decode in JavaScript memory. Encoded packet and decoder
configuration comparisons separately establish that the source channel data was
not re-encoded. The delayed-start Opus case demonstrates why a first-negative-PTS
heuristic cannot replace the original decoder-delay metadata.

Capture/composition code did not change, so this work reprocessed the preserved
30-minute recording rather than repeating another 30-minute capture. Fresh short
Chrome and Firefox captures exercise the changed Stop/export/sidecar/player path.
The prior tab/focus evidence remains the capture evidence; it is not relabeled as
a new long run of the patched exporter.

The lab is a separate loopback process on **127.0.0.1:4496**. No Phoenix router
scope, pipeline or live session was added; normal workspace routes and Hologram
authentication remain in use because this is still an isolated recording spike.
No production recording interface or media upload was introduced.

## Reproduce and review

Use the existing project development environment, FFmpeg/FFprobe and an available
esbuild binary. No additional package was installed for these fixes:

```sh
cd scripts/local_recording_spike
npm ci --ignore-scripts --no-audit --no-fund
npm run prepare:media
```

If esbuild is not on the environment's PATH, set `MEDIABUNNY_ESBUILD` to its
existing executable. The script also recognizes the project's esbuild environment
settings and the existing Slippi build tool. Review
`generated/mediabunny-metadata.patch` and `generated/build.json` after preparation.

Start the lab as in the [original instructions](local-recording-spike.md#reproduce-and-inspect),
with `LOCAL_RECORDING_PORT=4496`, and use dedicated test browser profiles.
Set `LOCAL_RECORDING_APP=http://localhost:4496` and a new absolute
`LOCAL_RECORDING_OUTPUT` with the source fixture. Firefox's native download
directory must be the output directory's `downloads/` subdirectory.

```sh
PERSISTENT_HOST=1 node scripts/local_recording_spike/end-bookmarks.mjs
node scripts/local_recording_spike/validate-end-bookmarks.mjs

node scripts/local_recording_spike/mediabunny-compatibility.mjs
node --test scripts/local_recording_spike/bookmarks.test.mjs \
  scripts/local_recording_spike/mediabunny-remux.test.mjs \
  scripts/local_recording_spike/journal-source.test.mjs \
  scripts/local_recording_spike/remux.test.mjs \
  scripts/local_recording_spike/observer.test.mjs scripts/local_recording_spike/webm.test.mjs
direnv exec . mix precommit
```

`verify-metadata-fix.mjs` requires the preserved native recordings from the prior
spike; its whole-audio comparisons are repeatable on this machine, not standalone
fixtures in a fresh checkout. Full evidence lives under ignored
`tmp/local-recording-spike/metadata-fixes-20261129/`. The compact evidence can be
regenerated with `summarize-metadata-fixes.mjs`.

Earlier failures are retained: the first browser bundle left a Node builtin import
instead of using the package's browser mapping; an initial Chrome test failed
during fixture authentication; the first long reopen supplied a relative sidecar
path, which Chrome rejected with a bad IPC message. The final bundle excludes Node
builtins and the driver normalizes file paths before browser file selection.
These setup/driver failures are not reported as passing. Successful reports are
under `chrome-verified/`, `firefox/`, `native-final/` and `compatibility-final/`.

Edge/Safari, physical devices, representative hardware, MP4 crash repair and
browser/OS suspension remain outside this validation. The local patch and these
coverage limits remain relevant when planning production integration.
