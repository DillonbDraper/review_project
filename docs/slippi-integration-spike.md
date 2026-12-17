# Slippi replay integration spike

Status: local integration spike, requested 2026-11-27. Enabled in development and
test via `config :review_project, :slippi_spike, true`; disabled in production by
default. No deployment is included.

## Accepted direction

The owner approved temporary server uploads specifically for `.slp` files, with
no inherited 1 GiB video limit, and a separate **Upload replay** button and file
chooser. MP4/WebM continue to use direct browser sharing. The release contract
records these choices; this spike does not establish production acceptance.

## Implementation

The existing room page has three independent source paths. The replay dialog
explains approximate rendering, silent playback, supported stages and temporary
storage. Client preparation runs in a terminable worker, then sends the original
file as a raw body. The selected source remains until the upload is accepted.
Cancellation, transport loss and stale callbacks cannot restore an old selection.

`POST /rooms/:room_id/replay` and `GET /rooms/:room_id/replay/:id` are controller
routes in the `:browser` pipeline, with signed sessions and CSRF protection. They
have no LiveView `live_session`. Guests do not need accounts: the coordinator
checks connected membership against the session browser identity; an owner also
needs a valid authenticated scope. Uploads additionally require current controller,
epoch, connection generation, authority revision and playback revision. Checks
repeat during receipt and at commit. URLs alone confer no access.

The server streams to a private UUID-named temporary file, validates raw event
framing, duration and a complete game on a supported stage, then publishes paused
at zero. No application byte quota is inherited from video; advertised size must
be a positive exactly representable browser File size and match actual receipt.
Disk/proxy limits still exist. Replay bytes never enter room snapshots. Replaced,
idle (one hour), empty (five minutes), closed and normally stopped room coordinators
remove accepted files. Failed uploads remove their temporary file. Process/host
crashes can leave files under the OS temporary directory; startup orphan sweeping
and hosted disk/concurrency policy remain follow-up work. Storage is ephemeral,
single-node and does not survive coordinator restarts as a selected source.

Unlike browser video sharing, an accepted replay remains available when its
uploader leaves. Controller handoff is unchanged. Local preparation failure does
not pause other participants. A participant receives/parses the replay in full
before becoming ready. The player uses elapsed monotonic time and the existing
room reconciliation policy, stops at the end, and seeks by frame at 60 frames/s.
The timeline includes Slippi's 123 pre-game frames, matching the renderer's HUD.
Frame stepping, shared speed controls, highlights and game audio are not included.

The browser adapter owns File/worker/fetch/SVG resources; orchestration and authority
remain in Elixir. Volume controls are hidden for the silent replay. The SVG uses
a camera derived from the current frame so seeking does not depend on prior
camera history. `.slp` parsing and renderer compatibility remain distinct from
structural validation on the server.

## Upstream and reproducible assets

`assets/vendor/slippi-player` derives from frankborden/slippilab commit
`ba4e09172344d1e7957de2d8a6eebab31632d92f` (MIT). Only parser, viewer and character
mappings/assets are retained. The global replay browser, upload service, autonomous
RAF playback, shortcuts, analytics and savestate-export dependencies are excluded.
Changes include a room-controlled store, deterministic camera, bounded raw-data
views, validation of event sizes/frame indices, and correcting Fountain platform
reads/rendering from format 3.18 to 3.17, as exercised by Project Slippi's fixture.

Run `npm ci --ignore-scripts --cache /tmp/slippi-npm-cache && npm run build` in
`assets/vendor/slippi-player` to regenerate committed `runtime.mjs` and `worker.mjs`.
The lockfile pins dependencies; runtime dependency notices are in `licenses/`.
Normal Phoenix builds need no additional npm install. `mix assets.build` copies
the worker and character archives into same-origin static assets; app/Hologram
bundles import the committed runtime. The 26 archives total approximately 88 MiB,
loaded only for characters encountered in the replay. Asset provenance still needs
production review; the upstream license alone does not independently establish
rights to every game-derived asset.

The renderer remains approximate: competitive-stage subset, incomplete effects,
throws/projectiles and stage transformations, no original models or game sound.
Malformed/unsupported files report a local error. This is not a Melee emulator.

## Verification

Run `node --test test/js/slippi_parser_test.mjs`, the replay controller tests, and
`mix precommit`. Compressed public fixtures in `test/fixtures/slippi` cover singles,
doubles, Fountain platforms and incomplete files. Browser evidence is recorded
below after execution; parser tests alone do not establish browser rendering/sync.

### Local results, 2026-11-27 (America/Chicago)

- `mix precommit`: **455 passed**, including five replay upload/authorization/
  lifecycle tests. Tests cover guest reads, nonmember rejection, stale connection
  and authority, invalid uploads preserving selection, host departure, guest upload
  after handoff, replacement and coordinator cleanup.
- Native JavaScript suite: **35 passed**, including four replay-worker cases.
  Existing local-video and YouTube adapter regressions also pass.
- `mix assets.build` passed. Dependency installation/audit reports zero known
  vulnerabilities for the pinned player dependency graph at this time.
- Chrome **158.0.8127.36**, two isolated browser contexts on one Linux machine:
  the actual room UI uploaded and rendered doubles and Fountain of Dreams replays
  on both participants. Shared play/pause, paused frame-aligned seeks, guest reload
  and paused-position recovery, invalid selection preserving the old replay,
  replacement, uploader departure with guest control handoff, end stopping and
  replay-from-zero all passed. Game rendering is SVG, not captured video.
- **p95 participant reported-position spread: 0.02145 seconds**, from 20 settled
  samples at roughly 250 ms intervals. This measures reported positions sampled
  sequentially, not simultaneous presented-frame timing, absolute server-timeline
  drift, or a long-duration guarantee. Both players produced character SVG paths.
- No uncaught application/browser errors were recorded in the successful run.
  Camera and microphone stayed off; active conferencing contention, five devices,
  cross-browser behavior, WAN delivery and long background playback were not tested.

The reproducible browser scenario is `scripts/slippi_browser_test.mjs`, using the
existing `scripts/lib/spike_browser.mjs` harness. In a dedicated local database:

```sh
PGDATABASE=review_slippi_spike mix ecto.create
PGDATABASE=review_slippi_spike mix ecto.migrate
HOLOGRAM_START=1 PGDATABASE=review_slippi_spike mix assets.build
HOLOGRAM_START=1 PGDATABASE=review_slippi_spike PORT=4123 mix phx.server
# Separate terminal; creates only a synthetic login fixture and sends no email:
PGDATABASE=review_slippi_spike PLAYBACK_FIXTURE=/tmp/review-slippi-fixture.json \
  mix run --no-compile --no-start scripts/playback_fixture.exs
# With isolated Chrome remote debugging listening on 9444:
CHROME_DEBUG_URL=http://127.0.0.1:9444 APP_URL=http://localhost:4123 \
  node scripts/slippi_browser_test.mjs
```

Use the same PGDATABASE for server and fixture; never start a second application
coordinator against the running server's database. Regenerate the one-use login
fixture for another run. The harness injects public fixture files through Chrome's
file-input automation, uses real pointer clicks for room/player controls, and
keeps device capture off. Temporary outputs are `/tmp/slippi-browser-report.json`
and `/tmp/slippi-spike.png`. Run after builds settle: development live reload can
invalidate a test page. Seek checks wait for the enabled control and send both
input and change events; Hologram represents false boolean data attributes by
removing them. Earlier harness runs exposed these timing/attribute assumptions;
only the final successful run supplies the metrics above.

Production follow-ups: Safari/Firefox/Edge and five-person testing, absolute
server-timeline drift and ready-player recovery measurements, active conferencing,
large/long replay memory and parsing performance, compatibility beyond these
fixtures, hosted disk/concurrency and crash-orphan cleanup, rate limiting, asset
provenance, and packaging/deployment validation. No production rollout was performed.
