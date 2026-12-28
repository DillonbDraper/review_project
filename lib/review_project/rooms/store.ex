defmodule ReviewProject.Rooms.Store do
  @moduledoc false
  import Ecto.Query
  alias Ecto.Multi
  alias ReviewProject.Repo
  alias ReviewProject.Rooms.{ChatRoomMessage, Drawing, Invitation, Permissions, Room, Seat}

  # The scope must come from verified authentication, never request parameters.
  def owner_id(%{user: %{id: id}}) when is_integer(id) and id > 0, do: id
  def owner_id(_), do: nil

  def create_room(scope, attrs) do
    case owner_id(scope) do
      nil -> {:error, :authentication_required}
      owner_id -> insert_room(owner_id, attrs)
    end
  end

  defp insert_room(owner_id, attrs) do
    now = DateTime.utc_now()
    token = invitation_token()
    room = %Room{owner_id: owner_id, expires_at: abandonment_deadline(now)}

    multi =
      Multi.new()
      |> Multi.insert(:room, Room.changeset(room, attrs))
      |> Multi.insert(:host, fn %{room: room} ->
        Seat.changeset(
          %Seat{room_id: room.id, slot: 0, join_sequence: 0, disconnected_at: now},
          %{display_name: "Host"}
        )
      end)
      |> Multi.insert(:invitation, fn %{room: room} -> invitation_changeset(room.id, token) end)

    case Repo.transact(multi) do
      {:ok, %{room: room}} -> {:ok, %{room: room, invitation_token: token}}
      {:error, _step, reason, _changes} -> {:error, reason}
    end
  end

  def list_rooms(scope) do
    case owner_id(scope) do
      nil ->
        {:error, :authentication_required}

      id ->
        now = DateTime.utc_now()

        {:ok,
         Repo.all(
           from r in Room,
             where: r.owner_id == ^id,
             where: is_nil(r.expired_at) and (is_nil(r.expires_at) or r.expires_at > ^now),
             order_by: [desc: r.inserted_at, desc: r.id]
         )}
    end
  end

  def get_room(scope, id) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           :ok <- authorize_owner(scope, room) do
        {:ok, room}
      end
    end)
  end

  def rotate_invitation(scope, id, now) do
    with {:ok, %{token: token}} <- rotate_invitation_with_id(scope, id, now), do: {:ok, token}
  end

  def rotate_invitation_with_id(scope, id, now),
    do: update_invitation(scope, id, now, :replace)

  def lock_room(scope, id, now), do: update_invitation(scope, id, now, :lock)

  defp update_invitation(scope, id, now, operation) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           :ok <- authorize_owner(scope, room),
           :ok <- require_open(room) do
        revoke_invitations(room.id, now)
        if operation == :lock, do: {:ok, nil}, else: insert_invitation(room.id)
      end
    end)
  end

  defp insert_invitation(id) do
    token = invitation_token()

    with {:ok, invitation} <- Repo.insert(invitation_changeset(id, token)) do
      {:ok, %{id: invitation.id, token: token}}
    end
  end

  def close_room(scope, id, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           :ok <- authorize_owner(scope, room) do
        close_locked_room(room, now)
      end
    end)
  end

  def open?(id, now \\ DateTime.utc_now()) do
    Repo.exists?(
      from r in Room,
        where: r.id == ^id and is_nil(r.closed_at),
        where: is_nil(r.expires_at) or r.expires_at > ^now
    )
  end

  def open_room(id) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           :ok <- require_open(room) do
        {:ok, room}
      end
    end)
  end

  def recover(id, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id) do
        recover_locked_room(room, now)
      end
    end)
  end

  # On process recovery, persisted rows are identities/reservations, not live peers.
  defp recover_locked_room(room, now) do
    with :ok <- require_open(room, now),
         :ok <- reset_connections(room.id, now),
         {:ok, room} <- mark_abandoned(room, now) do
      {:ok, %{room: room, seats: room_seats(room.id)}}
    end
  end

  defp reset_connections(id, now) do
    Repo.update_all(from(s in Seat, where: s.room_id == ^id and s.slot == 0),
      set: [disconnected_at: now, updated_at: now]
    )

    Repo.update_all(
      from(s in Seat,
        where: s.room_id == ^id and s.slot > 0 and is_nil(s.disconnected_at)
      ),
      set: [
        disconnected_at: now,
        reserved_until: DateTime.add(now, 30, :second),
        updated_at: now
      ]
    )

    Repo.delete_all(
      from s in Seat,
        where: s.room_id == ^id and s.slot > 0 and s.reserved_until <= ^now
    )

    :ok
  end

  def admit(scope, id, browser_identity, invitation, display_name, now) do
    display_name = (scope && scope.user.username) || display_name

    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           :ok <- require_open(room, now),
           {:ok, seat, invitation_id} <-
             resolve_seat(scope, room, browser_identity, invitation, now),
           {:ok, seat} <- connect_seat(seat, invitation_id, display_name, now),
           {:ok, room} <- Repo.update(Ecto.Changeset.change(room, expires_at: nil)) do
        {:ok, %{room: room, seat: seat}}
      end
    end)
  end

  defp room_seats(id), do: Repo.all(from s in Seat, where: s.room_id == ^id)

  defp resolve_seat(scope, room, identity, invitation, now) do
    seats = room_seats(room.id)

    if owner_id(scope) == room.owner_id do
      owner_seat(seats)
    else
      with {:ok, digest} <- browser_digest(room.id, identity),
           existing = Enum.find(seats, &(&1.browser_identity_hash == digest)),
           {:ok, invitation_id} <- require_invitation(room.id, invitation, existing, now),
           {:ok, seat} <- guest_seat(existing, room, seats, digest) do
        {:ok, seat, invitation_id}
      end
    end
  end

  defp owner_seat(seats) do
    case Enum.find(seats, &(&1.slot == 0)) do
      nil -> {:error, :owner_seat_missing}
      seat -> {:ok, seat, nil}
    end
  end

  defp guest_seat(%Seat{} = existing, _room, _seats, _digest), do: {:ok, existing}

  defp guest_seat(nil, room, seats, digest) do
    sequence = room.next_join_sequence

    with {:ok, slot} <- available_slot(seats),
         {:ok, _} <- Repo.update(Ecto.Changeset.change(room, next_join_sequence: sequence + 1)) do
      {:ok,
       %Seat{
         room_id: room.id,
         slot: slot,
         browser_identity_hash: digest,
         join_sequence: sequence
       }}
    end
  end

  defp available_slot(seats) do
    occupied_slots = Enum.map(seats, & &1.slot)

    case Enum.find(1..4, &(&1 not in occupied_slots)) do
      nil -> {:error, :room_full}
      slot -> {:ok, slot}
    end
  end

  defp connect_seat(seat, invitation_id, display_name, now) do
    seat
    |> Seat.changeset(%{display_name: display_name})
    |> Ecto.Changeset.change(
      invitation_id: invitation_id,
      connection_generation: seat.connection_generation + 1,
      disconnected_at: nil,
      reserved_until: nil,
      updated_at: now
    )
    |> Repo.insert_or_update()
  end

  def disconnect(id, seat_id, generation, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           {:ok, seat} <- current_seat(id, seat_id, generation),
           {:ok, seat} <- disconnect_seat(seat, now),
           {:ok, _} <- mark_abandoned(room, now) do
        {:ok, seat}
      end
    end)
  end

  defp disconnect_seat(seat, now) do
    reservation = if seat.slot > 0, do: DateTime.add(now, 30, :second)

    seat
    |> Ecto.Changeset.change(disconnected_at: now, reserved_until: reservation, updated_at: now)
    |> Repo.update()
  end

  def release(id, seat_id, generation, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           {:ok, seat} <- current_seat(id, seat_id, generation),
           {:ok, seat} <- release_seat(seat, now),
           {:ok, _} <- mark_abandoned(room, now) do
        {:ok, seat}
      end
    end)
  end

  defp release_seat(%Seat{slot: 0} = seat, now), do: disconnect_seat(seat, now)
  defp release_seat(seat, _now), do: Repo.delete(seat)

  def expire(id, seat_ids) do
    Repo.transact(fn ->
      with {:ok, _room} <- lock_room(id) do
        guests = from s in Seat, where: s.room_id == ^id and s.slot > 0 and s.id in ^seat_ids
        {:ok, Repo.delete_all(guests)}
      end
    end)
  end

  def append_message(id, seat_id, generation, attrs, media \\ nil) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           :ok <- require_open(room),
           {:ok, seat} <- current_seat(id, seat_id, generation),
           :ok <- require_connected(seat) do
        message = %ChatRoomMessage{
          sender_seat_id: seat.id,
          sender_display_name: seat.display_name,
          media_epoch: media && media.epoch,
          media_video_id: media && media.video_id,
          media_position: media && media.position,
          media_frame_index: media && media.frame_index
        }

        insert_message(room, message, attrs)
      end
    end)
  end

  defp require_connected(%Seat{disconnected_at: nil}), do: :ok
  defp require_connected(_seat), do: {:error, :not_joined}

  # Ordinary messages and drawing announcements share one sequence under the room lock.
  defp insert_message(room, message, attrs) do
    sequence = room.next_chat_sequence
    message = %{message | room_id: room.id, sequence: sequence}

    with {:ok, message} <- Repo.insert(ChatRoomMessage.changeset(message, attrs)),
         {:ok, _} <- Repo.update(Ecto.Changeset.change(room, next_chat_sequence: sequence + 1)) do
      {:ok, message}
    end
  end

  def history(id) do
    messages =
      Repo.all(
        from m in ChatRoomMessage,
          where: m.room_id == ^id,
          order_by: [asc: m.sequence]
      )

    {:ok, messages}
  end

  def drawing(room_id, id) do
    with {:ok, id} <- Ecto.UUID.cast(id),
         %Drawing{} = drawing <- Repo.get_by(Drawing, id: id, room_id: room_id) do
      {:ok, drawing}
    else
      _ -> {:error, :source_unavailable}
    end
  end

  def drawing_reference(room_id, id) do
    with {:ok, id} <- Ecto.UUID.cast(id),
         reference when not is_nil(reference) <-
           Repo.one(
             from d in Drawing,
               where: d.room_id == ^room_id and d.id == ^id,
               select: map(d, [:id, :epoch, :source_id, :position, :frame_index])
           ) do
      {:ok, reference}
    else
      _ -> {:error, :source_unavailable}
    end
  end

  # Commit receipts make both inserts and edits safe after uncertain replies.
  def save_drawing(room_id, draft, commit_id) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(room_id),
           :ok <- require_open(room) do
        {:ok, commit_id} = Ecto.UUID.cast(commit_id)
        receipt = drawing_receipt(commit_id)
        existing = Repo.get_by(Drawing, id: draft.id, room_id: room_id)

        case drawing_action(receipt, existing, draft) do
          :unchanged -> {:ok, %{drawing: existing, message: nil}}
          :save -> persist_drawing(room, existing, draft, commit_id)
          {:error, _} = error -> error
        end
      end
    end)
  rescue
    _error in [Postgrex.Error, DBConnection.ConnectionError] -> {:error, :drawing_save_failed}
  end

  defp drawing_receipt(commit_id) do
    Repo.one(
      from c in "room_drawing_commits",
        where: c.id == type(^commit_id, :binary_id),
        select: type(c.drawing_id, :binary_id)
    )
  end

  defp drawing_action(receipt, existing, draft) do
    revision = if existing, do: existing.edit_revision, else: 0

    cond do
      receipt == draft.id and existing != nil -> :unchanged
      receipt != nil -> {:error, :commit_conflict}
      revision != draft.edit_revision -> {:error, :edit_conflict}
      existing == nil and draft.elements == [] -> :unchanged
      true -> :save
    end
  end

  defp persist_drawing(room, existing, draft, commit_id) do
    drawing = existing || %Drawing{id: draft.id, room_id: room.id}

    attrs =
      draft
      |> Map.take([:epoch, :source_id, :position, :frame_index, :geometry, :elements])
      |> Map.put(:edit_revision, draft.edit_revision + 1)

    with {:ok, drawing} <- Repo.insert_or_update(Ecto.Changeset.change(drawing, attrs)),
         :ok <- record_drawing_commit(commit_id, drawing),
         {:ok, message} <- announce_drawing(room, existing, drawing) do
      {:ok, %{drawing: drawing, message: message}}
    end
  end

  defp record_drawing_commit(commit_id, drawing) do
    Repo.insert_all("room_drawing_commits", [
      %{
        id: Ecto.UUID.dump!(commit_id),
        drawing_id: Ecto.UUID.dump!(drawing.id),
        edit_revision: drawing.edit_revision
      }
    ])

    :ok
  end

  defp announce_drawing(room, nil, drawing) do
    message = %ChatRoomMessage{
      drawing_id: drawing.id,
      kind: "drawing",
      sender_display_name: "Drawing Bot"
    }

    insert_message(room, message, %{body: "Drawing at " <> drawing_timestamp(drawing.position)})
  end

  defp announce_drawing(_room, _existing, _drawing), do: {:ok, nil}

  def drawing_timestamp(position) do
    ms = round(position * 1000)
    minutes = div(ms, 60_000) |> Integer.to_string() |> String.pad_leading(2, "0")
    seconds = div(rem(ms, 60_000), 1000) |> Integer.to_string() |> String.pad_leading(2, "0")
    fraction = rem(ms, 1000) |> Integer.to_string() |> String.pad_leading(3, "0")
    minutes <> ":" <> seconds <> "." <> fraction
  end

  defp browser_digest(id, identity) when is_binary(identity) and byte_size(identity) in 16..256,
    do: {:ok, :crypto.hash(:sha256, [id, ":", identity])}

  defp browser_digest(_id, _identity), do: {:error, :invalid_browser_identity}

  defp invitation_token, do: Base.url_encode64(:crypto.strong_rand_bytes(32), padding: false)

  defp invitation_changeset(id, token) do
    Invitation.changeset(%Invitation{room_id: id, token_hash: :crypto.hash(:sha256, token)})
  end

  defp require_invitation(id, token, existing, now)
       when is_binary(token) and byte_size(token) in 1..256 do
    digest = :crypto.hash(:sha256, token)

    case Repo.one(from(i in Invitation, where: i.room_id == ^id and i.token_hash == ^digest),
           log: false
         ) do
      %Invitation{revoked_at: nil, id: invitation_id} ->
        {:ok, invitation_id}

      %Invitation{id: invitation_id} ->
        if rejoining?(existing, invitation_id, now),
          do: {:ok, invitation_id},
          else: {:error, :invalid_invitation}

      nil ->
        {:error, :invalid_invitation}
    end
  end

  defp require_invitation(_, _, _, _), do: {:error, :invalid_invitation}

  defp rejoining?(%Seat{invitation_id: id, disconnected_at: nil}, id, _now), do: true

  defp rejoining?(%Seat{invitation_id: id, reserved_until: %DateTime{} = deadline}, id, now),
    do: DateTime.after?(deadline, now)

  defp rejoining?(_seat, _id, _now), do: false

  def valid_invitation?(room_id, token) when is_binary(token) and byte_size(token) in 1..256 do
    digest = :crypto.hash(:sha256, token)

    Repo.exists?(
      from(i in Invitation,
        where: i.room_id == ^room_id and i.token_hash == ^digest and is_nil(i.revoked_at)
      ),
      log: false
    )
  end

  def valid_invitation?(_, _), do: false

  def active_invitation(id),
    do:
      Repo.one(
        from i in Invitation, where: i.room_id == ^id and is_nil(i.revoked_at), select: i.id
      )

  def set_permission(room_id, target, name, enabled, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(room_id),
           :ok <- require_open(room, now),
           {:ok, attrs} <- Permissions.change(room, target, name, enabled) do
        room
        |> Ecto.Changeset.change(attrs)
        |> Repo.update()
      end
    end)
  end

  def kick(room_id, target, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(room_id),
           :ok <- require_open(room, now),
           {:ok, seat} <- current_seat(room_id, target.id, target.connection_generation),
           :ok <- require_guest(seat),
           :ok <- revoke_guest_invitation(seat, now),
           {:ok, _} <- Repo.delete(seat) do
        {:ok, active_invitation(room_id)}
      end
    end)
  end

  defp require_guest(%Seat{slot: 0}), do: {:error, :forbidden}
  defp require_guest(_seat), do: :ok

  defp revoke_guest_invitation(%Seat{invitation_id: nil}, _now), do: :ok

  defp revoke_guest_invitation(seat, now) do
    Repo.update_all(
      from(i in Invitation,
        where: i.room_id == ^seat.room_id and i.id == ^seat.invitation_id and is_nil(i.revoked_at)
      ),
      set: [revoked_at: now, updated_at: now]
    )

    :ok
  end

  defp current_seat(id, seat_id, generation) do
    case Repo.get_by(Seat, room_id: id, id: seat_id, connection_generation: generation) do
      nil -> {:error, :stale_connection}
      seat -> {:ok, seat}
    end
  end

  defp lock_room(id) do
    with {:ok, id} <- Ecto.UUID.cast(id),
         %Room{} = room <- Repo.one(from r in Room, where: r.id == ^id, lock: "FOR UPDATE") do
      {:ok, room}
    else
      _ -> {:error, :not_found}
    end
  end

  defp authorize_owner(scope, room) do
    case owner_id(scope) do
      nil -> {:error, :authentication_required}
      id when id == room.owner_id -> :ok
      _ -> {:error, :forbidden}
    end
  end

  defp require_open(room, now \\ DateTime.utc_now()) do
    cond do
      room.expired_at != nil -> {:error, :room_expired}
      room.closed_at != nil -> {:error, :room_closed}
      due?(room, now) -> {:error, :room_expired}
      true -> :ok
    end
  end

  defp due?(%Room{expires_at: nil}, _now), do: false
  defp due?(room, now), do: DateTime.compare(room.expires_at, now) != :gt

  defp abandonment_deadline(now),
    do:
      DateTime.add(
        now,
        Application.get_env(:review_project, :room_abandonment_seconds, 3 * 60 * 60),
        :second
      )

  defp mark_abandoned(room, now) do
    connected? =
      Repo.exists?(from s in Seat, where: s.room_id == ^room.id and is_nil(s.disconnected_at))

    if is_nil(room.closed_at) and is_nil(room.expires_at) and not connected? do
      Repo.update(Ecto.Changeset.change(room, expires_at: abandonment_deadline(now)))
    else
      {:ok, room}
    end
  end

  defp close_locked_room(room, now) do
    changeset =
      Ecto.Changeset.change(room, closed_at: room.closed_at || now, guest_overrides: %{})

    with {:ok, room} <- Repo.update(changeset) do
      revoke_invitations(room.id, now)
      Repo.delete_all(from s in Seat, where: s.room_id == ^room.id and s.slot > 0)

      Repo.update_all(from(s in Seat, where: s.room_id == ^room.id and s.slot == 0),
        set: [disconnected_at: now, updated_at: now]
      )

      {:ok, room}
    end
  end

  defp revoke_invitations(id, now) do
    Repo.update_all(
      from(i in Invitation, where: i.room_id == ^id and is_nil(i.revoked_at)),
      set: [revoked_at: now, updated_at: now]
    )
  end

  def expired_room_ids(now) do
    Repo.all(
      from r in Room,
        where: is_nil(r.closed_at) and r.expires_at <= ^now,
        order_by: [asc: r.expires_at],
        limit: 100,
        select: r.id
    )
  end

  def expire_abandoned_room(id, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id),
           true <- is_nil(room.closed_at) and due?(room, now),
           {:ok, room} <- Repo.update(Ecto.Changeset.change(room, expired_at: now)) do
        close_locked_room(room, now)
      else
        false -> {:ok, nil}
        {:error, _} = error -> error
      end
    end)
  end

  # After application/coordinator failure, persisted connections have no live
  # transport. Recheck the registry under the room lock to avoid racing a join.
  def recover_orphaned_rooms(now) do
    ids =
      Repo.all(from r in Room, where: is_nil(r.closed_at) and is_nil(r.expires_at), select: r.id)

    Enum.each(ids, &recover_orphaned_room(&1, now))
  end

  defp recover_orphaned_room(id, now) do
    Repo.transact(fn ->
      with {:ok, room} <- lock_room(id) do
        if is_nil(room.closed_at) and is_nil(room.expires_at) and
             Registry.lookup(ReviewProject.Rooms.Registry, id) == [] do
          recover_locked_room(room, now)
        else
          {:ok, nil}
        end
      end
    end)
  end
end
