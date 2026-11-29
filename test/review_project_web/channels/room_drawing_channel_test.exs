defmodule ReviewProjectWeb.RoomDrawingChannelTest do
  use ReviewProject.DataCase, async: false
  import Phoenix.ChannelTest
  import ReviewProject.RoomsFixtures
  alias ReviewProject.Rooms.Session
  alias ReviewProjectWeb.{RoomChannel, RoomSocket}
  @endpoint ReviewProjectWeb.Endpoint

  setup do
    c = room_fixture()
    start_supervised!({Session, room_id: c.room.id})

    host_socket =
      socket(RoomSocket, "drawing-host", %{
        session_token: ReviewProject.Accounts.generate_user_session_token(c.scope.user),
        current_scope: c.scope,
        browser_identity: browser_identity()
      })

    {:ok, host_reply, host} =
      subscribe_and_join(host_socket, RoomChannel, "room:#{c.room.id}", %{
        "display_name" => "Host"
      })

    guest_socket =
      socket(RoomSocket, "drawing-guest", %{
        session_token: nil,
        current_scope: nil,
        browser_identity: browser_identity()
      })

    {:ok, _, guest} =
      subscribe_and_join(guest_socket, RoomChannel, "room:#{c.room.id}", %{
        "display_name" => "Guest",
        "invitation" => c.invitation_token
      })

    {:ok, Map.merge(c, %{host: host, guest: guest, host_reply: host_reply})}
  end

  test "drawing updates use membership-authorized channel and stay out of ordinary snapshots",
       c do
    s = c.host_reply.snapshot

    params = %{
      "epoch" => s.epoch,
      "revision" => s.revision,
      "authority_revision" => s.authority_revision,
      "connection_generation" => c.host_reply.connection_generation,
      "page_id" => "document",
      "metadata" => %{
        "name" => "clip.mp4",
        "size" => 100,
        "duration" => 60.0,
        "mime" => "video/mp4",
        "video_codec" => "h264",
        "audio_codec" => "aac",
        "codec" => "video/mp4; codecs=\"avc1.42E01E, mp4a.40.2\""
      }
    }

    ref = push(c.host, "file_offer", params)
    assert_reply ref, :ok, %{video_source: %{id: source_id}, revision: revision}

    guards =
      Map.merge(params, %{
        "source_id" => source_id,
        "revision" => revision,
        "drawing_revision" => 0
      })

    begin =
      Map.merge(guards, %{
        "op" => "begin",
        "id" => Ecto.UUID.generate(),
        "position" => 3.25,
        "geometry" => %{"width" => 1280, "height" => 720}
      })

    ref = push(c.guest, "drawing", begin)
    assert_reply ref, :error, %{reason: "host_only"}
    ref = push(c.host, "drawing", begin)

    assert_reply ref, :ok, %{
      revision: drawing_revision,
      snapshot: %{revision: playback_revision},
      drawing: %{position: 3.25}
    }

    assert_push "drawing", %{drawing: %{position: 3.25, editing: true}}
    ref = push(c.guest, "drawing", %{"op" => "sync"})
    assert_reply ref, :ok, %{revision: ^drawing_revision, drawing: %{elements: []}}

    mutation = %{
      "op" => "start",
      "element" => %{
        "id" => "stroke",
        "tool" => "pencil",
        "color" => "#ff0000",
        "points" => [[0.1, 0.2]]
      }
    }

    ref =
      push(
        c.host,
        "drawing",
        Map.merge(guards, %{
          "op" => "update",
          "revision" => playback_revision,
          "drawing_revision" => drawing_revision,
          "mutation" => mutation
        })
      )

    assert_reply ref, :ok, %{drawing: %{preview: %{"id" => "stroke"}}}
    ref = push(c.guest, "snapshot", %{})
    assert_reply ref, :ok, snapshot
    assert snapshot.revision == playback_revision
    refute Map.has_key?(snapshot, :drawing)
    refute Map.has_key?(snapshot, :elements)
  end
end
