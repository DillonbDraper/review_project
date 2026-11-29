defmodule ReviewProject.Rooms.DrawingRules do
  @moduledoc "Shared drawing limits and tool definitions for the coordinator and browser."
  def max_elements, do: 500
  def max_points, do: 20_000
  def batch_size, do: 128
  def batch_interval_ms, do: 60
  def alignment_tolerance, do: 0.04
  def reference_height, do: 720
  def stroke_tools, do: ["pencil", "marker", "arrow", "eraser"]
  def tool_names, do: stroke_tools() ++ ["destroy"]

  def tools do
    %{
      "pencil" => %{width: 3, erase: false, endpoints: false, hit_padding: 6},
      "marker" => %{width: 12, erase: false, endpoints: false, hit_padding: 6},
      "arrow" => %{width: 3, erase: false, endpoints: true, hit_padding: 6},
      "eraser" => %{width: 24, erase: true, endpoints: false, hit_padding: 0},
      "destroy" => %{destroy: true}
    }
  end

  def client do
    %{
      tools: tools(),
      max_points: max_points(),
      batch_size: batch_size(),
      batch_interval_ms: batch_interval_ms(),
      reference_height: reference_height()
    }
  end
end
