defmodule ReviewProjectWeb.Hologram.PlaybackStateTest do
  use ExUnit.Case, async: true
  alias ReviewProjectWeb.Hologram.{PlaybackState, PlaybackIntent}

  defp snapshot(attrs \\ %{}) do
    Map.merge(
      %{
        epoch: "epoch",
        revision: 1,
        authority_revision: 1,
        controller_id: "host",
        video_id: "M7lc1UVf-VE",
        position: 10,
        playing: false,
        server_time_ms: 1000,
        seats: [%{id: "host", display_name: "Host"}],
        roster_revision: 1
      },
      attrs
    )
  end

  defp joined(attrs \\ %{}, self_id \\ "host") do
    {state, _} =
      PlaybackState.event(PlaybackState.new("room"), :joined, %{
        generation: 1,
        room_generation: 1,
        self_id: self_id,
        snapshot: snapshot(attrs)
      })

    request = state.snapshot_request

    {state, _} =
      PlaybackState.event(state, :snapshot_result, %{
        generation: 1,
        request: request,
        status: "ok",
        sent_at_ms: 100,
        received_at_ms: 200,
        result: snapshot(attrs)
      })

    state
  end

  defp sample(state, now, attrs \\ %{}) do
    observation =
      Map.merge(state.sample, %{
        now: now,
        ready: true,
        state: 2,
        position: 10,
        duration: 100,
        focused: true,
        video_id: "M7lc1UVf-VE"
      })
      |> Map.merge(attrs)

    PlaybackState.event(state, :sample, Map.put(observation, :generation, state.generation))
  end

  test "projection uses calibrated monotonic time and obsolete snapshots cannot rewind it" do
    state = joined(%{playing: true})
    assert PlaybackState.target(state, 2100) == 11.95

    {next, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot: snapshot(%{revision: 0, position: 0})
      })

    assert next.desired == state.desired

    {next, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot: snapshot(%{epoch: "old", revision: 99})
      })

    assert next.desired == state.desired
  end

  defp first_youtube_play(state) do
    {state, []} = sample(state, 1000, %{state: 5, position: 0, focused: false})
    {state, []} = sample(state, 1100, %{state: -1, position: 0})
    {state, []} = sample(state, 1120, %{state: 3, position: 0})
    {state, effects} = sample(state, 1500, %{state: 1, position: 0.02})
    {_, settled} = sample(state, 1700, %{state: 1, position: 0.22})
    effects ++ settled
  end

  test "first native YouTube Play survives the unstarted event without a corrective pause" do
    for enabled <- [false, true] do
      state = %{joined(%{position: 0}) | enabled: enabled}

      assert [{:control, %{op: "set_playback", playing: true, position: 0.22}, _}] =
               first_youtube_play(state)
    end
  end

  test "first native YouTube Play by a follower leaves the room paused" do
    state = joined(%{position: 0}, "guest")
    assert first_youtube_play(state) == [{:native, "pause", nil}]
  end

  test "native pause is held through broadcast and acknowledgement without corrective play or seek" do
    state = joined(%{playing: true})
    {state, _} = sample(state, 2000, %{state: 1, position: 11.9})
    {state, effects} = sample(state, 2100, %{state: 2, position: 12.0})
    assert state.native.pending != nil
    assert effects == []
    {state, effects} = sample(state, 2300, %{state: 2, position: 12.0})
    assert [{:control, payload, request}] = Enum.filter(effects, &match?({:control, _, _}, &1))
    assert payload.op == "set_playback" and payload.playing == false and payload.position == 12.0
    refute Enum.any?(effects, &match?({:native, _, _}, &1))
    updated = snapshot(%{revision: 2, position: 12.0, playing: false, server_time_ms: 3200})

    {state, effects} =
      PlaybackState.event(state, :room_snapshot, %{room_generation: 1, snapshot: updated})

    assert state.pending != nil
    assert effects == []

    {state, effects} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: request,
        status: "ok",
        result: updated
      })

    assert state.pending == nil
    refute Enum.any?(effects, &match?({:native, "play", _}, &1))
  end

  test "playing seeks preserve intent through temporary pause and buffering" do
    base = %{
      controller: true,
      focused: true,
      hidden: false,
      ready: true,
      blocked: false,
      desired_playing: true
    }

    {intent, nil} =
      PlaybackIntent.observe(
        PlaybackIntent.new(),
        Map.merge(base, %{now: 0, position: 20, state: 1})
      )

    {intent, nil} =
      PlaybackIntent.observe(intent, Map.merge(base, %{now: 100, position: 30, state: 2}))

    for state <- [1, 2] do
      {buffered, nil} =
        PlaybackIntent.observe(intent, Map.merge(base, %{now: 110, position: 30, state: 3}))

      assert buffered.pending.kind == :seek

      {settling, nil} =
        PlaybackIntent.observe(buffered, Map.merge(base, %{now: 300, position: 30, state: state}))

      {_, command} =
        PlaybackIntent.observe(
          settling,
          Map.merge(base, %{now: 500, position: if(state == 1, do: 30.2, else: 30), state: state})
        )

      assert command.playing
    end
  end

  test "solo playback needs no snapshot and disconnected controllers lose access" do
    solo = PlaybackState.new()
    assert PlaybackState.controller?(solo)
    assert PlaybackState.can_play?(solo)

    for state <- [solo, joined()] do
      disconnected = %{state | connected: false}
      refute PlaybackState.controller?(disconnected)
      refute PlaybackState.can_play?(disconnected)
    end
  end

  test "a playback grant applies only to the connected guest and leaves control with the host" do
    seats = [%{id: "guest", permissions: %{playback: true}}]
    guest = joined(%{seats: seats}, "guest")

    assert PlaybackState.can_play?(guest)
    refute PlaybackState.controller?(guest)
    refute PlaybackState.can_play?(%{guest | connected: false})
    refute PlaybackState.can_play?(%{guest | self_id: "other"})
  end

  test "followers never publish native actions; volume and mute stay local" do
    state = joined(%{}, "guest")
    {state, _} = sample(state, 2000)
    {state, _} = sample(state, 2100, %{position: 50, state: 1})
    {state, effects} = sample(state, 2400, %{position: 50.3, state: 1})
    refute Enum.any?(effects, &match?({:control, _, _}, &1))
    assert state.pending == nil
    {state, effects} = PlaybackState.event(state, :volume, %{volume: 25})
    assert effects == [{:native, "volume", 25}]
    {_, effects} = PlaybackState.event(state, :mute, %{})
    assert effects == [{:native, "mute", true}]
  end

  test "authority handoff drops old pending input and enables the new controller" do
    state = joined()
    {state, _} = PlaybackState.event(state, :toggle, %{})
    old_request = state.pending.id
    new = snapshot(%{authority_revision: 2, revision: 2, controller_id: "guest"})
    {state, _} = PlaybackState.event(state, :room_snapshot, %{room_generation: 1, snapshot: new})
    refute PlaybackState.controller?(state)
    assert state.pending == nil

    {state, _} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: old_request,
        status: "ok",
        result: snapshot()
      })

    assert state.desired == new
    guest = joined(%{}, "guest")
    {guest, _} = PlaybackState.event(guest, :room_snapshot, %{room_generation: 1, snapshot: new})
    assert PlaybackState.controller?(guest)
  end

  test "paused video asks followers for local enablement until they take control" do
    {guest, _} = sample(joined(%{}, "guest"), 1000)
    assert PlaybackState.view(guest).show_enable
    handoff = snapshot(%{authority_revision: 2, revision: 2, controller_id: "guest"})

    {guest, _} =
      PlaybackState.event(guest, :room_snapshot, %{room_generation: 1, snapshot: handoff})

    refute PlaybackState.view(guest).show_enable
    {guest, _} = sample(guest, 1050)
    {guest, _} = sample(guest, 1100, %{state: 1})
    {_, effects} = sample(guest, 1300, %{state: 1, position: 10.2})
    assert [{:control, %{op: "set_playback", playing: true, authority_revision: 2}, _}] = effects
  end

  test "end is committed only by the controller and replay is atomic" do
    state = joined(%{playing: true})
    {state, effects} = sample(state, 2000, %{state: 0, position: 100})
    assert [{:control, %{op: "set_playback", position: 100, playing: false}, request}] = effects
    ended = snapshot(%{revision: 2, position: 100, playing: false, server_time_ms: 2900})

    {state, _} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: request,
        status: "ok",
        result: ended
      })

    assert PlaybackState.view(state).ended
    {_, effects} = PlaybackState.event(state, :toggle, %{})

    assert Enum.any?(
             effects,
             &match?({:control, %{op: "set_playback", position: 0, playing: true}, _}, &1)
           )

    {_, effects} = sample(joined(%{playing: true}, "guest"), 2000, %{state: 0, position: 100})
    refute Enum.any?(effects, &match?({:control, _, _}, &1))
  end

  test "a Slippi replay that the room already stopped finishes silently" do
    source = %{kind: "slippi_replay", id: "one", name: "Game.slp", duration: 100}
    attrs = %{playing: true, video_id: "slippi_replay:one", video_source: source}
    state = joined(attrs)

    {state, [{:control, _, request}]} =
      sample(state, 2000, %{video_id: attrs.video_id, state: 0, position: 100})

    {state, [{:snapshot, fresh}]} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: request,
        status: "error",
        result: %{reason: "stale_revision"}
      })

    assert state.error == ""
    ended = snapshot(%{attrs | playing: false} |> Map.merge(%{revision: 2, position: 100}))

    {state, _} =
      PlaybackState.event(state, :snapshot_result, %{
        generation: 1,
        request: fresh,
        status: "ok",
        sent_at_ms: 2000,
        received_at_ms: 2100,
        result: ended
      })

    assert PlaybackState.view(state).ended
    assert state.error == ""
    assert state.pending == nil
  end

  test "rejection requests a new snapshot instead of reusing an outstanding poll" do
    state = joined()
    {state, _} = PlaybackState.event(state, :toggle, %{})
    old = state.pending.id
    {state, _} = PlaybackState.event(state, :visible, %{})
    poll = state.snapshot_request

    {state, effects} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: old,
        status: "error",
        result: %{reason: "stale_revision"}
      })

    assert [{:snapshot, fresh}] = effects
    assert state.error =~ "Playback changed"
    refute fresh == poll
    assert state.pending.resync

    {next, _} =
      PlaybackState.event(state, :snapshot_result, %{
        generation: 1,
        request: poll,
        status: "ok",
        result: snapshot(),
        sent_at_ms: 200,
        received_at_ms: 300
      })

    assert next == state
  end

  test "disconnect clears commands, preserves enable only for recovery, and rejects stale native events" do
    state = joined()
    {state, _} = PlaybackState.event(state, :enable, %{})

    {stopped, []} =
      PlaybackState.event(state, :stopped, %{room_generation: 2, generation: 2, mode: "recover"})

    refute stopped.connected
    assert stopped.resume_enabled
    {next, []} = PlaybackState.event(stopped, :sample, Map.put(state.sample, :generation, 1))
    assert next == stopped

    {left, []} =
      PlaybackState.event(stopped, :stopped, %{room_generation: 3, generation: 3, mode: "stop"})

    refute left.resume_enabled
  end

  test "first native Play can show buffering before the player reports playing" do
    {state, _} = sample(joined(%{position: 0}), 1000, %{state: 5, position: 0})
    refute PlaybackState.view(state).show_enable
    {state, _} = sample(state, 1100, %{state: 3, position: 0})
    refute PlaybackState.view(state).show_buffering
    {state, _} = sample(state, 2100, %{state: 3, position: 0})
    assert PlaybackState.view(state).show_buffering
  end

  test "only continuous buffering for a full second shows the indicator" do
    {state, _} = PlaybackState.event(joined(%{playing: true}, "guest"), :enable, %{})
    {state, _} = sample(state, 1000, %{state: 3})
    {state, _} = sample(state, 1999, %{state: 3})
    refute PlaybackState.view(state).show_buffering

    {state, _} = sample(state, 2000, %{state: 3})
    assert PlaybackState.view(state).show_buffering
    assert PlaybackState.view(state).playback_status == nil

    {state, _} = sample(state, 2100, %{state: 1, position: 11.95})
    refute PlaybackState.view(state).show_buffering
    assert PlaybackState.view(state).playback_status == nil

    {state, _} = sample(state, 2200, %{state: 3})
    refute PlaybackState.view(state).show_buffering

    {state, _} = sample(state, 3200, %{state: 3, blocked: true})
    refute PlaybackState.view(state).show_buffering
    assert PlaybackState.view(state).playback_status =~ "blocked"
  end

  test "buffering does not issue routine seeks or mutate the shared timeline" do
    state = joined(%{playing: true}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})
    {_, effects} = sample(state, 2000, %{state: 3, position: 0})
    refute Enum.any?(effects, &match?({:native, "seek", _}, &1))
    refute Enum.any?(effects, &match?({:control, _, _}, &1))
  end

  test "a stalled large YouTube seek rebuilds only the local player once per revision" do
    state = joined(%{playing: true}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})
    {state, _} = sample(state, 2000, %{state: 1, position: 0})
    {state, effects} = sample(state, 3900, %{state: 3, position: 11.85})
    refute Enum.any?(effects, &match?({:recover_youtube, _, _}, &1))

    {state, effects} =
      sample(%{state | youtube_seek_delay: 1.8}, 4000, %{state: 3, position: 11.85})

    assert state.youtube_seek_delay == 0.0
    assert {:recover_youtube, "M7lc1UVf-VE", %{playing: true, position: 13.85}} in effects

    {state, effects} =
      sample(state, 8000, %{state: -1, ready: false, youtube_error_code: 5, error: "failed"})

    refute Enum.any?(effects, &match?({:recover_youtube, _, _}, &1))
    assert PlaybackState.view(state).transport_ready

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot: snapshot(%{revision: 2, position: 35, playing: false})
      })

    {_, effects} =
      sample(state, 8200, %{state: -1, ready: false, youtube_error_code: 5, error: "failed"})

    assert {:recover_youtube, "M7lc1UVf-VE", %{playing: false, position: 35}} in effects
  end

  test "a new seek interrupts a buffering YouTube rebuild without waiting for error 5" do
    state = joined(%{playing: true}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})
    {state, _} = sample(state, 2000, %{state: 1, position: 0})
    {state, effects} = sample(state, 4000, %{state: 3, position: 11.85})
    assert {:recover_youtube, "M7lc1UVf-VE", %{playing: true, position: 13.85}} in effects

    buffering = %{ready: false, preparing: true, state: 3, position: 13.0}
    {state, _} = sample(state, 6900, buffering)
    assert PlaybackState.view(state).player_error == ""
    {state, effects} = sample(state, 7000, buffering)
    assert PlaybackState.view(state).player_error =~ "retry playback"
    refute Enum.any?(effects, &match?({:recover_youtube, _, _}, &1))

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot: snapshot(%{revision: 2, position: 5, playing: false})
      })

    {state, effects} = sample(state, 7100, buffering)
    assert {:recover_youtube, "M7lc1UVf-VE", %{playing: false, position: 5}} in effects
    assert PlaybackState.view(state).player_error == ""
    {state, effects} = sample(state, 7200, buffering)
    refute Enum.any?(effects, &match?({:recover_youtube, _, _}, &1))
    {state, _} = sample(state, 11_000, %{preparing: false, position: 5})
    assert PlaybackState.view(state).player_error == ""
  end

  test "error 5 on a paused player retries at the paused position" do
    {state, _} = PlaybackState.event(joined(), :enable, %{})

    for {code, recover?} <- [{5, true}, {101, false}, {153, false}] do
      {_, effects} = sample(state, 2000, %{state: -1, youtube_error_code: code, error: "failed"})

      assert {:recover_youtube, "M7lc1UVf-VE", %{playing: false, position: 10}} in effects ==
               recover?
    end
  end

  test "YouTube catches up after a slow seek without chasing its own buffering delay" do
    state = joined(%{playing: true}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})
    {state, effects} = sample(state, 2000, %{state: 1, position: 10})
    assert {:native, "seek", 11.85} in effects
    {state, _} = sample(state, 2010, %{state: 3, position: 11.85})
    {state, effects} = sample(state, 3870, %{state: 1, position: 11.86})
    assert [{:native, "seek", projected}] = Enum.filter(effects, &match?({:native, _, _}, &1))
    assert_in_delta projected, 15.58, 0.001

    {state, _} = sample(state, 3880, %{state: 3, position: projected})
    {state, effects} = sample(state, 5740, %{state: 1, position: projected})
    refute Enum.any?(effects, &match?({:native, "seek", _}, &1))
    {state, effects} = sample(state, 8000, %{state: 1, position: projected + 2.26})
    refute Enum.any?(effects, &match?({:native, "seek", _}, &1))

    for playing <- [true, false] do
      updated = snapshot(%{revision: 2, position: 40, playing: playing, server_time_ms: 9850})

      {state, _} =
        PlaybackState.event(state, :room_snapshot, %{room_generation: 1, snapshot: updated})

      {_, effects} = sample(state, 9000, %{state: 1, position: 18.85})
      assert Enum.any?(effects, &match?({:native, "seek", pos} when pos == 40, &1))
    end
  end

  test "YouTube seek compensation excludes media time already played on resume" do
    state = joined(%{playing: true}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})
    {state, _} = sample(state, 2000, %{state: 1, position: 10})
    {state, _} = sample(state, 2010, %{state: 3, position: 11.85})
    {advanced, _} = sample(state, 2500, %{state: 1, position: 12.25})
    assert_in_delta advanced.youtube_seek_delay, 0.1, 0.001
    {ahead, _} = sample(state, 2500, %{state: 1, position: 12.5})
    assert ahead.youtube_seek_delay == 0.0
  end

  test "YouTube seek compensation respects the clip end and resets for a replacement video" do
    state = joined(%{playing: true}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})
    {state, _} = sample(state, 2000, %{state: 1, position: 10})
    {state, _} = sample(state, 2010, %{state: 3, position: 11.85})
    {state, effects} = sample(state, 5000, %{state: 1, position: 11.85, duration: 16})
    assert {:native, "seek", 16} in effects
    assert state.youtube_seek_delay == 2.5

    replacement = snapshot(%{revision: 2, video_id: "YE7VzlLtp-4", position: 0})

    {state, effects} =
      PlaybackState.event(state, :room_snapshot, %{room_generation: 1, snapshot: replacement})

    assert {:load, replacement.video_id} in effects
    assert state.youtube_seek_delay == 0
  end

  test "uploaded playback corrects small drift with local speed changes instead of repeated seeks" do
    source = %{kind: "local_file", id: "one", name: "Clip", duration: 100.0}
    state = joined(%{playing: true, video_id: "local_file:one", video_source: source}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})

    # The calibrated target is 11.85 at this sample. A loaded decoder can lag
    # 250ms after each seek; seeking again would keep interrupting playback.
    {state, effects} =
      sample(state, 2000, %{state: 1, position: 11.6, video_id: "local_file:one", focused: false})

    assert {:native, "rate", 1.05} in effects
    refute Enum.any?(effects, &match?({:native, "seek", _}, &1))
    refute Enum.any?(effects, &match?({:control, _, _}, &1))

    {state, effects} =
      sample(state, 2600, %{
        state: 1,
        position: 12.45,
        video_id: "local_file:one",
        focused: false,
        playback_rate: 1.05
      })

    assert {:native, "rate", 1.0} in effects

    {_, effects} =
      sample(state, 3200, %{
        state: 1,
        position: 13.3,
        video_id: "local_file:one",
        focused: false,
        playback_rate: 1.0
      })

    assert {:native, "rate", 0.95} in effects
    refute Enum.any?(effects, &match?({:native, "seek", _}, &1))
  end

  test "uploaded playback keeps hard seeks for large drift and resets speed when pausing" do
    source = %{kind: "local_file", id: "one", name: "Clip", duration: 100.0}
    state = joined(%{playing: true, video_id: "local_file:one", video_source: source}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})

    {state, effects} =
      sample(state, 2000, %{
        state: 1,
        position: 2,
        video_id: "local_file:one",
        focused: false,
        playback_rate: 1.05
      })

    assert {:native, "seek", 11.85} in effects
    assert {:native, "rate", 1.0} in effects

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot:
          snapshot(%{
            revision: 2,
            video_id: "local_file:one",
            video_source: source,
            position: 11.85,
            playing: false,
            server_time_ms: 3000
          })
      })

    {_, effects} =
      sample(state, 3000, %{
        state: 1,
        position: 11.85,
        video_id: "local_file:one",
        focused: false,
        playback_rate: 1.05
      })

    assert {:native, "rate", 1.0} in effects
  end

  test "an explicit small uploaded-video seek still seeks immediately" do
    source = %{kind: "local_file", id: "one", name: "Clip", duration: 100.0}
    state = joined(%{playing: true, video_id: "local_file:one", video_source: source}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})

    {state, _} =
      sample(state, 2000, %{state: 1, position: 11.85, video_id: "local_file:one", focused: false})

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot:
          snapshot(%{
            revision: 2,
            video_id: "local_file:one",
            video_source: source,
            position: 12.1,
            playing: true,
            server_time_ms: 2850
          })
      })

    {_, effects} =
      sample(state, 2100, %{state: 1, position: 11.95, video_id: "local_file:one", focused: false})

    assert Enum.any?(effects, fn
             {:native, "seek", position} -> abs(position - 12.2) < 0.001
             _ -> false
           end)
  end

  test "an uploaded room resume does not wait behind the previous pause retry timer" do
    source = %{kind: "local_file", id: "one", name: "Clip", duration: 100.0}
    state = joined(%{playing: false, video_id: "local_file:one", video_source: source}, "guest")
    {state, _} = PlaybackState.event(state, :enable, %{})

    {state, effects} =
      sample(state, 2000, %{state: 1, position: 10, video_id: "local_file:one", focused: false})

    assert {:native, "pause", nil} in effects
    assert state.last_transport == 2000

    {state, _} =
      sample(state, 2100, %{state: 2, position: 10, video_id: "local_file:one", focused: false})

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot:
          snapshot(%{
            revision: 2,
            video_id: "local_file:one",
            video_source: source,
            position: 10,
            playing: true,
            server_time_ms: 2950
          })
      })

    {_, effects} =
      sample(state, 2200, %{state: 2, position: 10, video_id: "local_file:one", focused: false})

    assert {:native, "play", nil} in effects
  end

  test "Replay acknowledgements cannot turn a stale ended sample into another room-wide stop" do
    state = joined(%{playing: true})
    {state, [{:control, _, ended_request}]} = sample(state, 2000, %{state: 0, position: 100})
    ended = snapshot(%{revision: 2, position: 100, playing: false, server_time_ms: 2850})

    {state, _} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: ended_request,
        status: "ok",
        result: ended
      })

    {state, _} = PlaybackState.event(state, :toggle, %{})
    request = state.pending.id
    replay = snapshot(%{revision: 3, position: 0, playing: true, server_time_ms: 2950})

    {state, _} =
      PlaybackState.event(state, :control_result, %{
        generation: 1,
        request: request,
        status: "ok",
        result: replay
      })

    {_, effects} = sample(state, 2100, %{state: 0, position: 100})
    refute Enum.any?(effects, &match?({:control, _, _}, &1))
  end

  test "local audio preferences survive reconnect and retry generations" do
    state = joined()
    {state, _} = PlaybackState.event(state, :volume, %{volume: 25})
    {state, _} = PlaybackState.event(state, :mute, %{})

    {state, _} =
      PlaybackState.event(state, :stopped, %{generation: 2, room_generation: 2, mode: "recover"})

    {state, _} =
      PlaybackState.event(state, :joined, %{
        generation: 3,
        room_generation: 3,
        self_id: "host",
        snapshot: snapshot()
      })

    assert PlaybackState.view(state).volume == 25
    assert PlaybackState.view(state).muted
  end

  test "seek preview survives playback ticks and a delayed commit cannot cross revisions" do
    {state, _} = sample(joined(), 2000)
    {state, []} = PlaybackState.event(state, :preview_seek, %{position: 40})
    {state, _} = sample(state, 2100)
    assert PlaybackState.view(state).position == 40
    assert state.pending == nil

    {committed, effects} =
      PlaybackState.event(state, :seek, %{position: 40, authority_revision: 1, revision: 1})

    assert committed.preview == nil
    assert [{:control, %{op: "seek", position: 40}, _}] = effects
    newer = snapshot(%{revision: 2, video_id: "aqz-KE-bpKQ"})

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{room_generation: 1, snapshot: newer})

    {state, effects} =
      PlaybackState.event(state, :seek, %{position: 40, authority_revision: 1, revision: 1})

    assert state.preview == nil
    assert effects == []
  end

  test "an obsolete seek on the same video releases its preview without sending a command" do
    {state, _} = sample(joined(), 2000)
    {state, _} = PlaybackState.event(state, :preview_seek, %{position: 40})

    {state, _} =
      PlaybackState.event(state, :room_snapshot, %{
        room_generation: 1,
        snapshot: snapshot(%{revision: 2, position: 20})
      })

    {state, effects} =
      PlaybackState.event(state, :seek, %{position: 40, authority_revision: 1, revision: 1})

    assert state.preview == nil
    assert PlaybackState.view(state).position == 20
    assert effects == []
  end

  test "errored and unsupported players never publish inferred playback changes" do
    for attrs <- [%{error: "unavailable"}, %{live: true}] do
      {state, _} = sample(joined(%{playing: true}), 2000, %{state: 1, position: 11.85})
      {state, _} = sample(state, 2100, Map.merge(%{state: 2, position: 30}, attrs))
      {state, effects} = sample(state, 2400, Map.merge(%{state: 2, position: 30}, attrs))
      assert state.pending == nil
      refute Enum.any?(effects, &match?({:control, _, _}, &1))
    end
  end

  test "ended players do not repeatedly seek the difference between duration and the final frame" do
    for playing <- [true, false] do
      state = joined(%{position: 100, playing: playing}, "guest")
      {state, _} = PlaybackState.event(state, :enable, %{})
      {_, effects} = sample(state, 2000, %{state: 0, position: 99.66, duration: 100})
      refute Enum.any?(effects, &match?({:native, _, _}, &1))
    end
  end

  test "fresh snapshots wait for a fresh player sample and project from their own timestamp" do
    {state, _} = sample(joined(%{playing: true}, "guest"), 2000, %{state: 1, position: 11.85})
    {state, _} = PlaybackState.event(state, :enable, %{})
    newer = snapshot(%{revision: 2, position: 30, playing: true, server_time_ms: 5000})

    {state, effects} =
      PlaybackState.event(state, :room_snapshot, %{room_generation: 1, snapshot: newer})

    assert effects == []
    assert PlaybackState.view(state).timeline_at == 4150
    assert PlaybackState.view(state).position == 30
    {_, effects} = sample(state, 4200, %{state: 1, position: 12, focused: false})
    assert Enum.any?(effects, &match?({:native, "seek", _}, &1))
  end

  test "unmeasured server clocks never inflate the initial displayed position" do
    {state, _} =
      PlaybackState.event(PlaybackState.new("room"), :joined, %{
        generation: 1,
        room_generation: 1,
        self_id: "guest",
        snapshot: snapshot(%{playing: true, server_time_ms: -500_000_000})
      })

    assert PlaybackState.view(state).position == 10
  end

  test "hidden muted playback defers correction and visibility recalibrates with a slower reply" do
    {state, _} = sample(joined(%{playing: true}, "guest"), 2000, %{state: 1, position: 11.85})
    {state, _} = PlaybackState.event(state, :enable, %{})

    {state, effects} =
      sample(state, 3000, %{state: 1, position: 11.85, hidden: true, muted: true, focused: false})

    refute Enum.any?(effects, &match?({:native, _, _}, &1))
    previous_request = state.snapshot_request
    {state, _} = PlaybackState.event(state, :visible, %{visible: true})
    refute state.calibrated
    refute state.snapshot_request == previous_request

    {state, effects} =
      PlaybackState.event(state, :snapshot_result, %{
        request: state.snapshot_request,
        status: "ok",
        sent_at_ms: 4000,
        received_at_ms: 4500,
        result: snapshot(%{position: 10, playing: true, server_time_ms: 5000})
      })

    assert state.calibrated
    assert state.best_rtt == 100
    assert effects == []

    {_, effects} =
      sample(state, 4600, %{state: 1, position: 11.85, hidden: false, focused: false})

    assert Enum.any?(effects, &match?({:native, "seek", _}, &1))
  end
end
