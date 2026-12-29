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
    RoomUI,
    FileShareBrowser,
    FileShareState,
    ReplaySelectionState,
    ReplaySelectionBrowser
  }

  prop :room_id, :string, default: ""

  state :playback, :map
  state :source, :string
  state :file_source, :boolean
  state :replay_source, :boolean
  state :show_enable, :boolean
  state :source_label, :string
  state :video_id, :string
  state :loading?, :boolean
  state :playback_error, :string
  state :player_error, :string
  state :ready, :boolean
  state :transport_ready, :boolean
  state :unsupported, :boolean
  state :can_control, :boolean
  state :can_play, :boolean
  state :host_controls, :boolean
  state :connected, :boolean
  state :solo, :boolean
  state :playing, :boolean
  state :ended, :boolean
  state :position, :float
  state :duration, :float
  state :elapsed, :string
  state :total, :string
  state :volume, :integer
  state :muted, :boolean
  state :busy, :boolean
  state :enabled, :boolean
  state :blocked, :boolean
  state :controller_name, :string
  state :playback_status, :string
  state :show_buffering, :boolean
  state :timeline_at, :float
  state :rtt, :float
  state :player_generation, :integer
  state :playback_revision, :integer
  state :authority_revision, :integer

  state :switch_open, :boolean
  state :picked_file, :string
  state :picked_handle, :string
  state :replay_file, :boolean
  state :replay_selection, :map
  state :replay_open, :boolean
  state :replay_busy, :boolean
  state :replay_message, :string

  state :sharing, :map
  state :share_open, :boolean
  state :share_message, :string
  state :share_generation, :integer
  state :share_metrics, :string

  state :drawing, :map
  state :drawing_supported, :boolean
  state :drawing_youtube, :boolean
  state :drawing_owner, :boolean
  state :drawing_active, :boolean
  state :drawing_editing, :boolean
  state :drawing_input, :boolean
  state :drawing_visible, :boolean
  state :drawing_tool, :string
  state :drawing_color, :string
  state :drawing_busy, :boolean
  state :drawing_leave_prompt, :boolean
  state :drawing_error, :string
  state :drawing_timestamp, :string
  state :drawing_status, :string

  js_import from: "../../../assets/js/source_picker.mjs", as: :Picker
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
          picked_file: "",
          picked_handle: nil,
          replay_file: false,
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
    <section id="video-panel" class="workspace-card" aria-label="Video player" data-connected={@connected} data-controller={@can_control} data-playing={@playing} data-position={@position} data-timeline-at={@timeline_at} data-rtt={@rtt}>
      <header class="video-header">
        <div class="video-source-controls">
          <ReviewProjectWeb.Hologram.MicrophoneControl cid="microphone-control" />
          {%if @can_control}<button id="select-source" type="button" class="secondary-button" $click="open_switch" disabled={@loading? || @busy} aria-label="Select a video source" title="Select a video source" aria-haspopup="dialog" aria-controls="switch-video-dialog"><span class="phosphor-icon phosphor-video" aria-hidden="true"></span></button>{/if}
          {%if @video_id}
            <div id="current-video-source">
              <span class="source-badge">{%if @replay_source}Slippi{%else}{%if @file_source}Shared video{%else}YouTube{/if}{/if}</span>
              <span class="source-name" title={@source_label}>{@source_label}</span>
              <span class="size-3.5 shrink-0" aria-hidden="true">
                {%if @show_buffering}
                  <span id="video-buffering" class="block size-full rounded-full border-2 border-[#dce7df] border-t-[#315d43] motion-safe:animate-spin"></span>
                {/if}
              </span>
              {%if !@solo}
                <span id="video-authority" class="playback-authority">{%if @can_play}You control playback{%else}Controlled by {@controller_name}{/if}</span>
              {/if}
            </div>
          {/if}
          <ReviewProjectWeb.Hologram.RecordingPanel cid="recording-panel" />
          {%if @host_controls}
            <button type="button" id="toggle-host-controls" aria-controls="host-controls" aria-label="Host Controls" title="Host Controls" class="secondary-button" $click="toggle_host_controls"><ReviewProjectWeb.Hologram.Icon id="host-lock-icon" name="lock-key" /></button>
          {/if}
        </div>
        <p hidden={@share_metrics == ""} id="share-transfer-status" class="field-hint" role="status">{@share_metrics}</p>
        <p id="video-error" role="status" class="field-error" hidden={@switch_open}>{@playback_error}</p>
      </header>
      <div id="video-stage" class="video-stage">
        <div id="video-player-host" class="video-player-host"></div>
        <div id="drawing-overlay-host" class="drawing-overlay-host"></div>
        {%if !@video_id}
          <div id="video-empty" class="video-empty">
            <span class="video-orbit" aria-hidden="true"><span class="play-shape"></span></span>
            <span class="video-empty-kicker">GOOD IDEAS START WITH A CLOSER LOOK</span>
            {%if @connected}
              <p>{%if @can_control}Paste a YouTube link or share a video to get started.{%else}Join the room and follow the selected video.{/if}</p>
            {/if}
          </div>
        {/if}
      </div>
      {%if @replay_source}
        <div class="playback-controls" role="group" aria-label="Replay controls">
          <div class="playback-toolbar">
            <button id="video-play-pause" type="button" class="primary-button" $click="toggle" disabled={!@can_play || !@video_id || @busy || !@transport_ready || @unsupported}>
              {%if @ended}Replay{%else}{%if @playing}Pause{%else}Play{/if}{/if}
            </button>
            <span id="video-time" class="playback-time" aria-live="off">{@elapsed} <span aria-hidden="true">/</span> {@total}</span>
          </div>
          <label class="sr-only" for="video-seek">Seek video</label>
          <input id="video-seek" class="playback-seek" type="range" min="0" max={@duration} step="0.1" value={@position} $input={:preview_seek, generation: @player_generation} $change.debounce(200)={:seek, generation: @player_generation, authority_revision: @authority_revision, revision: @playback_revision} disabled={!@can_play || !@transport_ready || @duration <= 0 || @busy} aria-valuetext={@elapsed} />
        </div>
      {/if}
      <div class="playback-feedback">
        {%if @show_enable}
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
        <p id="video-playback-status" class={if(@playback_status, do: "field-hint", else: "sr-only")} role="status">{%if @show_buffering}Buffering on this device…{%else}{@playback_status}{/if}</p>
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
        <div id="drawing-actions" class="drawing-actions" role="group" aria-label="Save or discard drawing">
          <button id="drawing-save" type="button" class="primary-button drawing-icon-button" title="Save" aria-label="Save" $click="drawing_save" disabled={!@drawing_owner || !@drawing_editing || @drawing_busy || @drawing_error != ""}><ReviewProjectWeb.Hologram.Icon id="drawing-save-icon" name="floppy-disk" /></button>
          <button id="drawing-discard" type="button" class="secondary-button drawing-icon-button" title="Discard" aria-label="Discard" $click="drawing_discard" disabled={!@drawing_owner || !@drawing_editing || @drawing_busy}><ReviewProjectWeb.Hologram.Icon id="drawing-discard-icon" name="trash" /></button>
        </div>
        <div class="flex basis-full items-center gap-1">
          <p id="drawing-status" class="field-hint" role="status">{@drawing_status}</p>
          {%if @drawing_youtube}
            <button id="drawing-unavailable-info" type="button" class="playback-info-button drawing-unavailable-info" popovertarget="drawing-unavailable-explanation" title="Why is drawing disabled for YouTube?" aria-label="Why is drawing disabled for YouTube?" $click="drawing_info_clicked"><span class="hero-information-circle size-5" aria-hidden="true"></span></button>
            <div id="drawing-unavailable-explanation" class="playback-info-popover" popover="auto">Youtube forbids drawing over the Youtube iframe embed.  We apologize for the inconvenience!</div>
          {/if}
        </div>
        {%if @drawing_error != ""}
          <p id="drawing-error" class="field-error" role="alert">{@drawing_error}</p>
          <button id="drawing-retry" type="button" class="secondary-button" title="Retry" $click="drawing_retry">Retry</button>
        {/if}
      </div>
      <dialog id="drawing-leave-dialog" class="room-dialog" aria-labelledby="drawing-leave-heading" aria-describedby="drawing-leave-description" $key_down.escape.prevent_default={:drawing_leave_choice, choice: :stay}>
        <h2 id="drawing-leave-heading">You have an unsaved drawing</h2>
        <p id="drawing-leave-description" class="room-dialog-description">We couldn’t confirm your drawing changes. Retry before leaving, or discard only your unsaved changes. Staying keeps your draft.</p>
        <div class="grid gap-2">
          <button id="drawing-leave-retry" type="button" class="primary-button" $click={:drawing_leave_choice, choice: :retry}>Retry and leave</button>
          <button id="drawing-leave-discard" type="button" class="secondary-button text-red-800" $click={:drawing_leave_choice, choice: :discard}>Discard and leave</button>
          <button id="drawing-leave-stay" type="button" class="secondary-button" autofocus $click={:drawing_leave_choice, choice: :stay}>Stay in room</button>
        </div>
      </dialog>
      <dialog id="switch-video-dialog" class="room-dialog" aria-labelledby="switch-video-heading" $key_down.escape.prevent_default="close_switch">
        <button type="button" class="dialog-close float-right" $click="close_switch">Close</button>
        <h2 id="switch-video-heading">Select a Video Source</h2>
        <form id="switch-video-form" $submit="load_video" class="mt-5">
          <label for="source-filename" class="field-hint">Video or replay file (MP4, WebM or .slp)</label>
          <div class="flex gap-2"><input id="source-filename" class="workspace-input min-w-0 flex-1" readonly value={@picked_file} /><button type="button" id="choose-source" $click="choose_source" class="secondary-button shrink-0">Choose file</button></div>
          {%if @replay_file}<p class="field-hint">{%if @solo}Opens locally.{%else}Uploads temporarily to this room.{/if}</p>{/if}
          <label for="switch-video-source" class="sr-only">YouTube link</label>
          <input id="switch-video-source" name="source" type="text" value={@source} $input="update_source" placeholder="Paste a YouTube link" maxlength="2048" autofocus disabled={!@can_control || @loading? || @busy} aria-describedby="switch-video-error" aria-invalid={if(@playback_error != "", do: "true", else: "false")} class="workspace-input" />
          <p id="switch-video-error" role="status" class="field-error">{@playback_error}</p>
          <p role="status">{@share_message} {@replay_message}</p>
          {%if @solo && @picked_file != "" && !@replay_file}<p id="share-room-required">Create or join a room to share this video.</p><button id="share-create-room" type="button" class="primary-button" $click="create_share_room">Create room</button>{%else}
          <button id="switch-video-submit" type="submit" class="primary-button room-submit" disabled={!@can_control || @loading? || @busy || @replay_busy || (@picked_file == "" && String.trim(@source) == "")}>Load</button>{/if}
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

      sync_chat(component, Map.get(params, :next_action))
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
      |> then(&action(:close_switch, %{}, &1))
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

  def action(:toggle_host_controls, _, component),
    do: put_action(component, name: :toggle, target: "host-controls")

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
    DrawingBrowser.suspend()
    {state, effects} = DrawingState.discard(component.state.drawing, component.state.playback)
    drawing_apply(component, state, effects)
  end

  def action(:drawing_leave_choice, %{choice: choice}, component) do
    {state, effects} =
      DrawingState.leave_choice(component.state.drawing, choice, component.state.playback)

    drawing_apply(component, state, effects)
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

      if DrawingState.moving?(drawing, component.state.playback, params) and
           PlaybackState.can_play?(component.state.playback) do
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

  def action(:choose_source, _, component) do
    if component.state.switch_open and component.state.can_control,
      do: JS.call(:Picker, :choose, [])

    component
  end

  def action(:picked, _, %{state: %{switch_open: false}} = component), do: component

  def action(:picked, %{name: name, handle: handle}, component) do
    component
    |> transition(:source, %{value: ""})
    |> put_state(
      picked_handle: handle,
      picked_file: name,
      replay_file: String.ends_with?(String.downcase(name), ".slp")
    )
  end

  def action(:update_source, %{event: %{value: value}}, component) do
    component =
      if String.trim(value) != "",
        do: clear_picker(component),
        else: component

    transition(component, :source, %{value: value})
  end

  def action(:load_video, %{event: %{"source" => source}}, component) do
    cond do
      !component.state.can_control || component.state.busy ->
        component

      component.state.picked_file == "" ->
        transition(component, :select, %{source: source})

      component.state.replay_file ->
        component
        |> replay_transition(:open, %{})
        |> drawing_barrier(:choose_replay, %{picked: component.state.picked_handle})

      true ->
        component
        |> share_transition(:open, %{solo: false})
        |> drawing_barrier(:choose_share, %{picked: component.state.picked_handle})
    end
  end

  def action(:open_switch, _params, component) do
    if component.state.can_control and
         not component.state.loading? and not component.state.busy do
      JS.call(:Browser, :dialog, ["switch-video-dialog", true])

      component
      |> transition(:source, %{value: ""})
      |> clear_picker()
      |> put_state(:switch_open, true)
    else
      component
    end
  end

  def action(:close_switch, _params, component) do
    JS.call(:Browser, :dialog, ["switch-video-dialog", false])
    component |> clear_picker() |> put_state(:switch_open, false)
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

  def action(:seek_message, %{media: media}, component) do
    if RoomUI.can_seek_message?(media, chat_context(component)) do
      transition(component, :seek, %{
        generation: component.state.player_generation,
        authority_revision: component.state.authority_revision,
        revision: component.state.playback_revision,
        position: media.position
      })
    else
      component
    end
  end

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

  defp clear_picker(component) do
    JS.call(:Picker, :clear, [])
    put_state(component, picked_file: "", picked_handle: nil, replay_file: false)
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

    component =
      if previous.open and !state.open, do: action(:close_switch, %{}, component), else: component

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

    component =
      if previous.open and !state.open, do: action(:close_switch, %{}, component), else: component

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
    before = component
    previous = component.state.playback

    if event in [:source, :select, :toggle, :seek, :volume, :mute, :enable],
      do: activity(component)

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

    updated = drawing_render(component)

    # Player samples arrive frequently. Only notify chat when link eligibility changes.
    if not PlaybackState.solo?(state) and chat_context(updated) != chat_context(before) do
      sync_chat(updated, updated.next_action)
    else
      updated
    end
  end

  defp chat_context(component) do
    state = component.state
    sample = state.playback.sample
    available = get_in(state.playback.desired || %{}, [:video_source, :available]) != false

    %{
      epoch: state.drawing.epoch,
      video_id: state.video_id,
      source_id: state.drawing.source_id,
      owner: state.host_controls,
      can_play: state.can_play,
      available: state.video_id != nil and available,
      ready:
        state.connected and state.video_id != nil and sample.video_id == state.video_id and
          available and sample.ready and sample.duration > 0 and not sample.live and
          sample.error == "" and not state.busy
    }
  end

  defp sync_chat(component, next_action) do
    put_action(component,
      name: :media_context,
      target: "chat-panel",
      params: %{context: chat_context(component), next_action: next_action}
    )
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

      :cancel_leave, c ->
        put_action(c, name: :drawing_leave_cancelled, target: "room-controls")

      {:continue, %{event: :leave}}, c ->
        put_action(c, name: :leave_saved, target: "room-controls")

      {:continue, %{event: :choose_replay, params: params}}, c ->
        if Map.get(params, :picked) == c.state.picked_handle,
          do: replay_transition(c, :choose, params),
          else: c

      {:continue, %{event: :choose_share, params: params}}, c ->
        if Map.get(params, :picked) == c.state.picked_handle,
          do: share_transition(c, :choose, params),
          else: c

      {:continue, %{event: :native_move, params: params}}, c ->
        transition_now(c, :drawing_move, params)

      {:continue, %{event: event, params: params}}, c ->
        transition_now(c, event, params)
    end)
  end

  defp drawing_render(component) do
    state = DrawingState.context(component.state.drawing, component.state.playback)
    view = DrawingState.view(state, component.state.playback)

    if view.drawing_leave_prompt != component.state.drawing_leave_prompt,
      do: JS.call(:Browser, :dialog, ["drawing-leave-dialog", view.drawing_leave_prompt])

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

  defp perform(component, state, {:load, id, muted}) do
    DrawingBrowser.reset()

    JS.call(:Player, :load, [
      state.generation,
      id,
      state.desired && Map.get(state.desired, :video_source),
      &ReplayTimeline.frame_at/2,
      nil,
      Map.get(state.desired, :volume),
      muted
    ])

    component
  end

  defp perform(component, state, {:native, operation, value}) do
    JS.call(:Player, :command, [state.generation, operation, value])
    component
  end

  defp perform(component, state, {:recover_youtube, id, resume}) do
    JS.call(:Player, :load, [
      state.generation,
      id,
      nil,
      nil,
      resume,
      Map.get(state.desired, :volume),
      Map.get(state.desired, :muted)
    ])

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
