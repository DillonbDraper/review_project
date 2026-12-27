defmodule ReviewProject.Rooms.DrawingDraft do
  @moduledoc "Ordered completed operations and one private pointer buffer per editor."
  alias ReviewProject.Rooms.DrawingGeometry

  def new(draft),
    do:
      Map.merge(draft, %{
        editors: [],
        previews: %{},
        operations: [],
        undo_left: %{},
        preview: nil,
        history: []
      })

  def join(draft, id), do: %{draft | editing: true, editors: Enum.uniq([id | draft.editors])}

  def leave(draft, id) do
    editors = List.delete(draft.editors, id)

    %{draft | editors: editors, editing: editors != [], previews: Map.delete(draft.previews, id)}
    |> visible()
  end

  def checkpoint(draft, drawing) do
    if drawing do
      %{
        draft
        | elements: drawing.elements,
          saved_elements: drawing.elements,
          edit_revision: drawing.edit_revision,
          operations: [],
          undo_left: %{}
      }
    else
      visible(%{draft | operations: [], undo_left: %{}})
    end
  end

  def discard(draft, id) do
    %{draft | undo_left: Map.delete(draft.undo_left, id)}
    |> replay(Enum.reject(draft.operations, fn {author, _} -> author == id end))
    |> leave(id)
  end

  def update(draft, id, %{"op" => "undo"}) do
    remaining = Map.get(draft.undo_left, id, 0)

    if remaining > 0 do
      index = Enum.find_index(draft.operations, fn {author, _} -> author == id end)

      draft = %{
        draft
        | undo_left: Map.put(draft.undo_left, id, remaining - 1),
          previews: Map.delete(draft.previews, id)
      }

      {:ok, replay(draft, List.delete_at(draft.operations, index))}
    else
      {:ok, draft}
    end
  end

  def update(draft, id, mutation) when is_map(mutation) do
    local = %{draft | preview: draft.previews[id]}

    with :ok <- check_id(draft, local.preview, mutation),
         {:ok, next} <- DrawingGeometry.update(local, mutation) do
      previews =
        if next.preview,
          do: Map.put(draft.previews, id, next.preview),
          else: Map.delete(draft.previews, id)

      op =
        case mutation do
          %{"op" => "finish"} when next.elements != draft.elements ->
            {:add, local.preview}

          %{"op" => "destroy", "id" => target} when next.elements != draft.elements ->
            {:remove, target}

          _ ->
            nil
        end

      operations = if op, do: [{id, op} | draft.operations], else: draft.operations

      undo_left =
        if op, do: Map.update(draft.undo_left, id, 1, &min(&1 + 1, 20)), else: draft.undo_left

      # Include removed marks so undo and personal discard always fit the limits.
      marks = for {_, {:add, mark}} <- operations, do: mark
      all = (draft.saved_elements || []) ++ marks ++ Map.values(previews)

      if DrawingGeometry.bounded?(all) do
        {:ok,
         %{
           draft
           | previews: previews,
             operations: operations,
             elements: next.elements,
             undo_left: undo_left
         }}
      else
        {:error, :drawing_too_large}
      end
    end
  end

  def update(_, _, _), do: {:error, :invalid_operation}

  defp check_id(draft, _, %{"op" => "start", "element" => %{"id" => id}}) do
    duplicate =
      Enum.any?(draft.previews, fn {_, mark} -> mark["id"] == id end) or
        Enum.any?(draft.operations, fn
          {_, {:add, mark}} -> mark["id"] == id
          _ -> false
        end) or Enum.any?(draft.saved_elements || [], &(&1["id"] == id))

    if duplicate, do: {:error, :invalid_geometry}, else: :ok
  end

  defp check_id(_, preview, %{"op" => op, "id" => id})
       when op in ["finish", "points", "tip", "cancel"] do
    if preview && preview["id"] == id, do: :ok, else: {:error, :stale_drawing}
  end

  defp check_id(_, _, _), do: :ok

  defp replay(draft, operations) do
    elements =
      Enum.reduce(Enum.reverse(operations), draft.saved_elements || [], fn
        {_, {:add, mark}}, acc -> acc ++ [mark]
        {_, {:remove, target}}, acc -> Enum.reject(acc, &(&1["id"] == target))
      end)

    elements = if Enum.all?(elements, &(&1["tool"] == "eraser")), do: [], else: elements
    %{draft | operations: operations, elements: elements}
  end

  defp visible(%{editors: [], elements: [], saved_elements: nil}), do: nil
  defp visible(draft), do: draft
end
