defmodule ReviewProject.Rooms.Permissions do
  @moduledoc "Room defaults and browser-specific exceptions. Only effective permissions leave the server."
  @defaults %{"source" => false, "playback" => false, "drawing" => false, "microphone" => true}

  def defaults(room), do: Map.merge(@defaults, supported(room.guest_permissions))
  def for_seat(_, %{slot: 0}), do: Map.new(@defaults, fn {key, _} -> {key, true} end)

  def for_seat(room, seat),
    do: Map.merge(defaults(room), supported(Map.get(room.guest_overrides, key(seat), %{})))

  def change(room, target, name, enabled)
      when is_map_key(@defaults, name) and is_boolean(enabled) do
    overrides = Map.new(room.guest_overrides, fn {id, values} -> {id, supported(values)} end)

    {base, overrides} =
      if target do
        id = key(target)
        values = Map.get(overrides, id, %{})

        values =
          if defaults(room)[name] == enabled,
            do: Map.delete(values, name),
            else: Map.put(values, name, enabled)

        {defaults(room), Map.put(overrides, id, values)}
      else
        {Map.put(defaults(room), name, enabled),
         Map.new(overrides, fn {id, values} -> {id, Map.delete(values, name)} end)}
      end

    {:ok,
     %{
       guest_permissions: base,
       guest_overrides: Map.reject(overrides, fn {_, values} -> values == %{} end)
     }}
  end

  def change(_, _, _, _), do: {:error, :invalid_operation}

  defp supported(values), do: Map.take(values, Map.keys(@defaults))
  defp key(seat), do: Base.url_encode64(seat.browser_identity_hash)
end
