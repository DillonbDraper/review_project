Code.require_file("../../scripts/recording_spike/collector.exs", __DIR__)

defmodule ReviewProject.RecordingSpikeCollectorTest do
  use ReviewProject.DataCase, async: false
  import ReviewProject.RoomsFixtures
  alias ReviewProject.RecordingSpike.Collector
  alias ReviewProject.Rooms.Session

  test "observes accepted room events once, excludes signaling, drains and stops tracing" do
    fixture = room_fixture()
    session = start_supervised!({Session, room_id: fixture.room.id, name: nil})
    host = start_supervised!({ReviewProject.RoomsTransport, self()}, id: :recording_host)
    guest = start_supervised!({ReviewProject.RoomsTransport, self()}, id: :recording_guest)
    {:ok, _} = Session.join(session, fixture.scope, nil, nil, "Host", host)

    {:ok, _} =
      Session.join(session, nil, browser_identity(), fixture.invitation_token, "Guest", guest)

    path = Path.join(System.tmp_dir!(), "recording-collector-#{Ecto.UUID.generate()}.jsonl")
    on_exit(fn -> File.rm(path) end)
    collector = start_supervised!({Collector, path: path})
    anchor = Collector.attach(collector, session)
    assert is_binary(anchor.recording_id)
    assert {:error, :already_attached} = Collector.attach(collector, session)

    :sys.replace_state(session, fn state ->
      send(host, {:room_signal, %{sdp: "excluded-signaling-fixture"}})
      state
    end)

    assert {:ok, message} =
             Session.request(session, fixture.scope, host, {:chat, %{body: "Accepted once"}})

    assert {:error, _} = Session.request(session, nil, self(), {:chat, %{body: "Not admitted"}})
    journal = Collector.snapshot(collector, true)
    messages = Enum.filter(journal.events, &(&1.type == :room_chat_message))
    assert [%{payload: %{id: id, body: "Accepted once"}, recording_ms: ms}] = messages
    assert id == message.id
    assert ms >= 0
    assert Enum.map(journal.events, & &1.type) == [:room_state, :room_drawing, :room_chat_message]
    assert Enum.all?(journal.events, &(not Map.has_key?(&1.payload, :members)))

    assert {:ok, _} =
             Session.request(session, fixture.scope, host, {:chat, %{body: "After stop"}})

    assert Collector.snapshot(collector).events == journal.events
    rows = path |> File.read!() |> String.split("\n", trim: true) |> Enum.map(&Jason.decode!/1)
    assert length(rows) == 3
    refute File.read!(path) =~ "excluded-signaling-fixture"
  end
end
