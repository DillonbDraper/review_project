defmodule ReviewProjectWeb.Hologram.DrawingPresentation do
  @moduledoc "Pure media geometry, tool presentation and hit-selection semantics."
  alias ReviewProject.Rooms.DrawingRules

  def icon_name("pencil"), do: "pencil-line"
  def icon_name("marker"), do: "highlighter"
  def icon_name("arrow"), do: "arrow-down"
  def icon_name("eraser"), do: "eraser"
  def icon_name("destroy"), do: "bomb"

  # Native measurements enter through interop as string-keyed maps.
  def field(map, key), do: Map.get(map, key, Map.get(map, Atom.to_string(key)))

  def fit(bounds, width, height) do
    scale = min(field(bounds, :width) / width, field(bounds, :height) / height)
    w = width * scale
    h = height * scale

    %{
      left: field(bounds, :left) + (field(bounds, :width) - w) / 2,
      top: field(bounds, :top) + (field(bounds, :height) - h) / 2,
      width: w,
      height: h
    }
  end

  def arrow_paths([ax, ay] = a, [bx, by] = b, width, height) do
    dx = (bx - ax) * width
    dy = (by - ay) * height
    length = :math.pow(dx * dx + dy * dy, 0.5)
    {ux, uy} = if length == 0, do: {1.0, 0.0}, else: {dx / length, dy / length}
    size = height * 15 / DrawingRules.reference_height()
    # Rotate the unit direction by +/- 30 degrees using ordinary arithmetic.
    # This works in the installed Hologram runtime without unsupported trig BIFs.
    head = fn sin ->
      [
        bx - size * (ux * 0.8660254037844386 - uy * sin) / width,
        by - size * (uy * 0.8660254037844386 + ux * sin) / height
      ]
    end

    [[a, b], [b, head.(-0.5)], [b, head.(0.5)]]
  end

  def shape(element, geometry) do
    points = field(element, :points)
    tool = field(element, :tool)
    style = Map.fetch!(DrawingRules.tools(), tool)

    paths =
      if style.endpoints and length(points) >= 2,
        do:
          arrow_paths(
            hd(points),
            List.last(points),
            field(geometry, :width),
            field(geometry, :height)
          ),
        else: [points]

    Map.merge(style, %{id: field(element, :id), color: field(element, :color), paths: paths})
  end

  def model(draft, buffered_ids \\ [])
  def model(nil, _buffered_ids), do: nil

  def model(draft, buffered_ids) do
    %{
      id: draft.id,
      elements: Enum.map(draft.elements, &shape(&1, draft.geometry)),
      previews:
        for(
          mark <- Map.get(draft, :previews, []),
          field(mark, :id) not in buffered_ids,
          do: shape(mark, draft.geometry)
        ),
      preview:
        if(draft.preview && field(draft.preview, :id) not in buffered_ids,
          do: shape(draft.preview, draft.geometry),
          else: nil
        )
    }
  end

  # The Canvas API reports spatial hits. Elixir decides which visible mark is
  # selectable: an eraser masks older marks, while later strokes remain targets.
  def select_hit(hits) do
    Enum.reduce_while(Enum.reverse(hits), nil, fn hit, _ ->
      if field(hit, :hit),
        do: {:halt, if(field(hit, :erase), do: nil, else: field(hit, :id))},
        else: {:cont, nil}
    end)
  end

  def cursor(height) do
    diameter =
      min(120, height * DrawingRules.tools()["eraser"].width / DrawingRules.reference_height())

    center = ceil(diameter / 2 + 2)

    svg =
      "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"#{center * 2}\" height=\"#{center * 2}\">" <>
        "<circle cx=\"#{center}\" cy=\"#{center}\" r=\"#{diameter / 2}\" fill=\"none\" stroke=\"white\" stroke-width=\"3\"/>" <>
        "<circle cx=\"#{center}\" cy=\"#{center}\" r=\"#{diameter / 2}\" fill=\"none\" stroke=\"black\" stroke-width=\"1\"/></svg>"

    %{svg: svg, hotspot: center}
  end

  def rgb_to_hex(rgb) do
    "#" <>
      Enum.map_join([:r, :g, :b], fn channel ->
        field(rgb, channel)
        |> round()
        |> max(0)
        |> min(255)
        |> Integer.to_string(16)
        |> String.downcase()
        |> String.pad_leading(2, "0")
      end)
  end

  def hex_to_rgb("#" <> hex) do
    [r, g, b] =
      for offset <- [0, 2, 4], do: hex |> String.slice(offset, 2) |> String.to_integer(16)

    %{r: r, g: g, b: b}
  end
end
