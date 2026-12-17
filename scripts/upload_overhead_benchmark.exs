# Local-only legacy/current upload comparison, not a network capacity test.
# nix develop --command env MIX_ENV=test mix run --no-start scripts/upload_overhead_benchmark.exs
defmodule UploadOverheadBenchmark do
  alias ReviewProject.{Repo, Rooms, RoomsFixtures, RoomsTransport}
  alias ReviewProject.Rooms.{Media, Session}

  @chunk_bytes 262_144

  def run do
    unless Mix.env() == :test, do: raise("Use MIX_ENV=test with the local test database")
    repo = Application.fetch_env!(:review_project, Repo)

    unless repo[:hostname] in ["localhost", "127.0.0.1"] and
             String.starts_with?(repo[:database], "review_project_test") and
             repo[:pool] == Ecto.Adapters.SQL.Sandbox,
           do: raise("Only a local review_project_test SQL sandbox is allowed")

    Logger.configure(level: :warning)
    {:ok, _} = Application.ensure_all_started(:review_project)
    Ecto.Adapters.SQL.Sandbox.mode(Repo, :manual)
    owner = Ecto.Adapters.SQL.Sandbox.start_owner!(Repo, shared: true)
    {:ok, supervisor} = Supervisor.start_link([], strategy: :one_for_one)
    counters = :ets.new(__MODULE__, [:public, :set])
    handler = {__MODULE__, make_ref()}

    :ok =
      :telemetry.attach(handler, [:review_project, :repo, :query], &__MODULE__.query/4, counters)

    try do
      fixture = RoomsFixtures.room_fixture()
      {:ok, transport} = Supervisor.start_child(supervisor, {RoomsTransport, self()})

      {:ok, session} =
        Supervisor.start_child(
          supervisor,
          {Session, room_id: fixture.room.id, maintenance_interval: :infinity}
        )

      identity = RoomsFixtures.browser_identity()
      {:ok, _} = Session.join(session, fixture.scope, identity, nil, "Owner", transport)
      auth = fn -> Rooms.media_request(fixture.scope, fixture.room.id, identity, :can_upload) end
      {:ok, authority} = auth.()

      # Warm modules and the query path before resetting measured counters.
      auth.()
      Media.free_bytes(System.tmp_dir!())
      payload = :binary.copy(<<0>>, @chunk_bytes)

      cases =
        for repeat <- 1..3,
            {label, mib, disk, mode, delay_ms} <- [
              {"append_actual_df", 64, :actual, :append, 0},
              {"append_fixed_free_control", 64, :fixed, :append, 0},
              {"upload_loop_local_database", 16, :actual, :legacy, 0},
              {"upload_loop_synthetic_20ms_query_delay", 16, :actual, :legacy, 20},
              {"upload_loop_synthetic_50ms_query_delay", 16, :actual, :legacy, 50},
              {"optimized_local_database", 16, :actual, :optimized, 0},
              {"optimized_synthetic_20ms_query_delay", 16, :actual, :optimized, 20},
              {"optimized_synthetic_50ms_query_delay", 16, :actual, :optimized, 50},
              {"optimized_64mib", 64, :actual, :optimized, 0}
            ] do
          root = Path.join(System.tmp_dir!(), "upload-overhead-#{Ecto.UUID.generate()}")

          free = fn path ->
            {us, result} =
              :timer.tc(fn ->
                if disk == :actual, do: Media.free_bytes(path), else: {:ok, 10_737_418_240}
              end)

            :ets.update_counter(counters, :disk_calls, 1, {:disk_calls, 0})
            :ets.update_counter(counters, :disk_us, us, {:disk_us, 0})
            result
          end

          # Force legacy controls to observe free disk on every append. Current
          # cases use normal byte/time bounds and actual upload boundary checks.
          opts = [
            name: nil,
            root: root,
            free_bytes: free,
            probe: fn _ -> {:ok, %{mime: "video/mp4", duration: 1.0}} end
          ]

          opts =
            if mode == :optimized, do: opts, else: Keyword.put(opts, :free_check_interval_ms, 0)

          {:ok, media} =
            Supervisor.start_child(
              supervisor,
              {Media, opts}
            )

          try do
            size = mib * 1_048_576
            {:ok, asset} = Media.reserve("benchmark", "payload.bin", size, media)
            :ets.delete_all_objects(counters)
            :ets.insert(counters, {:query_delay_ms, delay_ms})

            {us, :ok} =
              :timer.tc(fn ->
                if mode == :optimized do
                  {:ok, ^authority} =
                    Rooms.media_request(fixture.scope, fixture.room.id, identity, :begin_upload)
                end

                for _ <- 1..div(size, @chunk_bytes) do
                  case mode do
                    :legacy ->
                      {:ok, ^authority} = auth.()

                    :optimized ->
                      {:ok, ^authority} =
                        Rooms.media_request(
                          fixture.scope,
                          fixture.room.id,
                          identity,
                          :continue_upload
                        )

                    :append ->
                      :ok
                  end

                  :ok = Media.append("benchmark", asset.id, payload, media)
                end

                if mode == :optimized do
                  {:ok, ^authority} = auth.()
                  {:ok, _} = Media.finish("benchmark", asset.id, media)
                  {:ok, ^authority} = auth.()
                end

                :ok
              end)

            result = %{
              label: label,
              repeat: repeat,
              bytes: size,
              chunks: div(size, @chunk_bytes),
              mode: mode,
              elapsed_ms: us / 1000,
              mib_per_second: mib / (us / 1_000_000),
              database_queries: count(counters, :query_count),
              database_total_ms: count(counters, :query_us) / 1000,
              synthetic_delay_ms_per_query: delay_ms,
              disk_checks: count(counters, :disk_calls),
              disk_check_ms: count(counters, :disk_us) / 1000
            }

            :ok = Media.cancel("benchmark", asset.id, media)
            IO.puts(Jason.encode!(result))
            result
          after
            Supervisor.terminate_child(supervisor, Media)
            Supervisor.delete_child(supervisor, Media)
            File.rm_rf!(root)
          end
        end

      report = %{
        scope:
          "Local service-loop decomposition; no HTTP, TLS, proxy, WAN, real media probing or deployed measurement",
        payload:
          "Repeated 256 KiB binary; legacy controls force per-chunk disk checks, optimized cases include three boundary queries and stubbed validation; reservation is excluded, payloads removed",
        latency: "20/50ms delays are synthetic and run synchronously after each real local query",
        chunk_bytes: @chunk_bytes,
        cases: cases
      }

      path = System.get_env("REPORT", "/tmp/review-upload-overhead.json")
      File.write!(path, Jason.encode!(report, pretty: true))
      IO.puts("Report: #{path}; test fixture writes roll back, staged payloads removed")
    after
      :telemetry.detach(handler)
      Supervisor.stop(supervisor)
      Ecto.Adapters.SQL.Sandbox.stop_owner(owner)
      :ets.delete(counters)
    end
  end

  def query(_event, measurements, _metadata, counters) do
    :ets.update_counter(counters, :query_count, 1, {:query_count, 0})

    us = System.convert_time_unit(measurements.total_time, :native, :microsecond)
    :ets.update_counter(counters, :query_us, us, {:query_us, 0})

    case count(counters, :query_delay_ms) do
      0 -> :ok
      delay -> receive do: (:benchmark_continue -> :ok), after: (delay -> :ok)
    end
  end

  defp count(table, key) do
    case :ets.lookup(table, key) do
      [{^key, value}] -> value
      [] -> 0
    end
  end
end

UploadOverheadBenchmark.run()
