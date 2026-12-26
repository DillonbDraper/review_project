defmodule ReviewProjectWeb.Hologram.RecordingPanelTest do
  use ExUnit.Case, async: true
  alias Hologram.{Component, Server}
  alias Hologram.Template.Renderer
  alias ReviewProjectWeb.Hologram.RecordingPanel

  test "late guests see the server timer but never the owner controls" do
    guest = room(false, 1_000)
    assert has?(guest, "#recording-indicator:not([hidden])")
    assert has?(guest, "#recording-notice[role=status]:not([hidden])")
    refute has?(guest, "#recording-toggle, #recording-finish")
    assert action(guest, :toggle).state == guest.state
    assert action(guest, :begin).state == guest.state
    tick = action(guest, :tick, %{started: 1_000, elapsed: 65_000, share: nil})
    assert tick.state.duration == "00:01:05"
    assert action(tick, :leave).next_action.name == :recording_leave
    stopped = action(tick, :room, %{owner: false, generation: 2, started: nil, next_action: nil})
    assert has?(stopped, "#recording-indicator[hidden]")
    assert stopped.state.notice =~ "stopped"
  end

  test "host controls and YouTube choices follow the browser's capability and status" do
    for {mode, instruction} <- [
          {"tab", "tab audio"},
          {"window", "without YouTube audio"},
          {nil, "desktop Chromium"}
        ] do
      host = room(true, nil, mode)
      assert has?(host, "#recording-toggle [data-icon=video-camera]")
      prompt = action(host, :toggle)
      assert has?(prompt, "#recording-dialog #recording-begin")
      assert prompt.state.description =~ instruction
      preparing = action(prompt, :control, %{operation: :begin})
      assert has?(preparing, "#recording-toggle[disabled]")
      active = action(preparing, :started, %{started: 1, low: false})
      assert has?(active, "#recording-toggle [data-icon=video-camera-slash]")
      assert has?(active, "#recording-finish")
      share = %{problem: "waiting", audio_off: false, attempted: false}
      waiting = tick(active, share)
      assert has?(waiting, "#recording-share:not([hidden])")
      assert has?(waiting, "#recording-resume:not([hidden])") == (mode != nil)
      assert waiting.state.share_note =~ instruction
      denied = tick(active, %{share | attempted: true, problem: "denied"})
      assert denied.state.share_note =~ "denied"
      if mode, do: assert(denied.state.share_action == "Resume Video Capture")
      ready = tick(active, %{problem: nil, audio_off: true})
      assert has?(ready, "#recording-share[hidden]")
      assert has?(ready, ".recording-audio-note:not([hidden])")
      refute has?(tick(ready, nil), ".recording-audio-note:not([hidden])")
    end
  end

  test "the workspace can recover or discard an interrupted recording before joining" do
    state = RecordingPanel.init(%{}, %Component{}, %Server{})
    pending = %{id: "saved", date: "yesterday", bytes: 1000, duration: 4450, ready: false}
    panel = action(state, :pending, %{pending: pending})
    assert has?(panel, "#recording-pending:not([hidden])")
    recover = action(panel, :recover)
    assert has?(recover, "#recording-retry")
    assert has?(recover, "#recording-discard")
    assert has?(action(recover, :discard), "#recording-delete")
    assert has?(action(recover, :cancel), "#recording-pending:not([hidden])")
  end

  defp room(owner, started, mode \\ "tab") do
    RecordingPanel.init(%{}, %Component{}, %Server{})
    |> action(:mounted, %{mode: mode})
    |> action(:room, %{owner: owner, generation: 2, started: started, next_action: nil})
  end

  defp action(panel, name, params \\ %{}), do: RecordingPanel.action(name, params, panel)
  defp tick(panel, share), do: action(panel, :tick, %{started: 1, elapsed: 4000, share: share})

  defp has?(panel, selector) do
    {html, _, _} =
      Renderer.render_dom(RecordingPanel.template().(panel.state), %Renderer.Env{}, %Server{})

    not Enum.empty?(LazyHTML.query(LazyHTML.from_fragment(html), selector))
  end
end
