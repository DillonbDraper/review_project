defmodule ReviewProjectWeb.Hologram.DrawingInput do
  @moduledoc "Drawing protocol assembly from the native pointer stream."
  alias ReviewProjectWeb.Hologram.DrawingPresentation, as: Presentation

  def operation("start", data) do
    %{
      op: "start",
      element: %{
        id: Presentation.field(data, :id),
        tool: Presentation.field(data, :tool),
        color: Presentation.field(data, :color),
        points: [Presentation.field(data, :point)]
      }
    }
  end

  def operation("points", data), do: %{op: "points", points: Presentation.field(data, :points)}
  def operation("tip", data), do: %{op: "tip", point: Presentation.field(data, :point)}
  def operation("destroy", data), do: %{op: "destroy", id: Presentation.field(data, :id)}
  def operation("finish", data), do: %{op: "finish", id: Presentation.field(data, :id)}
  def operation("cancel", _), do: %{op: "cancel"}
end
