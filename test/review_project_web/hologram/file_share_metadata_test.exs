defmodule ReviewProjectWeb.Hologram.FileShareMetadataTest do
  use ExUnit.Case, async: true
  alias ReviewProjectWeb.Hologram.FileShareMetadata
  defp file(name), do: %{name: name, size: 100}

  defp tracks(format, video, audio \\ []) do
    %{
      tracks:
        [
          %{type: "General", format: format, codec_id: "isom", duration: 10.0},
          Map.merge(
            %{
              type: "Video",
              format: "AVC",
              profile: "High",
              bit_depth: 8,
              chroma: "4:2:0",
              duration: 10.0
            },
            video
          )
        ] ++ audio
    }
  end

  test "format policy accepts the approved MP4 and native WebM codecs" do
    audio = [%{type: "Audio", format: "AAC", features: "LC", profile: nil}]

    assert {:ok, %{video_codec: "h264", audio_codec: "aac"}} =
             FileShareMetadata.validate(file("clip.mp4"), tracks("MPEG-4", %{}, audio))

    for format <- ["VP8", "VP9", "AV1"] do
      assert {:ok, %{mime: "video/webm"}} =
               FileShareMetadata.validate(
                 file("clip.webm"),
                 tracks("WebM", %{format: format, profile: "Main"})
               )
    end
  end

  test "MP4 accepts OBS iso4, unfamiliar brands and missing brand metadata" do
    audio = [%{type: "Audio", format: "AAC", features: "LC", profile: nil}]
    %{tracks: [general | streams]} = tracks("MPEG-4", %{}, audio)

    for brand <- ["iso4", "iso6", "test", nil] do
      container = Map.merge(general, %{codec_id: brand, profile: "Base Media"})

      assert {:ok, %{mime: "video/mp4", video_codec: "h264", audio_codec: "aac"}} =
               FileShareMetadata.validate(file("recording.mp4"), %{tracks: [container | streams]})
    end
  end

  test "renaming another container to .mp4 does not make it a supported MP4" do
    %{tracks: [general | streams]} = tracks("MPEG-4", %{})

    for container <- [
          %{general | format: "Matroska"},
          Map.merge(general, %{codec_id: "qt  ", profile: "QuickTime"}),
          Map.merge(general, %{
            codec_id: "3gp6",
            profile: "3GPP Media Release 6 Streaming Servers"
          })
        ] do
      assert {:error, _} =
               FileShareMetadata.validate(file("renamed.mp4"), %{tracks: [container | streams]})
    end

    assert {:error, _} = FileShareMetadata.validate(file("clip.mov"), tracks("MPEG-4", %{}))
  end

  test "only VP8 can imply missing chroma, and conflicting metadata still fails" do
    vp8 = %{format: "VP8", profile: nil, chroma: nil}

    for audio <- [[], [%{type: "Audio", format: "Opus"}]] do
      assert {:ok, %{video_codec: "vp8"}} =
               FileShareMetadata.validate(file("clip.webm"), tracks("WebM", vp8, audio))
    end

    for video <- [
          %{vp8 | chroma: "4:4:4"},
          Map.put(vp8, :bit_depth, 10),
          %{vp8 | format: "VP9"},
          %{vp8 | format: "AV1", profile: "Main"}
        ] do
      assert {:error, _} = FileShareMetadata.validate(file("clip.webm"), tracks("WebM", video))
    end
  end

  test "HEVC, AV1 MP4, 10-bit, wrong profiles, audio and hidden tracks are rejected" do
    for video <- [
          %{format: "HEVC"},
          %{format: "AV1"},
          %{bit_depth: 10},
          %{profile: "High 10"},
          %{chroma: "4:4:4"}
        ] do
      assert {:error, _} = FileShareMetadata.validate(file("clip.mp4"), tracks("MPEG-4", video))
    end

    assert {:error, _} =
             FileShareMetadata.validate(file("clip.webm"), tracks("Matroska", %{format: "VP9"}))

    assert {:error, _} =
             FileShareMetadata.validate(
               file("clip.mp4"),
               tracks("MPEG-4", %{}, [
                 %{type: "Audio", format: "AAC", features: "SBR", profile: nil}
               ])
             )

    data = tracks("MPEG-4", %{})

    assert {:error, _} =
             FileShareMetadata.validate(file("clip.mp4"), %{
               data
               | tracks: data.tracks ++ [%{type: "Text"}]
             })
  end
end
