defmodule ReviewProjectWeb.Hologram.DrawingStateTest do
  use ExUnit.Case, async: true
  alias ReviewProjectWeb.Hologram.{DrawingState, PlaybackState}

  defp playback(solo \\ false) do
    %{
      PlaybackState.new(if(solo, do: "", else: "room"))
      | connected: true,
        self_id: "host",
        generation: 1,
        sample: %{
          PlaybackState.new().sample
          | ready: true,
            state: 2,
            position: 2.5,
            frame_index: 150
        },
        desired: %{
          epoch: "epoch",
          video_id: "slippi_replay:source",
          video_source: %{kind: "slippi_replay", id: "source"},
          revision: 1,
          authority_revision: 1,
          playing: false,
          position: 2.5,
          controller_id: "host",
          server_time_ms: 0,
          seats: [%{id: "host", role: "owner"}]
        }
    }
  end

  defp active,
    do: %{
      id: "draft",
      epoch: "epoch",
      source_id: "source",
      position: 2.5,
      frame_index: 150,
      geometry: %{width: 730, height: 600},
      elements: [],
      preview: nil,
      edit_revision: 0,
      editing: true,
      history: [],
      saved_elements: nil
    }

  defp state(pb), do: %{DrawingState.context(DrawingState.new(), pb) | active: active()}

  test "drawing input requires accepted pause and exact local replay frame" do
    pb = playback()
    state = state(pb)
    assert DrawingState.view(state, pb).drawing_input
    refute DrawingState.view(state, %{pb | desired: %{pb.desired | playing: true}}).drawing_input
    refute DrawingState.view(state, %{pb | sample: %{pb.sample | frame_index: 149}}).drawing_input
    refute DrawingState.view(%{state | owner: false, permitted: false}, pb).drawing_input

    refute DrawingState.view(%{state | queue: List.duplicate(%{op: "update"}, 192)}, pb).drawing_input
  end

  test "native movement classification uses one tolerance and rejects stale player samples" do
    pb = playback()
    drawing = state(pb)
    sample = Map.merge(pb.sample, %{generation: pb.generation, video_id: pb.desired.video_id})
    refute DrawingState.moving?(drawing, pb, %{sample | position: 2.52})
    assert DrawingState.moving?(drawing, pb, %{sample | position: 2.55})
    assert DrawingState.moving?(drawing, pb, %{sample | state: 1})
    refute DrawingState.moving?(drawing, pb, %{sample | state: 1, generation: -1})
    refute DrawingState.moving?(drawing, pb, %{sample | state: 1, video_id: "other"})
    assert DrawingState.begin_position(2.51, 150) == 2.5
  end

  test "mutations serialize against drawing revision without blocking playback revision" do
    pb = playback()

    {one, [{:request, first, request}]} =
      DrawingState.enqueue(state(pb), %{op: "update", mutation: %{op: "undo"}}, pb)

    assert first.revision == pb.desired.revision
    refute DrawingState.view(one, pb).drawing_busy
    {two, []} = DrawingState.enqueue(one, %{op: "update", mutation: %{op: "undo"}}, pb)
    assert length(two.queue) == 1
    refute DrawingState.view(two, pb).drawing_busy

    reply = %{
      request: request,
      status: "ok",
      result: %{epoch: "epoch", revision: 1, drawing: active()}
    }

    {three, [{:request, next, _}]} = DrawingState.result(two, reply, pb)
    assert next.drawing_revision == 1
    assert next.revision == pb.desired.revision
    assert three.queue == []
  end

  test "Save stays available during stroke traffic and queues its save after the final batch" do
    pb = playback()

    {drawing, [_]} =
      DrawingState.enqueue(state(pb), %{op: "update", mutation: %{op: "finish"}}, pb)

    refute DrawingState.view(drawing, pb).drawing_busy
    {saving, []} = DrawingState.enqueue(drawing, %{op: "commit", commit_id: "commit"}, pb)
    assert DrawingState.view(saving, pb).drawing_busy

    {_, [{:request, payload, _}]} =
      DrawingState.result(
        saving,
        %{
          request: drawing.pending.request,
          status: "ok",
          result: %{epoch: "epoch", revision: 1, drawing: active()}
        },
        pb
      )

    assert payload.op == "commit"
  end

  test "save failure retains draft, pauses playback and retries the same commit before continuation" do
    pb = playback()
    next = %{event: :seek, params: %{position: 10}}
    {state, [{:request, _, request}]} = DrawingState.barrier(state(pb), next, pb)
    state = put_in(state.pending.operation.commit_id, "commit")
    {failed, [{:pause}]} = DrawingState.result(state, %{request: request, status: "timeout"}, pb)
    assert failed.active == active()
    assert failed.continuation == next
    assert failed.error != ""
    {retry, [{:request, payload, request}]} = DrawingState.retry(failed, pb)
    assert payload.commit_id == "commit"

    {saved, [{:continue, ^next}]} =
      DrawingState.result(
        retry,
        %{
          request: request,
          status: "ok",
          result: %{epoch: "epoch", revision: 1, drawing: %{active() | editing: false}}
        },
        pb
      )

    assert saved.active == nil
    assert saved.continuation == nil
  end

  test "save reply and duplicate broadcast cannot restore an overlay after Play resumes" do
    pb = playback()

    for order <- [:reply_first, :broadcast_first] do
      {saving, [{:request, _, request}]} =
        DrawingState.barrier(state(pb), %{event: :toggle, params: %{}}, pb)

      payload = %{epoch: "epoch", revision: 1, drawing: %{active() | editing: false}}

      saving =
        if order == :broadcast_first,
          do: DrawingState.receive_sync(saving, payload),
          else: saving

      {saved, [{:continue, _}]} =
        DrawingState.result(saving, %{request: request, status: "ok", result: payload}, pb)

      assert saved.active == nil
      repeated = DrawingState.receive_sync(saved, payload)
      assert repeated.active == nil
      refute DrawingState.view(repeated, pb).drawing_visible
      assert repeated == saved

      newer = %{payload | revision: 2, drawing: active()}
      assert DrawingState.receive_sync(repeated, newer).active == active()
    end
  end

  test "discard cancels failed continuation while source replacement clears solo drawings" do
    pb = playback(true)

    state = %{
      state(pb)
      | error: "failed",
        failed: %{op: "commit"},
        continuation: %{event: :leave}
    }

    {discarded, []} = DrawingState.discard(state, pb)
    assert discarded.active == nil
    assert discarded.continuation == nil
    assert discarded.error == ""

    replaced = %{
      pb
      | desired: %{pb.desired | video_source: %{kind: "slippi_replay", id: "other"}}
    }

    assert DrawingState.context(state, replaced).active == nil
    assert DrawingState.context(%{state | revision: 20}, replaced).revision == 20
  end

  test "a no-op eraser finish retires only its preview in solo and room drawing" do
    eraser = %{
      "id" => "eraser",
      "tool" => "eraser",
      "color" => "#ff0000",
      "points" => [[0.5, 0.5]]
    }

    operation = %{op: "update", mutation: %{op: "finish", id: "eraser"}}

    pb = playback(true)
    solo = %{state(pb) | active: %{active() | preview: eraser}}
    {finished, [{:settle_preview, "eraser"}]} = DrawingState.enqueue(solo, operation, pb)
    assert finished.active.elements == []
    assert finished.active.preview == nil

    pb = playback()

    {pending, [_]} =
      DrawingState.enqueue(%{state(pb) | active: %{active() | preview: eraser}}, operation, pb)

    reply = %{
      request: pending.pending.request,
      status: "ok",
      result: %{epoch: "epoch", revision: 1, drawing: active()}
    }

    {failed, [{:pause}]} = DrawingState.result(pending, %{reply | status: "timeout"}, pb)
    {retry, [_]} = DrawingState.retry(failed, pb)

    {finished, [{:settle_preview, "eraser"}]} =
      DrawingState.result(retry, %{reply | request: retry.pending.request}, pb)

    assert finished.active.elements == []
    assert finished.error == ""
  end

  test "guest playback handoff never grants drawing authority; YouTube is unsupported" do
    pb = playback()
    guest = %{pb | self_id: "guest", desired: %{pb.desired | controller_id: "guest"}}
    refute DrawingState.context(DrawingState.new(), guest).owner
    youtube = %{pb | desired: %{pb.desired | video_source: %{kind: "youtube", id: "youtube"}}}
    refute DrawingState.supported?(youtube)
  end
end
