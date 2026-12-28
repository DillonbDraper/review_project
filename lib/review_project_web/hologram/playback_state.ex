defmodule ReviewProjectWeb.Hologram.PlaybackState do
  @moduledoc "Provider-independent client playback timeline, commands, inference and recovery."
  alias ReviewProjectWeb.Hologram.PlaybackIntent

  # Native file sliders can emit many changes between the 100 ms player samples.
  @volume_interval_ms 80

  def new(room_id \\ "") do
    %{
      room_id: room_id,
      generation: 0,
      room_generation: -1,
      connected: room_id == "",
      self_id: nil,
      desired: nil,
      sample: empty_sample(),
      preview: nil,
      loaded_video: nil,
      source: "",
      error: "",
      loading: false,
      source_request: 0,
      serial: 0,
      pending: nil,
      queued: nil,
      snapshot_request: nil,
      next_poll: 0,
      calibrated: room_id == "",
      offset: 0,
      best_rtt: nil,
      enabled: false,
      native: PlaybackIntent.new(),
      volume_sync: :align,
      next_volume_at: 0,
      youtube_seek_delay: 0.0,
      youtube_recovery_revision: nil,
      youtube_recovery_at: nil,
      last_seek: -10000,
      last_transport: -10000,
      next_check: 0,
      force_seek: false
    }
  end

  defp empty_sample do
    %{
      now: 0,
      position: 0,
      frame_index: nil,
      duration: 0,
      state: -1,
      buffering_since: nil,
      playback_rate: 1.0,
      ready: false,
      blocked: false,
      error: "",
      hidden: false,
      focused: false,
      video_id: "",
      volume: 80,
      muted: false,
      live: false,
      preparing: false
    }
  end

  def solo?(state), do: state.room_id == ""

  def controller?(state) do
    cond do
      not state.connected -> false
      solo?(state) -> true
      state.desired == nil or state.self_id == nil -> false
      true -> state.desired.controller_id == state.self_id
    end
  end

  def can_play?(state) do
    controller?(state) or granted?(state, :playback)
  end

  def can_select_source?(state), do: controller?(state) or granted?(state, :source)

  defp granted?(%{connected: true, desired: %{seats: seats}, self_id: self_id}, permission) do
    Enum.any?(seats, fn seat ->
      seat.id == self_id and get_in(seat, [:permissions, permission]) == true
    end)
  end

  defp granted?(_state, _permission), do: false

  def view(state) do
    duration = state.sample.duration
    playing = state.desired != nil and state.desired.playing
    kind = get_in(state.desired || %{}, [:video_source, :kind])
    show_enable = show_enable?(state)
    playback_status = status(state, show_enable)

    timeline_at =
      if state.desired != nil and state.calibrated,
        do: max(state.sample.now, state.desired.server_time_ms - state.offset),
        else: state.sample.now

    position =
      cond do
        state.preview != nil -> state.preview
        state.desired == nil -> 0
        state.calibrated -> target(state, timeline_at)
        true -> state.desired.position
      end

    position = if duration > 0, do: min(position, duration), else: position
    ended = duration > 0 and not playing and position >= duration - 0.35

    controller =
      state.desired &&
        Enum.find(Map.get(state.desired, :seats, []), &(&1.id == state.desired.controller_id))

    %{
      source: state.source,
      file_source: kind == "local_file",
      replay_source: kind == "slippi_replay",
      show_enable: show_enable,
      source_label: source_label(state),
      video_id: state.desired && state.desired.video_id,
      loading?: state.loading,
      playback_error: state.error,
      player_error: player_error(state),
      ready: state.sample.ready,
      transport_ready:
        state.sample.ready or
          (not solo?(state) and duration > 0 and state.youtube_recovery_revision != nil),
      unsupported: state.sample.live,
      can_control: can_select_source?(state),
      can_play: can_play?(state),
      host_controls:
        state.connected and not solo?(state) and state.desired != nil and
          Enum.any?(
            Map.get(state.desired, :seats, []),
            &(&1.id == state.self_id and Map.get(&1, :role) in [:owner, "owner"])
          ),
      connected: state.connected,
      solo: solo?(state),
      playing: playing,
      ended: ended,
      position: position,
      duration: duration,
      elapsed: timestamp(position),
      total: timestamp(duration),
      volume: state.sample.volume,
      muted: state.sample.muted,
      busy: state.pending != nil,
      enabled: state.enabled,
      blocked: state.sample.blocked,
      controller_name:
        if(controller, do: controller.display_name, else: "the playback controller"),
      playback_status: playback_status,
      show_buffering:
        state.connected and playback_status == nil and state.sample.buffering_since != nil and
          state.sample.now - state.sample.buffering_since >= 1000,
      timeline_at: timeline_at,
      rtt: state.best_rtt || 0,
      player_generation: state.generation,
      playback_revision: if(state.desired, do: state.desired.revision, else: 0),
      authority_revision: if(state.desired, do: state.desired.authority_revision, else: 0)
    }
  end

  # The iframe can signal onReady long before it has a playable frame.
  # Offer a local retry while leaving the player free to finish buffering.
  defp player_error(state) do
    if get_in(state.desired || %{}, [:video_source, :available]) == false do
      ""
    else
      device_error(state)
    end
  end

  defp device_error(%{sample: %{error: "file_playback_failed"}}),
    do: "This video could not be played. Retry playback or choose another source."

  defp device_error(state) do
    sample = state.sample

    if sample.preparing and sample.error == "" and not sample.blocked and
         state.youtube_recovery_at != nil and sample.now - state.youtube_recovery_at >= 3000 do
      "YouTube is still buffering at this position. Wait or retry playback on this device."
    else
      sample.error
    end
  end

  defp source_label(%{desired: %{video_source: %{kind: "local_file", name: name}}}), do: name
  defp source_label(%{desired: %{video_source: %{kind: "slippi_replay", name: name}}}), do: name

  defp source_label(%{desired: %{video_id: id}}) when is_binary(id),
    do: "https://www.youtube.com/watch?v=" <> id

  defp source_label(_state), do: ""

  def timestamp(seconds) do
    seconds = trunc(max(0, seconds))
    minutes = div(seconds, 60)
    rest = seconds - minutes * 60
    Integer.to_string(minutes) <> ":" <> String.pad_leading(Integer.to_string(rest), 2, "0")
  end

  # A local gesture can retry a blocked Play only while the room is playing.
  defp show_enable?(state) do
    state.sample.blocked and state.connected and state.desired != nil and
      state.desired.playing and state.desired.video_id != nil and
      get_in(state.desired, [:video_source, :kind]) != "slippi_replay" and
      get_in(state.desired, [:video_source, :available]) != false and
      state.sample.ready and not state.sample.live and state.sample.error == ""
  end

  defp status(state, show_enable) do
    cond do
      not state.connected ->
        nil

      state.desired == nil or state.desired.video_id == nil ->
        if(can_select_source?(state),
          do: nil,
          else: "Waiting for the controller to choose a video."
        )

      get_in(state.desired, [:video_source, :available]) == false ->
        nil

      state.sample.error != "" ->
        "Playback is unavailable on this device. Retry or choose another video."

      show_enable ->
        "Your browser blocked playback. Enable playback on this device."

      not state.sample.ready and player_error(state) != "" ->
        "The room timeline continues independently."

      not state.sample.ready ->
        "Preparing the selected video…"

      true ->
        nil
    end
  end

  def event(previous, event, params) do
    {state, effects} = transition(previous, event, params)
    {state, effects} = apply_room_volume(previous, state, effects)
    {expect_player(state, effects), effects}
  end

  defp transition(state, :mounted, %{generation: generation}) do
    state = %{
      state
      | generation: generation,
        loaded_video: nil,
        sample: local_sample(state),
        native: PlaybackIntent.new(),
        volume_sync: :align,
        next_volume_at: 0,
        pending: nil,
        queued: nil,
        preview: nil,
        loading: false,
        snapshot_request: nil,
        next_poll: 0
    }

    reconcile(state)
  end

  defp transition(state, :joined, params) do
    if params.room_generation >= state.room_generation do
      state = %{
        new(state.room_id)
        | generation: params.generation,
          room_generation: params.room_generation,
          connected: true,
          self_id: params.self_id,
          desired: params.snapshot,
          sample: local_sample(state),
          enabled: true
      }

      {state, effects} = reconcile(state)
      {state, request} = snapshot(state)
      {state, effects ++ request}
    else
      {state, []}
    end
  end

  defp transition(state, :stopped, params) do
    if params.room_generation >= state.room_generation do
      next = %{
        new(state.room_id)
        | generation: params.generation,
          room_generation: params.room_generation,
          sample: local_sample(state)
      }

      {next, []}
    else
      {state, []}
    end
  end

  defp transition(state, event, params) do
    if Map.get(params, :generation, state.generation) == state.generation,
      do: handle(state, event, params),
      else: {state, []}
  end

  defp handle(state, :room_snapshot, params) do
    if state.connected and params.room_generation == state.room_generation do
      {state, _accepted} = accept(state, params.snapshot)
      reconcile(state)
    else
      {state, []}
    end
  end

  defp handle(state, :visible, params) do
    if state.connected and not solo?(state) and Map.get(params, :visible, true),
      do: snapshot(%{state | snapshot_request: nil, calibrated: false, force_seek: true}),
      else: {state, []}
  end

  # A late timer sample must not overwrite a newer native volumechange while
  # the room is acknowledging the drag.
  defp handle(%{sample: %{sample_id: last}} = state, :sample, %{sample_id: id})
       when id <= last,
       do: {state, []}

  defp handle(state, :sample, sample) do
    delay = youtube_seek_delay(state, sample)
    sample = Map.merge(state.sample, Map.drop(sample, [:generation]))

    buffering_since =
      if sample.state == 3 and sample.ready and not sample.blocked and
           sample.error == "" and sample.video_id == state.loaded_video do
        state.sample.buffering_since || sample.now
      end

    state = %{
      state
      | sample: %{sample | buffering_since: buffering_since},
        youtube_seek_delay: delay
    }

    state =
      if sample.ready and sample.focused and sample.state == 1,
        do: %{state | enabled: true},
        else: state

    state =
      if sample.live,
        do: %{
          state
          | sample: %{
              state.sample
              | error: "Live/DVR videos are not supported. Choose a prerecorded video."
            }
        },
        else: state

    {state, volume_effects} = sync_volume(state)
    {state, native_effects} = infer(state)
    {state, effects} = continue(state, true)

    {state, poll} =
      if state.connected and not solo?(state) and sample.now >= state.next_poll,
        do: snapshot(state),
        else: {state, []}

    {state, volume_effects ++ native_effects ++ effects ++ poll}
  end

  defp handle(state, :local_replay, %{source: source}) do
    if solo?(state) do
      now = state.sample.now

      desired = %{
        video_id: "slippi_replay:" <> source.id,
        video_source: source,
        position: 0,
        playing: false,
        revision: 0,
        epoch: "solo",
        authority_revision: 0,
        controller_id: nil,
        server_time_ms: now
      }

      reconcile(%{
        state
        | desired: desired,
          enabled: true,
          pending: nil,
          queued: nil,
          loading: false,
          preview: nil,
          native: PlaybackIntent.reset(),
          force_seek: true
      })
    else
      {state, []}
    end
  end

  defp handle(state, :drawing_pause, %{position: position}),
    do: submit(state, %{op: "set_playback", position: position, playing: false})

  defp handle(state, :drawing_align, %{position: position}) do
    if state.sample.now - state.last_seek >= 200 do
      {%{state | last_seek: state.sample.now},
       [{:native, "pause", nil}, {:native, "seek", position}]}
    else
      {state, []}
    end
  end

  defp handle(state, :drawing_move, %{position: position, playing: playing}),
    do: submit(state, %{op: "set_playback", position: position, playing: playing})

  defp handle(state, :source, %{value: value}), do: {%{state | source: value, error: ""}, []}

  defp handle(state, :select, %{source: source}) do
    if can_select_source?(state) and state.pending == nil and not state.loading do
      id = state.source_request + 1

      {%{state | source: source, loading: true, source_request: id, error: ""},
       [{:resolve, source, id}]}
    else
      {state, []}
    end
  end

  defp handle(state, :resolved, params) do
    if params.request == state.source_request and state.loading and can_select_source?(state) do
      state = %{
        state
        | loading: false,
          native: PlaybackIntent.reset(),
          queued: nil,
          next_check: 0
      }

      submit(state, %{op: "video", video_id: params.video_id})
    else
      {state, []}
    end
  end

  defp handle(state, :invalid, params) do
    if params.request == state.source_request do
      {%{
         state
         | loading: false,
           error:
             "Enter an individual prerecorded YouTube link or video ID. Live streams and playlists alone are not supported."
       }, []}
    else
      {state, []}
    end
  end

  defp handle(state, :enable, _) do
    # Retry directly in the local gesture, without changing the room timeline.
    if show_enable?(state) do
      {%{state | enabled: true, native: PlaybackIntent.reset(), next_check: 0},
       [{:native, "play", nil}]}
    else
      {state, []}
    end
  end

  defp handle(state, :toggle, _) do
    cond do
      not can_play?(state) or state.desired == nil or state.pending != nil or state.sample.live ->
        {state, []}

      true ->
        replay = view(state).ended
        playing = replay or not state.desired.playing

        command =
          cond do
            replay -> %{op: "set_playback", position: 0, playing: true}
            playing -> %{op: "play"}
            true -> %{op: "pause"}
          end

        {state, effects} =
          submit(%{state | enabled: true, native: PlaybackIntent.reset(), queued: nil}, command)

        # The controller's click also supplies local browser activation. The
        # pending command already protects this optimistic action from echoes.
        operation = if playing, do: "play", else: "pause"

        local =
          if replay,
            do: [{:native, "seek", 0}, {:native, "play", nil}],
            else: [{:native, operation, nil}]

        {state, effects ++ Enum.reject(local, &(&1 in effects))}
    end
  end

  defp handle(state, :preview_seek, %{position: position}) do
    if can_play?(state) and state.pending == nil and is_number(position) and
         state.sample.duration > 0 do
      {%{state | preview: max(0, min(position, state.sample.duration))}, []}
    else
      {state, []}
    end
  end

  defp handle(state, :seek, %{position: position} = params) do
    authority = state.desired && state.desired.authority_revision
    revision = state.desired && state.desired.revision

    if can_play?(state) and state.pending == nil and is_number(position) and position >= 0 and
         state.sample.duration > 0 and
         Map.get(params, :authority_revision, authority) == authority and
         Map.get(params, :revision, revision) == revision do
      submit(
        %{state | preview: nil, native: PlaybackIntent.reset(), queued: nil, next_check: 0},
        %{
          op: "seek",
          position: min(position, state.sample.duration)
        }
      )
    else
      {%{state | preview: nil}, []}
    end
  end

  defp handle(state, :volume, %{volume: volume}) when is_number(volume) do
    volume = round(max(0, min(100, volume)))

    cond do
      solo?(state) ->
        {%{state | sample: %{state.sample | volume: volume}}, [{:native, "volume", volume}]}

      can_play?(state) and volume_available?(state) and
          not match?(%{request: _}, state.volume_sync) ->
        submit_volume(state, volume, state.desired.muted, false)

      true ->
        {state, []}
    end
  end

  defp handle(state, :mute, _) do
    cond do
      solo?(state) ->
        value = not state.sample.muted
        {%{state | sample: %{state.sample | muted: value}}, [{:native, "mute", value}]}

      can_play?(state) and volume_available?(state) and
          not match?(%{request: _}, state.volume_sync) ->
        submit_volume(state, state.desired.volume, not state.desired.muted, false)

      true ->
        {state, []}
    end
  end

  defp handle(state, :snapshot_result, params) do
    if params.request == state.snapshot_request do
      state = %{state | snapshot_request: nil, next_poll: params.received_at_ms + 2000}

      if params.status == "ok" do
        rtt = params.received_at_ms - params.sent_at_ms
        state = %{state | calibrated: true}

        state =
          if state.best_rtt == nil or rtt < state.best_rtt,
            do: %{
              state
              | best_rtt: rtt,
                offset:
                  params.result.server_time_ms - (params.sent_at_ms + params.received_at_ms) / 2,
                calibrated: true
            },
            else: state

        {state, _} = accept(state, params.result)

        state =
          if state.pending != nil and state.pending.resync,
            do: %{state | pending: nil},
            else: state

        continue(state)
      else
        {%{
           state
           | pending: nil,
             calibrated: false,
             error: "Waiting for the room connection. Playback is paused locally."
         }, [{:native, "pause", nil}]}
      end
    else
      {state, []}
    end
  end

  defp handle(%{volume_sync: %{request: id}} = state, :control_result, %{request: id} = params) do
    if params.status == "ok" do
      {state, _} = accept(state, params.result)
      reconcile(state)
    else
      snapshot(%{state | volume_sync: :align, snapshot_request: nil})
    end
  end

  defp handle(state, :control_result, params) do
    if state.pending != nil and state.pending.id == params.request do
      if params.status == "ok" do
        {state, _} = accept(state, params.result)
        continue(%{state | pending: nil, error: ""})
      else
        # The room can reach the replay duration and advance its revision
        # before the player's final stop arrives. Refresh silently in that race.
        error =
          if replay_end_race?(state, params.result),
            do: "",
            else: "Playback changed before that action completed. Refreshing the room state."

        state = %{
          state
          | pending: %{state.pending | resync: true},
            snapshot_request: nil,
            error: error
        }

        snapshot(state)
      end
    else
      {state, []}
    end
  end

  defp handle(state, _, _), do: {state, []}

  defp replay_end_race?(
         %{
           desired: %{video_source: %{kind: "slippi_replay"}, video_id: id},
           sample: %{state: 0, video_id: id, duration: duration},
           pending: %{command: %{op: "set_playback", playing: false, position: duration}}
         },
         %{reason: "stale_revision"}
       ),
       do: true

  defp replay_end_race?(_, _), do: false

  defp local_sample(state),
    do: Map.merge(empty_sample(), Map.take(state.sample, [:volume, :muted]))

  defp volume_available?(state) do
    state.connected and state.desired != nil and state.desired.video_id != nil and
      state.sample.ready and
      state.sample.video_id == state.desired.video_id and state.sample.error == "" and
      not state.sample.live and get_in(state.desired, [:video_source, :kind]) != "slippi_replay" and
      get_in(state.desired, [:video_source, :available]) != false
  end

  # Acknowledgements can arrive mid-drag. Only the latest native reading
  # matters, and it must be sent against the newly accepted revision.
  defp apply_room_volume(
         %{volume_sync: %{request: _, native: true}},
         %{volume_sync: :ready} = state,
         effects
       ) do
    {state, volume_effects} = sync_volume(state)
    {state, volume_effects ++ effects}
  end

  # A muted or backgrounded follower may not produce another sample for some
  # time. Apply the new room level on receipt, then verify it on the next sample.
  # Local slider acknowledgements already have :ready and must not undo a drag.
  defp apply_room_volume(
         %{desired: %{volume_revision: old, muted: muted} = prior, generation: generation},
         %{
           desired: %{volume_revision: revision, muted: current},
           generation: generation,
           volume_sync: :align
         } =
           state,
         effects
       )
       when revision > old or muted != current do
    if volume_available?(state), do: restore_volume(state, effects, prior), else: {state, effects}
  end

  defp apply_room_volume(_previous, state, effects), do: {state, effects}

  defp restore_volume(state, effects, prior \\ nil) do
    # Consecutive room updates may arrive before the player reports the first write.
    prior = prior || state.sample
    desired = state.desired

    effects =
      if prior.muted != desired.muted or state.sample.muted != desired.muted,
        do: [{:native, "mute", desired.muted} | effects],
        else: effects

    effects =
      if prior.volume != desired.volume or abs(state.sample.volume - desired.volume) >= 0.0001,
        do: [{:native, "volume", desired.volume} | effects],
        else: effects

    {%{state | volume_sync: %{retry_at: state.sample.now + 300}}, effects}
  end

  # Wait for the native player to report the room level before interpreting
  # changes as input. In particular, iframe writes take effect asynchronously.
  defp sync_volume(state) do
    sync = state.volume_sync
    now = state.sample.now
    volume = round(state.sample.volume)

    cond do
      solo?(state) or not volume_available?(state) or match?(%{request: _}, sync) ->
        {state, []}

      state.sample.muted == state.desired.muted and
          abs(state.sample.volume - state.desired.volume) < 0.0001 ->
        {%{state | volume_sync: :ready}, []}

      match?(%{retry_at: _}, sync) and now < sync.retry_at ->
        {state, []}

      sync == :align or match?(%{retry_at: _}, sync) or not can_play?(state) ->
        restore_volume(state, [])

      state.sample.hidden and sync != :queued and now >= state.next_volume_at ->
        restore_volume(state, [])

      state.sample.muted != state.desired.muted ->
        submit_volume(state, volume, state.sample.muted, true)

      volume == state.desired.volume ->
        {%{state | volume_sync: :ready}, []}

      # Limit the send rate without restarting the clock on every movement.
      # A later sample will flush the final value even after the pointer stops.
      now < state.next_volume_at and volume not in [0, 100] ->
        {%{state | volume_sync: :queued}, []}

      true ->
        submit_volume(state, volume, state.sample.muted, true)
    end
  end

  defp submit_volume(state, volume, muted, native?) do
    id = state.serial + 1
    guards = Map.take(state.desired, [:epoch, :revision, :authority_revision, :volume_revision])
    payload = Map.merge(guards, %{op: "volume", volume: volume, muted: muted})
    sync = %{request: id, volume: volume, muted: muted, native: native?}

    {%{
       state
       | serial: id,
         volume_sync: sync,
         next_volume_at: state.sample.now + @volume_interval_ms
     }, [{:control, payload, id}]}
  end

  # Measure only a commanded seek that buffered and then resumed at its destination.
  # A pause, unrelated buffering, or a user's native seek is not a latency sample.
  defp youtube_seek_delay(
         %{
           native: %{expected: %{position: position, origin: %{state: 1}, issued_at: at}},
           sample: %{state: 3},
           desired: %{playing: true, video_id: id} = desired
         } = state,
         %{state: 1, video_id: id, ready: true} = sample
       )
       when is_number(position) do
    elapsed = sample.now - at

    if get_in(desired, [:video_source, :kind]) in [nil, "youtube"] and
         elapsed >= 0 and elapsed <= 5000 and abs(sample.position - position) <= 0.75 do
      # The iframe may already have advanced between resuming and the first
      # PLAYING sample. Only project time actually lost to buffering.
      advanced = max(0, sample.position - position)
      max(0.0, min(elapsed / 1000 - advanced, 2.5))
    else
      state.youtube_seek_delay
    end
  end

  defp youtube_seek_delay(state, _sample), do: state.youtube_seek_delay

  defp expect_player(state, effects) do
    expected =
      Enum.reduce(effects, %{position: nil, playing: nil}, fn
        {:native, "seek", position}, expected -> %{expected | position: position}
        {:native, "play", _}, expected -> %{expected | playing: true}
        {:native, "pause", _}, expected -> %{expected | playing: false}
        _, expected -> expected
      end)

    if expected.position != nil or expected.playing != nil,
      do: %{state | native: PlaybackIntent.commanded(state.native, state.sample, expected)},
      else: state
  end

  defp inferred(state, command) do
    if state.pending != nil,
      do: {%{state | queued: %{command: command, at: state.sample.now}}, []},
      else: submit(state, command)
  end

  defp intent_playing(state) do
    command =
      cond do
        state.queued != nil -> state.queued.command
        state.pending != nil -> state.pending.command
        true -> %{}
      end

    case command do
      %{op: "play"} -> true
      %{op: "pause"} -> false
      %{playing: playing} -> playing
      _ -> state.desired.playing
    end
  end

  defp continue(state, fresh? \\ false) do
    if state.calibrated and state.queued != nil and state.pending == nil and
         state.native.pending == nil and
         can_play?(state) do
      command = state.queued.command

      elapsed =
        if command.playing and state.sample.state == 1,
          do: max(0, state.sample.now - state.queued.at) / 1000,
          else: 0

      submit(state, %{command | position: command.position + elapsed})
    else
      reconcile(state, fresh?)
    end
  end

  defp snapshot(state) do
    if state.snapshot_request == nil do
      id = state.serial + 1

      {%{state | serial: id, snapshot_request: id, next_poll: state.sample.now + 2000},
       [{:snapshot, id}]}
    else
      {state, []}
    end
  end

  defp accept(state, incoming) do
    old = state.desired

    fresh =
      old == nil or
        (incoming.epoch == old.epoch and
           Map.get(incoming, :volume_revision, 0) >= Map.get(old, :volume_revision, 0) and
           (incoming.revision > old.revision or
              (incoming.revision == old.revision and incoming.server_time_ms >= old.server_time_ms)))

    if fresh do
      changed = old == nil or incoming.revision != old.revision
      authority_changed = old != nil and incoming.authority_revision != old.authority_revision

      transport_changed =
        old != nil and incoming.playing != old.playing and
          get_in(incoming, [:video_source, :kind]) == "local_file"

      availability_changed =
        old != nil and
          get_in(old, [:video_source, :available]) !=
            get_in(incoming, [:video_source, :available])

      force =
        changed and old != nil and incoming.video_id == old.video_id and
          abs(incoming.position - target(state, state.sample.now)) > 0.15

      next = %{
        state
        | desired: incoming,
          loaded_video: if(availability_changed, do: nil, else: state.loaded_video),
          sample: if(availability_changed, do: local_sample(state), else: state.sample),
          last_transport: if(transport_changed, do: -10000, else: state.last_transport),
          next_check: if(transport_changed, do: 0, else: state.next_check),
          force_seek: state.force_seek or force,
          pending: if(authority_changed, do: nil, else: state.pending),
          queued:
            if(authority_changed or (old != nil and incoming.video_id != old.video_id),
              do: nil,
              else: state.queued
            ),
          preview:
            if(authority_changed or (old != nil and incoming.video_id != old.video_id),
              do: nil,
              else: state.preview
            ),
          loading: if(authority_changed, do: false, else: state.loading),
          native:
            if(authority_changed or (old != nil and incoming.video_id != old.video_id),
              do: PlaybackIntent.reset(),
              else: state.native
            )
      }

      volume_sync =
        cond do
          authority_changed or availability_changed or old == nil or
            incoming.video_id != old.video_id or (can_play?(state) and not can_play?(next)) ->
            :align

          Map.get(incoming, :volume_revision) == Map.get(old, :volume_revision) and
              Map.get(incoming, :muted) == Map.get(old, :muted) ->
            state.volume_sync

          match?(%{request: _, native: true}, state.volume_sync) and
            incoming.volume == state.volume_sync.volume and
              incoming.muted == state.volume_sync.muted ->
            :ready

          true ->
            :align
        end

      {%{next | volume_sync: volume_sync}, true}
    else
      {state, false}
    end
  end

  defp submit(state, command) do
    if if(command.op == "video", do: can_select_source?(state), else: can_play?(state)) and
         state.pending == nil and
         (state.desired != nil or command.op == "video") do
      now = state.sample.now
      state = %{state | error: "", queued: nil}

      if solo?(state) do
        old =
          state.desired ||
            %{
              video_source: nil,
              video_id: nil,
              playing: false,
              position: 0,
              revision: 0,
              epoch: "solo",
              authority_revision: 0,
              controller_id: nil,
              server_time_ms: now
            }

        position = if state.desired, do: target(state, now), else: 0
        next = %{old | revision: old.revision + 1, server_time_ms: now, position: position}

        next =
          case command.op do
            "video" ->
              Map.merge(next, %{
                video_id: command.video_id,
                video_source: nil,
                position: 0,
                playing: false
              })

            "seek" ->
              %{next | position: command.position}

            "set_playback" ->
              %{next | position: command.position, playing: command.playing}

            "play" ->
              %{next | playing: true}

            "pause" ->
              %{next | playing: false}
          end

        state = %{
          state
          | desired: next,
            force_seek: command.op in ["video", "seek", "set_playback"]
        }

        # Only explicit solo YouTube selections start muted, including reselections.
        if command.op == "video", do: load_video(state, true), else: reconcile(state)
      else
        id = state.serial + 1

        payload =
          Map.merge(command, Map.take(state.desired, [:epoch, :revision, :authority_revision]))

        pending = %{
          id: id,
          resync: false,
          command: command,
          guards: Map.take(payload, [:epoch, :revision, :authority_revision])
        }

        {%{state | serial: id, pending: pending}, [{:control, payload, id}]}
      end
    else
      {state, []}
    end
  end

  defp infer(state) do
    cond do
      not state.connected or state.desired == nil or state.sample.error != "" or state.sample.live or
          state.sample.video_id != state.desired.video_id ->
        {state, []}

      can_play?(state) and state.sample.ready and state.native.expected == nil and
        state.sample.state == 0 and state.desired.playing and state.sample.duration > 0 and
        not state.sample.blocked and
          state.sample.error == "" ->
        inferred(state, %{op: "set_playback", position: state.sample.duration, playing: false})

      can_play?(state) and state.native.expected == nil and state.sample.ready and
        state.sample.focused and not state.sample.hidden and
        state.sample.state == 1 and state.sample.position < 1 and not state.desired.playing and
        state.sample.duration > 0 and state.desired.position >= state.sample.duration - 0.35 ->
        inferred(state, %{op: "set_playback", position: state.sample.position, playing: true})

      true ->
        sample =
          Map.merge(state.sample, %{
            controller: can_play?(state),
            desired_playing: intent_playing(state)
          })

        {intent, command} = PlaybackIntent.observe(state.native, sample)
        state = %{state | native: intent}
        if command, do: inferred(state, Map.put(command, :op, "set_playback")), else: {state, []}
    end
  end

  def target(state, now) do
    snapshot = state.desired

    snapshot.position +
      if(snapshot.playing,
        do: max(0, now + state.offset - snapshot.server_time_ms) / 1000,
        else: 0
      )
  end

  defp reconcile(state, fresh? \\ false) do
    id = state.desired && state.desired.video_id
    now = state.sample.now

    state =
      if get_in(state.desired || %{}, [:video_source, :kind]) == "slippi_replay",
        do: %{state | enabled: true},
        else: state

    cond do
      not state.connected ->
        {state, []}

      id == nil and state.loaded_video != nil ->
        {%{state | loaded_video: nil, sample: local_sample(state)}, [{:clear_player}]}

      id == nil ->
        {state, []}

      id != state.loaded_video ->
        load_video(state, load_muted?(state))

      not fresh? or (state.sample.hidden and state.sample.muted) ->
        {state, []}

      not state.sample.preparing and state.sample.video_id not in ["", id] and
          state.sample.error == "" ->
        {%{state | native: PlaybackIntent.reset()}, [{:load, id, load_muted?(state)}]}

      recover_youtube?(state) ->
        position = target(state, now)
        duration = state.sample.duration
        position = if duration > 0, do: min(position, duration), else: position

        {%{
           state
           | native: PlaybackIntent.reset(),
             youtube_seek_delay: 0.0,
             youtube_recovery_at: now,
             youtube_recovery_revision: state.desired.revision
         }, [{:recover_youtube, id, %{position: position, playing: state.desired.playing}}]}

      state.pending != nil or state.queued != nil or state.native.pending != nil or
          state.native.expected != nil ->
        {state, []}

      not state.calibrated or not state.sample.ready or not state.enabled or
        state.sample.blocked or state.sample.error != "" or state.sample.live ->
        {state, []}

      now < state.next_check and
          not (state.force_seek and get_in(state.desired, [:video_source, :kind]) == "local_file") ->
        {state, []}

      state.sample.video_id != id ->
        {%{state | native: PlaybackIntent.reset()}, [{:load, id, load_muted?(state)}]}

      true ->
        correct(state)
    end
  end

  defp load_muted?(state), do: Map.get(state.desired, :muted, state.sample.muted)

  defp load_video(state, muted) do
    id = state.desired.video_id

    {%{
       state
       | loaded_video: id,
         volume_sync: :align,
         youtube_seek_delay: 0.0,
         youtube_recovery_revision: nil,
         youtube_recovery_at: nil,
         sample: %{
           state.sample
           | ready: false,
             blocked: false,
             duration: 0,
             position: 0,
             buffering_since: nil
         },
         native: PlaybackIntent.reset()
     }, [{:load, id, muted}]}
  end

  defp recover_youtube?(state) do
    expected = state.native.expected

    # Ordinary Firefox seeks can buffer for about 1.9 seconds. Give those
    # time to finish and exclude the small seeks used for drift correction.
    stalled_seek =
      state.sample.ready and state.sample.state == 3 and expected != nil and
        is_number(expected.position) and
        state.sample.now - expected.issued_at >= 2000 and
        abs(expected.position - expected.origin.position) > 2.5

    # A later room seek can supersede a rebuild that is still waiting for
    # media. Waiting for error 5 here left all seats stranded for ~19 s.
    superseded =
      state.youtube_recovery_revision != nil and state.sample.preparing and state.force_seek and
        state.sample.video_id in ["", state.desired.video_id]

    state.youtube_recovery_revision != state.desired.revision and state.enabled and
      state.calibrated and not state.sample.blocked and
      not state.sample.live and state.pending == nil and state.queued == nil and
      get_in(state.desired, [:video_source, :kind]) in [nil, "youtube"] and
      ((superseded and state.sample.error == "") or
         (state.sample.video_id == state.desired.video_id and
            ((state.sample.error == "" and stalled_seek) or
               Map.get(state.sample, :youtube_error_code) == 5)))
  end

  defp correct(state) do
    now = state.sample.now
    state = %{state | next_check: now + 500}
    playing = state.desired.playing
    duration = state.sample.duration
    target = target(state, now)
    target = if duration > 0, do: min(target, duration), else: target
    tolerance = if playing, do: 0.2, else: 0.15
    uploaded? = get_in(state.desired, [:video_source, :kind]) == "local_file"
    drift = target - state.sample.position
    buffering = state.sample.state == 3
    at_end = state.sample.state == 0 and duration > 0 and target >= duration - 0.35

    # Repeated small HTML5 seeks can cost as much decode time as the drift they
    # correct, leaving the player in a seek/wait loop during an active call.
    # Correct modest playing drift with local speed; explicit/large jumps still
    # seek.
    seek_tolerance = if uploaded? and playing and not state.force_seek, do: 0.5, else: tolerance

    seek =
      not at_end and abs(drift) > seek_tolerance and
        (state.force_seek or (now - state.last_seek >= 1000 and not buffering))

    transport =
      cond do
        playing and state.sample.state != 1 and not buffering and
            not at_end ->
          "play"

        not playing and state.sample.state not in [-1, 2, 5, 0] ->
          "pause"

        true ->
          nil
      end

    rate =
      cond do
        not playing or state.sample.state != 1 or seek or state.force_seek or at_end -> 1.0
        drift > 0.1 -> 1.05
        drift < -0.1 -> 0.95
        true -> 1.0
      end

    effects =
      if uploaded? and state.sample.playback_rate != rate,
        do: [{:native, "rate", rate}],
        else: []

    # The room clock advances while YouTube buffers a seek. Aim an automatic
    # correction at the projected resume time, keeping explicit destinations exact.
    seek_position =
      if seek and playing and state.sample.state == 1 and not state.force_seek and
           get_in(state.desired, [:video_source, :kind]) in [nil, "youtube"] do
        projected = target + state.youtube_seek_delay
        if duration > 0, do: min(projected, duration), else: projected
      else
        target
      end

    # YouTube's seekTo starts a cued video unless the player is paused first.
    effects =
      if seek and not playing and state.sample.state in [-1, 5] and
           get_in(state.desired, [:video_source, :kind]) in [nil, "youtube"],
         do: effects ++ [{:native, "pause", nil}],
         else: effects

    effects = effects ++ if(seek, do: [{:native, "seek", seek_position}], else: [])
    state = if seek, do: %{state | last_seek: now}, else: state

    {state, effects} =
      if transport != nil and now - state.last_transport >= 1500 do
        {%{state | last_transport: now}, effects ++ [{:native, transport, nil}]}
      else
        {state, effects}
      end

    state = %{state | force_seek: false}

    {state, effects}
  end
end
