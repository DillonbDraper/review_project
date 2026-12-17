defmodule ReviewProjectWeb.Hologram.VideoPanel do
  @moduledoc "Shared controls and client-side playback policy, independent of the native player."
  use Hologram.Component
  use Hologram.JS

  alias ReviewProject.{ReplayTimeline, VideoSource}
  alias ReviewProject.Rooms.DrawingRules

  alias ReviewProjectWeb.Hologram.{
    DrawingBrowser,
    DrawingPresentation,
    DrawingState,
    PlaybackState,
    FileShareBrowser,
    FileShareState,
    ReplaySelectionState,
    ReplaySelectionBrowser
  }

  prop :room_id, :string, default: ""
  js_import from: "../../../assets/js/playback_native.mjs", as: :Player
  js_import from: "../../../assets/js/room_browser.mjs", as: :Browser
  js_import from: "../../../assets/js/playback_info.js", as: :PlaybackInfo

  @impl Component
  def init(props, component, _server) do
    state = PlaybackState.new(Map.get(props, :room_id, ""))

    put_state(
      component,
      Map.merge(
        Map.merge(
          Map.merge(PlaybackState.view(state), FileShareState.view(FileShareState.new())),
          DrawingState.view(DrawingState.new(), state)
        ),
        %{
          playback: state,
          drawing: DrawingState.new(),
          switch_open: false,
          replay_selection: ReplaySelectionState.new(),
          replay_open: false,
          replay_busy: false,
          replay_message: "",
          sharing: FileShareState.new()
        }
      )
    )
  end

  @impl Component
  def template do
    ~HOLO"""
    <window $resize="position_popovers" $scroll="position_popovers" />
    <section id="video-panel" class="workspace-card" aria-label="Video player" data-connected={@connected} data-controller={@can_control} data-playing={@playing} data-timeline-at={@timeline_at} data-rtt={@rtt}>
      <header class="video-header">
        {%if @video_id}
          <div class="video-source-controls">
            <input id="current-video-source" class="workspace-input" type="text" value={@source_label} readonly aria-label="Current source: YouTube, shared video or Slippi replay" />
            <button id="open-switch-video" type="button" class="secondary-button" $click="open_switch" disabled={!@can_control || @loading? || @busy} aria-haspopup="dialog" aria-controls="switch-video-dialog">Switch video</button>
            <button id="share-video" type="button" class="secondary-button" $click="open_share" disabled={!@solo && (!@can_control || !@connected)} aria-haspopup="dialog" aria-controls="share-video-dialog" aria-describedby="share-availability">Share video</button>
            <button id="upload-replay" type="button" class="secondary-button" $click="open_replay" disabled={!@connected || !@can_control || @busy} aria-haspopup="dialog" aria-controls="replay-dialog" aria-describedby="replay-availability">{%if @solo}Open replay{%else}Upload replay{/if}</button>
          </div>
        {%else}
          <form id="video-source-form" $submit="load_video">
            <label for="video-source" class="sr-only">YouTube link</label>
            <div class="video-source-controls">
              <input id="video-source" name="source" type="text" value={@source} $input="update_source" placeholder="Paste Youtube link here to get started" maxlength="2048" required disabled={!@can_control || @loading? || @busy} aria-describedby="video-error" aria-invalid={if(@playback_error != "", do: "true", else: "false")} class="workspace-input" />
              <button id="share-video" type="button" class="secondary-button" $click="open_share" disabled={!@solo && (!@can_control || !@connected)} aria-haspopup="dialog" aria-controls="share-video-dialog" aria-describedby="share-availability">Share video</button>
              <button id="upload-replay" type="button" class="secondary-button" $click="open_replay" disabled={!@connected || !@can_control || @busy} aria-haspopup="dialog" aria-controls="replay-dialog" aria-describedby="replay-availability">{%if @solo}Open replay{%else}Upload replay{/if}</button>
              <button id="load-video" type="submit" class="primary-button" disabled={!@can_control || @loading? || @busy}>{%if @loading? || @busy}Loading…{%else}Load video{/if}</button>
            </div>
          </form>
        {/if}
        <p id="share-availability" class="field-hint" hidden={@solo || (@connected && @can_control)}>{%if !@connected}Join or reconnect to the room to share a video.{%else}Only the current playback controller can share videos.{/if}</p>
        <p id="replay-availability" class="field-hint" hidden={@solo || (@connected && @can_control)}>{%if !@connected}Rejoin the room to upload a replay.{%else}Only the current playback controller can upload a replay.{/if}</p>
        <p id="share-transfer-status" class="field-hint" role="status">{@share_metrics}</p>
        <p id="video-error" role="status" class="field-error" hidden={@switch_open}>{@playback_error}</p>
      </header>
      <div id="video-stage" class="video-stage">
        <div id="video-player-host" class="video-player-host"></div>
        <div id="drawing-overlay-host" class="drawing-overlay-host"></div>
        {%if !@video_id}
          <div id="video-empty" class="video-empty">
            <span class="video-orbit" aria-hidden="true"><span class="play-shape"></span></span>
            <span class="video-empty-kicker">GOOD IDEAS START WITH A CLOSER LOOK</span>
            <h3>Something worth watching.</h3>
            <p>{%if @can_control}Paste a YouTube link, share a video, or open a Slippi replay.{%else}Join the room and follow the selected video.{/if}</p>
          </div>
        {/if}
      </div>
      <div class="playback-controls" aria-label="Playback controls">
        <div class="playback-toolbar">
          <button id="video-play-pause" type="button" class="primary-button" $click="toggle" disabled={!@can_control || !@video_id || @busy || !@transport_ready || @unsupported}>
            {%if @ended}Replay{%else}{%if @playing}Pause{%else}Play{/if}{/if}
          </button>
          <span id="video-time" class="playback-time" aria-live="off">{@elapsed} <span aria-hidden="true">/</span> {@total}</span>
          <span id="video-authority" class="playback-authority">{%if @can_control}You control playback{%else}Controlled by {@controller_name}{/if}</span>
        </div>
        <label class="sr-only" for="video-seek">Seek video</label>
        <input id="video-seek" class="playback-seek" type="range" min="0" max={@duration} step="0.1" value={@position} $input={:preview_seek, generation: @player_generation} $change.debounce(200)={:seek, generation: @player_generation, authority_revision: @authority_revision, revision: @playback_revision} disabled={!@can_control || !@transport_ready || @duration <= 0 || @busy} aria-valuetext={@elapsed} />
        <div class="playback-local-controls">
          {%if !@replay_source}
          <button id="video-mute" type="button" class="secondary-button" $click="mute" disabled={!@ready} aria-pressed={if(@muted, do: "true", else: "false")}>{%if @muted}Unmute video{%else}Mute video{/if}</button>
          <label for="video-volume">Volume <span class="sr-only">on this device</span></label>
          <input id="video-volume" type="range" min="0" max="100" step="1" value={@volume} $input="volume" disabled={!@ready} aria-label="Video volume on this device" />
          {/if}
          {%if @replay_source}<span class="field-hint">Approximate Slippi replay · No game audio</span>{/if}
          {%if !@replay_source && @video_id && (!@enabled || @blocked)}
            <div class="playback-enable-controls">
              <button id="video-enable" type="button" class="secondary-button" $click="enable" disabled={!@ready || !@connected || @unsupported}>Enable playback on this device</button>
              <button id="video-enable-info" type="button" class="playback-info-button" popovertarget="video-enable-explanation" aria-label="Why enable playback on this device?" $click="playback_info_clicked">
                <span class="hero-information-circle size-5" aria-hidden="true"></span>
              </button>
              <div id="video-enable-explanation" class="playback-info-popover" popover="auto">Some browsers may need explicit approval to allow syncing video playback</div>
            </div>
          {/if}
          {%if @player_error != ""}
            <button id="video-retry" type="button" class="secondary-button" $click="retry" disabled={!@connected}>Retry playback</button>
          {/if}
        </div>
        <p id="video-playback-status" class="field-hint" role="status">{@playback_status}</p>
        <p id="video-player-error" class="field-error" role="status">{@player_error}</p>
      </div>
      <div id="drawing-toolbar" class="drawing-toolbar" aria-label="Drawing controls" data-unavailable={@drawing_youtube}>
        <div class="drawing-tools">
          {%for tool <- DrawingRules.tool_names()}
            <button id="drawing-{tool}" type="button" class="secondary-button drawing-tool drawing-icon-button" title={String.capitalize(tool)} aria-label={String.capitalize(tool)} aria-pressed={if(@drawing_editing && @drawing_tool == tool, do: "true", else: "false")} $click={:drawing_tool, tool: tool} disabled={!@drawing_supported || !@drawing_owner || !@ready || @busy || @drawing_busy || @drawing_error != ""}><ReviewProjectWeb.Hologram.Icon id="drawing-{tool}-icon" name={DrawingPresentation.icon_name(tool)} /></button>
          {/for}
          <button id="drawing-undo" type="button" class="secondary-button drawing-icon-button" title="Undo" aria-label="Undo" $click="drawing_undo" disabled={!@drawing_input}><ReviewProjectWeb.Hologram.Icon id="drawing-undo-icon" name="arrow-counter-clockwise" /></button>
          <span id="drawing-timestamp" class="playback-time">{@drawing_timestamp}</span>
        </div>
        {%if @drawing_supported}
        <div id="drawing-colors" class="drawing-colors">
          <button id="drawing-color-toggle" type="button" popovertarget="drawing-rgb-host" class="drawing-color-toggle" title="Color" aria-label="Drawing color" style="--drawing-color: {@drawing_color}" $click="palette_clicked"><span class="drawing-swatch" aria-hidden="true"></span>Color</button>
          <div id="drawing-rgb-host" class="drawing-rgb-host" popover="auto"></div>
        </div>
        {/if}
        {%if @drawing_youtube}
          <button id="drawing-unavailable-info" type="button" class="playback-info-button drawing-unavailable-info" popovertarget="drawing-unavailable-explanation" title="Why is drawing disabled for YouTube?" aria-label="Why is drawing disabled for YouTube?" $click="drawing_info_clicked"><span class="hero-information-circle size-5" aria-hidden="true"></span></button>
          <div id="drawing-unavailable-explanation" class="playback-info-popover" popover="auto">Youtube forbids drawing over the Youtube iframe.  We apologize for the inconvenience!</div>
        {/if}
        <div id="drawing-actions" class="drawing-actions" role="group" aria-label="Save or discard drawing">
          <button id="drawing-save" type="button" class="primary-button drawing-icon-button" title="Save" aria-label="Save" $click="drawing_save" disabled={!@drawing_owner || !@drawing_editing || @drawing_busy || @drawing_error != ""}><ReviewProjectWeb.Hologram.Icon id="drawing-save-icon" name="floppy-disk" /></button>
          <button id="drawing-discard" type="button" class="secondary-button drawing-icon-button" title="Discard" aria-label="Discard" $click="drawing_discard" disabled={!@drawing_owner || !@drawing_active || @drawing_busy}><ReviewProjectWeb.Hologram.Icon id="drawing-discard-icon" name="trash" /></button>
        </div>
        <p id="drawing-status" class="field-hint" role="status">{@drawing_status}</p>
        {%if @drawing_error != ""}
          <p id="drawing-error" class="field-error" role="alert">{@drawing_error}</p>
          <button id="drawing-retry" type="button" class="secondary-button" title="Retry" $click="drawing_retry">Retry</button>
        {/if}
      </div>
      <ReviewProjectWeb.Hologram.ShareDialog id="share-dialog" solo={@solo} can_control={@can_control} share_message={@share_message} />
      <dialog id="replay-dialog" class="room-dialog" aria-labelledby="replay-heading" $key_down.escape.prevent_default="close_replay">
        <div class="room-dialog-heading"><span class="eyebrow">SLIPPI REPLAY</span><button id="close-replay" type="button" class="dialog-close" $click="close_replay">Close</button></div>
        <h2 id="replay-heading">Review a Melee replay</h2>
        <p class="room-dialog-description">{%if @solo}Open a .slp file locally, without uploading or signing in. Sharing later requires choosing the file again in a room.{%else}Upload one .slp file for everyone in this room. Participants follow automatically once ready.{/if} The approximate visualization has no game audio. Use play, pause and seek below.</p>
        <p class="field-hint">Complete games on the six competitive stages are supported. Your current source stays until the replay is accepted. Room replays are temporary: removed on replacement, room closure, five minutes empty, or an hour without playback or deliberate interaction.</p>
        <p id="replay-status" class="field-hint" role="status">{@replay_message}</p>
        <button id="choose-replay" type="button" class="primary-button room-submit" $click="choose_replay" disabled={@replay_busy || !@connected || !@can_control}>{%if @replay_busy}Preparing replay…{%else}Choose .slp file{/if}</button>
        {%if @replay_busy}<button id="cancel-replay" type="button" class="secondary-button" $click="close_replay">Cancel preparation</button>{/if}
      </dialog>
      <dialog id="switch-video-dialog" class="room-dialog" aria-labelledby="switch-video-heading" $key_down.escape.prevent_default="close_switch">
        <div class="room-dialog-heading">
          <span class="eyebrow">UP NEXT</span>
          <button id="close-switch-video" type="button" class="dialog-close" $click="close_switch" aria-label="Close switch video">Close</button>
        </div>
        <h2 id="switch-video-heading">Switch video</h2>
        <p class="room-dialog-description">Choose what to watch next. Your current video stays until the new link is accepted.</p>
        <form id="switch-video-form" $submit="load_video">
          <label for="switch-video-source" class="field-label">YouTube link</label>
          <input id="switch-video-source" name="source" type="text" value={@source} $input="update_source" placeholder="Paste a YouTube link" maxlength="2048" required autofocus disabled={!@can_control || @loading? || @busy} aria-describedby="switch-video-error" aria-invalid={if(@playback_error != "", do: "true", else: "false")} class="workspace-input" />
          <p id="switch-video-error" role="status" class="field-error">{@playback_error}</p>
          <button id="switch-video-submit" type="submit" class="primary-button room-submit" disabled={!@can_control || @loading? || @busy}>{%if @loading? || @busy}Loading…{%else}Load video{/if}</button>
        </form>
      </dialog>
    </section>
    """
  end

  @impl Component
  def action(:player_mounted, _params, component) do
    state = component.state.playback

    generation =
      JS.call(:Player, :start, [state.connected, state.sample.volume, state.sample.muted]) ||
        state.generation + 1

    transition(component, :mounted, %{generation: generation})
  end

  def action(:room_event, params, component) do
    state = component.state.playback

    if params.room_generation >= state.room_generation do
      component =
        if params.kind == :stopped, do: action(:close_replay, %{}, component), else: component

      component = share_room_event(component, params)

      {event, data} =
        case params.kind do
          :joined ->
            generation =
              JS.call(:Player, :start, [true, state.sample.volume, state.sample.muted]) ||
                state.generation + 1

            {:joined, Map.put(params, :generation, generation)}

          :roster ->
            {:room_snapshot, Map.put(params, :generation, state.generation)}

          :stopped ->
            generation =
              JS.call(:Player, :start, [false, state.sample.volume, state.sample.muted]) ||
                state.generation + 1

            {:stopped, Map.put(params, :generation, generation)}
        end

      drawing =
        if params.kind == :joined,
          do: %{DrawingState.new() | connection_generation: params.connection_generation},
          else: if(params.kind == :stopped, do: DrawingState.new(), else: component.state.drawing)

      component = put_state(component, :drawing, drawing)
      component = transition(component, event, data)

      if params.kind == :joined do
        JS.call(:Browser, :push, [
          "drawing",
          %{op: "sync"},
          "video-panel",
          "drawing_synced",
          %{room_generation: params.room_generation}
        ])
      end

      drawing = component.state.drawing

      put_action(component,
        name: :drawing_context,
        target: "chat-panel",
        params: %{
          owner: drawing.owner,
          epoch: drawing.epoch,
          source_id: drawing.source_id,
          next_action: Map.get(params, :next_action)
        }
      )
    else
      %{component | next_action: Map.get(params, :next_action)}
    end
  end

  def action(:open_replay, _, component) do
    activity(component)
    replay_transition(component, :open, %{})
  end

  def action(:close_replay, _, component), do: replay_transition(component, :close, %{})

  def action(:choose_replay, _, component) do
    drawing_barrier(component, :choose_replay, %{})
  end

  def action(:replay_result, params, component),
    do: replay_transition(component, :result, %{result: params})

  def action(:open_share, _, component),
    do: share_transition(component, :open, %{solo: PlaybackState.solo?(component.state.playback)})

  def action(:create_share_room, _, component) do
    if PlaybackState.solo?(component.state.playback) do
      component
      |> then(&action(:close_share, %{}, &1))
      |> put_action(name: :open_create, target: "room-controls")
    else
      component
    end
  end

  def action(:share_native, params, component) do
    event =
      case params.event do
        "chosen" -> :chosen
        "inspected" -> :inspected
        _ -> :native
      end

    share_transition(component, event, params)
  end

  def action(:share_room_signal, params, component),
    do: share_transition(component, :room_signal, params)

  def action(:share_channel_result, params, component) do
    sharing = component.state.sharing

    if sharing.connected and params.generation == sharing.generation do
      case params.kind do
        "ice" ->
          if params.request == sharing.ice_request do
            {event, data} = FileShareBrowser.retain_ice(sharing, params)
            share_transition(component, event, data)
          else
            component
          end

        kind ->
          event =
            case kind do
              "offered" -> :offered
              "restored" -> :restored
              "reset_result" -> :reset_result
              "signaled" -> :signaled
            end

          share_transition(component, event, params)
      end
    else
      component
    end
  end

  def action(:file_connection_ready, %{source_id: id}, component) do
    if get_in(component.state.playback.desired, [:video_source, :id]) == id and
         component.state.playback.sample.error != "" do
      action(:retry, %{}, component)
    else
      component
    end
  end

  def action(:choose_share, _, component) do
    drawing_barrier(component, :choose_share, %{})
  end

  def action(:cancel_share, _, component), do: share_transition(component, :cancel, %{})
  def action(:close_share, _, component), do: share_transition(component, :close, %{})

  def action(:drawing_tool, %{tool: tool}, component) do
    if component.state.drawing_owner and component.state.drawing_supported and
         tool in DrawingRules.tool_names() do
      if component.state.drawing_editing do
        drawing_render(put_state(component, :drawing, %{component.state.drawing | tool: tool}))
      else
        DrawingBrowser.prepare(tool)
        component
      end
    else
      component
    end
  end

  def action(:drawing_prepared, params, component) do
    params =
      Map.put(params, :position, DrawingState.begin_position(params.position, params.frame_index))

    params =
      if component.state.drawing.active,
        do: Map.put(params, :id, component.state.drawing.active.id),
        else: params

    component = put_state(component, :drawing, %{component.state.drawing | tool: params.tool})

    drawing_enqueue(
      component,
      Map.merge(Map.take(params, [:id, :position, :frame_index, :geometry]), %{op: "begin"})
    )
  end

  def action(:drawing_prepare_failed, _, component),
    do:
      drawing_render(
        put_state(component, :drawing, %{
          component.state.drawing
          | error: "Exit fullscreen and retry drawing."
        })
      )

  def action(:drawing_color, %{rgb: rgb}, component),
    do: action(:drawing_color, %{color: DrawingPresentation.rgb_to_hex(rgb)}, component)

  def action(:drawing_color, %{color: color}, component) do
    if is_binary(color) and String.length(color) == 7,
      do:
        drawing_render(put_state(component, :drawing, %{component.state.drawing | color: color})),
      else: component
  end

  def action(:drawing_mutation, %{mutation: mutation}, component),
    do: drawing_enqueue(component, %{op: "update", mutation: mutation})

  def action(:drawing_undo, _, component),
    do: drawing_enqueue(component, %{op: "update", mutation: %{op: "undo"}})

  def action(:drawing_save, _, component),
    do:
      drawing_enqueue(drawing_flush(component), %{
        op: "commit",
        commit_id: DrawingBrowser.uuid()
      })

  def action(:drawing_discard, _, component) do
    leaving =
      component.state.drawing.continuation != nil and
        component.state.drawing.continuation.event == :leave

    DrawingBrowser.suspend()
    {state, effects} = DrawingState.discard(component.state.drawing, component.state.playback)
    component = drawing_apply(component, state, effects)

    if leaving,
      do: put_action(component, name: :drawing_leave_cancelled, target: "room-controls"),
      else: component
  end

  def action(:drawing_retry, _, component) do
    {state, effects} = DrawingState.retry(component.state.drawing, component.state.playback)
    drawing_apply(component, state, effects)
  end

  def action(:drawing_result, params, component) do
    if params.generation == component.state.playback.generation do
      component =
        if params.status == "ok" and Map.has_key?(params.result, :snapshot),
          do:
            transition_now(component, :room_snapshot, %{
              snapshot: params.result.snapshot,
              room_generation: component.state.playback.room_generation
            }),
          else: component

      {state, effects} =
        DrawingState.result(component.state.drawing, params, component.state.playback)

      drawing_apply(component, state, effects)
    else
      component
    end
  end

  def action(:drawing_synced, params, component) do
    if params.room_generation == component.state.playback.room_generation and
         params.status == "ok",
       do: action(:drawing_received, params.result, component),
       else: component
  end

  def action(:drawing_received, payload, component) do
    drawing_render(
      put_state(component, :drawing, DrawingState.receive_sync(component.state.drawing, payload))
    )
  end

  def action(:drawing_reopen, %{id: id}, component),
    do: drawing_enqueue(drawing_flush(component), %{op: "reopen", id: id})

  def action(:drawing_native_move, params, component) do
    JS.call(:Player, :command, [component.state.playback.generation, "pause", nil])
    draft = component.state.drawing.active

    if draft,
      do:
        JS.call(:Player, :command, [component.state.playback.generation, "seek", draft.position])

    drawing_barrier(component, :native_move, params)
  end

  def action(:drawing_leave, _, component), do: drawing_barrier(component, :leave, %{})

  def action(:player_activity, params, component) do
    if Map.get(params, :generation) == component.state.playback.generation,
      do: activity(component)

    component
  end

  def action(:activity_result, _, component), do: component

  def action(:player_sample, params, component) do
    now = JS.call(:Player, :now, []) || params.now

    if params.generation == component.state.playback.generation and now - params.now <= 500 do
      drawing = component.state.drawing

      if DrawingState.moving?(drawing, component.state.playback, params) and drawing.owner do
        action(
          :drawing_native_move,
          %{position: params.position, playing: params.state == 1},
          component
        )
      else
        transition(component, :sample, params)
      end
    else
      component
    end
  end

  def action(:player_visible, params, component), do: transition(component, :visible, params)

  def action(:position_popovers, _, component) do
    JS.call(:PlaybackInfo, :position, [])

    JS.call(:PlaybackInfo, :position, [
      "drawing-unavailable-explanation",
      "drawing-unavailable-info"
    ])

    JS.call(:PlaybackInfo, :position, ["drawing-rgb-host", "drawing-color-toggle"])
    component
  end

  def action(:playback_info_clicked, _params, component) do
    # The native click default opens/closes the popover after this action returns.
    put_action(component, name: :position_playback_info, delay: 1)
  end

  def action(:palette_clicked, _, component),
    do: put_action(component, name: :position_palette, delay: 1)

  def action(:position_palette, _, component) do
    JS.call(:PlaybackInfo, :position, ["drawing-rgb-host", "drawing-color-toggle"])
    component
  end

  def action(:drawing_info_clicked, _, component),
    do: put_action(component, name: :position_drawing_info, delay: 1)

  def action(:position_drawing_info, _, component) do
    JS.call(:PlaybackInfo, :position, [
      "drawing-unavailable-explanation",
      "drawing-unavailable-info"
    ])

    component
  end

  def action(:position_playback_info, _params, component) do
    JS.call(:PlaybackInfo, :position, [])
    component
  end

  def action(:update_source, %{event: %{value: value}}, component),
    do: transition(component, :source, %{value: value})

  def action(:load_video, %{event: %{"source" => source}}, component),
    do: transition(component, :select, %{source: source})

  def action(:open_switch, _params, component) do
    if component.state.can_control and component.state.video_id != nil and
         not component.state.loading? and not component.state.busy do
      JS.call(:Browser, :dialog, ["switch-video-dialog", true])

      component
      |> transition(:source, %{value: ""})
      |> put_state(:switch_open, true)
    else
      component
    end
  end

  def action(:close_switch, _params, component) do
    JS.call(:Browser, :dialog, ["switch-video-dialog", false])
    put_state(component, :switch_open, false)
  end

  def action(:source_resolved, params, component), do: transition(component, :resolved, params)
  def action(:source_invalid, params, component), do: transition(component, :invalid, params)

  def action(:snapshot_result, params, component),
    do: transition(component, :snapshot_result, params)

  def action(:control_result, params, component),
    do: transition(component, :control_result, params)

  def action(:toggle, _, component), do: transition(component, :toggle, %{})
  def action(:enable, _, component), do: transition(component, :enable, %{})
  def action(:mute, _, component), do: transition(component, :mute, %{})

  def action(:preview_seek, %{event: %{value: raw}} = params, component),
    do: numeric(component, :preview_seek, :position, raw, params)

  def action(:seek, %{event: %{value: raw}} = params, component),
    do: numeric(component, :seek, :position, raw, params)

  def action(:volume, %{event: %{value: raw}}, component),
    do: numeric(component, :volume, :volume, raw)

  def action(:retry, _, component) do
    state = component.state.playback

    generation =
      JS.call(:Player, :start, [true, state.sample.volume, state.sample.muted]) ||
        state.generation + 1

    transition(component, :mounted, %{generation: generation})
  end

  defp numeric(component, event, key, raw, params \\ %{}) do
    case Float.parse(raw) do
      {number, ""} ->
        transition(
          component,
          event,
          Map.merge(Map.take(params, [:generation, :authority_revision, :revision]), %{
            key => number
          })
        )

      _ ->
        component
    end
  end

  @impl Component
  def command(:resolve_video, params, server) do
    result = VideoSource.youtube_id(params.source)
    live_path = is_binary(params.source) and String.contains?(params.source, "/live/")
    metadata = Map.take(params, [:generation, :request])

    case result do
      {:ok, id} when not live_path ->
        put_action(server, :source_resolved, Map.put(metadata, :video_id, id))

      _ ->
        put_action(server, :source_invalid, metadata)
    end
  end

  defp share_room_event(component, params) do
    sharing = component.state.sharing

    case params.kind do
      :joined ->
        native = FileShareBrowser.start(sharing, params)
        share_transition(component, :joined, Map.merge(params, native))

      :roster ->
        share_transition(component, :snapshot, %{snapshot: params.snapshot})

      :stopped ->
        generation = FileShareBrowser.stop(sharing, Map.get(params, :mode, "stop"))

        share_transition(component, :stopped, %{
          generation: generation,
          room_generation: params.room_generation
        })
    end
  end

  defp share_transition(component, event, params) do
    previous = component.state.sharing
    {state, effects} = FileShareState.event(previous, event, params)
    component = put_state(component, Map.put(FileShareState.view(state), :sharing, state))

    if previous.open != state.open,
      do: JS.call(:Browser, :dialog, ["share-video-dialog", state.open])

    Enum.reduce(effects, component, fn effect, component ->
      Enum.reduce(FileShareBrowser.perform(component.state.sharing, effect), component, fn
        {:player_ready, data}, component -> action(:file_connection_ready, data, component)
        {event, data}, component -> share_transition(component, event, data)
      end)
    end)
  end

  defp replay_transition(component, event, params) do
    previous = component.state.replay_selection

    params = Map.put(params, :playback, component.state.playback)

    {state, effects} = ReplaySelectionState.event(previous, event, params)

    component =
      put_state(component, Map.put(ReplaySelectionState.view(state), :replay_selection, state))

    if previous.open != state.open, do: JS.call(:Browser, :dialog, ["replay-dialog", state.open])

    Enum.reduce(effects, component, fn effect, component ->
      Enum.reduce(ReplaySelectionBrowser.perform(effect), component, fn {event, params},
                                                                        component ->
        transition(
          component,
          event,
          Map.put(params, :room_generation, component.state.playback.room_generation)
        )
      end)
    end)
  end

  defp activity(component) do
    state = component.state.playback

    if state.connected and not PlaybackState.solo?(state) do
      JS.call(:Browser, :push, ["activity", %{}, "video-panel", "activity_result", %{}])
    end
  end

  defp transition(component, event, params) do
    if event in [:toggle, :seek, :select, :local_replay] and component.state.drawing.active != nil do
      drawing_barrier(component, event, params)
    else
      transition_now(component, event, params)
    end
  end

  defp transition_now(component, event, params) do
    previous = component.state.playback

    if event in [
         :source,
         :select,
         :toggle,
         :seek,
         :volume,
         :mute,
         :enable
       ] and previous.connected and not PlaybackState.solo?(previous) do
      JS.call(:Browser, :push, ["activity", %{}, "video-panel", "activity_result", %{}])
    end

    {state, effects} = PlaybackState.event(previous, event, params)

    selection_pending? =
      previous.loading or (previous.pending != nil and previous.pending.command.op == "video")

    selection_finished? =
      selection_pending? and not state.loading and state.pending == nil and state.error == ""

    video_changed? =
      state.desired != nil and state.desired.video_id != component.state.video_id

    component = put_state(component, Map.put(PlaybackState.view(state), :playback, state))

    component =
      if component.state.switch_open and
           (selection_finished? or video_changed? or not component.state.can_control) do
        action(:close_switch, %{}, component)
      else
        component
      end

    component =
      Enum.reduce(effects, component, fn effect, component ->
        perform(component, state, effect)
      end)

    drawing_render(component)
  end

  defp drawing_flush(component) do
    case DrawingBrowser.flush() do
      mutations when is_list(mutations) ->
        Enum.reduce(mutations, component, fn mutation, c ->
          drawing_enqueue(c, %{op: "update", mutation: mutation})
        end)

      _ ->
        component
    end
  end

  defp drawing_enqueue(component, operation) do
    operation =
      if operation.op == "commit" and operation.commit_id == nil,
        do: %{operation | commit_id: DrawingBrowser.uuid()},
        else: operation

    {state, effects} =
      DrawingState.enqueue(component.state.drawing, operation, component.state.playback)

    drawing_apply(component, state, effects)
  end

  defp drawing_barrier(component, event, params) do
    component = drawing_flush(component)
    DrawingBrowser.suspend()

    {state, effects} =
      DrawingState.barrier(
        component.state.drawing,
        %{event: event, params: params},
        component.state.playback
      )

    # Each commit keeps its UUID across a timeout and Retry.
    drawing_apply(component, state, effects)
  end

  defp drawing_apply(component, state, effects) do
    component = drawing_render(put_state(component, :drawing, state))

    Enum.reduce(effects, component, fn
      {:settle_preview, id}, c ->
        DrawingBrowser.settle(id)
        c

      {:request, payload, request}, c ->
        payload =
          if payload.op == "commit" and payload.commit_id == nil,
            do: %{payload | commit_id: DrawingBrowser.uuid()},
            else: payload

        mutation_id = Map.get(payload, :mutation_id) || DrawingBrowser.uuid()
        payload = Map.put(payload, :mutation_id, mutation_id)
        drawing = c.state.drawing

        drawing =
          put_in(
            drawing.pending.operation,
            Map.put(drawing.pending.operation, :mutation_id, mutation_id)
          )

        drawing =
          if payload.op == "commit",
            do: put_in(drawing.pending.operation.commit_id, payload.commit_id),
            else: drawing

        JS.call(:Browser, :push, [
          "drawing",
          payload,
          "video-panel",
          "drawing_result",
          %{generation: c.state.playback.generation, request: request}
        ])

        put_state(c, :drawing, drawing)

      {:pause}, c ->
        JS.call(:Player, :command, [c.state.playback.generation, "pause", nil])
        c

      {:local_pause, position}, c ->
        transition_now(c, :drawing_pause, %{position: position})

      {:continue, %{event: :leave}}, c ->
        put_action(c, name: :leave_saved, target: "room-controls")

      {:continue, %{event: :choose_replay}}, c ->
        replay_transition(c, :choose, %{})

      {:continue, %{event: :choose_share}}, c ->
        share_transition(c, :choose, %{})

      {:continue, %{event: :native_move, params: params}}, c ->
        transition_now(c, :drawing_move, params)

      {:continue, %{event: event, params: params}}, c ->
        transition_now(c, event, params)
    end)
  end

  defp drawing_render(component) do
    state = DrawingState.context(component.state.drawing, component.state.playback)
    view = DrawingState.view(state, component.state.playback)

    component =
      if state.active != nil and not view.drawing_visible and
           component.state.playback.sample.ready and
           component.state.playback.desired != nil and
           not component.state.playback.desired.playing and
           state.error == "" do
        {playback, effects} =
          PlaybackState.event(component.state.playback, :drawing_align, %{
            position: state.active.position
          })

        component =
          put_state(component, Map.put(PlaybackState.view(playback), :playback, playback))

        Enum.reduce(effects, component, fn effect, c -> perform(c, playback, effect) end)
      else
        component
      end

    DrawingBrowser.configure(state, component.state.playback, view)

    put_state(component, Map.put(view, :drawing, state))
  end

  defp perform(component, state, {:resolve, source, request}),
    do:
      put_command(component, :resolve_video, %{
        source: source,
        request: request,
        generation: state.generation
      })

  defp perform(component, _state, {:clear_player}) do
    DrawingBrowser.reset()
    JS.call(:Player, :clear, [])
    component
  end

  defp perform(component, state, {:load, id}) do
    DrawingBrowser.reset()

    JS.call(:Player, :load, [
      state.generation,
      id,
      state.desired && Map.get(state.desired, :video_source),
      &ReplayTimeline.frame_at/2
    ])

    component
  end

  defp perform(component, state, {:native, operation, value}) do
    JS.call(:Player, :command, [state.generation, operation, value])
    component
  end

  defp perform(component, state, {:recover_youtube, id, resume}) do
    JS.call(:Player, :load, [state.generation, id, nil, nil, resume])
    component
  end

  defp perform(component, state, {:snapshot, request}) do
    JS.call(:Browser, :push, [
      "snapshot",
      %{},
      "video-panel",
      "snapshot_result",
      %{generation: state.generation, request: request}
    ])

    component
  end

  defp perform(component, state, {:control, payload, request}) do
    JS.call(:Browser, :push, [
      "control",
      payload,
      "video-panel",
      "control_result",
      %{generation: state.generation, request: request}
    ])

    component
  end
end
