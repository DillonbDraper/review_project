defmodule ReviewProjectWeb.RoomChannelTest do
  use ReviewProject.DataCase, async: false

  import Phoenix.ChannelTest
  import ReviewProject.RoomsFixtures
  alias ReviewProject.{Accounts, Rooms}
  alias ReviewProject.Rooms.Session
  alias ReviewProjectWeb.{RoomChannel, RoomSocket}

  @endpoint ReviewProjectWeb.Endpoint

  setup do
    fixture = room_fixture()
    session = start_supervised!({Session, room_id: fixture.room.id})
    Map.put(fixture, :session, session)
  end

  test "hosts and signed-in guests use their account usernames", ctx do
    {:ok, host} = Accounts.update_username(ctx.scope.user, %{username: "Host_1"})
    guest = ReviewProject.AccountsFixtures.user_fixture()
    {:ok, guest} = Accounts.update_username(guest, %{username: "Guest_1"})

    for user <- [host, guest] do
      scope = Accounts.Scope.for_user(user)
      {:ok, %{self_id: id, snapshot: snapshot}, _} = join_room(ctx, scope)
      assert Enum.any?(snapshot.seats, &(&1.id == id and &1.display_name == user.username))
    end
  end

  test "host and anonymous invitation guests join the durable room", ctx do
    assert {:ok, %{snapshot: %{room_name: "Watch party"}}, _host} = join_room(ctx, ctx.scope)
    assert {:ok, %{self_id: id, snapshot: snapshot}, guest} = join_room(ctx)
    assert snapshot.connected_count == 2
    assert Enum.any?(snapshot.seats, &(&1.id == id and &1.display_name == "Guest"))
    refute Map.has_key?(snapshot, :owner_id)
    ref = push(guest, "snapshot", %{})
    assert_reply ref, :ok, %{connected_count: 2}
  end

  test "guests cannot record and the owner can record YouTube", ctx do
    {:ok, host_join, host} = join_room(ctx, ctx.scope)
    {:ok, guest_join, guest} = join_room(ctx)

    params = %{
      epoch: host_join.snapshot.epoch,
      connection_generation: guest_join.connection_generation,
      id: Ecto.UUID.generate()
    }

    for command <- ["recording_start", "recording_stop"] do
      ref = push(guest, command, params)
      assert_reply ref, :error, %{reason: "not_owner"}
    end

    envelope = Map.take(guest_join.snapshot, [:epoch, :revision, :authority_revision])
    ref = push(host, "control", Map.merge(envelope, %{op: "video", video_id: "M7lc1UVf-VE"}))
    assert_reply ref, :ok, selected
    assert selected.recording == nil

    ref =
      push(host, "recording_start", %{
        params
        | connection_generation: host_join.connection_generation
      })

    assert_reply ref, :ok, %{}
    id = params.id
    ref = push(guest, "snapshot", %{})
    assert_reply ref, :ok, %{recording: %{id: ^id}}
    ref = push(guest, "recording_stop", params)
    assert_reply ref, :error, %{reason: "not_owner"}

    ref =
      push(host, "recording_stop", %{
        params
        | connection_generation: host_join.connection_generation
      })

    assert_reply ref, :ok, %{}
  end

  test "forged ownership and bad invitations cannot bypass admission", ctx do
    assert {:error, %{reason: "invalid_invitation"}} =
             join_room(ctx, nil, browser_identity(), %{
               invitation: "bad",
               role: "owner",
               owner_id: ctx.scope.user.id
             })

    assert {:error, %{reason: "validation", errors: %{display_name: [_]}}} =
             join_room(ctx, nil, browser_identity(), %{display_name: "  "})

    assert {:error, %{reason: "not_found"}} =
             subscribe_and_join(
               socket(RoomSocket, nil, guest_assigns()),
               RoomChannel,
               "room:invalid",
               %{}
             )
  end

  test "playback commands use current membership, authority, epoch and revisions", ctx do
    {:ok, _, host} = join_room(ctx, ctx.scope)
    {:ok, %{snapshot: snapshot}, guest} = join_room(ctx)
    envelope = Map.take(snapshot, [:epoch, :revision, :authority_revision])
    ref = push(guest, "control", Map.merge(envelope, %{op: "video", video_id: "M7lc1UVf-VE"}))
    assert_reply ref, :error, %{reason: "not_controller"}
    ref = push(host, "control", Map.merge(envelope, %{op: "video", video_id: "M7lc1UVf-VE"}))
    assert_reply ref, :ok, selected
    assert selected.video_id == "M7lc1UVf-VE"
    envelope = Map.take(selected, [:epoch, :revision, :authority_revision])

    ref =
      push(
        host,
        "control",
        Map.merge(envelope, %{op: "set_playback", position: 12.25, playing: false})
      )

    assert_reply ref, :ok, %{position: 12.25, playing: false}
    ref = push(host, "control", Map.merge(envelope, %{op: "play"}))
    assert_reply ref, :error, %{reason: "stale_revision"}
    ref = push(host, "snapshot", %{})
    assert_reply ref, :ok, current

    command =
      Map.merge(Map.take(current, [:epoch, :revision, :authority_revision]), %{
        op: "set_playback",
        position: -1,
        playing: true
      })

    ref = push(host, "control", command)
    assert_reply ref, :error, %{reason: "invalid_command"}
    ref = push(host, "control", %{command | position: 0, authority_revision: -1})
    assert_reply ref, :error, %{reason: "stale_authority"}
    ref = push(host, "control", %{command | position: 0, epoch: "old"})
    assert_reply ref, :error, %{reason: "stale_epoch"}
    Accounts.delete_user_session_token(host.assigns.session_token)
    ref = push(host, "control", %{command | position: 0})
    assert_reply ref, :error, %{reason: "session_expired"}
  end

  test "retired upload operations reject control and activity remains a separate bounded event",
       ctx do
    {:ok, %{snapshot: snapshot}, host} = join_room(ctx, ctx.scope)
    {:ok, _, guest} = join_room(ctx)
    guards = Map.take(snapshot, [:epoch, :revision, :authority_revision])
    ref = push(guest, "control", Map.put(guards, :op, "discard_upload"))
    assert_reply ref, :error, %{reason: "not_controller"}
    ref = push(host, "control", Map.put(guards, :op, "discard_upload"))
    assert_reply ref, :error, %{reason: "no_video"}

    for _ <- 1..30 do
      ref = push(guest, "activity", %{})
      assert_reply ref, :ok, %{}
    end

    ref = push(guest, "activity", %{})
    assert_reply ref, :error, %{reason: "rate_limited"}
  end

  test "four guest seats preserve the owner's place", ctx do
    for _ <- 1..4, do: assert({:ok, _, _} = join_room(ctx))
    assert {:error, %{reason: "room_full"}} = join_room(ctx)
    assert {:ok, %{snapshot: %{connected_count: 5}}, _} = join_room(ctx, ctx.scope)
  end

  test "moving a browser seat stops its old channel and explicit leave releases it", ctx do
    identity = browser_identity()
    {:ok, %{self_id: id}, old} = join_room(ctx, nil, identity)
    ref = Process.monitor(old.channel_pid)
    assert {:ok, %{self_id: ^id}, replacement} = join_room(ctx, nil, identity)
    assert_push "room_ended", %{reason: "joined_another_tab"}
    assert_receive {:DOWN, ^ref, :process, _, _}

    ref = push(replacement, "leave", %{})
    assert_reply ref, :ok, %{}
    assert {:ok, %{self_id: new_id}, _} = join_room(ctx, nil, identity)
    refute new_id == id
  end

  test "invitation replacement rejects old links without removing connected guests", ctx do
    {:ok, _, guest} = join_room(ctx)
    assert {:ok, new_token} = Rooms.rotate_invitation(ctx.scope, ctx.room.id)
    ref = push(guest, "snapshot", %{})
    assert_reply ref, :ok, %{}
    assert {:error, %{reason: "invalid_invitation"}} = join_room(ctx)
    assert {:ok, _, _} = join_room(ctx, nil, browser_identity(), %{invitation: new_token})
  end

  test "coordinator death ends stale membership and requests a fresh client join", ctx do
    {:ok, _, guest} = join_room(ctx)
    ref = Process.monitor(guest.channel_pid)
    stop_supervised!(Session)
    assert_push "room_restart", %{}
    assert_receive {:DOWN, ^ref, :process, _, _}
  end

  test "revoked account sessions cannot use an existing channel", ctx do
    {:ok, _, host} = join_room(ctx, ctx.scope)
    Accounts.delete_user_session_token(host.assigns.session_token)
    ref = push(host, "snapshot", %{})
    assert_reply ref, :error, %{reason: "session_expired"}
    assert_push "room_ended", %{reason: "session_expired"}
  end

  defp join_room(ctx, scope \\ nil, identity \\ browser_identity(), params \\ %{}) do
    token = if scope, do: Accounts.generate_user_session_token(scope.user)
    assigns = %{current_scope: scope, session_token: token, browser_identity: identity}

    subscribe_and_join(
      socket(RoomSocket, nil, assigns),
      RoomChannel,
      "room:#{ctx.room.id}",
      Map.merge(
        %{invitation: ctx.invitation_token, display_name: if(scope, do: "Host", else: "Guest")},
        params
      )
    )
  end

  test "guests need independent grants for playback and source selection",
       ctx do
    {:ok, host_join, host} = join_room(ctx, ctx.scope)
    {:ok, guest_join, guest} = join_room(ctx)
    snapshot = guest_join.snapshot

    params = %{
      target: guest_join.self_id,
      target_generation: guest_join.connection_generation,
      permission: "playback",
      enabled: true,
      epoch: snapshot.epoch,
      connection_generation: host_join.connection_generation,
      permission_revision: snapshot.permission_revision
    }

    for event <- ["set_permission", "kick_participant"] do
      ref = push(guest, event, params)
      assert_reply ref, :error, %{reason: "not_owner"}
    end

    video =
      Map.merge(Map.take(snapshot, [:authority_revision, :epoch, :revision]), %{
        op: "video",
        video_id: "M7lc1UVf-VE"
      })

    ref = push(host, "control", video)
    assert_reply ref, :ok, source
    guards = Map.take(source, [:authority_revision, :epoch, :revision])

    volume =
      Map.merge(guards, %{
        op: "volume",
        volume: 27,
        muted: false,
        volume_revision: source.volume_revision
      })

    ref = push(guest, "control", volume)
    assert_reply ref, :error, %{reason: "not_controller"}
    ref = push(guest, "control", Map.put(guards, :op, "play"))
    assert_reply ref, :error, %{reason: "not_controller"}
    ref = push(host, "set_permission", params)
    assert_reply ref, :ok, granted
    ref = push(guest, "control", volume)
    assert_reply ref, :ok, %{volume: 27, muted: false, volume_revision: 1}
    assert_push "room_state", %{volume: 27, muted: false}
    ref = push(guest, "control", Map.merge(video, guards))
    assert_reply ref, :error, %{reason: "not_controller"}
    ref = push(guest, "control", Map.put(guards, :op, "play"))
    assert_reply ref, :ok, %{playing: true} = playing

    ref =
      push(host, "set_permission", %{
        params
        | enabled: false,
          permission_revision: granted.permission_revision
      })

    assert_reply ref, :ok, revoked

    ref =
      push(guest, "control", %{
        volume
        | revision: playing.revision,
          volume_revision: 1,
          muted: true
      })

    assert_reply ref, :error, %{reason: "not_controller"}
    ref = push(guest, "control", Map.merge(guards, %{op: "pause", revision: playing.revision}))
    assert_reply ref, :error, %{reason: "not_controller"}

    grant = %{params | permission: "source", permission_revision: revoked.permission_revision}
    ref = push(host, "set_permission", grant)
    assert_reply ref, :ok, allowed
    replacement = %{video | revision: playing.revision, video_id: "dQw4w9WgXcQ"}
    ref = push(guest, "control", replacement)
    assert_reply ref, :ok, %{controller_id: controller, muted: true, volume: 27} = changed
    assert controller == host_join.self_id

    ref =
      push(host, "set_permission", %{
        grant
        | enabled: false,
          permission_revision: allowed.permission_revision
      })

    assert_reply ref, :ok, _
    ref = push(guest, "control", %{video | revision: changed.revision})
    assert_reply ref, :error, %{reason: "not_controller"}
  end

  defp guest_assigns,
    do: %{current_scope: nil, session_token: nil, browser_identity: browser_identity()}
end
