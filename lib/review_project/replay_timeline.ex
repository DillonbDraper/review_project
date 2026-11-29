defmodule ReviewProject.ReplayTimeline do
  @moduledoc "The replay's 60-frame timeline, shared by annotations and the native renderer."
  def fps, do: 60
  def position(frame), do: frame / fps()
  def frame(position), do: floor(position * fps() + 1.0e-7)
  def frame_at(position, duration), do: max(0, min(round(duration * fps()) - 1, frame(position)))
end
