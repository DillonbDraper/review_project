defmodule ReviewProjectWeb.Hologram.ConferenceBrowser do
  @moduledoc "Elixir browser API calls. Only scoped handles and plain data cross the JS bridge."
  use Hologram.JS
  alias ReviewProjectWeb.Hologram.ConferenceState

  js_import from: "../../../assets/js/conference_native.mjs", as: :Native
  js_import from: "../../../assets/js/room_browser.mjs", as: :Browser

  def invalidate(minimum) do
    JS.call(:Native, :invalidate, [minimum]) || minimum + 1
  end

  def supported?, do: JS.call(:Native, :supported, []) == true

  def perform(state, effect) do
    if JS.call(:Native, :current, [state.generation]), do: execute(state, effect), else: []
  end

  # This action's reply is ephemeral. Only the opaque handle is saved in
  # Hologram state; credentials never enter page snapshots or component state.
  def retain_ice(state, params) do
    fallback = params.status != "ok"

    if fallback and state.ice_ready do
      {:ice_failed, %{request: params.request}}
    else
      group = "ice:#{params.request}"
      servers = if fallback, do: [], else: params.result.servers
      result = sync(state, group, %{op: "keep", value: %{iceServers: servers}})

      if result.status == "ok" do
        {:ice_ready,
         %{
           request: params.request,
           group: group,
           ref: result.result,
           fallback: fallback,
           refresh_after: if(fallback, do: nil, else: params.result.refresh_after)
         }}
      else
        {:ice_failed, %{request: params.request}}
      end
    end
  end

  def sync_audio(state) do
    if JS.call(:Native, :current, [state.generation]) do
      mic = state.microphone

      if mic.group do
        JS.call(:Native, :monitor, [mic.group, mic.stream, mic.active, %{}])
      end

      for seat <- state.seats, Map.has_key?(state.peers, seat.id) do
        peer = state.peers[seat.id]
        allowed = ConferenceState.allowed?(seat)
        JS.call(:Native, :restrict, [peer.group, allowed])
        active = allowed and peer.connected and Map.get(seat.conference, :microphone, false)
        JS.call(:Native, :monitor, [peer.group, peer.stream, active, %{peer: peer.id}])
      end
    end
  end

  defp execute(_state, {:close, nil}), do: []

  defp execute(_state, {:close, group}) do
    JS.call(:Native, :close, [group])
    []
  end

  defp execute(state, {:later, group, key, delay, metadata}) do
    JS.call(:Native, :later, [state.generation, group, key, delay, metadata])
    []
  end

  defp execute(state, {:cancel_timer, group, key}) do
    JS.call(:Native, :cancel, [state.generation, group, key])
    []
  end

  defp execute(_state, {:peer_job, id, group, job}),
    do: [{:peer_job, %{peer: id, group: group, job: job}}]

  defp execute(state, {:fetch_ice, request}) do
    push(
      state,
      "conference_ice",
      %{epoch: state.epoch, connection_generation: state.connection_generation},
      :ice_result,
      %{request: request}
    )

    []
  end

  defp execute(state, {:reset_peer, id}) do
    peer = state.peers[id]

    push(state, "conference_reset", envelope(state, peer), :reset_result, %{
      peer: id,
      group: peer.group
    })

    []
  end

  defp execute(state, {:publish, payload}) do
    push(state, "conference_state", payload, :published, %{})
    []
  end

  defp execute(state, {:signal, id, data}) do
    peer = state.peers[id]

    if peer do
      payload = Map.put(envelope(state, peer), :data, data)

      push(state, "conference_signal", payload, :signaled, %{group: peer.group})
    end

    []
  end

  defp execute(state, {:capture, device}) do
    constraints = %{audio: %{echoCancellation: true}, video: false}

    run(state, device.group, call("mediaDevices", "getUserMedia", [constraints]), %{
      event: "capture"
    })

    []
  end

  defp execute(state, {:adopt_capture, device, stream}) do
    group = device.group
    tracks = value(state, group, call(stream, "getTracks", []))

    track =
      Enum.find(
        tracks,
        &(read(state, group, &1, ["kind"]) == "audio" and
            read(state, group, &1, ["readyState"]) == "live")
      )

    for other <- tracks, other != track, do: sync(state, group, call(other, "stop", []))

    result =
      if track do
        for event <- ["ended", "mute", "unmute"],
            do: listen(state, group, track, event, [], %{event: event})

        ok(%{stream: stream, track: track, active: active?(state, group, track)})
      else
        %{status: "error", name: "NotFoundError", result: nil}
      end

    reply(state, group, %{event: "device_ready"}, result)
  end

  defp execute(state, {:device_status, device}) do
    reply(
      state,
      device.group,
      %{event: "device_status"},
      ok(active?(state, device.group, device.track))
    )
  end

  defp execute(state, {:peer_native, id, token, operation, args}) do
    peer = state.peers[id]
    metadata = %{event: "operation", peer: id, token: token}
    peer_operation(state, peer, operation, args, metadata)
  end

  defp execute(state, {:connection_status, id}) do
    peer = state.peers[id]
    connected = read(state, peer.group, peer.pc, ["connectionState"])
    reply(state, peer.group, %{event: "connection_status", peer: id}, ok(connected))
  end

  defp execute(state, {:attach_track, id, track}) do
    peer = state.peers[id]
    group = peer.group

    if read(state, group, track, ["kind"]) == "audio" do
      tracks = value(state, group, call(peer.stream, "getAudioTracks", []))

      for old <- tracks,
          old != track,
          do: sync(state, group, call(peer.stream, "removeTrack", [old]))

      if track not in tracks, do: sync(state, group, call(peer.stream, "addTrack", [track]))

      if peer.audio == nil do
        audio = value(state, group, call("document", "createElement", ["audio"]))
        sync(state, group, %{op: "set", ref: audio, property: "autoplay", value: true})
        sync(state, group, %{op: "set", ref: audio, property: "srcObject", value: peer.stream})
        root = value(state, group, call("document", "getElementById", ["conference-audio"]))
        if root, do: sync(state, group, call(root, "append", [audio]))
        reply(state, group, %{event: "audio", peer: id}, ok(audio))
      else
        execute(state, {:play, id})
      end
    else
      sync(state, group, call(track, "stop", []))
      []
    end
  end

  defp execute(state, {:play, id}) do
    peer = state.peers[id]
    run(state, peer.group, call(peer.audio, "play", []), %{event: "play", peer: id})
    []
  end

  defp peer_operation(state, peer, :create, _args, metadata) do
    group = peer.group

    with %{status: "ok", result: pc} <-
           sync(state, group, %{op: "new", type: "RTCPeerConnection", args: [state.ice_ref]}),
         %{status: "ok", result: stream} <-
           sync(state, group, %{op: "new", type: "MediaStream", args: []}) do
      # Firefox may leave an receive-only answer without an ICE
      # transport. A negotiated, unused channel keeps receive-only pairs alive;
      # it carries no application data and closes with its peer connection.
      sync(
        state,
        group,
        call(pc, "createDataChannel", ["conference", %{negotiated: true, id: 0}])
      )

      for {event, name, fields} <- [
            {"icecandidate", "ice", ["candidate"]},
            {"track", "track", ["track"]},
            {"negotiationneeded", "negotiate", []},
            {"connectionstatechange", "connection", []}
          ] do
        listen(state, group, pc, event, fields, %{event: name, peer: peer.id})
      end

      # The answerer adopts the offered transceivers before adding local tracks.
      # Precreating its own transceivers caused one-way media in native checks.
      if not peer.polite do
        sync(state, group, call(pc, "addTransceiver", ["audio", %{direction: "recvonly"}]))
      end

      reply(state, group, metadata, ok(%{pc: pc, stream: stream}))
    else
      error -> reply(state, group, metadata, error)
    end
  end

  defp peer_operation(state, peer, :inspect, _args, metadata) do
    result = %{
      remote: read(state, peer.group, peer.pc, ["remoteDescription"]) != nil,
      signaling: read(state, peer.group, peer.pc, ["signalingState"])
    }

    reply(state, peer.group, metadata, ok(result))
  end

  defp peer_operation(state, peer, :configure, _args, metadata),
    do:
      reply(
        state,
        peer.group,
        metadata,
        sync(state, peer.group, call(peer.pc, "setConfiguration", [state.ice_ref]))
      )

  defp peer_operation(state, peer, :restart, _args, metadata),
    do:
      reply(state, peer.group, metadata, sync(state, peer.group, call(peer.pc, "restartIce", [])))

  defp peer_operation(state, peer, :description, _args, metadata) do
    description = read(state, peer.group, peer.pc, ["localDescription"])
    reply(state, peer.group, metadata, ok(%{type: description["type"], sdp: description["sdp"]}))
  end

  defp peer_operation(state, peer, :sync_track, device, metadata) do
    sender = peer.sender

    cond do
      sender == nil and device.track != nil ->
        peer_operation(state, peer, :add_track, device, metadata)

      sender != nil and read(state, peer.group, sender, ["track"]) != device.track ->
        run(
          state,
          peer.group,
          call(sender, "replaceTrack", [device.track]),
          Map.put(metadata, :result_ref, sender)
        )

        []

      true ->
        reply(state, peer.group, metadata, ok(sender))
    end
  end

  defp peer_operation(state, peer, :add_track, device, metadata) do
    if peer.sender,
      do: sync(state, peer.group, call(peer.pc, "removeTrack", [peer.sender]))

    result = sync(state, peer.group, call(peer.pc, "addTrack", [device.track, device.stream]))
    reply(state, peer.group, metadata, result)
  end

  defp peer_operation(state, peer, operation, args, metadata) do
    {method, args} =
      case operation do
        :set_remote -> {"setRemoteDescription", [args]}
        :set_local -> {"setLocalDescription", []}
        :add_candidate -> {"addIceCandidate", [args]}
      end

    run(state, peer.group, call(peer.pc, method, args), metadata)
    []
  end

  defp active?(state, group, track) do
    read(state, group, track, ["enabled"]) and not read(state, group, track, ["muted"]) and
      read(state, group, track, ["readyState"]) == "live"
  end

  defp push(state, event, payload, action, metadata),
    do:
      JS.call(:Browser, :push, [
        event,
        payload,
        "conference-panel",
        action,
        Map.put(metadata, :generation, state.generation)
      ])

  defp envelope(state, peer),
    do: %{
      epoch: state.epoch,
      connection_generation: state.connection_generation,
      conference_generation: state.own.conference.generation,
      to: peer.id,
      to_connection_generation: peer.connection_generation,
      to_conference_generation: peer.conference_generation,
      peer_generation: peer.peer_generation
    }

  defp listen(state, group, ref, event, fields, metadata),
    do: JS.call(:Native, :listen, [state.generation, group, ref, event, fields, metadata])

  defp run(state, group, command, metadata),
    do: JS.call(:Native, :run, [state.generation, group, command, metadata])

  defp sync(state, group, command) do
    result = JS.call(:Native, :sync, [state.generation, group, command])
    %{status: result["status"], result: result["result"], name: result["name"]}
  end

  defp value(state, group, command), do: sync(state, group, command).result
  defp read(state, group, ref, path), do: value(state, group, %{op: "get", ref: ref, path: path})
  defp call(ref, method, args), do: %{op: "call", ref: ref, method: method, args: args}
  defp ok(result), do: %{status: "ok", result: result}

  defp reply(state, group, metadata, result),
    do: [
      {:native_result,
       Map.merge(Map.merge(metadata, result), %{generation: state.generation, group: group})}
    ]
end
