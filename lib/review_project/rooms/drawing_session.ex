defmodule ReviewProject.Rooms.DrawingSession do
  @moduledoc "Collaborative drawing lifecycle, separate from the playback revision."
  alias ReviewProject.ReplayTimeline

  alias ReviewProject.Rooms.{
    ChatRoomMessage,
    DrawingDraft,
    DrawingGeometry,
    Permissions,
    Store,
    Timeline
  }

  def sync(state) do
    drawing =
      state.drawing &&
        state.drawing
        |> Map.take([
          :id,
          :epoch,
          :source_id,
          :position,
          :frame_index,
          :geometry,
          :elements,
          :editors,
          :editing,
          :edit_revision
        ])
        |> Map.merge(%{
          previews: Map.values(state.drawing.previews),
          preview: List.first(Map.values(state.drawing.previews))
        })

    %{epoch: state.epoch, revision: state.drawing_revision, drawing: drawing}
  end

  def request(state, _member, %{"op" => "sync"}), do: {:ok, state, sync(state)}

  def request(state, member, params) do
    params = Map.put(params, :author, member.seat.id)

    with :ok <- authorize(state, member, params) do
      if mutation_retry?(state, params) or retry?(state, params) do
        {:ok, state, sync(state)}
      else
        case operate(state, params) do
          {:ok, next, payload} ->
            token = params["mutation_id"]

            receipts =
              if is_binary(token) and byte_size(token) <= 64,
                do: Map.put(next.drawing_receipts, {member.seat.id, token}, signature(params)),
                else: next.drawing_receipts

            receipts =
              if map_size(receipts) > 256,
                do: %{{member.seat.id, token} => signature(params)},
                else: receipts

            {:ok, %{next | drawing_receipts: receipts}, payload}

          error ->
            error
        end
      end
    end
  end

  defp authorize(state, member, params) do
    source = state.timeline.video_source

    cond do
      member.seat.slot != 0 and
          (params["op"] == "reopen" or
             not Permissions.for_seat(state.room, member.seat)["drawing"]) ->
        {:error, :host_only}

      params["epoch"] != state.epoch ->
        {:error, :stale_epoch}

      params["connection_generation"] != member.seat.connection_generation ->
        {:error, :stale_connection}

      params["authority_revision"] != state.authority_revision ->
        {:error, :stale_authority}

      params["revision"] != state.timeline.revision and not simultaneous_begin?(state, params) ->
        {:error, :stale_revision}

      is_nil(source) or source.kind not in ["local_file", "slippi_replay"] ->
        {:error, :drawing_unsupported}

      params["source_id"] != source.id ->
        {:error, :stale_source}

      params["drawing_revision"] != state.drawing_revision and not concurrent?(state, params) and
        not retry?(state, params) and
          not mutation_retry?(state, params) ->
        {:error, :stale_drawing}

      state.timeline.playing and params["op"] not in ["begin", "reopen"] ->
        {:error, :drawing_requires_pause}

      true ->
        :ok
    end
  end

  defp simultaneous_begin?(%{drawing: %{editing: true}} = state, %{
         "op" => "begin",
         "revision" => rev
       }),
       do: is_integer(rev) and rev >= 0 and rev == state.timeline.revision - 1

  defp simultaneous_begin?(_, _), do: false

  defp concurrent?(%{drawing: draft} = state, %{"drawing_revision" => rev} = params)
       when is_integer(rev) and rev >= 0 and rev < state.drawing_revision and not is_nil(draft) do
    (params["op"] == "begin" and draft.editing) or
      (params["draft_id"] == draft.id and params.author in draft.editors and
         params["op"] in ["update", "commit", "discard"])
  end

  defp concurrent?(_, _), do: false

  defp signature(params),
    do:
      Map.take(params, [
        "draft_id",
        "op",
        "id",
        "position",
        "frame_index",
        "geometry",
        "mutation",
        "commit_id",
        "connection_generation"
      ])

  defp mutation_retry?(state, params) do
    token = params["mutation_id"]

    is_binary(token) and
      Map.get(state.drawing_receipts, {params.author, token}) == signature(params)
  end

  defp retry?(%{drawing: %{last_commit: commit}}, %{"op" => "commit", "commit_id" => commit}),
    do: true

  defp retry?(_, _), do: false

  defp operate(%{drawing: %{operations: ops} = draft} = state, %{"op" => "begin"} = params)
       when draft.editing or ops != [] do
    state = changed(%{state | drawing: DrawingDraft.join(draft, params.author)})
    {:ok, state, reply(state, true)}
  end

  defp operate(state, %{"op" => "begin"} = params) do
    with {:ok, geometry} <- DrawingGeometry.reference(params["geometry"]),
         {:ok, id} <- Ecto.UUID.cast(params["id"]),
         {:ok, position, frame} <- position(state, anchor(state, params)) do
      same =
        state.drawing &&
          (state.drawing.id == id or abs(state.drawing.position - position) < 0.001)

      draft =
        if same do
          state.drawing
        else
          %{
            id: id,
            epoch: state.epoch,
            source_id: state.timeline.video_source.id,
            position: position,
            frame_index: frame,
            geometry: geometry,
            elements: [],
            preview: nil,
            history: [],
            saved_elements: nil,
            edit_revision: 0,
            editing: true,
            last_commit: nil
          }
        end

      draft = draft |> DrawingDraft.new() |> DrawingDraft.join(params.author)

      {:ok, timeline} =
        Timeline.command(
          state.timeline,
          %{"op" => "set_playback", "position" => draft.position, "playing" => false},
          state.clock.()
        )

      state = changed(%{state | timeline: timeline, drawing: draft})
      {:ok, state, reply(state, true)}
    end
  end

  defp operate(state, %{"op" => "reopen", "id" => id}) do
    with {:ok, state} <- save(state),
         {:ok, drawing} <- Store.drawing(state.room.id, id),
         true <-
           drawing.epoch == state.epoch and drawing.source_id == state.timeline.video_source.id do
      draft =
        drawing
        |> Map.from_struct()
        |> Map.take([
          :id,
          :epoch,
          :source_id,
          :position,
          :frame_index,
          :geometry,
          :elements,
          :edit_revision
        ])

      draft =
        Map.merge(draft, %{
          preview: nil,
          history: [],
          saved_elements: drawing.elements,
          editing: false,
          last_commit: nil
        })

      {:ok, timeline} =
        Timeline.command(
          state.timeline,
          %{"op" => "set_playback", "position" => draft.position, "playing" => false},
          state.clock.()
        )

      state = changed(%{state | timeline: timeline, drawing: DrawingDraft.new(draft)})
      {:ok, state, reply(state, true)}
    else
      false -> {:error, :source_unavailable}
      error -> error
    end
  end

  defp operate(
         %{drawing: %{editing: true} = draft} = state,
         %{
           "op" => "update",
           "mutation" => mutation
         } = params
       ) do
    with :ok <- editor(draft, params),
         {:ok, draft} <- DrawingDraft.update(draft, params.author, mutation) do
      state = changed(%{state | drawing: draft})
      {:ok, state, reply(state)}
    end
  end

  defp operate(state, %{"op" => "commit", "commit_id" => id} = params) do
    with {:ok, _} <- Ecto.UUID.cast(id),
         :ok <- editor(state.drawing, params),
         {:ok, state} <- save(state, id, params.author) do
      {:ok, state, reply(state)}
    else
      :error -> {:error, :invalid_operation}
      error -> error
    end
  end

  defp operate(state, %{"op" => "discard"} = params) do
    with :ok <- editor(state.drawing, params) do
      state = changed(%{state | drawing: DrawingDraft.discard(state.drawing, params.author)})
      {:ok, state, reply(state)}
    end
  end

  defp operate(_, _), do: {:error, :invalid_operation}

  defp editor(draft, params) do
    if draft && params.author in draft.editors && params["draft_id"] in [nil, draft.id],
      do: :ok,
      else: {:error, :stale_drawing}
  end

  # A drawing-only grant authorizes pausing, never an arbitrary seek.
  defp anchor(state, params) do
    id = params.author

    if state.controller_id == id or
         Permissions.for_seat(state.room, state.members[id].seat)["playback"] do
      params
    else
      timeline = Timeline.snapshot(state.timeline, state.clock.())
      source = timeline.video_source

      if source.kind == "slippi_replay" do
        frame = ReplayTimeline.frame_at(timeline.position, source.duration)
        Map.merge(params, %{"position" => ReplayTimeline.position(frame), "frame_index" => frame})
      else
        Map.merge(params, %{"position" => timeline.position, "frame_index" => nil})
      end
    end
  end

  defp position(state, params) do
    source = state.timeline.video_source
    value = params["position"]
    frame = params["frame_index"]
    duration = Map.get(source, :duration, 1_000_000)

    cond do
      not is_number(value) or value < 0 or value > min(duration, 1_000_000) ->
        {:error, :invalid_position}

      source.kind == "slippi_replay" and
          (not is_integer(frame) or frame < 0 or frame >= ceil(duration * ReplayTimeline.fps()) or
             ReplayTimeline.frame(value) != frame) ->
        {:error, :invalid_position}

      source.kind == "local_file" and frame != nil ->
        {:error, :invalid_position}

      true ->
        {:ok, value * 1.0, frame}
    end
  end

  def save(state), do: save(state, Ecto.UUID.generate(), nil)

  defp save(%{drawing: %{operations: [], editing: false}} = state, _, nil), do: {:ok, state}

  defp save(%{drawing: draft} = state, commit_id, author) when not is_nil(draft) do
    # In-progress previews are deliberately not durable. Only completed strokes save.
    case Store.save_drawing(state.room.id, draft, commit_id) do
      {:ok, %{drawing: drawing, message: message}} ->
        next =
          if author,
            do: DrawingDraft.leave(draft, author),
            else: %{draft | editors: [], editing: false, previews: %{}}

        next = if next, do: DrawingDraft.checkpoint(%{next | last_commit: commit_id}, drawing)
        state = changed(%{state | drawing: next})

        if message,
          do: notify(state, :room_chat_message, ChatRoomMessage.public_payload(message, drawing))

        {:ok, state}

      error ->
        error
    end
  end

  defp save(state, _, _), do: {:ok, state}

  def save_and_hide(state) do
    with {:ok, state} <- save(state) do
      {:ok, hide(state)}
    end
  end

  def hide(%{drawing: nil} = state), do: state
  def hide(state), do: changed(%{state | drawing: nil})

  def depart(%{drawing: nil} = state, _), do: state

  def depart(%{drawing: draft} = state, id) do
    if id in draft.editors,
      do: changed(%{state | drawing: DrawingDraft.leave(draft, id)}),
      else: state
  end

  defp reply(state, playback \\ false) do
    if playback,
      do: Map.put(sync(state), :playback, Timeline.snapshot(state.timeline, state.clock.())),
      else: sync(state)
  end

  defp changed(state) do
    state = %{state | drawing_revision: state.drawing_revision + 1}
    notify(state, :room_drawing, sync(state))
    state
  end

  defp notify(state, event, payload) do
    for {_id, member} <- state.members, member.pid, do: send(member.pid, {event, payload})
  end
end
