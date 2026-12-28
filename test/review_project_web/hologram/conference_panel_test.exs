defmodule ReviewProjectWeb.Hologram.ConferencePanelTest do
  use ExUnit.Case, async: true
  alias Hologram.{Component, Server}
  alias Hologram.Template.Renderer
  alias ReviewProjectWeb.Hologram.{ConferencePanel, MicrophoneControl, VideoPanel}

  test "only the player header hosts the mic control, hidden before admission" do
    panel = init()
    assert has?(panel, "#conference-panel[hidden]")
    refute has?(panel, "#conference-microphone, #conference-camera")
    video = VideoPanel.init(%{}, %Component{}, %Server{})
    assert has?(video, ".video-source-controls #microphone-control[hidden]", VideoPanel)
    refute has?(video, "#conference-microphone", VideoPanel)
  end

  test "mic follows actual capture and supports cancel while permission is pending" do
    for {status, label, icon} <- [
          {"off", "Turn on microphone", "microphone-slash"},
          {"starting", "Cancel microphone request", "microphone-slash"},
          {"on", "Mute microphone", "microphone"}
        ] do
      mic = control(status, true)

      assert has?(
               mic,
               "#conference-microphone[aria-label='#{label}']:not([disabled]) [data-icon=#{icon}]",
               MicrophoneControl
             )

      assert %{name: :toggle_microphone, target: "conference-panel", params: %{generation: 4}} =
               MicrophoneControl.action(:toggle, %{}, mic).next_action
    end
  end

  test "host restriction disables capture and describes the control on keyboard focus" do
    mic = control("off", false)

    assert has?(
             mic,
             "[tabindex='0'][aria-describedby=microphone-restriction] #conference-microphone[disabled]",
             MicrophoneControl
           )

    assert has?(mic, "#microphone-restriction[role=tooltip]", MicrophoneControl)
    assert MicrophoneControl.action(:toggle, %{}, mic) == mic
  end

  test "blocked playback offers an audio gesture and unsupported calling leaves room usable" do
    panel = Component.put_state(init(), connected: true, audio_blocked: true)
    assert has?(panel, "#conference-enable-audio")
    assert has?(Component.put_state(panel, supported: false), "#conference-unsupported")
    assert ConferencePanel.action(:activity_result, %{}, panel) == panel
  end

  test "stable seat IDs, escaped labels, mute and active speaker states" do
    tiles = [
      %{
        id: "self",
        name: "Alex",
        slot: 0,
        connected: true,
        local?: true,
        microphone?: true,
        speaking?: true
      },
      %{
        id: "guest",
        name: "<script>Sam</script>",
        slot: 2,
        connected: true,
        local?: false,
        microphone?: false,
        speaking?: false
      }
    ]

    panel = Component.put_state(init(), connected: true, tiles: tiles)
    assert has?(panel, "#conference-tile-self[data-speaking=true] .conference-you")
    assert has?(panel, "#conference-tile-self .conference-host")
    refute has?(panel, "#conference-tile-guest .conference-host")
    assert has?(panel, "#conference-tile-self [data-icon=user-circle]")
    assert has?(panel, "#conference-tile-guest[data-slot='2'] [data-icon=microphone-slash]")

    refute has?(
             panel,
             "video, #conference-name-guest script, #conference-tile-self .conference-mic-status"
           )

    assert has?(panel, "#conference-name-guest[title='<script>Sam</script>']")
  end

  test "absent hosts and reserved guests count toward capacity without mic indicators" do
    tiles =
      for slot <- 0..2 do
        %{
          id: "seat-#{slot}",
          name: "Seat #{slot}",
          slot: slot,
          connected: slot == 1,
          local?: slot == 1,
          microphone?: false,
          speaking?: false
        }
      end

    panel = Component.put_state(init(), connected: true, tiles: tiles)

    {html, _, _} =
      Renderer.render_dom(ConferencePanel.template().(panel.state), %Renderer.Env{}, %Server{})

    document = LazyHTML.from_fragment(html)
    assert document |> LazyHTML.query("#conference-capacity") |> LazyHTML.text() == "3/5 seats"

    assert document
           |> LazyHTML.query("#conference-tile-seat-0 .conference-away")
           |> LazyHTML.text() == "Away"

    assert document
           |> LazyHTML.query("#conference-tile-seat-2 .conference-away")
           |> LazyHTML.text() == "Reconnecting"

    refute has?(panel, ".conference-tile[data-connected=false] .conference-mic-status")
  end

  defp init, do: ConferencePanel.init(%{}, %Component{}, %Server{})

  defp control(status, allowed) do
    mic = MicrophoneControl.init(%{}, %Component{}, %Server{})

    state = %{
      connected: true,
      supported: true,
      microphone: status,
      microphone_allowed: allowed,
      generation: 4
    }

    MicrophoneControl.action(:sync, %{control: state, next_action: nil}, mic)
  end

  defp has?(component, selector, module \\ ConferencePanel) do
    {html, _, _} =
      Renderer.render_dom(module.template().(component.state), %Renderer.Env{}, %Server{})

    LazyHTML.from_fragment(html) |> LazyHTML.query(selector) |> Enum.any?()
  end
end
