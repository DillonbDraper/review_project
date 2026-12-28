defmodule ReviewProject.Rooms.TimelineTest do
  use ExUnit.Case, async: true
  alias ReviewProject.Rooms.Timeline

  test "volume is bounded, versioned separately and retained across source changes" do
    empty = Timeline.new(0)
    change = %{"op" => "volume", "volume" => 0, "volume_revision" => 0}
    assert {:error, :no_video} = Timeline.command(empty, change, 0)
    file = Timeline.select_file(empty, %{kind: "local_file", id: "one", available: true}, 0)
    {:ok, playing} = Timeline.command(file, %{"op" => "play"}, 1000)

    for value <- [-1, 101, 3.5, "40", nil] do
      assert {:error, :invalid_command} =
               Timeline.command(playing, %{change | "volume" => value}, 2000)
    end

    assert {:ok, silent} = Timeline.command(playing, change, 2000)
    assert silent == %{playing | volume: 0, volume_revision: 1}
    assert {:error, :stale_revision} = Timeline.command(silent, change, 2100)
    next = %{change | "volume" => 100, "volume_revision" => 1}
    offline = put_in(silent.video_source.available, false)
    assert {:error, :source_unavailable} = Timeline.command(offline, next, 2100)
    replay = Timeline.select_replay(silent, %{kind: "slippi_replay", id: "two"}, 2200)
    assert {:error, :invalid_command} = Timeline.command(replay, next, 2300)

    assert {:ok, %{volume: 0} = video} =
             Timeline.command(replay, %{"op" => "video", "video_id" => "M7lc1UVf-VE"}, 2400)

    assert {:ok, %{volume: 100}} = Timeline.command(video, next, 2500)
  end

  test "YouTube starts muted and toggling sound preserves the slider and transport" do
    select = %{"op" => "video", "video_id" => "M7lc1UVf-VE"}
    {:ok, video} = Timeline.command(Timeline.new(0), select, 100)
    assert video.muted
    {:ok, playing} = Timeline.command(video, %{"op" => "play"}, 200)

    unmute = %{"op" => "volume", "volume" => 80, "muted" => false, "volume_revision" => 0}

    for invalid <- [nil, "false", 0] do
      assert {:error, :invalid_command} =
               Timeline.command(playing, %{unmute | "muted" => invalid}, 300)
    end

    assert {:ok, audible} = Timeline.command(playing, unmute, 300)
    assert audible == %{playing | muted: false, volume_revision: 1}
    assert {:error, :stale_revision} = Timeline.command(audible, unmute, 400)
    assert {:ok, %{muted: true, volume: 80}} = Timeline.command(audible, select, 500)
  end

  test "local_fileed playback end accounts for seek and elapsed time" do
    source = %{kind: "local_file", id: "asset", duration: 60.0}
    timeline = Timeline.select_file(Timeline.new(0), source, 0)

    assert {:ok, timeline} =
             Timeline.command(
               timeline,
               %{"op" => "set_playback", "position" => 20, "playing" => true},
               1000
             )

    assert Timeline.playback_end(timeline) == 41_000
    assert Timeline.playing?(timeline, 40_999)
    refute Timeline.playing?(timeline, 41_000)
    assert Timeline.playback_end(Timeline.bump(timeline, 2000)) == 41_000
    assert {:ok, paused} = Timeline.command(timeline, %{"op" => "pause"}, 2000)
    assert Timeline.playback_end(paused) == nil
  end

  test "raw local_fileed ids and malformed playback commands cannot select media" do
    timeline = Timeline.new(0)

    assert {:error, :invalid_video} =
             Timeline.command(timeline, %{"op" => "video", "video_id" => "local_file:asset"}, 0)

    assert {:error, :no_video} =
             Timeline.command(
               timeline,
               %{"op" => "video", "source" => %{"kind" => "local_file", "id" => "asset"}},
               0
             )

    assert {:ok, selected} =
             Timeline.command(timeline, %{"op" => "video", "video_id" => "abcdefghijk"}, 0)

    assert {:error, :invalid_command} =
             Timeline.command(selected, %{"op" => "seek", "position" => -1}, 0)

    assert {:error, :invalid_command} =
             Timeline.command(
               selected,
               %{"op" => "set_playback", "position" => 0, "playing" => "true"},
               0
             )
  end
end
