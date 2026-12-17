# Explicit dev-only process. No routes or bundles are added to the application.
if Mix.env() != :dev, do: raise("Local recording research requires MIX_ENV=dev")
database = System.fetch_env!("PGDATABASE")

unless String.starts_with?(database, "review_recording_spike_"),
  do: raise("Use a disposable review_recording_spike_ database")

root = System.fetch_env!("LOCAL_RECORDING_OUTPUT") |> Path.expand()
File.mkdir_p!(root)
port = System.get_env("LOCAL_RECORDING_PORT", "4494") |> String.to_integer()

unless port in 1024..65535 and port not in [4000, 4490, 4491],
  do: raise("Use a separate research port")

Logger.configure(level: :warning)
endpoint = Application.fetch_env!(:review_project, ReviewProjectWeb.Endpoint)

Application.put_env(
  :review_project,
  ReviewProjectWeb.Endpoint,
  Keyword.merge(endpoint,
    http: [ip: {127, 0, 0, 1}, port: port],
    https: nil,
    url: [host: "localhost", port: port],
    server: false,
    watchers: [],
    live_reload: [patterns: []]
  )
)

Application.put_env(:review_project, :room_expiry_worker, enabled: false)
# Each research server needs its own ephemeral replay directory. Independent
# storage sweepers sharing a directory would delete one another's live files.
replays = Application.get_env(:review_project, :replay_storage, [])
Application.put_env(:review_project, :replay_storage, Keyword.put(replays, :directory, Path.join(root, "replay-storage")))
{:ok, _} = Application.ensure_all_started(:review_project)
Code.require_file("http.exs", __DIR__)

{:ok, _} =
  Supervisor.start_child(
    ReviewProject.Supervisor,
    {Bandit,
     plug: {ReviewProject.LocalRecordingSpike.HTTP, root: root}, ip: {127, 0, 0, 1}, port: port}
  )

{:ok, user} =
  ReviewProject.Accounts.register_user(%{email: "playback-#{Ecto.UUID.generate()}@example.test"})

{encoded, login} = ReviewProject.Accounts.UserToken.build_email_token(user, "login")
ReviewProject.Repo.insert!(login)

File.write!(
  Path.join(root, "fixture.json"),
  Jason.encode!(%{login_token: encoded, user_id: user.id, app: "http://localhost:#{port}"})
)

File.chmod!(Path.join(root, "fixture.json"), 0o600)
IO.puts("Local recording research: http://localhost:#{port}/__local_recording/")
