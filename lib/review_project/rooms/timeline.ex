defmodule ReviewProject.Rooms.Timeline do
  @moduledoc false

  def new(now),
    do: %{
      video_id: nil,
      video_source: nil,
      position: 0.0,
      playing: false,
      revision: 0,
      at: now,
      volume: 80,
      muted: false,
      volume_revision: 0
    }

  def snapshot(timeline, now) do
    timeline
    |> Map.put(:position, position(timeline, now))
    |> Map.put(:server_time_ms, now)
    |> Map.delete(:at)
  end

  def bump(timeline, now),
    do: %{timeline | position: position(timeline, now), at: now, revision: timeline.revision + 1}

  # The session supplies a bounded descriptor; the browser owns the file.
  def select_file(timeline, source, now) do
    next = bump(timeline, now)

    %{
      next
      | video_id: "local_file:" <> source.id,
        video_source: source,
        playing: false,
        position: 0.0
    }
  end

  def clear(timeline, now) do
    next = bump(timeline, now)
    %{next | video_id: nil, video_source: nil, playing: false, position: 0.0}
  end

  def select_replay(timeline, source, now) do
    next = bump(timeline, now)

    %{
      next
      | video_id: "slippi_replay:" <> source.id,
        video_source: source,
        playing: false,
        position: 0.0
    }
  end

  # Preserve the actual end across arbitrarily delayed maintenance and authority bumps.
  def playback_end(%{playing: true, video_source: %{duration: duration}} = timeline)
      when is_number(duration) and duration > 0,
      do: timeline.at + ceil(max(0, duration - timeline.position) * 1000)

  def playback_end(_timeline), do: nil

  def playing?(%{playing: false}, _now), do: false

  def playing?(timeline, now) do
    duration = timeline.video_source && Map.get(timeline.video_source, :duration)
    timeline.video_id != nil and (is_nil(duration) or position(timeline, now) < duration)
  end

  # Level and mute share one revision, independent of seeks and source selections.
  def command(timeline, %{"op" => "volume"} = command, _now) do
    volume = command["volume"]
    muted = Map.get(command, "muted", timeline.muted)

    cond do
      timeline.video_id == nil ->
        {:error, :no_video}

      timeline.video_source.kind not in ["youtube", "local_file"] ->
        {:error, :invalid_command}

      Map.get(timeline.video_source, :available) == false ->
        {:error, :source_unavailable}

      command["volume_revision"] != timeline.volume_revision ->
        {:error, :stale_revision}

      not is_integer(volume) or volume < 0 or volume > 100 ->
        {:error, :invalid_command}

      not is_boolean(muted) ->
        {:error, :invalid_command}

      true ->
        {:ok,
         %{timeline | volume: volume, muted: muted, volume_revision: timeline.volume_revision + 1}}
    end
  end

  def command(timeline, command, now) do
    next = bump(timeline, now)

    case command do
      %{"op" => "video", "video_id" => id} when is_binary(id) ->
        if Regex.match?(~r/\A[A-Za-z0-9_-]{11}\z/, id),
          do:
            {:ok,
             %{
               next
               | video_id: id,
                 video_source: %{kind: "youtube", id: id},
                 muted: true,
                 playing: false,
                 position: 0.0
             }},
          else: {:error, :invalid_video}

      _ when is_nil(timeline.video_id) ->
        {:error, :no_video}

      %{"op" => "play"} ->
        {:ok, %{next | playing: true}}

      %{"op" => "pause"} ->
        {:ok, %{next | playing: false}}

      %{"op" => "set_playback", "position" => value, "playing" => playing}
      when is_number(value) and value >= 0 and value <= 1_000_000 and is_boolean(playing) ->
        {:ok, %{next | position: value * 1.0, playing: playing}}

      %{"op" => "seek", "position" => value}
      when is_number(value) and value >= 0 and value <= 1_000_000 ->
        {:ok, %{next | position: value * 1.0}}

      _ ->
        {:error, :invalid_command}
    end
  end

  defp position(timeline, now),
    do: timeline.position + if(timeline.playing, do: max(0, now - timeline.at) / 1000, else: 0)
end
