# Start explicitly with mix run --no-start --no-halt; never loaded by releases.
if Mix.env() != :dev, do: raise("Recording research requires MIX_ENV=dev")
database = System.fetch_env!("PGDATABASE")

unless String.starts_with?(database, "review_recording_spike_"),
  do: raise("Use a disposable review_recording_spike_ database")

port = System.get_env("RECORDING_APP_PORT", "4490") |> String.to_integer()
api_port = System.get_env("RECORDING_API_PORT", "4491") |> String.to_integer()

unless port in 1024..65535 && api_port in 1024..65535 && port != api_port && port != 4000 &&
         api_port != 4000,
       do: raise("Use separate research ports")

root = System.fetch_env!("RECORDING_OUTPUT") |> Path.expand()
File.mkdir_p!(root)
Logger.configure(level: :warning)
endpoint = Application.fetch_env!(:review_project, ReviewProjectWeb.Endpoint)

Application.put_env(
  :review_project,
  ReviewProjectWeb.Endpoint,
  Keyword.merge(endpoint,
    http: [ip: {127, 0, 0, 1}, port: port],
    https: nil,
    url: [host: "localhost", port: port],
    server: true,
    watchers: [],
    live_reload: [patterns: []]
  )
)

Application.put_env(:review_project, :room_expiry_worker, enabled: false)
{:ok, _} = Application.ensure_all_started(:review_project)

Code.require_file("collector.exs", __DIR__)
Code.require_file("http.exs", __DIR__)
alias ReviewProject.RecordingSpike.Collector

{:ok, _} =
  Supervisor.start_child(
    ReviewProject.Supervisor,
    {Collector, name: Collector, path: Path.join(root, "events.jsonl")}
  )

token = Base.url_encode64(:crypto.strong_rand_bytes(32), padding: false)

{:ok, _} =
  Supervisor.start_child(
    ReviewProject.Supervisor,
    {Bandit,
     plug:
       {ReviewProject.RecordingSpike.HTTP,
        root: root, origin: "http://localhost:#{port}", token: token},
     ip: {127, 0, 0, 1},
     port: api_port}
  )

{:ok, user} =
  ReviewProject.Accounts.register_user(%{email: "playback-#{Ecto.UUID.generate()}@example.test"})

{encoded, login} = ReviewProject.Accounts.UserToken.build_email_token(user, "login")
ReviewProject.Repo.insert!(login)

fixture = %{
  app: "http://localhost:#{port}",
  api: "http://localhost:#{api_port}",
  api_token: token,
  login_token: encoded
}

path = Path.join(root, "fixture.json")
File.write!(path, Jason.encode!(fixture))
File.chmod!(path, 0o600)
IO.puts("Recording spike ready. Private fixture: #{path}; viewer: http://localhost:#{api_port}/")
