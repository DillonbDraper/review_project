defmodule ReviewProjectWeb.Hologram.DrawingPresentationTest do
  use ExUnit.Case, async: true
  alias ReviewProject.Rooms.DrawingRules
  alias ReviewProjectWeb.Hologram.DrawingInput
  alias ReviewProjectWeb.Hologram.DrawingPresentation, as: Presentation

  test "content fitting excludes bars and supports string-keyed native measurements" do
    assert Presentation.fit(
             %{"left" => 10, "top" => 20, "width" => 1280, "height" => 720},
             730,
             600
           ) ==
             %{left: 212.0, top: 20.0, width: 876.0, height: 720.0}

    assert Presentation.fit(%{left: 0, top: 0, width: 640, height: 360}, 1920, 1080) ==
             %{left: 0.0, top: 0.0, width: 640.0, height: 360.0}
  end

  test "arrowheads keep a 15px reference length for every direction and viewport aspect" do
    for b <- [[0.9, 0.5], [0.1, 0.5], [0.5, 0.9], [0.5, 0.1], [0.8, 0.8], [0.5, 0.5]],
        {width, height} <- [{1280, 720}, {876, 720}, {438, 360}] do
      assert [[[0.5, 0.5], ^b], [^b, left], [^b, right]] =
               Presentation.arrow_paths([0.5, 0.5], b, width, height)

      for point <- [left, right] do
        [bx, by] = b
        [x, y] = point
        length = :math.sqrt(:math.pow((bx - x) * width, 2) + :math.pow((by - y) * height, 2))
        assert_in_delta length, height * 15 / 720, 1.0e-8
      end
    end
  end

  test "Destroy chooses the newest visible hit, respecting eraser order" do
    base = %{"id" => "base", "hit" => true, "erase" => false}
    mask = %{"id" => "mask", "hit" => true, "erase" => true}
    assert Presentation.select_hit([base]) == "base"
    assert Presentation.select_hit([base, mask]) == nil
    assert Presentation.select_hit([base, mask, %{base | "id" => "new"}]) == "new"
    assert Presentation.select_hit([base, %{mask | "hit" => false}]) == "base"
  end

  test "styles, mask compositing and cursor footprint share one tool definition" do
    element = %{
      "id" => "eraser",
      "tool" => "eraser",
      "color" => "#ff0000",
      "points" => [[0.5, 0.5]]
    }

    assert %{erase: true, width: 24, paths: [[[0.5, 0.5]]]} =
             Presentation.shape(element, %{"width" => 1280, "height" => 720})

    assert %{svg: svg, hotspot: 14} = Presentation.cursor(720)
    assert svg =~ "r=\"12.0\""
    assert DrawingRules.client().batch_size == DrawingRules.batch_size()
  end

  test "RGB conversion is shared Elixir presentation logic" do
    assert Presentation.rgb_to_hex(%{"r" => 25, "g" => 127, "b" => 200}) == "#197fc8"
    assert Presentation.hex_to_rgb("#197fc8") == %{r: 25, g: 127, b: 200}
    assert Presentation.rgb_to_hex(%{r: 300, g: -5, b: 5.4}) == "#ff0005"
  end

  test "local buffered previews avoid a redundant copy while followers receive geometry" do
    preview = %{
      "id" => "live",
      "tool" => "pencil",
      "color" => "#ff0000",
      "points" => [[0.1, 0.2]]
    }

    draft = %{
      id: "draft",
      geometry: %{"width" => 1280, "height" => 720},
      elements: [],
      preview: preview
    }

    assert Presentation.model(draft).preview.id == "live"
    assert Presentation.model(draft, ["live"]).preview == nil
    assert Presentation.model(draft, ["other"]).preview.id == "live"
    assert Presentation.model(nil, ["live"]) == nil
  end

  test "pointer batches become protocol operations in Elixir" do
    assert %{op: "start", element: %{id: "id", tool: "pencil", points: [[0.1, 0.2]]}} =
             DrawingInput.operation("start", %{
               "id" => "id",
               "tool" => "pencil",
               "color" => "#ff0000",
               "point" => [0.1, 0.2]
             })

    assert DrawingInput.operation("destroy", %{"id" => "id"}) == %{op: "destroy", id: "id"}

    assert DrawingInput.operation("points", %{"id" => "id", "points" => [[0.1, 0.2]]}) == %{
             op: "points",
             id: "id",
             points: [[0.1, 0.2]]
           }

    assert DrawingInput.operation("finish", %{"id" => "eraser"}) ==
             %{op: "finish", id: "eraser"}
  end
end
