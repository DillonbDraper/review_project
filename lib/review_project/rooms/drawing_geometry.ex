defmodule ReviewProject.Rooms.DrawingGeometry do
  @moduledoc "Bounded drawing protocol, using normalized media-content coordinates."
  alias ReviewProject.Rooms.DrawingRules
  @max_elements DrawingRules.max_elements()
  @max_points DrawingRules.max_points()
  @batch_size DrawingRules.batch_size()
  @stroke_tools DrawingRules.stroke_tools()

  def reference(%{"width" => w, "height" => h})
      when is_number(w) and is_number(h) and w >= 1 and h >= 1 and w <= 16384 and h <= 16384,
      do: {:ok, %{"width" => w, "height" => h}}

  def reference(_), do: {:error, :invalid_geometry}

  def element(%{"id" => id, "tool" => tool, "color" => color, "points" => points})
      when is_binary(id) and byte_size(id) in 1..64 and
             tool in @stroke_tools and
             is_binary(color) and is_list(points) do
    if Regex.match?(~r/\A#[0-9a-fA-F]{6}\z/, color) and length(points) in 1..@batch_size and
         Enum.all?(points, &point?/1) do
      {:ok, %{"id" => id, "tool" => tool, "color" => String.downcase(color), "points" => points}}
    else
      {:error, :invalid_geometry}
    end
  end

  def element(_), do: {:error, :invalid_geometry}

  def points(points) when is_list(points) do
    if length(points) in 1..@batch_size and Enum.all?(points, &point?/1),
      do: {:ok, points},
      else: {:error, :invalid_geometry}
  end

  def points(_), do: {:error, :invalid_geometry}

  def bounded?(elements, preview \\ nil) do
    all = if preview, do: [preview | elements], else: elements

    length(all) <= @max_elements and
      Enum.reduce(all, 0, fn e, n -> n + length(e["points"]) end) <= @max_points
  end

  defp point?([x, y]),
    do: is_number(x) and is_number(y) and x >= 0 and x <= 1 and y >= 0 and y <= 1

  defp point?(_), do: false

  def update(draft, %{"op" => "start", "element" => raw}) do
    with true <- is_nil(draft.preview),
         {:ok, element} <- element(raw),
         false <- Enum.any?(draft.elements, &(&1["id"] == element["id"])),
         true <- bounded?(draft.elements, element) do
      {:ok, %{draft | preview: element}}
    else
      _ -> {:error, :invalid_geometry}
    end
  end

  def update(%{preview: %{"tool" => "arrow"} = preview} = draft, %{
        "op" => "tip",
        "point" => point
      }) do
    with {:ok, [point]} <- points([point]) do
      {:ok, %{draft | preview: Map.put(preview, "points", [hd(preview["points"]), point])}}
    end
  end

  def update(%{preview: preview} = draft, %{"op" => "points", "points" => raw})
      when not is_nil(preview) do
    with {:ok, points} <- points(raw) do
      preview = Map.update!(preview, "points", &(&1 ++ points))

      if bounded?(draft.elements, preview),
        do: {:ok, %{draft | preview: preview}},
        else: {:error, :drawing_too_large}
    end
  end

  def update(%{preview: preview} = draft, %{"op" => "finish"}) when not is_nil(preview) do
    cond do
      preview["tool"] == "arrow" and length(preview["points"]) != 2 ->
        {:error, :invalid_geometry}

      preview["tool"] == "eraser" and not Enum.any?(draft.elements, &(&1["tool"] != "eraser")) ->
        {:ok, %{draft | preview: nil}}

      true ->
        {:ok, checkpoint(draft, draft.elements ++ [preview]) |> Map.put(:preview, nil)}
    end
  end

  def update(draft, %{"op" => "cancel"}), do: {:ok, %{draft | preview: nil}}

  def update(draft, %{"op" => "destroy", "id" => id}) do
    elements = Enum.reject(draft.elements, &(&1["id"] == id and &1["tool"] != "eraser"))
    elements = if Enum.any?(elements, &(&1["tool"] != "eraser")), do: elements, else: []
    {:ok, checkpoint(draft, elements)}
  end

  def update(%{history: [elements | rest]} = draft, %{"op" => "undo"}),
    do: {:ok, %{draft | elements: elements, history: rest, preview: nil}}

  def update(draft, %{"op" => "undo"}), do: {:ok, draft}
  def update(_, _), do: {:error, :invalid_operation}

  defp checkpoint(draft, elements),
    do: %{draft | elements: elements, history: Enum.take([draft.elements | draft.history], 20)}
end
