defmodule ReviewProjectWeb.Hologram.RecordingBrowser do
  @moduledoc "Effects on the document's recorder, loaded once by app.js."
  use Hologram.JS
  alias ReviewProjectWeb.Hologram.RecordingState

  def mount(signed_in), do: JS.call(:ReviewRecording, :mount, [signed_in])
  def perform(:begin), do: JS.call(:ReviewRecording, :begin, [&RecordingState.space/3])
  def perform(:finish), do: JS.call(:ReviewRecording, :finish, [])
  def perform(:resume), do: JS.call(:ReviewRecording, :resume, [])
  def perform({operation, id}), do: JS.call(:ReviewRecording, operation, [id])

  def sync(previous, state) do
    if previous.dialog != state.dialog,
      do: JS.call(:ReviewRecording, :dialog, [state.dialog != nil])

    if previous.started != state.started, do: JS.call(:ReviewRecording, :clock, [state.started])

    if previous.notice != state.notice do
      JS.call(:ReviewRecording, :notice, [state.notice in [:guest, :stopped]])
    end
  end
end
