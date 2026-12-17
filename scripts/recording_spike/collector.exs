defmodule ReviewProject.RecordingSpike.Collector do
  @moduledoc "Local research observer; never started by the application. Requires OTP 27+."
  use GenServer
  alias ReviewProject.Rooms.{DrawingSession, Timeline}
  alias ReviewProjectWeb.Hologram.DrawingPresentation

  def start_link(opts), do: GenServer.start_link(__MODULE__, opts, Keyword.take(opts, [:name]))
  def attach(server, coordinator), do: GenServer.call(server, {:attach, coordinator})

  def snapshot(server, finish? \\ false) do
    {session, coordinator} = GenServer.call(server, :trace)
    if finish?, do: :trace.process(session, coordinator, false, [:send])
    ref = :trace.delivered(session, coordinator)

    receive do
      {:trace_delivered, ^coordinator, ^ref} -> :ok
    after
      5_000 -> raise "Recording trace did not drain"
    end

    GenServer.call(server, {:snapshot, finish?})
  end

  def now_ms, do: System.monotonic_time(:nanosecond) / 1_000_000

  @impl true
  def init(opts) do
    {:ok,
     %{
       path: Keyword.fetch!(opts, :path),
       trace: nil,
       coordinator: nil,
       seen: MapSet.new(),
       events: [],
       origin: nil,
       recording_id: Ecto.UUID.generate(),
       finished: nil
     }}
  end

  @impl true
  def handle_call({:attach, coordinator}, _from, %{trace: nil} = state) do
    :ok = :sys.suspend(coordinator)

    try do
      initial = :sys.get_state(coordinator)
      origin = now_ms()
      session = :trace.session_create(:recording_spike, self(), [])

      patterns =
        for event <- [:room_state, :room_chat_message, :room_drawing],
            do: {[:_, {event, :_}], [], []}

      :trace.send(session, patterns, [])
      1 = :trace.process(session, coordinator, true, [:send, :monotonic_timestamp])
      File.write!(state.path, "")
      state = %{state | trace: session, coordinator: coordinator, origin: origin}

      state =
        record(state, :room_state, Timeline.snapshot(initial.timeline, initial.clock.()), origin)

      state = record(state, :room_drawing, DrawingSession.sync(initial), origin)
      {:reply, %{recording_id: state.recording_id, server_origin_ms: origin}, state}
    after
      :sys.resume(coordinator)
    end
  end

  def handle_call({:attach, _}, _from, state), do: {:reply, {:error, :already_attached}, state}
  def handle_call(:trace, _from, state), do: {:reply, {state.trace, state.coordinator}, state}

  def handle_call({:snapshot, finish?}, _from, state) do
    state = if finish? && is_nil(state.finished), do: %{state | finished: now_ms()}, else: state

    result = %{
      recording_id: state.recording_id,
      server_origin_ms: state.origin,
      duration_ms: (state.finished || now_ms()) - state.origin,
      events: Enum.reverse(state.events)
    }

    {:reply, result, state}
  end

  @impl true
  def handle_info(
        {:trace_ts, pid, :send, {event, payload}, _to, timestamp},
        %{coordinator: pid} = state
      )
      when event in [:room_state, :room_chat_message, :room_drawing] do
    {:noreply, record(state, event, payload, timestamp / 1_000_000)}
  end

  def handle_info(_, state), do: {:noreply, state}

  @impl true
  def terminate(_, %{trace: session}) when not is_nil(session),
    do: :trace.session_destroy(session)

  def terminate(_, _), do: :ok

  defp record(state, event, raw, timestamp) do
    payload =
      case event do
        :room_state ->
          Map.take(raw, [
            :epoch,
            :revision,
            :video_id,
            :video_source,
            :position,
            :playing,
            :server_time_ms
          ])

        :room_chat_message ->
          Map.take(raw, [
            :id,
            :sequence,
            :body,
            :kind,
            :drawing_id,
            :drawing,
            :inserted_at,
            :sender_display_name
          ])

        :room_drawing ->
          Map.put(raw, :render_model, DrawingPresentation.model(raw.drawing))
      end

    # Fan-out sends the same notification to every room member. Keep one event,
    # while preserving later edits/reopens with their separate drawing revision.
    key =
      case event do
        :room_state -> {event, payload[:epoch], payload.revision}
        :room_chat_message -> {event, payload.id}
        :room_drawing -> {event, payload.epoch, payload.revision}
      end

    if MapSet.member?(state.seen, key) do
      state
    else
      entry = %{type: event, recording_ms: max(0.0, timestamp - state.origin), payload: payload}
      File.write!(state.path, Jason.encode!(entry) <> "\n", [:append])
      %{state | events: [entry | state.events], seen: MapSet.put(state.seen, key)}
    end
  end
end
