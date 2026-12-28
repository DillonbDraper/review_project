defmodule ReviewProjectWeb.Hologram.ConferenceTilesTest do
  use ExUnit.Case, async: true
  alias ReviewProjectWeb.Hologram.{ConferencePeer, ConferenceState, ConferenceTiles}

  test "reserved seats keep their place and color until the roster releases them" do
    state = state()

    assert [
             %{id: "self", local?: true, slot: 0},
             %{id: "away", connected: false, slot: 1, microphone?: false, speaking?: false},
             %{id: "guest", local?: false, slot: 3}
           ] =
             ConferenceTiles.list(state)

    assert length(ConferenceTiles.list(%{state | supported: false})) == 3

    assert [%{id: "self"}, %{id: "guest", slot: 3}] =
             ConferenceTiles.list(%{state | seats: List.delete_at(state.seats, 1)})

    assert ConferenceTiles.list(%{state | connected: false}) == []
  end

  test "simultaneous speakers are independent and a muted or disconnected peer is neutral" do
    state = state()
    state = put_in(state.microphone.active, true)
    state = put_in(state.microphone.speaking, true)
    guest = List.last(state.seats)
    peer = %{ConferencePeer.new(guest, "self", "peer:1") | connected: true, speaking: true}
    state = %{state | peers: %{"guest" => peer}, seats: [hd(state.seats), guest]}
    assert Enum.all?(ConferenceTiles.list(state), & &1.speaking?)

    muted = put_in(guest.conference.microphone, false)

    assert [%{speaking?: true}, %{speaking?: false, microphone?: false}] =
             ConferenceTiles.list(%{state | seats: [hd(state.seats), muted]})

    state = put_in(state.peers["guest"].connected, false)
    assert [%{speaking?: true}, %{speaking?: false}] = ConferenceTiles.list(state)
  end

  defp state do
    %{
      ConferenceState.new()
      | connected: true,
        self_id: "self",
        seats: [seat("self", 0), %{seat("away", 1) | connected: false}, seat("guest", 3)]
    }
  end

  defp seat(id, slot),
    do: %{
      id: id,
      slot: slot,
      display_name: "Name #{id}",
      connected: true,
      connection_generation: 1,
      conference: %{ready: true, generation: 1, microphone: true}
    }
end
