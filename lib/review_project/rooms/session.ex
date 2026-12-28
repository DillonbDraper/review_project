defmodule ReviewProject.Rooms.Session do
  @moduledoc """
  Single-node authority for one room's live seats, playback and message delivery.

  Transport processes join with a verified scope and server-issued browser identity.
  Only those processes may make requests.
  """
  use GenServer, restart: :transient

  alias ReviewProject.ReplayTimeline

  alias ReviewProject.Rooms.{
    Conference,
    DrawingSession,
    ICE,
    LocalFile,
    Permissions,
    Store,
    Timeline
  }

  def start_link(opts) do
    name = Keyword.get(opts, :name, via(Keyword.fetch!(opts, :room_id)))
    GenServer.start_link(__MODULE__, opts, if(name, do: [name: name], else: []))
  end

  def via(id), do: {:via, Registry, {ReviewProject.Rooms.Registry, id}}

  def join(server, scope, identity, invitation, name, member),
    do: GenServer.call(server, {:join, scope, identity, invitation, name, member})

  def request(server, scope, member, operation),
    do: GenServer.call(server, {:request, scope, member, operation})

  def replay_request(server, scope, identity, operation),
    do: GenServer.call(server, {:replay_request, scope, identity, operation})

  @doc false
  def maintain(server), do: GenServer.call(server, :maintain)

  @impl true
  def init(opts) do
    # Finish an in-flight database transition before supervisor shutdown.
    Process.flag(:trap_exit, true)
    clock = Keyword.get(opts, :clock, fn -> System.monotonic_time(:millisecond) end)
    wall_clock = Keyword.get(opts, :wall_clock, &DateTime.utc_now/0)
    now = clock.()
    wall_now = wall_clock.()

    case Store.recover(Keyword.fetch!(opts, :room_id), wall_now) do
      {:ok, %{room: room, seats: seats}} ->
        members =
          Map.new(seats, fn seat ->
            deadline =
              if seat.reserved_until,
                do: now + max(0, DateTime.diff(seat.reserved_until, wall_now, :millisecond))

            {seat.id, member(seat, nil, nil, deadline)}
          end)

        state = %{
          room: room,
          permission_revision: 0,
          invitation_id: Store.active_invitation(room.id),
          members: members,
          monitors: %{},
          controller_id: nil,
          absent_since: now,
          authority_revision: 0,
          epoch: Ecto.UUID.generate(),
          roster_revision: 0,
          recording: nil,
          peer_generations: %{},
          timeline: Timeline.new(now),
          drawing: nil,
          drawing_revision: 0,
          drawing_receipts: %{},
          replay_path: nil,
          replay_token: nil,
          replay_selection: nil,
          file_generation: 0,
          file_page_id: nil,
          file_peer_generations: %{},
          share_empty_since: now,
          share_activity_at: now,
          clock: clock,
          wall_clock: wall_clock,
          maintenance_interval: Keyword.get(opts, :maintenance_interval, 250)
        }

        schedule(state)
        {:ok, state}

      {:error, reason} ->
        {:stop, {:shutdown, reason}}
    end
  end

  @impl true
  def handle_call({:join, scope, identity, invitation, name, pid}, _from, state) do
    state = maintain_state(state)

    cond do
      not is_pid(pid) ->
        {:reply, {:error, :invalid_member}, state}

      Enum.any?(state.members, fn {_id, member} -> member.pid == pid end) ->
        {:reply, {:error, :already_joined}, state}

      true ->
        case Store.admit(scope, state.room.id, identity, invitation, name, state.wall_clock.()) do
          {:ok, %{seat: seat}} ->
            old = state.members[seat.id]

            state =
              if old && old.pid, do: DrawingSession.depart(state, seat.id), else: state

            state = if old && old.pid, do: source_departed(state, seat.id), else: state
            state = detach(state, old)

            if old && old.pid,
              do: send(old.pid, {:room_seat_replaced, %{reason: :joined_another_tab}})

            ref = Process.monitor(pid)

            state = %{
              state
              | members: Map.put(state.members, seat.id, member(seat, pid, ref, nil)),
                roster_revision: state.roster_revision + 1,
                monitors: Map.put(state.monitors, ref, seat.id)
            }

            state = if seat.slot == 0, do: %{state | absent_since: nil}, else: state
            # Recovery of an existing seat is background signaling, not user
            # activity. A reconnect must not keep an idle share alive forever.
            state = if old, do: state, else: touch_share(state)
            state = maintain_state(state)
            broadcast(state)
            {:ok, messages} = Store.history(state.room.id)

            reply = %{
              invitation_valid: Store.valid_invitation?(state.room.id, invitation),
              self_id: seat.id,
              connection_generation: seat.connection_generation,
              snapshot: snapshot(state),
              messages: Enum.map(messages, &public_message/1)
            }

            {:reply, {:ok, reply}, state}

          {:error, reason} ->
            {:reply, {:error, reason}, state}
        end
    end
  end

  def handle_call({:request, scope, pid, operation}, _from, state) do
    state = maintain_state(state)

    if Store.open?(state.room.id, state.wall_clock.()) do
      case Enum.find(state.members, fn {_id, member} -> is_pid(pid) and member.pid == pid end) do
        nil ->
          {:reply, {:error, :not_joined}, state}

        {id, member} ->
          if member.seat.slot == 0 and Store.owner_id(scope) != state.room.owner_id do
            {:reply, {:error, :authentication_required}, state}
          else
            save_before_operation(operation, id, member, state)
          end
      end
    else
      notify(state, :room_closed, %{reason: :closed})
      {:stop, :normal, {:error, :room_closed}, state}
    end
  end

  def handle_call({:replay_request, scope, identity, {grant, operation}}, _from, state) do
    state = maintain_state(state)
    digest = if is_binary(identity), do: :crypto.hash(:sha256, [state.room.id, ":", identity])

    member =
      Enum.find(state.members, fn {_id, member} ->
        member.pid != nil and
          if member.seat.slot == 0,
            do: Store.owner_id(scope) == state.room.owner_id,
            else: digest != nil and member.seat.browser_identity_hash == digest
      end)

    if member != nil and Store.open?(state.room.id, state.wall_clock.()) do
      {id, member} = member

      case ReviewProject.Replays.verify(
             grant,
             state.room.id,
             state.epoch,
             id,
             member.seat.connection_generation
           ) do
        :ok -> save_before_operation(operation, id, member, state)
        error -> {:reply, error, state}
      end
    else
      {:reply, {:error, :not_joined}, state}
    end
  end

  def handle_call(:maintain, _from, state) do
    state = maintain_state(state)
    {:reply, {:ok, snapshot(state)}, state}
  end

  @impl true
  def handle_cast(:closed, state) do
    notify(state, :room_closed, %{reason: :closed})
    {:stop, :normal, state}
  end

  def handle_cast(:invitation_changed, state) do
    state = %{state | invitation_id: Store.active_invitation(state.room.id)}
    broadcast(state)
    {:noreply, state}
  end

  def handle_cast({:closed, reason}, state) do
    notify(state, :room_closed, %{reason: reason})
    {:stop, :normal, state}
  end

  @impl true
  def handle_info({:DOWN, ref, :process, _pid, _reason}, state) do
    case Map.fetch(state.monitors, ref) do
      {:ok, id} ->
        member = state.members[id]

        case Store.disconnect(
               state.room.id,
               id,
               member.seat.connection_generation,
               state.wall_clock.()
             ) do
          {:ok, seat} ->
            deadline = if seat.slot > 0, do: state.clock.() + 30_000
            state = DrawingSession.depart(state, id)
            state = source_departed(state, id)
            state = detach(state, member)

            state = %{
              state
              | members: Map.put(state.members, id, member(seat, nil, nil, deadline)),
                roster_revision: state.roster_revision + 1
            }

            state = if seat.slot == 0, do: %{state | absent_since: state.clock.()}, else: state
            state = maintain_state(state)
            broadcast(state)
            {:noreply, state}

          {:error, reason} when reason in [:not_found, :stale_connection] ->
            # Closure/deletion can commit before its notification reaches us.
            notify(state, :room_closed, %{reason: :closed})
            {:stop, :normal, state}
        end

      :error ->
        {:noreply, state}
    end
  end

  def handle_info(:maintain, state) do
    state = maintain_state(state)
    schedule(state)
    {:noreply, state}
  end

  defp save_before_operation(operation, id, member, state) do
    moving? =
      case operation do
        {:control, %{"op" => op}} -> op in ["video", "play", "seek", "set_playback"]
        :leave -> member.seat.slot == 0
        _ -> false
      end

    authorization =
      case operation do
        {:control, params} ->
          with :ok <- authorize_playback(state, id, params),
               {:ok, _timeline} <- apply_control(state, params),
               do: :ok

        _ ->
          :ok
      end

    with :ok <- authorization,
         {:ok, next} <- if(moving?, do: DrawingSession.save_and_hide(state), else: {:ok, state}) do
      operate(operation, id, member, next)
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:manage, op, params}, _, member, state) do
    with true <- member.seat.slot == 0,
         :ok <- current_connection(params, member, state),
         :ok <-
           if(params["permission_revision"] == state.permission_revision,
             do: :ok,
             else: {:error, :stale_revision}
           ),
         {:ok, target} <- moderation_target(state, op, params),
         {:ok, next} <- manage(state, op, target, params) do
      next = %{
        next
        | permission_revision: state.permission_revision + 1,
          roster_revision: state.roster_revision + 1
      }

      next = maintain_state(next)
      broadcast(next)
      {:reply, {:ok, snapshot(next)}, next}
    else
      false -> {:reply, {:error, :not_owner}, state}
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:drawing, %{"op" => "sync"} = params}, _id, member, state) do
    {:ok, state, payload} = DrawingSession.request(state, member, params)
    {:reply, {:ok, payload}, state}
  end

  defp operate({:drawing, params}, _id, member, state) when is_map(params) do
    case consume(member, :drawing, 240, state.clock.()) do
      {:ok, member} ->
        state = %{state | members: Map.put(state.members, member.seat.id, member)}

        case DrawingSession.request(state, member, params) do
          {:ok, next, payload} ->
            next = touch_share(next)
            if next.timeline != state.timeline, do: broadcast(next)

            payload =
              if params["op"] in ["begin", "reopen"],
                do: Map.put(payload, :snapshot, snapshot(next)),
                else: payload

            {:reply, {:ok, payload}, next}

          {:error, reason} ->
            {:reply, {:error, reason}, state}

          _ ->
            {:reply, {:error, :invalid_operation}, state}
        end

      error ->
        {:reply, error, state}
    end
  end

  defp operate(:snapshot, _id, _member, state),
    do: {:reply, {:ok, snapshot(state)}, state}

  defp operate({:recording, command, params}, _id, member, state) do
    with :ok <- current_connection(params, member, state),
         true <- member.seat.slot == 0,
         {:ok, id} <- Ecto.UUID.cast(params["id"]),
         {:ok, recording} <- change_recording(state, command, id) do
      state = %{state | recording: recording}
      broadcast(state)
      {:reply, {:ok, %{}}, state}
    else
      false -> {:reply, {:error, :not_owner}, state}
      :error -> {:reply, {:error, :invalid_operation}, state}
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate(:history, _id, _member, state) do
    {:ok, messages} = Store.history(state.room.id)
    {:reply, {:ok, Enum.map(messages, &public_message/1)}, state}
  end

  defp operate({:chat, attrs}, id, member, state) when is_map(attrs) do
    media = chat_media(state)

    case Store.append_message(state.room.id, id, member.seat.connection_generation, attrs, media) do
      {:ok, message} ->
        payload = public_message(message)
        notify(state, :room_chat_message, payload)
        {:reply, {:ok, payload}, touch_share(state)}

      {:error, reason} ->
        {:reply, {:error, reason}, state}
    end
  end

  defp operate(:activity, _id, member, state) do
    case consume(member, :activity, 30, state.clock.()) do
      {:ok, member} ->
        state = %{state | members: Map.put(state.members, member.seat.id, member)}
        {:reply, {:ok, %{}}, touch_share(state)}

      {:error, reason} ->
        {:reply, {:error, reason}, state}
    end
  end

  defp operate({:control, command}, id, _member, state) when is_map(command) do
    with :ok <- authorize_playback(state, id, command) do
      case apply_control(state, command) do
        {:ok, timeline} ->
          state =
            if timeline.video_id != state.timeline.video_id,
              do: release_replay(state),
              else: state

          state = if command["op"] == "volume", do: state, else: cancel_replay_selection(state)
          state = touch_share(%{state | timeline: timeline})
          broadcast(state)
          {:reply, {:ok, snapshot(state)}, state}

        {:error, reason} ->
          {:reply, {:error, reason}, state}
      end
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate(:replay_preparation_failure, _id, member, state) do
    case consume(member, :replay_failure, 6, state.clock.()) do
      {:ok, member} ->
        :telemetry.execute([:review_project, :replay, :preparation_failure], %{count: 1}, %{})
        {:reply, {:ok, %{}}, %{state | members: Map.put(state.members, member.seat.id, member)}}

      error ->
        {:reply, error, state}
    end
  end

  defp operate({:replay_select, params}, id, member, state) do
    with :ok <- current_connection(params, member, state),
         :ok <- authorize_source(state, id, params),
         {:ok, selection} <- Ecto.UUID.cast(params["selection"]) do
      state = cancel_replay_selection(state)
      state = %{state | replay_selection: %{id: selection, seat: id}}
      operate(:replay_grant, id, member, state)
    else
      _ -> {:reply, {:error, :stale_selection}, state}
    end
  end

  defp operate({:replay_cancel, %{"selection" => selection}}, id, _member, state) do
    state =
      if state.replay_selection == %{id: selection, seat: id},
        do: cancel_replay_selection(state),
        else: state

    {:reply, {:ok, snapshot(state)}, state}
  end

  defp operate(:replay_grant, id, member, state) do
    grant =
      ReviewProject.Replays.grant(
        state.room.id,
        state.epoch,
        id,
        member.seat.connection_generation
      )

    {:reply, {:ok, %{grant: grant}}, state}
  end

  defp operate({:replay_authorize, guards}, id, member, state) do
    with :ok <- current_connection(guards, member, state),
         :ok <- authorize_source(state, id, guards),
         true <- state.replay_selection == %{id: guards["selection"], seat: id} do
      {:reply, {:ok, %{coordinator: self()}}, state}
    else
      false -> {:reply, {:error, :stale_selection}, state}
      error -> {:reply, error, state}
    end
  end

  defp operate({:replay_commit, guards, source, token}, id, member, state) do
    with :ok <- current_connection(guards, member, state),
         :ok <- authorize_source(state, id, guards),
         true <- state.replay_selection == %{id: guards["selection"], seat: id},
         {:ok, owned_path} <- ReviewProject.Replays.Storage.accept(token) do
      case DrawingSession.save_and_hide(state) do
        {:ok, saved} ->
          publish_replay(saved, source, token, owned_path)

        {:error, reason} ->
          ReviewProject.Replays.Storage.release(token)
          {:reply, {:error, reason}, state}
      end
    else
      false -> {:reply, {:error, :stale_selection}, state}
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:replay_read, id}, _seat, _member, state) do
    case state.timeline.video_source do
      %{kind: "slippi_replay", id: ^id} when is_binary(state.replay_path) ->
        {:reply, {:ok, state.replay_path}, state}

      _ ->
        {:reply, {:error, :not_found}, state}
    end
  end

  defp operate({:file_offer, params}, id, member, state) when is_map(params) do
    with :ok <- current_connection(params, member, state),
         :ok <- authorize_source(state, id, params),
         {:ok, member} <- consume(member, :file_offer, 6, state.clock.()),
         {:ok, source, page_id} <- LocalFile.descriptor(params, id, state.file_generation + 1),
         {:ok, state} <- DrawingSession.save_and_hide(state) do
      state = release_replay(state)

      state =
        %{
          state
          | timeline: Timeline.select_file(state.timeline, source, state.clock.()),
            file_generation: source.generation,
            file_page_id: page_id,
            file_peer_generations: %{},
            members: Map.put(state.members, id, member)
        }
        |> touch_share()

      broadcast(state)
      {:reply, {:ok, snapshot(state)}, state}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:file_available, params}, id, member, state) when is_map(params) do
    with :ok <- current_file(params, member, state),
         %{seat_id: ^id} = source <- state.timeline.video_source,
         true <- params["page_id"] == state.file_page_id and is_boolean(params["available"]),
         {:ok, member} <- consume(member, :file_available, 12, state.clock.()) do
      timeline = Timeline.bump(state.timeline, state.clock.())

      timeline = %{
        timeline
        | video_source: %{source | available: params["available"]},
          playing: false
      }

      state = %{
        state
        | timeline: timeline,
          members: Map.put(state.members, id, member),
          file_peer_generations: %{}
      }

      broadcast(state)
      {:reply, {:ok, snapshot(state)}, state}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
      _ -> {:reply, {:error, :invalid_source}, state}
    end
  end

  defp operate({:file_ice, params}, id, member, state) when is_map(params) do
    with :ok <- current_file(params, member, state),
         {:ok, member} <- consume(member, :file_ice, 12, state.clock.()) do
      {:reply, ICE.issue(id), %{state | members: Map.put(state.members, id, member)}}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:file_signal, %{"data" => data} = params}, id, member, state) do
    with :ok <- current_file(params, member, state),
         {:ok, target} <- file_target(params, id, member, state),
         true <- Conference.valid_signal?(data),
         true <- file_description_allowed?(data, id, state.timeline.video_source.seat_id),
         {:ok, member} <- consume(member, :file_signal, 256, state.clock.()) do
      payload = file_envelope(state, member, target) |> Map.put(:data, data)
      send(target.pid, {:room_file_signal, payload})
      {:reply, {:ok, %{}}, %{state | members: Map.put(state.members, id, member)}}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
      _ -> {:reply, {:error, :invalid_signal}, state}
    end
  end

  defp operate({:file_reset, params}, id, member, state) when is_map(params) do
    with :ok <- current_file(params, member, state),
         {:ok, target} <- file_target(params, id, member, state),
         {:ok, member} <- consume(member, :file_reset, 8, state.clock.()) do
      key = file_peer_key(member, target)
      generation = Map.get(state.file_peer_generations, key, 0) + 1

      state = %{
        state
        | file_peer_generations: Map.put(state.file_peer_generations, key, generation),
          members: Map.put(state.members, id, member)
      }

      send(target.pid, {:room_file_peer, file_envelope(state, member, target)})
      send(member.pid, {:room_file_peer, file_envelope(state, target, member)})
      {:reply, {:ok, %{}}, state}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:media, params}, id, member, state) when is_map(params) do
    with :ok <- current_connection(params, member, state),
         {:ok, conference} <- Conference.update(member.conference, params),
         :ok <-
           if(allowed_media(state.room, member.seat, conference) == conference,
             do: :ok,
             else: {:error, :forbidden}
           ) do
      state = %{
        state
        | members: Map.put(state.members, id, %{member | conference: conference}),
          roster_revision:
            state.roster_revision + if(conference != member.conference, do: 1, else: 0)
      }

      if conference != member.conference, do: broadcast(state)
      {:reply, {:ok, snapshot(state)}, state}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:ice, params}, id, member, state) when is_map(params) do
    with :ok <- current_connection(params, member, state),
         {:ok, member} <- consume(member, :ice, 6, state.clock.()) do
      state = %{state | members: Map.put(state.members, id, member)}
      {:reply, ICE.issue(id), state}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:reset_peer, %{"to" => _to} = params}, id, member, state) do
    with :ok <- current_connection(params, member, state),
         {:ok, target} <- conference_target(params, id, member, state),
         true <- params["peer_generation"] == peer_generation(state, member, target),
         {:ok, member} <- consume(member, :reset_peer, 4, state.clock.()) do
      generation = peer_generation(state, member, target) + 1
      key = peer_key(member, target)

      state = %{
        state
        | peer_generations: Map.put(state.peer_generations, key, generation),
          members: Map.put(state.members, id, member)
      }

      send(target.pid, {:room_conference_peer, peer_envelope(state, member, target, generation)})
      send(member.pid, {:room_conference_peer, peer_envelope(state, target, member, generation)})
      {:reply, {:ok, %{}}, state}
    else
      false -> {:reply, {:error, :stale_peer}, state}
      {:error, reason} -> {:reply, {:error, reason}, state}
    end
  end

  defp operate({:signal, %{"to" => to, "data" => data} = params}, id, member, state)
       when is_binary(to) do
    with :ok <- current_connection(params, member, state),
         {:ok, target} <- conference_target(params, id, member, state),
         true <- params["peer_generation"] == peer_generation(state, member, target),
         true <- Conference.valid_call_signal?(data),
         {:ok, member} <- consume_signal(member, state.clock.()) do
      payload = %{
        from: id,
        epoch: state.epoch,
        connection_generation: member.seat.connection_generation,
        conference_generation: member.conference.generation,
        to_connection_generation: target.seat.connection_generation,
        to_conference_generation: target.conference.generation,
        peer_generation: peer_generation(state, member, target),
        data: data
      }

      send(target.pid, {:room_signal, payload})
      state = %{state | members: Map.put(state.members, id, member)}
      {:reply, {:ok, %{}}, state}
    else
      {:error, reason} -> {:reply, {:error, reason}, state}
      _ -> {:reply, {:error, :invalid_signal}, state}
    end
  end

  defp operate(:leave, id, member, state) do
    {:ok, seat} =
      Store.release(state.room.id, id, member.seat.connection_generation, state.wall_clock.())

    state = state |> DrawingSession.depart(id) |> source_departed(id) |> detach(member)
    state = %{state | roster_revision: state.roster_revision + 1}

    state =
      if seat.slot == 0 do
        %{
          state
          | members: Map.put(state.members, id, member(seat, nil, nil, nil)),
            absent_since: state.clock.()
        }
      else
        %{state | members: Map.delete(state.members, id)}
      end

    send(member.pid, {:room_left, %{reason: :left}})
    state = maintain_state(state)
    broadcast(state)
    {:reply, {:ok, %{}}, state}
  end

  defp operate(_operation, _id, _member, state),
    do: {:reply, {:error, :invalid_operation}, state}

  defp moderation_target(_, "set_permission", %{"target" => nil}), do: {:ok, nil}

  defp moderation_target(state, _, %{"target" => id, "target_generation" => generation}) do
    case state.members[id] do
      %{seat: %{slot: slot, connection_generation: ^generation}} = member when slot > 0 ->
        {:ok, member}

      _ ->
        {:error, :stale_connection}
    end
  end

  defp moderation_target(_, _, _), do: {:error, :invalid_operation}

  defp allowed_media(room, seat, conference) do
    p = Permissions.for_seat(room, seat)

    %{
      conference
      | microphone: conference.microphone and p["microphone"]
    }
  end

  defp manage(state, "set_permission", target, params) do
    with {:ok, room} <-
           Store.set_permission(
             state.room.id,
             target && target.seat,
             params["permission"],
             params["enabled"],
             state.wall_clock.()
           ) do
      next =
        Enum.reduce(state.members, %{state | room: room}, fn {id, member}, acc ->
          acc =
            if Permissions.for_seat(room, member.seat)["drawing"],
              do: acc,
              else: DrawingSession.depart(acc, id)

          put_in(acc.members[id].conference, allowed_media(room, member.seat, member.conference))
        end)

      {:ok, next}
    end
  end

  defp manage(state, "kick_participant", target, _) do
    with {:ok, invitation_id} <- Store.kick(state.room.id, target.seat, state.wall_clock.()) do
      id = target.seat.id
      next = state |> detach(target) |> source_departed(id)
      next = %{next | members: Map.delete(next.members, id), invitation_id: invitation_id}
      if target.pid, do: send(target.pid, {:room_left, %{reason: :kicked}})
      {:ok, DrawingSession.depart(next, id)}
    end
  end

  defp publish_replay(state, source, token, owned_path) do
    state = release_replay(state)
    source = Map.merge(source, %{room_id: state.room.id, delivery: "server"})
    timeline = Timeline.select_replay(state.timeline, source, state.clock.())

    state =
      touch_share(%{
        state
        | timeline: timeline,
          replay_path: owned_path,
          replay_token: token,
          replay_selection: nil,
          file_page_id: nil,
          file_peer_generations: %{}
      })

    broadcast(state)
    {:reply, {:ok, snapshot(state)}, state}
  end

  defp maintain_state(state) do
    state = maintain_share(state)
    now = state.clock.()

    expired =
      for {id, member} <- state.members,
          member.seat.slot > 0 and is_nil(member.pid) and
            is_integer(member.deadline) and member.deadline <= now,
          do: id

    if expired != [], do: {:ok, _} = Store.expire(state.room.id, expired)
    members = Map.drop(state.members, expired)
    {_owner_id, owner} = Enum.find(members, fn {_id, member} -> member.seat.slot == 0 end)
    current = members[state.controller_id]

    controller_id =
      cond do
        owner.pid ->
          owner.seat.id

        is_nil(state.absent_since) or now - state.absent_since < 10_000 ->
          nil

        current && current.pid ->
          state.controller_id

        true ->
          members
          |> Enum.filter(fn {_id, member} -> member.seat.slot > 0 and member.pid != nil end)
          |> Enum.min_by(fn {_id, member} -> member.seat.join_sequence end, fn -> {nil, nil} end)
          |> elem(0)
      end

    changed? = controller_id != state.controller_id

    state = %{
      state
      | members: members,
        roster_revision: state.roster_revision + if(expired != [], do: 1, else: 0)
    }

    ready = Enum.filter(Map.values(members), &(&1.pid != nil and &1.conference.ready))

    keys =
      for first <- ready,
          second <- ready,
          first.seat.id < second.seat.id,
          do: peer_key(first, second)

    connected = Enum.filter(Map.values(members), &(&1.pid != nil))

    file_keys =
      for first <- connected,
          second <- connected,
          first.seat.id < second.seat.id,
          do: file_peer_key(first, second)

    state = %{
      state
      | peer_generations: Map.take(state.peer_generations, keys),
        file_peer_generations: Map.take(state.file_peer_generations, file_keys)
    }

    state =
      if changed? do
        state = cancel_replay_selection(state)

        %{
          state
          | controller_id: controller_id,
            authority_revision: state.authority_revision + 1,
            timeline: Timeline.bump(state.timeline, now)
        }
      else
        state
      end

    if changed? or expired != [], do: broadcast(state)
    maintain_share(state)
  end

  defp change_recording(%{recording: nil}, "recording_start", id) do
    {:ok, %{id: id, started_at: System.system_time(:millisecond)}}
  end

  defp change_recording(%{recording: %{id: id}}, "recording_stop", id), do: {:ok, nil}
  defp change_recording(_, _, _), do: {:error, :recording_conflict}

  defp authorize_playback(state, id, %{"op" => op} = command)
       when op in ["play", "pause", "seek", "set_playback", "volume"] do
    if Permissions.for_seat(state.room, state.members[id].seat)["playback"],
      do: validate_timeline(state, command),
      else: authorize_control(state, id, command)
  end

  defp authorize_playback(state, id, %{"op" => "video"} = command),
    do: authorize_source(state, id, command)

  defp authorize_playback(state, id, command), do: authorize_control(state, id, command)

  defp authorize_source(state, id, command) do
    if Permissions.for_seat(state.room, state.members[id].seat)["source"],
      do: validate_timeline(state, command),
      else: authorize_control(state, id, command)
  end

  defp authorize_control(state, id, command) do
    if state.controller_id == id,
      do: validate_timeline(state, command),
      else: {:error, :not_controller}
  end

  defp validate_timeline(state, command) do
    cond do
      command["epoch"] != state.epoch -> {:error, :stale_epoch}
      command["authority_revision"] != state.authority_revision -> {:error, :stale_authority}
      command["revision"] != state.timeline.revision -> {:error, :stale_revision}
      true -> :ok
    end
  end

  defp apply_control(state, %{"op" => op} = command) do
    source = state.timeline.video_source

    if source && source.kind == "local_file" && !source.available &&
         (op == "play" || (op == "set_playback" && command["playing"] == true)) do
      {:error, :source_unavailable}
    else
      Timeline.command(state.timeline, command, state.clock.())
    end
  end

  defp apply_control(state, command),
    do: Timeline.command(state.timeline, command, state.clock.())

  defp clear_file_source(%{timeline: %{video_source: %{kind: "local_file"}}} = state) do
    state = DrawingSession.hide(state)

    state = %{
      state
      | timeline: Timeline.clear(state.timeline, state.clock.()),
        file_page_id: nil,
        file_peer_generations: %{}
    }

    broadcast(state)
    state
  end

  defp clear_file_source(%{timeline: %{video_source: %{kind: "slippi_replay"}}} = state) do
    state = DrawingSession.hide(state)
    state = release_replay(state)
    state = %{state | timeline: Timeline.clear(state.timeline, state.clock.())}
    broadcast(state)
    state
  end

  defp clear_file_source(state), do: state

  defp cancel_replay_selection(state) do
    if state.replay_selection,
      do: ReviewProject.Replays.Storage.cancel(state.room.id, state.replay_selection.id)

    %{state | replay_selection: nil}
  end

  defp release_replay(state) do
    if state.replay_token, do: ReviewProject.Replays.Storage.release(state.replay_token)
    %{state | replay_path: nil, replay_token: nil}
  end

  @impl true
  def terminate(_reason, state) do
    release_replay(state)
    :ok
  end

  # Availability never survives departure. Only the same document may announce
  # its retained File after admission. Restoration always leaves playback paused.
  defp source_departed(state, id) do
    case state.timeline.video_source do
      %{kind: "local_file", seat_id: ^id, available: true} = source ->
        timeline = Timeline.bump(state.timeline, state.clock.())

        %{
          state
          | timeline: %{timeline | video_source: %{source | available: false}, playing: false},
            file_peer_generations: %{}
        }

      _ ->
        state
    end
  end

  defp touch_share(state), do: %{state | share_activity_at: state.clock.()}

  defp maintain_share(state) do
    now = state.clock.()
    empty? = not Enum.any?(state.members, fn {_id, member} -> member.pid != nil end)
    empty_since = if empty?, do: state.share_empty_since || now, else: nil
    active? = Timeline.playing?(state.timeline, now)
    state = %{state | share_empty_since: empty_since}
    state = if active?, do: touch_share(state), else: state

    # Known file durations prevent an ended player claiming perpetual activity.
    state =
      if state.timeline.playing and not active? and state.timeline.video_id != nil do
        timeline = Timeline.bump(state.timeline, now)
        duration = state.timeline.video_source.duration
        ended_at = Timeline.playback_end(state.timeline)

        state = %{
          state
          | timeline: %{timeline | playing: false, position: duration},
            share_activity_at: max(state.share_activity_at, ended_at)
        }

        broadcast(state)
        state
      else
        state
      end

    empty_due? = is_integer(empty_since) and now - empty_since >= 300_000
    idle_due? = not active? and now - state.share_activity_at >= 3_600_000

    if empty_due? or idle_due?, do: clear_file_source(state), else: state
  end

  defp member(seat, pid, ref, deadline),
    do: %{
      seat: seat,
      pid: pid,
      ref: ref,
      deadline: deadline,
      conference: Conference.new(),
      request_windows: %{},
      signal_window: nil,
      signal_count: 0
    }

  defp detach(state, %{ref: ref, seat: seat}) when is_reference(ref) do
    state = if seat.slot == 0, do: %{state | recording: nil}, else: state
    Process.demonitor(ref, [:flush])
    %{state | monitors: Map.delete(state.monitors, ref)}
  end

  defp detach(state, _member), do: state

  defp snapshot(state) do
    seats =
      state.members
      |> Map.values()
      |> Enum.sort_by(& &1.seat.join_sequence)
      |> Enum.map(fn member ->
        %{
          id: member.seat.id,
          slot: member.seat.slot,
          display_name: member.seat.display_name,
          permissions: Permissions.for_seat(state.room, member.seat),
          role: if(member.seat.slot == 0, do: :owner, else: :guest),
          connected: member.pid != nil,
          connection_generation: member.seat.connection_generation,
          conference: member.conference
        }
      end)

    Timeline.snapshot(state.timeline, state.clock.())
    |> Map.merge(%{
      room_id: state.room.id,
      room_name: state.room.name,
      guest_permissions: Permissions.defaults(state.room),
      permission_revision: state.permission_revision,
      invitation_id: state.invitation_id,
      epoch: state.epoch,
      roster_revision: state.roster_revision,
      authority_revision: state.authority_revision,
      controller_id: state.controller_id,
      recording: state.recording,
      owner_present: Enum.any?(seats, &(&1.role == :owner and &1.connected)),
      seats: seats,
      seat_count: length(seats),
      connected_count: Enum.count(seats, & &1.connected)
    })
  end

  defp chat_media(%{timeline: %{video_id: nil}}), do: nil

  defp chat_media(state) do
    timeline = Timeline.snapshot(state.timeline, state.clock.())
    source = timeline.video_source
    position = min(timeline.position, Map.get(source, :duration, timeline.position))

    frame =
      if source.kind == "slippi_replay", do: ReplayTimeline.frame_at(position, source.duration)

    %{epoch: state.epoch, video_id: timeline.video_id, position: position, frame_index: frame}
  end

  defp public_message(message) do
    drawing =
      if message.kind == "drawing" do
        case Store.drawing_reference(message.room_id, message.drawing_id) do
          {:ok, drawing} -> drawing
          {:error, _} -> nil
        end
      end

    ReviewProject.Rooms.ChatRoomMessage.public_payload(message, drawing)
  end

  defp broadcast(state), do: notify(state, :room_state, snapshot(state))

  defp notify(state, event, payload) do
    for {_id, member} <- state.members, member.pid, do: send(member.pid, {event, payload})
  end

  defp schedule(%{maintenance_interval: :infinity}), do: :ok
  defp schedule(state), do: Process.send_after(self(), :maintain, state.maintenance_interval)

  defp current_connection(params, member, state) do
    cond do
      params["epoch"] != state.epoch ->
        {:error, :stale_epoch}

      params["connection_generation"] != member.seat.connection_generation ->
        {:error, :stale_connection}

      true ->
        :ok
    end
  end

  defp current_file(params, member, state) do
    with :ok <- current_connection(params, member, state),
         %{kind: "local_file", id: id, generation: generation} <- state.timeline.video_source,
         true <- params["source_id"] == id and params["source_generation"] == generation do
      :ok
    else
      {:error, reason} -> {:error, reason}
      _ -> {:error, :stale_source}
    end
  end

  defp file_target(params, id, member, state) do
    target = state.members[params["to"]]
    source = state.timeline.video_source

    if source.available && target && target.pid && target.seat.id != id &&
         (source.seat_id == id || source.seat_id == target.seat.id) &&
         params["to_connection_generation"] == target.seat.connection_generation &&
         params["peer_generation"] ==
           Map.get(state.file_peer_generations, file_peer_key(member, target), 0),
       do: {:ok, target},
       else: {:error, :invalid_signal}
  end

  defp file_description_allowed?(
         %{"type" => "description", "description" => %{"type" => type}},
         id,
         source_id
       ),
       do: (type == "offer" && id == source_id) || (type == "answer" && id != source_id)

  defp file_description_allowed?(_, _, _), do: true

  defp file_peer_key(first, second),
    do:
      Enum.sort([
        {first.seat.id, first.seat.connection_generation},
        {second.seat.id, second.seat.connection_generation}
      ])

  defp file_envelope(state, from, to),
    do: %{
      epoch: state.epoch,
      source_id: state.timeline.video_source.id,
      source_generation: state.timeline.video_source.generation,
      from: from.seat.id,
      connection_generation: from.seat.connection_generation,
      to_connection_generation: to.seat.connection_generation,
      peer_generation: Map.get(state.file_peer_generations, file_peer_key(from, to), 0)
    }

  defp conference_target(params, id, member, state) do
    target = state.members[params["to"]]

    if target && target.pid && member.conference.ready && target.conference.ready &&
         params["to"] != id && params["conference_generation"] == member.conference.generation &&
         params["to_connection_generation"] == target.seat.connection_generation &&
         params["to_conference_generation"] == target.conference.generation,
       do: {:ok, target},
       else: {:error, :invalid_signal}
  end

  defp peer_key(first, second),
    do:
      Enum.sort([
        {first.seat.id, first.seat.connection_generation, first.conference.generation},
        {second.seat.id, second.seat.connection_generation, second.conference.generation}
      ])

  defp peer_generation(state, first, second),
    do: Map.get(state.peer_generations, peer_key(first, second), 0)

  defp peer_envelope(state, from, to, generation),
    do: %{
      epoch: state.epoch,
      from: from.seat.id,
      connection_generation: from.seat.connection_generation,
      conference_generation: from.conference.generation,
      to_connection_generation: to.seat.connection_generation,
      to_conference_generation: to.conference.generation,
      peer_generation: generation
    }

  defp consume(member, operation, limit, now) do
    {started, count} = Map.get(member.request_windows, operation, {now, 0})
    {started, count} = if now - started >= 10_000, do: {now, 0}, else: {started, count}

    if count < limit,
      do:
        {:ok,
         %{
           member
           | request_windows: Map.put(member.request_windows, operation, {started, count + 1})
         }},
      else: {:error, :rate_limited}
  end

  # Four peers can generate a burst of candidates at once. Bound sustained
  # signaling without making device availability part of admission.
  defp consume_signal(member, now) do
    member =
      if is_nil(member.signal_window) or now - member.signal_window >= 10_000,
        do: %{member | signal_window: now, signal_count: 0},
        else: member

    if member.signal_count < 256,
      do: {:ok, %{member | signal_count: member.signal_count + 1}},
      else: {:error, :rate_limited}
  end
end
