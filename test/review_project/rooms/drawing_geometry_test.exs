defmodule ReviewProject.Rooms.DrawingGeometryTest do
  use ExUnit.Case, async: true
  alias ReviewProject.Rooms.DrawingGeometry

  defp stroke(id, tool),
    do: %{"id" => id, "tool" => tool, "color" => "#ff0000", "points" => [[0.1, 0.5], [0.9, 0.5]]}

  defp draft(elements), do: %{elements: elements, preview: nil, history: []}

  test "partial erasing retains vector paths and Undo restores the original marks" do
    original = stroke("pencil", "pencil")
    eraser = %{stroke("eraser", "eraser") | "points" => [[0.5, 0.4], [0.5, 0.6]]}

    {:ok, drawing} =
      DrawingGeometry.update(draft([original]), %{"op" => "start", "element" => eraser})

    assert drawing.preview == eraser
    {:ok, drawing} = DrawingGeometry.update(drawing, %{"op" => "finish"})
    assert drawing.elements == [original, eraser]
    {:ok, drawing} = DrawingGeometry.update(drawing, %{"op" => "undo"})
    assert drawing.elements == [original]
  end

  test "Destroy removes the chosen whole stroke and cleans orphan masks; Undo restores it" do
    original = stroke("arrow", "arrow")
    eraser = stroke("mask", "eraser")

    {:ok, drawing} =
      DrawingGeometry.update(draft([original, eraser]), %{"op" => "destroy", "id" => "arrow"})

    assert drawing.elements == []
    {:ok, drawing} = DrawingGeometry.update(drawing, %{"op" => "undo"})
    assert drawing.elements == [original, eraser]
  end

  test "an eraser on an empty canvas creates no annotation geometry and cancellation keeps saved paths" do
    {:ok, drawing} =
      DrawingGeometry.update(draft([]), %{"op" => "start", "element" => stroke("mask", "eraser")})

    {:ok, drawing} = DrawingGeometry.update(drawing, %{"op" => "finish"})
    assert drawing.elements == []
    original = stroke("marker", "marker")

    {:ok, drawing} =
      DrawingGeometry.update(draft([original]), %{
        "op" => "start",
        "element" => stroke("mask", "eraser")
      })

    {:ok, drawing} = DrawingGeometry.update(drawing, %{"op" => "cancel"})
    assert drawing.elements == [original]
    assert drawing.preview == nil
  end
end
