defmodule ReviewProjectWeb.Hologram.ConferenceTiles do
  @moduledoc "Participant presentation follows the admitted roster, independently of media arrival."

  def list(%{connected: false}), do: []

  def list(state), do: Enum.map(state.seats, &tile(state, &1))

  defp tile(state, seat) do
    local? = seat.id == state.self_id
    peer = state.peers[seat.id]

    mic =
      if local?, do: state.microphone.active, else: Map.get(seat.conference, :microphone, false)

    speaking =
      if local?,
        do: state.microphone.speaking,
        else: peer != nil and peer.connected and peer.speaking

    %{
      id: seat.id,
      name: Map.get(seat, :display_name, "Participant"),
      slot: Map.get(seat, :slot),
      connected: seat.connected,
      local?: local?,
      microphone?: seat.connected and mic,
      speaking?: seat.connected and mic and speaking
    }
  end
end
