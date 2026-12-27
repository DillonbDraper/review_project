defmodule ReviewProject.Rooms.DrawingSessionTest do
  use ReviewProject.DataCase, async: false
  import ReviewProject.RoomsFixtures
  alias ReviewProject.Rooms.{ChatRoomMessage, Drawing, Session, Store}

  setup do
    fixture = room_fixture()
    clock = start_supervised!({Agent, fn -> 0 end})

    opts = [
      room_id: fixture.room.id,
      name: nil,
      maintenance_interval: :infinity,
      clock: fn -> Agent.get(clock, & &1) end
    ]

    session = start_supervised!({Session, opts})
    owner = transport()
    {:ok, host} = Session.join(session, fixture.scope, nil, nil, "Host", owner)
    guest = transport()

    {:ok, receiver} =
      Session.join(session, nil, browser_identity(), fixture.invitation_token, "Guest", guest)

    c =
      Map.merge(fixture, %{
        session: session,
        owner: owner,
        host: host,
        guest: guest,
        receiver: receiver,
        clock: clock,
        opts: opts
      })

    {:ok, _} = request(c, owner, {:file_offer, offer(c)})
    {:ok, c}
  end

  test "begin pauses the room; only authenticated owner can mutate, independently of playback handoff",
       c do
    assert {:ok, _} = control(c, %{"op" => "play"})
    assert {:error, :host_only} = draw(c, %{"op" => "begin"}, c.guest)

    assert {:error, :authentication_required} =
             Session.request(c.session, nil, c.owner, {:drawing, guards(c)})

    assert {:ok, begun} = begin_draft(c)
    assert begun.snapshot.position == 2.5
    refute begun.snapshot.playing
    assert begun.drawing.position == 2.5
    # Stroke traffic leaves playback revision stable.
    revision = snapshot(c).revision
    stroke(c)
    assert snapshot(c).revision == revision
    assert sync(c).drawing.elements != []
    assert {:ok, _} = Session.request(c.session, c.scope, c.owner, :leave)
    Agent.update(c.clock, &(&1 + 10_000))
    assert snapshot(c).controller_id == c.receiver.self_id
    assert {:error, :host_only} = draw(c, %{"op" => "begin"}, c.guest)
  end

  test "section eraser paths synchronize, persist and reopen with the original stroke", c do
    begin_draft(c)
    stroke(c)
    original = sync(c).drawing.elements

    eraser = %{
      "id" => "section",
      "tool" => "eraser",
      "color" => "#ff0000",
      "points" => [[0.5, 0.3], [0.5, 0.7]]
    }

    assert {:ok, _} = mutation(c, %{"op" => "start", "element" => eraser})
    assert sync(c).drawing.preview == eraser
    assert {:ok, _} = mutation(c, %{"op" => "finish"})
    assert sync(c).drawing.elements == original ++ [eraser]
    id = sync(c).drawing.id
    commit(c)
    assert Repo.get!(Drawing, id).elements == original ++ [eraser]
    draw(c, %{"op" => "reopen", "id" => id})
    assert sync(c).drawing.elements == original ++ [eraser]
  end

  test "stale epoch, source, connection, authority, playback and drawing guards reject before mutation",
       c do
    begin_draft(c)

    for {key, value, reason} <- [
          {"epoch", Ecto.UUID.generate(), :stale_epoch},
          {"source_id", "old", :stale_source},
          {"connection_generation", -1, :stale_connection},
          {"authority_revision", -1, :stale_authority},
          {"revision", -1, :stale_revision},
          {"drawing_revision", -1, :stale_drawing}
        ] do
      params =
        Map.merge(guards(c), %{"op" => "update", "mutation" => %{"op" => "undo"}})
        |> Map.put(key, value)

      assert {:error, ^reason} = request(c, c.owner, {:drawing, params})
    end

    assert sync(c).drawing.elements == []
  end

  test "ordered previews, cancellation, Destroy, Undo and Discard restore whole elements",
       c do
    begin_draft(c)
    assert {:ok, _} = mutation(c, %{"op" => "start", "element" => element("one")})
    assert sync(c).drawing.preview["id"] == "one"
    assert {:ok, _} = mutation(c, %{"op" => "points", "points" => [[0.5, 0.5]]})
    assert {:ok, _} = mutation(c, %{"op" => "finish"})
    assert {:ok, _} = mutation(c, %{"op" => "destroy", "id" => "one"})
    assert sync(c).drawing.elements == []
    assert {:ok, _} = mutation(c, %{"op" => "undo"})
    assert length(sync(c).drawing.elements) == 1
    commit(c)
    draw(c, Map.put(begin_params(), "id", sync(c).drawing.id))
    mutation(c, %{"op" => "destroy", "id" => "one"})
    draw(c, %{"op" => "discard"})
    assert length(sync(c).drawing.elements) == 1
    refute sync(c).drawing.editing
  end

  test "atomic creation, idempotent retries, edit conflicts and a single immutable bot entry",
       c do
    begin_draft(c)
    stroke(c)
    id = sync(c).drawing.id
    token = Ecto.UUID.generate()
    params = Map.merge(guards(c), %{"op" => "commit", "commit_id" => token})
    assert {:ok, _} = request(c, c.owner, {:drawing, params})
    assert {:ok, _} = request(c, c.owner, {:drawing, params})
    assert {:ok, [message]} = Store.history(c.room.id)
    assert message.kind == "drawing"
    assert message.sender_display_name == "Drawing Bot"
    assert message.sender_seat_id == nil
    assert message.drawing_id == id
    assert Repo.get!(Drawing, id).edit_revision == 1
    assert {:ok, edited} = draw(c, Map.merge(begin_params(), %{"id" => id, "position" => 2.52}))
    assert edited.drawing.position == 2.5
    draw(c, %{"op" => "discard"})
    draw(c, %{"op" => "reopen", "id" => id})
    draw(c, begin_params())
    destroy_strokes(c)
    commit(c)
    assert Repo.get!(Drawing, id).elements == []
    assert {:ok, [^message]} = Store.history(c.room.id)
    draft = Map.from_struct(Repo.get!(Drawing, id)) |> Map.put(:edit_revision, 1)
    assert {:error, :edit_conflict} = Store.save_drawing(c.room.id, draft, Ecto.UUID.generate())
    assert Repo.aggregate(ChatRoomMessage, :count) == 1
  end

  test "empty new drafts and unfinished previews produce no message; user metadata cannot impersonate bot",
       c do
    begin_draft(c)
    mutation(c, %{"op" => "start", "element" => element("unfinished")})
    commit(c)
    assert sync(c).drawing == nil
    assert {:ok, []} = Store.history(c.room.id)

    assert {:ok, msg} =
             request(
               c,
               c.guest,
               {:chat,
                %{
                  body: "hello",
                  kind: "drawing",
                  drawing_id: Ecto.UUID.generate(),
                  sender_display_name: "Drawing Bot"
                }}
             )

    assert msg.kind == "user"
    assert msg.drawing == nil
    assert msg.sender_display_name == "Guest"
  end

  test "late join sync is separate from chat and playback; disconnect preserves completed shared edits without changing saved data",
       c do
    begin_draft(c)
    stroke(c)
    commit(c)
    id = sync(c).drawing.id
    draw(c, begin_params())
    destroy_strokes(c)
    late = transport()

    {:ok, joined} =
      Session.join(c.session, nil, browser_identity(), c.invitation_token, "Late", late)

    refute Map.has_key?(joined.snapshot, :drawing)
    assert [message] = joined.messages
    refute Map.has_key?(message.drawing, :elements)
    assert {:ok, %{drawing: %{elements: []}}} = request(c, late, {:drawing, %{"op" => "sync"}})
    ref = Process.monitor(c.owner)
    stop_supervised!(child_id(c.owner))
    assert_receive {:DOWN, ^ref, :process, _, _}
    _ = :sys.get_state(c.session)
    assert sync(c).drawing.elements == []
    refute sync(c).drawing.editing
    assert Repo.get!(Drawing, id).elements != []
  end

  test "play, seek, replacement and explicit leave save completed strokes first and hide overlay",
       c do
    for operation <- [:play, :seek, :replace, :leave] do
      begin_draft(c)
      stroke(c)
      count = Repo.aggregate(Drawing, :count)

      case operation do
        :play -> control(c, %{"op" => "play"})
        :seek -> control(c, %{"op" => "seek", "position" => 5})
        :replace -> request(c, c.owner, {:file_offer, offer(c)})
        :leave -> request(c, c.owner, :leave)
      end

      assert Repo.aggregate(Drawing, :count) == count + 1
      assert sync(c).drawing == nil
    end
  end

  test "source replacement and coordinator restart retain records but cannot reopen geometry",
       c do
    begin_draft(c)
    stroke(c)
    commit(c)
    id = sync(c).drawing.id
    request(c, c.owner, {:file_offer, offer(c)})
    assert {:error, :source_unavailable} = draw(c, %{"op" => "reopen", "id" => id})
    stop_supervised!(Session)
    session = start_supervised!({Session, c.opts})
    {:ok, host} = Session.join(session, c.scope, nil, nil, "Host", c.owner)

    {:ok, _} =
      Session.join(session, nil, browser_identity(), c.invitation_token, "Guest", c.guest)

    c = %{c | session: session, host: host}
    request(c, c.owner, {:file_offer, offer(c)})
    assert {:error, :source_unavailable} = draw(c, %{"op" => "reopen", "id" => id})
    assert Repo.get!(Drawing, id)
    assert {:ok, [_]} = Store.history(c.room.id)
  end

  test "invalid and oversized geometry and batches are rejected", c do
    begin_draft(c)

    for invalid <- [
          put_in(element("x"), ["points"], [[-0.1, 0.5]]),
          put_in(element("x"), ["points"], List.duplicate([0.5, 0.5], 129)),
          %{element("x") | "color" => "red"},
          %{element("x") | "tool" => "text"}
        ] do
      assert {:error, :invalid_geometry} = mutation(c, %{"op" => "start", "element" => invalid})
    end

    assert {:error, :invalid_operation} =
             mutation(c, %{"op" => "points", "points" => [[0.5, 0.5]]})

    assert {:error, :invalid_operation} = mutation(c, %{"op" => "clear"})
  end

  test "uncertain update acknowledgments can retry without duplicating strokes", c do
    begin_draft(c)
    token = Ecto.UUID.generate()

    params =
      Map.merge(guards(c), %{
        "op" => "update",
        "mutation_id" => token,
        "mutation" => %{"op" => "start", "element" => element("retry")}
      })

    assert {:ok, first} = request(c, c.owner, {:drawing, params})
    assert {:ok, retried} = request(c, c.owner, {:drawing, params})
    assert first == retried
    assert {:ok, _} = mutation(c, %{"op" => "finish"})
    assert length(sync(c).drawing.elements) == 1
  end

  test "paused-state validation rejects updates and synchronization never extends media idle",
       c do
    begin_draft(c)
    state = :sys.get_state(c.session)
    member = state.members[c.host.self_id]
    playing = %{state | timeline: %{state.timeline | playing: true}}

    assert {:error, :drawing_requires_pause} =
             ReviewProject.Rooms.DrawingSession.request(
               playing,
               member,
               Map.merge(guards(c), %{"op" => "update", "mutation" => %{"op" => "undo"}})
             )

    idle_at = state.share_activity_at
    Agent.update(c.clock, &(&1 + 500))
    sync(c)
    assert :sys.get_state(c.session).share_activity_at == idle_at
    mutation(c, %{"op" => "undo"})
    assert :sys.get_state(c.session).share_activity_at == 500
  end

  test "replay annotations preserve exact frame index and reject mismatched frame/position", c do
    :sys.replace_state(c.session, fn state ->
      source = %{kind: "slippi_replay", id: Ecto.UUID.generate(), duration: 60.0}
      %{state | timeline: ReviewProject.Rooms.Timeline.select_replay(state.timeline, source, 0)}
    end)

    assert {:error, :invalid_position} =
             draw(c, Map.merge(begin_params(), %{"position" => 2.5, "frame_index" => 149}))

    assert {:ok, result} =
             draw(c, Map.merge(begin_params(), %{"position" => 2.5, "frame_index" => 150}))

    assert result.drawing.frame_index == 150
    stroke(c)
    commit(c)
    assert [%Drawing{frame_index: 150, position: 2.5}] = Repo.all(Drawing)
  end

  test "bounded mutation rate includes rejected mutations", c do
    begin_draft(c)
    for _ <- 1..239, do: assert({:error, :invalid_operation} = draw(c, %{"op" => "invalid"}))
    assert {:error, :rate_limited} = draw(c, %{"op" => "invalid"})
    Agent.update(c.clock, &(&1 + 10_000))
    assert {:error, :invalid_operation} = draw(c, %{"op" => "invalid"})
  end

  test "an invalid replacement never saves or hides a draft; deleting room cascades annotations",
       c do
    begin_draft(c)
    stroke(c)

    assert {:error, :stale_connection} =
             request(c, c.owner, {:file_offer, Map.put(offer(c), "connection_generation", -1)})

    assert sync(c).drawing.editing
    assert Repo.aggregate(Drawing, :count) == 0
    commit(c)
    monitor = Process.monitor(c.session)
    Repo.delete!(c.room)
    _ = :sys.get_state(c.session)
    refute_receive {:DOWN, ^monitor, :process, _, _}, 0
    assert Repo.aggregate(Drawing, :count) == 0
    assert Repo.aggregate(ChatRoomMessage, :count) == 0
  end

  test "five editors interleave strokes and save without dropping other previews", c do
    guests = [c.guest | for(i <- 1..3, do: join_editor(c, i))]
    editors = [c.owner | guests]
    allow_drawing(c, true)
    stale = guards(c)

    for pid <- editors do
      assert {:ok, _} = request(c, pid, {:drawing, Map.merge(stale, begin_params())})
    end

    draft = sync(c).drawing
    assert length(draft.editors) == 5
    initial = Map.put(guards(c), "draft_id", draft.id)

    for {pid, i} <- Enum.with_index(editors) do
      command = %{
        "op" => "update",
        "mutation" => %{"op" => "start", "element" => element("line-#{i}")}
      }

      assert {:ok, _} = request(c, pid, {:drawing, Map.merge(initial, command)})
    end

    assert length(sync(c).drawing.previews) == 5
    assert {:ok, _} = mutation(c, %{"op" => "finish"})
    assert {:ok, _} = commit(c)
    assert length(sync(c).drawing.previews) == 4
    refute c.host.self_id in sync(c).drawing.editors

    for pid <- guests do
      assert {:ok, _} = draw(c, %{"op" => "update", "mutation" => %{"op" => "finish"}}, pid)
    end

    for pid <- guests do
      command = Map.merge(initial, %{"op" => "commit", "commit_id" => Ecto.UUID.generate()})
      assert {:ok, _} = request(c, pid, {:drawing, command})
    end

    assert length(Repo.get!(Drawing, draft.id).elements) == 5
    assert Repo.aggregate(ChatRoomMessage, :count) == 1
    refute sync(c).drawing.editing
  end

  test "personal undo and discard preserve later peer changes and undo a shared destroy", c do
    allow_drawing(c, true)
    begin_draft(c)
    draw(c, begin_params(), c.guest)
    stroke(c)
    [line] = sync(c).drawing.elements
    guest = fn m -> draw(c, %{"op" => "update", "mutation" => m}, c.guest) end
    assert {:ok, _} = guest.(%{"op" => "destroy", "id" => line["id"]})
    assert sync(c).drawing.elements == []
    stroke(c)
    assert {:ok, _} = guest.(%{"op" => "undo"})
    assert [^line, _] = sync(c).drawing.elements
    guest.(%{"op" => "start", "element" => element("guest")})
    guest.(%{"op" => "finish"})
    mutation(c, %{"op" => "undo"})
    assert [^line, %{"id" => "guest"}] = sync(c).drawing.elements
    draw(c, %{"op" => "discard"})
    assert [%{"id" => "guest"}] = sync(c).drawing.elements
    guest.(%{"op" => "start", "element" => element("unfinished")})
    allow_drawing(c, false)
    assert sync(c).drawing.previews == []
    assert [%{"id" => "guest"}] = sync(c).drawing.elements
    assert {:error, :host_only} = guest.(%{"op" => "finish"})
  end

  test "drawing alone pauses at the shared position without granting seek or reopen", c do
    allow_drawing(c, true)
    assert {:ok, result} = draw(c, begin_params(), c.guest)
    assert result.snapshot.position == 0.0
    assert {:error, :host_only} = draw(c, %{"op" => "reopen", "id" => result.drawing.id}, c.guest)

    assert {:error, :not_controller} =
             request(
               c,
               c.guest,
               {:control, Map.merge(guards(c), %{"op" => "seek", "position" => 6})}
             )
  end

  defp allow_drawing(c, value) do
    s = snapshot(c)

    params = %{
      "target" => nil,
      "permission" => "drawing",
      "enabled" => value,
      "epoch" => s.epoch,
      "permission_revision" => s.permission_revision,
      "connection_generation" => c.host.connection_generation
    }

    assert {:ok, _} = request(c, c.owner, {:manage, "set_permission", params})
  end

  defp join_editor(c, i) do
    pid = transport()

    {:ok, _} =
      Session.join(c.session, nil, browser_identity(), c.invitation_token, "Guest #{i}", pid)

    pid
  end

  defp element(id),
    do: %{"id" => id, "tool" => "pencil", "color" => "#ff0000", "points" => [[0.1, 0.2]]}

  defp begin_params,
    do: %{
      "op" => "begin",
      "id" => Ecto.UUID.generate(),
      "position" => 2.5,
      "frame_index" => nil,
      "geometry" => %{"width" => 1280, "height" => 720}
    }

  defp begin_draft(c), do: draw(c, begin_params())

  defp stroke(c) do
    mutation(c, %{"op" => "start", "element" => element(Ecto.UUID.generate())})
    mutation(c, %{"op" => "points", "points" => [[0.8, 0.9]]})
    mutation(c, %{"op" => "finish"})
  end

  defp commit(c), do: draw(c, %{"op" => "commit", "commit_id" => Ecto.UUID.generate()})

  defp destroy_strokes(c) do
    for element <- sync(c).drawing.elements, element["tool"] != "eraser" do
      assert {:ok, _} = mutation(c, %{"op" => "destroy", "id" => element["id"]})
    end
  end

  defp mutation(c, mutation), do: draw(c, %{"op" => "update", "mutation" => mutation})

  defp draw(c, params, pid \\ nil),
    do: request(c, pid || c.owner, {:drawing, Map.merge(guards(c), params)})

  defp guards(c) do
    s = snapshot(c)

    %{
      "epoch" => s.epoch,
      "revision" => s.revision,
      "authority_revision" => s.authority_revision,
      "connection_generation" => c.host.connection_generation,
      "source_id" => s.video_source && s.video_source.id,
      "drawing_revision" => sync(c).revision
    }
  end

  defp control(c, command), do: request(c, c.owner, {:control, Map.merge(guards(c), command)})

  defp offer(c),
    do:
      Map.merge(guards(c), %{
        "page_id" => "test",
        "metadata" => %{
          "name" => "clip.mp4",
          "size" => 100,
          "duration" => 60.0,
          "mime" => "video/mp4",
          "video_codec" => "h264",
          "audio_codec" => "aac",
          "codec" => "video/mp4; codecs=\"avc1.42E01E, mp4a.40.2\""
        }
      })

  defp sync(c), do: elem(request(c, c.guest, {:drawing, %{"op" => "sync"}}), 1)
  defp snapshot(c), do: elem(Session.maintain(c.session), 1)
  defp request(c, pid, operation), do: Session.request(c.session, c.scope, pid, operation)

  defp child_id(pid),
    do:
      Supervisor.which_children(elem(ExUnit.fetch_test_supervisor(), 1))
      |> Enum.find(fn {_, p, _, _} -> p == pid end)
      |> elem(0)

  defp transport,
    do:
      start_supervised!(
        Supervisor.child_spec({ReviewProject.RoomsTransport, self()}, id: make_ref())
      )
end
