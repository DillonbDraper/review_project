defmodule ReviewProject.Rooms.StoreTest do
  use ReviewProject.DataCase, async: true
  import ReviewProject.RoomsFixtures
  alias ReviewProject.Rooms
  alias ReviewProject.Rooms.{ChatRoomMessage, Invitation, Room, Seat, Store}

  test "room creation authenticates and assigns ownership server-side" do
    assert {:error, :authentication_required} = Rooms.create_room(nil)
    scope = owner_scope()
    other = owner_scope()

    assert {:ok, %{room: room, invitation_token: token}} =
             Rooms.create_room(scope, %{
               "name" => "  Friday night  ",
               "owner_id" => other.user.id,
               "closed_at" => DateTime.utc_now(),
               "next_join_sequence" => 500
             })

    assert room.owner_id == scope.user.id
    assert room.name == "Friday night"
    assert room.closed_at == nil
    assert room.next_join_sequence == 1
    assert [%Seat{slot: 0, join_sequence: 0, display_name: "Host"}] = Repo.all(Seat)
    assert [%Invitation{token_hash: digest}] = Repo.all(Invitation)
    assert digest == :crypto.hash(:sha256, token)
    refute token == digest
  end

  test "invalid metadata and missing owners roll back the entire creation" do
    assert {:error, changeset} =
             Rooms.create_room(owner_scope(), %{name: String.duplicate("x", 121)})

    assert errors_on(changeset).name != []
    assert Repo.aggregate(Room, :count) == 0
    assert Repo.aggregate(Seat, :count) == 0
    assert {:error, changeset} = Rooms.create_room(%{user: %{id: 9_000_000_000}})
    assert errors_on(changeset).owner_id != []
    assert Repo.aggregate(Invitation, :count) == 0
  end

  test "owner lists, metadata and history are scoped" do
    %{scope: scope, room: room} = room_fixture()
    other = owner_scope()
    other_room = room_fixture(other).room
    assert {:ok, [%Room{id: id}]} = Rooms.list_rooms(scope)
    assert id == room.id
    assert {:error, :forbidden} = Rooms.get_room(scope, other_room.id)
    assert {:error, :authentication_required} = Rooms.list_rooms(nil)
    assert {:error, :authentication_required} = Rooms.list_messages(nil, room.id)
    assert {:error, :not_found} = Rooms.get_room(scope, "invalid")
  end

  describe "set_permission/5" do
    test "returns the updated room and preserves its permissions on invalid input" do
      %{room: room} = room_fixture()
      now = DateTime.utc_now()

      assert {:ok, %Room{} = updated} =
               Store.set_permission(room.id, nil, "drawing", true, now)

      assert updated.guest_permissions["drawing"]

      assert {:error, :invalid_operation} =
               Store.set_permission(room.id, nil, "drawing", "false", now)

      assert Repo.get!(Room, room.id).guest_permissions == updated.guest_permissions
    end

    test "returns room errors before attempting a permission change" do
      %{scope: scope, room: room} = room_fixture()
      now = DateTime.utc_now()

      for id <- ["invalid", Ecto.UUID.generate()] do
        assert {:error, :not_found} = Store.set_permission(id, nil, "drawing", true, now)
      end

      assert {:error, :room_expired} =
               Store.set_permission(room.id, nil, "drawing", true, room.expires_at)

      assert {:ok, _} = Rooms.close_room(scope, room.id)
      assert {:error, :room_closed} = Store.set_permission(room.id, nil, "drawing", true, now)
      assert Repo.get!(Room, room.id).guest_permissions == room.guest_permissions
    end
  end

  test "locking blocks new guests until the owner creates a fresh invitation" do
    %{scope: scope, room: room, invitation_token: old} = room_fixture()
    guest = browser_identity()
    assert {:ok, _} = Store.admit(nil, room.id, guest, old, "Guest", now())
    assert {:error, :forbidden} = Rooms.lock_room(owner_scope(), room.id)
    assert Store.valid_invitation?(room.id, old)
    assert {:ok, nil} = Rooms.lock_room(scope, room.id)
    assert is_nil(Store.active_invitation(room.id))
    assert {:ok, _} = Store.admit(nil, room.id, guest, old, "Guest", now())

    assert {:error, :invalid_invitation} =
             Store.admit(nil, room.id, browser_identity(), old, "New", now())

    assert {:ok, fresh} = Rooms.rotate_invitation(scope, room.id)
    refute Store.valid_invitation?(room.id, old)
    assert {:ok, _} = Store.admit(nil, room.id, browser_identity(), fresh, "New", now())
  end

  test "rotation invalidates the old invitation and only the owner can rotate" do
    %{scope: scope, room: room, invitation_token: old} = room_fixture()
    assert {:error, :forbidden} = Rooms.rotate_invitation(owner_scope(), room.id)
    assert {:ok, token} = Rooms.rotate_invitation(scope, room.id)
    refute token == old

    assert {:error, :invalid_invitation} =
             Store.admit(nil, room.id, browser_identity(), old, "Guest", now())

    assert {:ok, _} = Store.admit(nil, room.id, browser_identity(), token, "Guest", now())
    assert Repo.aggregate(from(i in Invitation, where: is_nil(i.revoked_at)), :count) == 1
  end

  test "anonymous and signed-in visitors require invitations, not owner-like names" do
    %{room: room, invitation_token: token} = room_fixture()
    identity = browser_identity()

    assert {:error, :invalid_invitation} =
             Store.admit(owner_scope(), room.id, browser_identity(), nil, "Host", now())

    assert {:error, :invalid_browser_identity} =
             Store.admit(nil, room.id, "short", token, "Guest", now())

    assert {:ok, %{seat: seat}} = Store.admit(nil, room.id, identity, token, "Host", now())

    assert seat.slot > 0
    assert seat.browser_identity_hash == :crypto.hash(:sha256, [room.id, ":", identity])
  end

  test "kick rejects the host and stale connections before revoking the guest invitation" do
    %{scope: scope, room: room, invitation_token: token} = room_fixture()
    {:ok, %{seat: host}} = Store.admit(scope, room.id, nil, nil, "Host", now())
    identity = browser_identity()
    {:ok, %{seat: stale}} = Store.admit(nil, room.id, identity, token, "Guest", now())
    {:ok, %{seat: current}} = Store.admit(nil, room.id, identity, token, "Guest", now())

    assert {:error, :forbidden} = Store.kick(room.id, host, now())
    assert {:error, :stale_connection} = Store.kick(room.id, stale, now())
    assert Store.valid_invitation?(room.id, token)
    assert {:ok, nil} = Store.kick(room.id, current, now())
    refute Store.valid_invitation?(room.id, token)
    refute Repo.get(Seat, current.id)
    assert Repo.get(Seat, host.id)
  end

  test "kicking a guest who joined before rotation preserves the replacement invitation" do
    %{scope: scope, room: room, invitation_token: token} = room_fixture()
    {:ok, %{seat: guest}} = Store.admit(nil, room.id, browser_identity(), token, "Guest", now())
    {:ok, replacement} = Store.rotate_invitation(scope, room.id, now())
    active_id = Store.active_invitation(room.id)

    assert {:ok, ^active_id} = Store.kick(room.id, guest, now())
    assert Store.valid_invitation?(room.id, replacement)
    refute Repo.get(Seat, guest.id)
  end

  test "kick revokes the replacement invitation used to reconnect an existing seat" do
    %{scope: scope, room: room, invitation_token: original} = room_fixture()
    identity = browser_identity()
    peer = browser_identity()
    {:ok, %{seat: first}} = Store.admit(nil, room.id, identity, original, "Guest", now())
    {:ok, replacement} = Store.rotate_invitation(scope, room.id, now())
    {:ok, %{seat: current}} = Store.admit(nil, room.id, identity, replacement, "Guest", now())
    assert current.id == first.id
    assert Repo.get!(Seat, first.id).invitation_id == Store.active_invitation(room.id)

    {:ok, %{seat: other}} = Store.admit(nil, room.id, peer, replacement, "Peer", now())
    {:ok, _} = Store.disconnect(room.id, other.id, other.connection_generation, now())
    assert {:ok, nil} = Store.kick(room.id, current, now())

    assert {:error, :invalid_invitation} =
             Store.admit(nil, room.id, identity, replacement, "Guest", now())

    assert {:ok, %{seat: recovered}} = Store.admit(nil, room.id, peer, replacement, "Peer", now())
    assert recovered.id == other.id
    {:ok, fresh} = Store.rotate_invitation(scope, room.id, now())
    assert {:ok, %{seat: returned}} = Store.admit(nil, room.id, identity, fresh, "Guest", now())
    refute returned.id == first.id
  end

  test "invalid names do not consume capacity or join sequence" do
    %{room: room, invitation_token: token} = room_fixture()

    for name <- [
          nil,
          "  ",
          "bad\nname",
          String.duplicate("x", 61),
          String.duplicate("e\u0301", 31)
        ] do
      assert {:error, %Ecto.Changeset{}} =
               Store.admit(nil, room.id, browser_identity(), token, name, now())
    end

    assert Repo.get!(Room, room.id).next_join_sequence == 1
    assert Repo.aggregate(Seat, :count) == 1
  end

  test "messages are durable, ordered and attributed from the seat" do
    %{scope: scope, room: room} = room_fixture()
    {:ok, %{seat: seat}} = Store.admit(scope, room.id, nil, nil, "Actual host", now())

    attrs = %{
      "body" => "  Hello  ",
      "sender_display_name" => "Forged",
      "sequence" => 500,
      "room_id" => Ecto.UUID.generate(),
      "sender_seat_id" => Ecto.UUID.generate()
    }

    assert {:ok, message} =
             Store.append_message(room.id, seat.id, seat.connection_generation, attrs)

    assert message.sender_display_name == "Actual host"
    assert message.sender_seat_id == seat.id
    assert message.sequence == 1
    assert message.body == "Hello"
    assert message.room_id == room.id
    assert {:ok, [%ChatRoomMessage{id: id}]} = Rooms.list_messages(scope, room.id)
    assert id == message.id
    assert Repo.get!(Room, room.id).next_chat_sequence == 2
  end

  test "invalid messages and replaced generations cannot consume message sequence" do
    %{scope: scope, room: room} = room_fixture()
    {:ok, %{seat: seat}} = Store.admit(scope, room.id, nil, nil, "Host", now())

    for body <- [
          nil,
          " ",
          "bad\x00body",
          String.duplicate("x", 1_001),
          String.duplicate("e\u0301", 501)
        ] do
      assert {:error, %Ecto.Changeset{}} =
               Store.append_message(room.id, seat.id, seat.connection_generation, %{body: body})
    end

    assert {:error, :stale_connection} =
             Store.append_message(room.id, seat.id, seat.connection_generation - 1, %{body: "No"})

    assert Repo.get!(Room, room.id).next_chat_sequence == 1
  end

  test "drawing saves share chat ordering and only the first save consumes a sequence" do
    %{scope: scope, room: room} = room_fixture()
    {:ok, %{seat: seat}} = Store.admit(scope, room.id, nil, nil, "Host", now())
    commit_id = Ecto.UUID.generate()

    draft = %{
      id: Ecto.UUID.generate(),
      epoch: Ecto.UUID.generate(),
      source_id: "video",
      position: 2.5,
      geometry: %{},
      elements: [%{"id" => "stroke"}],
      edit_revision: 0
    }

    assert {:ok, %{sequence: 1}} =
             Store.append_message(room.id, seat.id, seat.connection_generation, %{body: "Before"})

    assert {:ok, %{drawing: drawing, message: %{kind: "drawing", sequence: 2}}} =
             Store.save_drawing(room.id, draft, commit_id)

    assert {:ok, %{drawing: ^drawing, message: nil}} =
             Store.save_drawing(room.id, draft, commit_id)

    assert {:error, :commit_conflict} =
             Store.save_drawing(room.id, %{draft | id: Ecto.UUID.generate()}, commit_id)

    edit = %{draft | edit_revision: 1, elements: []}

    assert {:ok, %{drawing: %{edit_revision: 2}, message: nil}} =
             Store.save_drawing(room.id, edit, Ecto.UUID.generate())

    assert {:ok, %{sequence: 3}} =
             Store.append_message(room.id, seat.id, seat.connection_generation, %{body: "After"})

    assert {:ok, [%{kind: "user"}, %{kind: "drawing"}, %{kind: "user"}]} = Store.history(room.id)
  end

  test "seat deletion preserves messages and their original sender name" do
    %{scope: scope, room: room, invitation_token: token} = room_fixture()
    {:ok, %{seat: seat}} = Store.admit(nil, room.id, browser_identity(), token, "Guest", now())

    {:ok, message} =
      Store.append_message(room.id, seat.id, seat.connection_generation, %{body: "Remember me"})

    assert {:ok, _} = Store.release(room.id, seat.id, seat.connection_generation, now())
    assert {:ok, [stored]} = Rooms.list_messages(scope, room.id)
    assert stored.id == message.id
    assert stored.sender_seat_id == nil
    assert stored.sender_display_name == "Guest"
  end

  test "history returns the whole conversation in chronological order" do
    %{scope: scope, room: room} = room_fixture()
    {:ok, %{seat: seat}} = Store.admit(scope, room.id, nil, nil, "Host", now())

    for i <- 1..300 do
      assert {:ok, _} =
               Store.append_message(room.id, seat.id, seat.connection_generation, %{
                 body: "Message #{i}"
               })
    end

    assert {:ok, messages} = Rooms.list_messages(scope, room.id)
    assert Enum.map(messages, & &1.sequence) == Enum.to_list(1..300)
  end

  test "closure preserves history and blocks admission, chat and invitation replacement" do
    %{scope: scope, room: room, invitation_token: token} = room_fixture()
    {:ok, %{seat: seat}} = Store.admit(scope, room.id, nil, nil, "Host", now())

    {:ok, message} =
      Store.append_message(room.id, seat.id, seat.connection_generation, %{body: "Last message"})

    assert {:error, :forbidden} = Rooms.close_room(owner_scope(), room.id)
    assert {:ok, %Room{closed_at: %DateTime{}}} = Rooms.close_room(scope, room.id)

    assert {:error, :room_closed} =
             Store.admit(nil, room.id, browser_identity(), token, "Guest", now())

    assert {:error, :room_closed} = Rooms.rotate_invitation(scope, room.id)

    assert {:error, :room_closed} =
             Store.append_message(room.id, seat.id, seat.connection_generation, %{
               body: "Too late"
             })

    assert {:ok, [%{id: id}]} = Rooms.list_messages(scope, room.id)
    assert id == message.id
  end

  test "database prevents cross-room sender attribution" do
    %{room: first} = room_fixture()
    %{room: second} = room_fixture()
    seat = Repo.get_by!(Seat, room_id: first.id, slot: 0)

    changeset =
      ChatRoomMessage.changeset(
        %ChatRoomMessage{
          room_id: second.id,
          sender_seat_id: seat.id,
          sender_display_name: "Host",
          sequence: 1
        },
        %{body: "Forged"}
      )

    assert {:error, changeset} = Repo.insert(changeset)
    assert errors_on(changeset).sender_seat_id != []
  end

  test "database rejects new messages over 1000 codepoints even without changeset validation" do
    %{room: room} = room_fixture()

    changeset =
      %ChatRoomMessage{
        room_id: room.id,
        sender_display_name: "Host",
        sequence: 1,
        body: String.duplicate("😀", 1001)
      }
      |> Ecto.Changeset.change()
      |> Ecto.Changeset.check_constraint(:body, name: :chat_room_messages_body_length)

    assert {:error, changeset} = Repo.insert(changeset)
    assert errors_on(changeset).body != []
  end

  test "database capacity and owner slot constraints reject a sixth slot" do
    %{room: room} = room_fixture()

    changeset =
      Seat.changeset(
        %Seat{
          room_id: room.id,
          slot: 5,
          join_sequence: 1,
          browser_identity_hash: :crypto.strong_rand_bytes(32)
        },
        %{display_name: "Sixth"}
      )

    assert {:error, changeset} = Repo.insert(changeset)
    assert errors_on(changeset).slot != []
  end

  defp now, do: DateTime.utc_now()
end
