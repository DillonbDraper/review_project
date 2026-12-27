defmodule ReviewProjectWeb.Hologram.DrawingState do
  @moduledoc "Drawing workflow and save-first recovery policy, independent of browser resources."
  alias ReviewProject.ReplayTimeline
  alias ReviewProject.Rooms.{DrawingGeometry, DrawingRules}
  alias ReviewProjectWeb.Hologram.PlaybackState

  def new do
    %{
      active: nil,
      revision: 0,
      epoch: nil,
      source_id: nil,
      owner: false,
      permitted: false,
      self_id: nil,
      solo: false,
      connection_generation: 0,
      serial: 0,
      pending: nil,
      queue: [],
      continuation: nil,
      tool: "pencil",
      color: "#ff0000",
      error: "",
      failed: nil,
      saved: %{}
    }
  end

  def context(state, playback) do
    source = playback.desired && Map.get(playback.desired, :video_source)
    source_id = source && source.id
    epoch = playback.desired && playback.desired.epoch
    solo = PlaybackState.solo?(playback)

    owner =
      solo or
        (playback.desired != nil and
           Enum.any?(
             Map.get(playback.desired, :seats, []),
             &(&1.id == playback.self_id and Map.get(&1, :role) in [:owner, "owner"])
           ))

    state =
      if state.source_id != source_id or state.epoch != epoch,
        do: %{
          new()
          | connection_generation: state.connection_generation,
            color: state.color,
            revision: if(state.epoch == epoch, do: state.revision, else: 0)
        },
        else: state

    permitted =
      playback.connected and
        (owner or
           (playback.desired != nil and
              Enum.any?(Map.get(playback.desired, :seats, []), fn seat ->
                seat.id == playback.self_id and get_in(seat, [:permissions, :drawing]) == true
              end)))

    state =
      if state.permitted and not permitted,
        do: %{state | queue: [], pending: nil, failed: nil, error: "", continuation: nil},
        else: state

    %{
      state
      | source_id: source_id,
        epoch: epoch,
        solo: solo,
        owner: owner and playback.connected,
        permitted: permitted,
        self_id: playback.self_id
    }
  end

  def supported?(playback),
    do: get_in(playback.desired || %{}, [:video_source, :kind]) in ["local_file", "slippi_replay"]

  defp editing?(state) do
    draft = state.active

    draft != nil and draft.editing and
      (state.solo or not Map.has_key?(draft, :editors) or state.self_id in draft.editors)
  end

  def view(state, playback) do
    draft = state.active

    aligned =
      draft != nil and playback.sample.ready and playback.sample.state in [0, 2, 5] and
        not playback.desired.playing and
        abs(playback.sample.position - draft.position) <= DrawingRules.alignment_tolerance() and
        (draft.frame_index == nil or Map.get(playback.sample, :frame_index) == draft.frame_index)

    enabled =
      aligned and (state.permitted or state.owner) and editing?(state) and state.error == "" and
        state.continuation == nil and length(state.queue) < 192

    # Stroke batches continue while the host draws. Only lifecycle requests
    # disable toolbar actions; Save queues behind any outstanding batches.
    pending = if state.pending, do: [state.pending.operation], else: []

    busy =
      state.continuation != nil or
        Enum.any?(pending ++ state.queue, &(&1.op in ["begin", "reopen", "commit", "discard"]))

    %{
      drawing_supported: supported?(playback),
      drawing_youtube:
        get_in(playback.desired || %{}, [:video_source, :kind]) == "youtube" or
          (playback.desired != nil and playback.desired.video_id != nil and
             not supported?(playback)),
      drawing_owner: state.permitted or state.owner,
      drawing_active: draft != nil,
      drawing_editing: editing?(state),
      drawing_input: enabled,
      drawing_visible: aligned,
      drawing_tool: state.tool,
      drawing_color: state.color,
      drawing_busy: busy and state.error == "",
      drawing_leave_prompt: state.error != "" and leaving?(state),
      drawing_error: state.error,
      drawing_timestamp: if(draft, do: timestamp(draft.position), else: ""),
      drawing_status:
        cond do
          not supported?(playback) ->
            "Drawing is available for shared videos and Slippi replays. YouTube drawing is disabled."

          not state.permitted and not state.owner ->
            "Drawing is disabled for you by the host."

          state.error != "" ->
            "Your draft is kept. Retry saving or discard it."

          draft != nil and not aligned ->
            "Waiting for the paused player to align…"

          editing?(state) ->
            "Draw over the paused media. Save keeps playback paused."

          true ->
            "Choose a tool to pause and draw."
        end
    }
  end

  def moving?(state, playback, sample) do
    state.active != nil and state.continuation == nil and
      field(sample, :generation) == playback.generation and field(sample, :ready) == true and
      playback.desired != nil and field(sample, :video_id) == playback.desired.video_id and
      view(state, playback).drawing_visible and
      (field(sample, :state) == 1 or
         abs(field(sample, :position) - state.active.position) >
           DrawingRules.alignment_tolerance())
  end

  def begin_position(position, nil), do: position
  def begin_position(_position, frame), do: ReplayTimeline.position(frame)
  defp field(map, key), do: Map.get(map, key, Map.get(map, Atom.to_string(key)))

  def timestamp(position) do
    ms = round(position * 1000)

    Integer.to_string(div(ms, 60_000))
    |> String.pad_leading(2, "0")
    |> Kernel.<>(
      ":" <>
        String.pad_leading(Integer.to_string(div(rem(ms, 60_000), 1000)), 2, "0") <>
        "." <> String.pad_leading(Integer.to_string(rem(ms, 1000)), 3, "0")
    )
  end

  def receive_sync(state, payload) do
    # Replies and channel broadcasts describe the same immutable revision.
    # Reapplying a duplicate after a save continuation closed the overlay would
    # reopen it and mistake the resumed player for new native input.
    if payload.epoch == state.epoch and payload.revision > state.revision do
      replaced =
        state.active != nil and (payload.drawing == nil or payload.drawing.id != state.active.id)

      # A peer can move the timeline while we have stroke batches in flight.
      state =
        if replaced and state.continuation == nil and state.pending != nil and
             state.pending.operation.op == "update",
           do: %{state | queue: [], pending: nil, failed: nil, error: ""},
           else: state

      %{state | active: payload.drawing, revision: payload.revision}
    else
      state
    end
  end

  def enqueue(state, operation, playback) do
    if (state.owner or state.permitted) and supported?(playback) and state.error == "" and
         length(state.queue) < 256 do
      pump(%{state | queue: state.queue ++ [operation]}, playback)
    else
      {state, []}
    end
  end

  defp leaving?(state), do: state.continuation != nil and state.continuation.event == :leave

  # Leave supersedes an earlier action (for example, a failed seek). Drain any
  # stroke batches before committing, including batches that still need a retry.
  def barrier(state, %{event: :leave} = leave, playback) do
    cond do
      state.pending != nil or (state.error != "" and state.failed != nil) ->
        {%{state | continuation: leave}, []}

      not editing?(state) or not state.permitted ->
        {%{state | continuation: nil}, [{:continue, leave}]}

      state.error != "" ->
        {%{state | continuation: leave}, []}

      true ->
        enqueue(%{state | continuation: leave}, %{op: "commit", commit_id: nil}, playback)
    end
  end

  def barrier(state, continuation, playback) do
    cond do
      state.error != "" ->
        {state, []}

      not editing?(state) and state.pending == nil and state.queue == [] ->
        {state, [{:continue, continuation}]}

      state.continuation != nil ->
        {state, []}

      true ->
        operation = %{op: "commit", commit_id: nil}
        enqueue(%{state | continuation: continuation}, operation, playback)
    end
  end

  def result(state, params, playback) do
    if state.pending != nil and state.pending.request == params.request do
      if params.status == "ok" do
        operation = state.pending.operation
        state = receive_sync(state, params.result)
        state = %{state | pending: nil, failed: nil, error: ""}
        settled = settled_preview(operation)

        {state, effects} =
          cond do
            state.continuation != nil and
                (operation.op == "commit" or (operation.op == "discard" and leaving?(state))) ->
              next = state.continuation
              {%{state | active: nil, continuation: nil, queue: []}, [{:continue, next}]}

            leaving?(state) and state.queue == [] ->
              barrier(state, state.continuation, playback)

            true ->
              pump(state, playback)
          end

        {state, settled ++ effects}
      else
        {%{
           state
           | failed: state.pending.operation,
             pending: nil,
             error: "Drawing could not be saved or synchronized. Your draft is kept."
         }, [{:pause}]}
      end
    else
      {state, []}
    end
  end

  def retry(state, playback) do
    if state.failed do
      # Sync first after rejected revisions. An uncertain commit retries its UUID.
      pump(%{state | error: "", queue: [state.failed | state.queue], failed: nil}, playback)
    else
      enqueue(%{state | error: ""}, %{op: "commit", commit_id: nil}, playback)
    end
  end

  def discard(state, playback) do
    state = %{state | error: "", failed: nil, queue: [], continuation: nil}
    enqueue(state, %{op: "discard"}, playback)
  end

  def leave_choice(state, choice, playback) do
    if leaving?(state) and state.error != "" do
      case choice do
        :stay ->
          {%{state | continuation: nil}, [:cancel_leave]}

        :retry ->
          retry(state, playback)

        :discard ->
          # A failed begin or an already acknowledged save can leave no editor
          # to discard. Never send a discard against somebody else's draft.
          if editing?(state) do
            enqueue(%{state | error: "", failed: nil, queue: []}, %{op: "discard"}, playback)
          else
            {%{state | continuation: nil}, [{:continue, state.continuation}]}
          end
      end
    else
      {state, []}
    end
  end

  defp pump(%{pending: nil, queue: [operation | rest]} = state, playback) do
    if state.solo do
      {state, effects} =
        local(%{state | queue: rest, revision: state.revision + 1}, operation, playback)

      {state, more} = pump(state, playback)
      {state, effects ++ more}
    else
      request = state.serial + 1

      state = %{
        state
        | serial: request,
          queue: rest,
          pending: %{request: request, operation: operation}
      }

      payload =
        Map.merge(operation, %{
          epoch: state.epoch,
          source_id: state.source_id,
          connection_generation: state.connection_generation,
          authority_revision: playback.desired.authority_revision,
          revision: playback.desired.revision,
          draft_id: state.active && state.active.id,
          drawing_revision: state.revision
        })

      {state, [{:request, payload, request}]}
    end
  end

  defp pump(state, _), do: {state, []}

  defp local(state, %{op: "begin"} = op, _) do
    active =
      state.active ||
        %{
          id: op.id,
          epoch: state.epoch,
          source_id: state.source_id,
          position: op.position,
          frame_index: op.frame_index,
          geometry: op.geometry,
          elements: [],
          preview: nil,
          edit_revision: 0,
          editing: true,
          history: [],
          saved_elements: nil
        }

    {%{state | active: %{active | editing: true}}, [{:local_pause, active.position}]}
  end

  defp local(state, %{op: "update", mutation: mutation} = operation, _) do
    case DrawingGeometry.update(state.active, stringify(mutation)) do
      {:ok, active} -> {%{state | active: active}, settled_preview(operation)}
      _ -> {%{state | error: "Drawing limit reached. Undo or discard this draft."}, [{:pause}]}
    end
  end

  defp local(state, %{op: "commit"}, _) do
    active =
      state.active &&
        %{
          state.active
          | editing: false,
            saved_elements: state.active.elements,
            preview: nil,
            history: []
        }

    saved = if active, do: Map.put(state.saved, active.id, active), else: state.saved

    if state.continuation do
      {%{state | active: nil, saved: saved, continuation: nil}, [{:continue, state.continuation}]}
    else
      {%{state | active: active, saved: saved}, []}
    end
  end

  defp local(state, %{op: "discard"}, _) do
    active =
      state.active && state.active.saved_elements &&
        %{
          state.active
          | elements: state.active.saved_elements,
            preview: nil,
            history: [],
            editing: false
        }

    {%{state | active: active}, []}
  end

  defp stringify(map) when is_map(map),
    do:
      Map.new(map, fn {k, v} -> {if(is_atom(k), do: Atom.to_string(k), else: k), stringify(v)} end)

  defp stringify(list) when is_list(list), do: Enum.map(list, &stringify/1)
  defp stringify(value), do: value

  # A finished eraser can be accepted without adding geometry (an empty draft).
  # Retire its local preview by ID even when no canonical element contains it.
  defp settled_preview(%{op: "update", mutation: mutation}) do
    id = field(mutation, :id)

    if field(mutation, :op) == "finish" and is_binary(id),
      do: [{:settle_preview, id}],
      else: []
  end

  defp settled_preview(_), do: []
end
