defmodule ReviewProjectWeb.Hologram.DrawingBrowser do
  @moduledoc "Browser effects for drawing. All callbacks execute client-side Elixir synchronously."
  use Hologram.JS
  alias ReviewProject.Rooms.DrawingRules
  alias ReviewProjectWeb.Hologram.{DrawingInput, DrawingPresentation, DrawingState}
  js_import from: "../../../assets/js/drawing_native.mjs", as: :Native

  def reset, do: JS.call(:Native, :reset, [])
  def suspend, do: JS.call(:Native, :suspend, [])
  def flush, do: JS.call(:Native, :flush, [])
  def settle(id), do: JS.call(:Native, :settle, [id])
  def uuid, do: JS.call(:Native, :uuid, [])
  def prepare(tool), do: JS.call(:Native, :prepare, [tool])

  def configure(state, playback, view) do
    key =
      if state.active, do: state.active.id <> ":" <> Integer.to_string(state.revision), else: ""

    if JS.call(:Native, :model_key, []) != key do
      # The local pointer buffer already paints this preview. Avoid copying a
      # growing path back across interop on every bounded batch acknowledgment.
      buffered_ids = JS.call(:Native, :buffered_ids, [])
      JS.call(:Native, :model, [key, DrawingPresentation.model(state.active, buffered_ids)])
    end

    JS.call(:Native, :configure, [
      %{
        supported: view.drawing_supported,
        active: state.active != nil,
        editing: view.drawing_editing,
        visible: view.drawing_visible,
        input: view.drawing_input,
        tool: state.tool,
        color: state.color,
        rgb: DrawingPresentation.hex_to_rgb(state.color),
        rules: DrawingRules.client(),
        pending: state.pending != nil or state.queue != [],
        fit: &DrawingPresentation.fit/3,
        arrow: &DrawingPresentation.arrow_paths/4,
        select_hit: &DrawingPresentation.select_hit/1,
        cursor: &DrawingPresentation.cursor/1,
        mutation: &DrawingInput.operation/2,
        guard_sample: fn sample -> DrawingState.moving?(state, playback, sample) end
      }
    ])
  end
end
