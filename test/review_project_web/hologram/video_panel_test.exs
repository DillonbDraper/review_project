defmodule ReviewProjectWeb.Hologram.VideoPanelTest do
  use ExUnit.Case, async: true
  alias Hologram.{Component, Server}
  alias Hologram.Template.Renderer
  alias ReviewProjectWeb.Hologram.{PlaybackState, VideoPanel}

  test "replay selection is always available while room authority is enforced" do
    workspace = VideoPanel.init(%{}, %Component{}, %Server{})

    for component <- [workspace, select(workspace, "M7lc1UVf-VE"), room_video()] do
      doc = document(component)

      assert Enum.count(
               LazyHTML.query(
                 doc,
                 "#select-source:not([disabled])[aria-controls='switch-video-dialog']"
               )
             ) == 1

      assert Enum.count(LazyHTML.query(doc, "#switch-video-dialog")) == 1
      assert VideoPanel.action(:open_replay, %{}, component).state.replay_open
    end

    unjoined = VideoPanel.init(%{room_id: "room"}, %Component{}, %Server{})

    for component <- [unjoined, room_video("guest")] do
      assert Enum.count(LazyHTML.query(document(component), "#select-source")) == 0
      refute VideoPanel.action(:open_replay, %{}, component).state.replay_open
    end
  end

  test "share callbacks use the native scope generation and selection request" do
    opened = VideoPanel.action(:open_share, %{}, room_video())
    chosen = VideoPanel.action(:choose_share, %{}, opened)

    params = %{
      event: "chosen",
      generation: chosen.state.sharing.generation,
      request: chosen.state.sharing.selection_serial,
      handle: "file:new",
      name: "clip.mp4",
      size: 100
    }

    assert VideoPanel.action(:share_native, %{params | generation: -1}, chosen) == chosen
    inspecting = VideoPanel.action(:share_native, params, chosen)
    assert inspecting.state.sharing.selection.phase == :inspecting

    failed =
      VideoPanel.action(
        :share_native,
        %{
          event: "inspected",
          generation: params.generation,
          request: params.request,
          status: "error",
          reason: "inspection_timeout"
        },
        inspecting
      )

    assert failed.state.share_open
    assert failed.state.sharing.selection == nil
    assert failed.state.playback == opened.state.playback
    assert Enum.count(LazyHTML.query(document(failed), "#choose-source")) == 1
  end

  test "closing the chooser or entering a URL releases the pending source selection" do
    initial = VideoPanel.init(%{}, %Component{}, %Server{})
    open = VideoPanel.action(:open_switch, %{}, initial)
    chosen = VideoPanel.action(:picked, %{name: "game.SLP", handle: "replay"}, open)
    assert chosen.state.replay_file
    assert chosen.state.picked_handle == "replay"

    blank = VideoPanel.action(:update_source, %{event: %{value: " "}}, chosen)
    assert blank.state.picked_handle == "replay"
    url = VideoPanel.action(:update_source, %{event: %{value: "M7lc1UVf-VE"}}, chosen)
    closed = VideoPanel.action(:close_switch, %{}, chosen)

    for panel <- [url, closed] do
      assert panel.state.picked_file == ""
      refute panel.state.replay_file
      refute panel.state.picked_handle
    end

    refute closed.state.switch_open
    assert VideoPanel.action(:picked, %{name: "old.SLP", handle: "old"}, closed) == closed
  end

  test "workspace share entry explains room staging before and after YouTube selection" do
    workspace = VideoPanel.init(%{}, %Component{}, %Server{})

    for component <- [workspace, select(workspace, "M7lc1UVf-VE")] do
      doc = document(component)

      assert Enum.count(
               LazyHTML.query(
                 doc,
                 "#select-source:not([disabled])[aria-controls='switch-video-dialog']"
               )
             ) == 1

      open = VideoPanel.action(:open_switch, %{}, component)
      doc = document(VideoPanel.action(:picked, %{name: "movie.mp4", handle: "picked"}, open))

      assert LazyHTML.text(LazyHTML.query(doc, "#share-room-required")) =~
               "Create or join a room"

      assert Enum.count(LazyHTML.query(doc, "#share-create-room")) == 1
      assert Enum.empty?(LazyHTML.query(doc, "#choose-share, #cancel-share, #use-share"))
      opened = VideoPanel.action(:open_share, %{}, component)
      assert opened.state.share_generation == 0
      assert opened.next_command == component.next_command
      assert opened.state.playback == component.state.playback
      create = VideoPanel.action(:create_share_room, %{}, opened)
      assert create.next_action.name == :open_create
      assert create.next_action.target == "room-controls"
    end
  end

  test "only a connected room controller can open the actual share flow" do
    controller = room_video()

    assert Enum.count(
             LazyHTML.query(
               document(controller),
               "#select-source:not([disabled]), #choose-source"
             )
           ) == 2

    assert Enum.empty?(
             LazyHTML.query(document(controller), "#share-room-required, #share-create-room")
           )

    opened = VideoPanel.action(:open_share, %{}, controller)
    assert opened.state.share_open
    assert VideoPanel.action(:create_share_room, %{}, controller) == controller

    unjoined = VideoPanel.init(%{room_id: "room"}, %Component{}, %Server{})

    for component <- [unjoined, room_video("guest")] do
      assert Enum.empty?(LazyHTML.query(document(component), "#select-source"))
      assert VideoPanel.action(:open_share, %{}, component) == component
      assert VideoPanel.action(:create_share_room, %{}, component) == component
    end

    assert Enum.empty?(
             LazyHTML.query(document(unjoined), "#share-availability, #replay-availability")
           )

    assert LazyHTML.text(LazyHTML.query(document(unjoined), "#video-playback-status")) == ""
  end

  test "popover positioning waits for native opening and preserves playback state" do
    component = VideoPanel.init(%{}, %Component{}, %Server{})
    positioned = VideoPanel.action(:playback_info_clicked, %{}, component)
    assert positioned.state == component.state
    assert positioned.next_action.name == :position_playback_info
    assert positioned.next_action.delay > 0
  end

  defp select(component, source) do
    component = VideoPanel.action(:load_video, %{event: %{"source" => source}}, component)
    command = component.next_command
    server = VideoPanel.command(command.name, command.params, %Server{})
    action = server.next_action
    VideoPanel.action(action.name, action.params, component)
  end

  defp room_video(self_id \\ "host") do
    component = VideoPanel.init(%{room_id: "room"}, %Component{}, %Server{})

    VideoPanel.action(
      :room_event,
      %{
        kind: :joined,
        room_generation: 1,
        self_id: self_id,
        connection_generation: 1,
        snapshot: %{
          room_id: "room",
          epoch: "epoch",
          revision: 1,
          volume: 80,
          muted: false,
          volume_revision: 0,
          authority_revision: 1,
          controller_id: "host",
          video_id: "M7lc1UVf-VE",
          position: 0,
          playing: false,
          server_time_ms: 1000,
          seats: [%{id: "host", display_name: "Host", connected: true, connection_generation: 1}],
          roster_revision: 1
        }
      },
      component
    )
  end

  test "message seeks recheck identity, readiness and playback handoff before submission" do
    guest = room_video("guest")
    playback = guest.state.playback
    desired = playback.desired
    media = %{video_id: desired.video_id, epoch: desired.epoch, position: 2.567}
    seek = fn panel, ref -> VideoPanel.action(:seek_message, %{media: ref}, panel) end
    sample = %{playback.sample | ready: true, duration: 60, video_id: desired.video_id, state: 2}

    {playback, _} = PlaybackState.event(playback, :sample, sample)
    ready = Component.put_state(guest, Map.put(PlaybackState.view(playback), :playback, playback))

    assert seek.(ready, media) == ready
    preparing = room_video()
    assert seek.(preparing, media) == preparing

    handoff = %{desired | controller_id: "guest", authority_revision: 2, revision: 2}

    roster = fn panel, snapshot ->
      VideoPanel.action(
        :room_event,
        %{kind: :roster, room_generation: 1, snapshot: snapshot},
        panel
      )
    end

    controller = roster.(ready, handoff)
    assert controller.next_action.params.context.can_play
    refute controller.next_action.params.context.owner
    assert seek.(controller, %{media | epoch: "other"}) == controller
    assert seek.(controller, %{media | video_id: "other"}) == controller
    submitted = seek.(controller, media)
    assert submitted.state.playback.pending.command == %{op: "seek", position: 2.567}

    assert submitted.state.playback.pending.guards == %{
             epoch: desired.epoch,
             authority_revision: 2,
             revision: 2
           }

    reclaimed = roster.(controller, %{desired | authority_revision: 3, revision: 3})
    assert seek.(reclaimed, media) == reclaimed
  end

  test "routine playback and pending commands take no status row in solo or room review" do
    solo = VideoPanel.init(%{}, %Component{}, %Server{}) |> select("M7lc1UVf-VE")

    for component <- [solo, room_video()] do
      assert LazyHTML.text(
               LazyHTML.query(document(component), "#video-playback-status.field-hint")
             ) =~
               "Preparing"

      state = component.state.playback
      sample = %{state.sample | ready: true, state: 5, video_id: state.desired.video_id}
      {ready, _} = PlaybackState.event(state, :sample, sample)
      {playing, _} = PlaybackState.event(ready, :toggle, %{})

      for playback <- [ready, playing] do
        doc = document(Component.put_state(component, PlaybackState.view(playback)))

        assert Enum.empty?(
                 LazyHTML.query(doc, "#video-playback-status.field-hint, #video-buffering")
               )

        assert LazyHTML.text(LazyHTML.query(doc, "#video-playback-status")) == ""
      end
    end
  end

  test "initial selection lives in the header without a numbered heading or source footer" do
    component = VideoPanel.init(%{}, %Component{}, %Server{})
    document = document(component)

    assert Enum.count(LazyHTML.query(document, ".video-header #select-source")) == 1

    assert Enum.count(
             LazyHTML.query(
               document,
               "#switch-video-source ~ #switch-video-submit"
             )
           ) == 1

    assert Enum.empty?(
             LazyHTML.query(
               document,
               "#video-heading, .video-source-area, #video-source-help, #open-switch-video"
             )
           )
  end

  test "source edits survive player and room updates before submission" do
    for component <- [VideoPanel.init(%{}, %Component{}, %Server{}), room_video()] do
      source = "https://youtu.be/dQw4w9WgXcQ"
      edited = VideoPanel.action(:update_source, %{event: %{value: source}}, component)
      sample = Map.put(edited.state.playback.sample, :generation, edited.state.player_generation)
      {state, _effects} = PlaybackState.event(edited.state.playback, :sample, sample)
      updated = Component.put_state(edited, Map.put(PlaybackState.view(state), :playback, state))
      assert updated.state.source == source

      submitted =
        VideoPanel.action(:load_video, %{event: %{"source" => source}}, updated)

      assert submitted.next_command.name == :resolve_video
      assert submitted.next_command.params.source == source
    end
  end

  test "solo selection retains a stable native-owned host and accessible controls" do
    component =
      VideoPanel.init(%{}, %Component{}, %Server{}) |> select("https://youtu.be/M7lc1UVf-VE")

    document = document(component)
    assert component.state.video_id == "M7lc1UVf-VE"
    assert Enum.count(LazyHTML.query(document, "#video-player-host")) == 1
    assert Enum.empty?(LazyHTML.query(document, "#video-empty"))

    assert LazyHTML.text(LazyHTML.query(document, "#current-video-source .source-badge")) ==
             "YouTube"

    assert LazyHTML.text(LazyHTML.query(document, "#current-video-source .source-name")) ==
             "https://www.youtube.com/watch?v=M7lc1UVf-VE"

    assert Enum.empty?(LazyHTML.query(document, ".video-header a"))

    assert Enum.empty?(LazyHTML.query(document, ".playback-controls, #video-authority"))
    assert Enum.count(LazyHTML.query(document, ".video-header #select-source")) == 1

    assert Enum.count(
             LazyHTML.query(
               document,
               "#select-source + #current-video-source"
             )
           ) == 1

    assert Enum.empty?(LazyHTML.query(document, "#video-source-form"))
    refute component.state.loading?
  end

  test "room videos use native controls and keep authority and buffering in the header" do
    for {kind, label} <- [{"youtube", "YouTube"}, {"local_file", "Shared video"}] do
      component = room_video("guest")
      playback = component.state.playback
      source = %{kind: kind, id: "one", name: "clip.mp4"}
      desired = Map.put(playback.desired, :video_source, source)
      sample = %{playback.sample | ready: true, state: 3, buffering_since: 0, now: 1000}
      view = PlaybackState.view(%{playback | desired: desired, sample: sample})
      doc = document(Component.put_state(component, view))

      assert LazyHTML.text(LazyHTML.query(doc, ".source-badge")) == label
      assert LazyHTML.text(LazyHTML.query(doc, ".video-header #video-authority")) =~ "Host"
      assert Enum.count(LazyHTML.query(doc, ".video-header #video-buffering")) == 1

      assert Enum.empty?(
               LazyHTML.query(
                 doc,
                 ".playback-controls, #video-play-pause, #video-time, #video-seek, #video-volume, #video-mute"
               )
             )
    end
  end

  test "Slippi keeps the replay controls without audio or enable controls" do
    component = VideoPanel.init(%{}, %Component{}, %Server{})
    source = %{kind: "slippi_replay", id: "one", name: "match.slp", frames: 60, duration: 1}

    {playback, _} =
      PlaybackState.event(component.state.playback, :local_replay, %{source: source})

    doc = document(Component.put_state(component, PlaybackState.view(playback)))

    assert Enum.count(LazyHTML.query(doc, ".playback-controls #video-play-pause")) == 1
    assert Enum.count(LazyHTML.query(doc, "#video-time, #video-seek[aria-valuetext]")) == 2
    assert Enum.empty?(LazyHTML.query(doc, "#video-mute, #video-volume, #video-enable"))
  end

  test "native video keeps local enable and retry actions available when needed" do
    component = room_video("guest")
    state = component.state.playback
    state = %{state | desired: %{state.desired | playing: true}}
    sample = %{state.sample | ready: true, state: 5}

    render = fn sample ->
      document(Component.put_state(component, PlaybackState.view(%{state | sample: sample})))
    end

    assert Enum.empty?(LazyHTML.query(render.(sample), "#video-enable, #video-retry"))
    blocked = render.(%{sample | blocked: true})

    assert Enum.count(
             LazyHTML.query(blocked, "#video-enable:not([disabled]), #video-enable-info")
           ) == 2

    failed = render.(%{sample | error: "Playback failed"})
    assert Enum.count(LazyHTML.query(failed, "#video-retry:not([disabled])")) == 1
  end

  test "switching can be canceled and only closes after a valid replacement" do
    selected = VideoPanel.init(%{}, %Component{}, %Server{}) |> select("M7lc1UVf-VE")
    opened = VideoPanel.action(:open_switch, %{}, selected)
    assert opened.state.switch_open
    assert opened.state.source == ""

    canceled = VideoPanel.action(:close_switch, %{}, opened)
    refute canceled.state.switch_open
    assert canceled.state.video_id == selected.state.video_id

    invalid = opened |> select("https://evil.example")
    assert invalid.state.switch_open
    assert invalid.state.video_id == selected.state.video_id

    assert Enum.count(
             LazyHTML.query(document(invalid), "#switch-video-source[aria-invalid='true']")
           ) == 1

    replaced = invalid |> select("dQw4w9WgXcQ")
    refute replaced.state.switch_open
    assert replaced.state.video_id == "dQw4w9WgXcQ"
    assert replaced.state.playback_error == ""

    reopened = VideoPanel.action(:open_switch, %{}, replaced)
    same_video = reopened |> select("dQw4w9WgXcQ")
    refute same_video.state.switch_open
  end

  test "invalid replacements preserve selection and live/playlist-only input is explained" do
    component = VideoPanel.init(%{}, %Component{}, %Server{}) |> select("M7lc1UVf-VE")

    for source <- [
          "https://evil.example",
          "https://youtube.com/live/M7lc1UVf-VE",
          "https://youtube.com/playlist?list=123"
        ] do
      invalid = select(component, source)
      assert invalid.state.video_id == component.state.video_id
      document = document(invalid)
      assert Enum.count(LazyHTML.query(document, "#video-player-host")) == 1

      assert Enum.count(LazyHTML.query(document, "#switch-video-source[aria-invalid='true']")) ==
               1

      assert LazyHTML.text(LazyHTML.query(document, "#switch-video-error")) != ""
    end
  end

  test "room playback is unavailable before admission and forged selection events do not resolve" do
    component = VideoPanel.init(%{room_id: "room"}, %Component{}, %Server{})
    assert Enum.count(LazyHTML.query(document(component), "#select-source")) == 0
    assert Enum.empty?(LazyHTML.query(document(component), ".playback-controls"))
    attempted = VideoPanel.action(:load_video, %{event: %{"source" => "M7lc1UVf-VE"}}, component)
    assert attempted.next_command == nil
    assert attempted.state.video_id == nil
    refute VideoPanel.action(:open_switch, %{}, component).state.switch_open
  end

  test "losing playback control closes the switch modal and prevents reopening it" do
    component =
      room_video()
      |> then(&VideoPanel.action(:open_switch, %{}, &1))

    stopped =
      VideoPanel.action(
        :room_event,
        %{kind: :stopped, room_generation: 1, generation: 1, mode: "stop"},
        component
      )

    refute stopped.state.switch_open
    refute stopped.state.can_control
    refute VideoPanel.action(:open_switch, %{}, stopped).state.switch_open
  end

  test "room replacement keeps the modal open until the room accepts the selection" do
    opened = room_video() |> then(&VideoPanel.action(:open_switch, %{}, &1))
    pending = opened |> select("dQw4w9WgXcQ")
    assert pending.state.switch_open
    assert pending.state.busy
    assert pending.state.video_id == "M7lc1UVf-VE"

    snapshot = %{pending.state.playback.desired | revision: 2, video_id: "dQw4w9WgXcQ"}

    accepted =
      VideoPanel.action(
        :control_result,
        %{
          generation: pending.state.playback.generation,
          request: pending.state.playback.pending.id,
          status: "ok",
          result: snapshot
        },
        pending
      )

    refute accepted.state.switch_open
    assert accepted.state.video_id == "dQw4w9WgXcQ"
  end

  test "followers can view the selected link but cannot open the switch modal" do
    follower = room_video("guest")
    assert Enum.count(LazyHTML.query(document(follower), "#select-source")) == 0
    refute VideoPanel.action(:open_switch, %{}, follower).state.switch_open
  end

  test "stale source resolution cannot replace a newer player generation" do
    component = VideoPanel.init(%{}, %Component{}, %Server{})
    component = VideoPanel.action(:load_video, %{event: %{"source" => "M7lc1UVf-VE"}}, component)

    stale =
      VideoPanel.action(
        :source_resolved,
        %{request: 1, generation: -1, video_id: "M7lc1UVf-VE"},
        component
      )

    assert stale.state.video_id == nil
  end

  test "Destroy can be selected while editing a supported source" do
    component = VideoPanel.init(%{}, %Component{}, %Server{})

    component =
      Component.put_state(component,
        drawing_owner: true,
        drawing_supported: true,
        drawing_editing: true
      )

    updated = VideoPanel.action(:drawing_tool, %{tool: "destroy"}, component)
    assert updated.state.drawing.tool == "destroy"
  end

  test "YouTube drawing panel is visibly unavailable with an explanatory popover" do
    workspace = VideoPanel.init(%{}, %Component{}, %Server{})
    doc = document(select(workspace, "M7lc1UVf-VE"))
    assert Enum.count(LazyHTML.query(doc, "#drawing-toolbar[data-unavailable='true']")) == 1

    assert Enum.count(
             LazyHTML.query(
               doc,
               "#drawing-destroy[disabled], #drawing-eraser[disabled], #drawing-actions #drawing-save[disabled]"
             )
           ) == 3

    assert Enum.count(
             LazyHTML.query(
               doc,
               "#drawing-status + #drawing-unavailable-info:not([disabled])[popovertarget='drawing-unavailable-explanation']"
             )
           ) == 1

    assert LazyHTML.text(LazyHTML.query(doc, "#drawing-unavailable-explanation[popover='auto']")) =~
             "Youtube forbids drawing over the Youtube iframe embed."

    assert Enum.empty?(LazyHTML.query(doc, "#drawing-colors"))
    assert Enum.empty?(LazyHTML.query(doc, "#drawing-clear, #drawing-done"))

    for {button, label, icon} <- [
          {"pencil", "Pencil", "pencil-line"},
          {"marker", "Marker", "highlighter"},
          {"arrow", "Arrow", "arrow-down"},
          {"eraser", "Eraser", "eraser"},
          {"destroy", "Destroy", "bomb"},
          {"undo", "Undo", "arrow-counter-clockwise"},
          {"save", "Save", "floppy-disk"},
          {"discard", "Discard", "trash"}
        ] do
      assert Enum.count(
               LazyHTML.query(
                 doc,
                 "#drawing-#{button}[title='#{label}'][aria-label='#{label}'] [data-icon='#{icon}'][aria-hidden='true']"
               )
             ) == 1
    end

    assert Enum.count(LazyHTML.query(doc, "#drawing-actions #drawing-discard")) == 1
  end

  defp document(component) do
    {html, _, _} =
      Renderer.render_dom(VideoPanel.template().(component.state), %Renderer.Env{}, %Server{})

    LazyHTML.from_fragment(html)
  end
end
