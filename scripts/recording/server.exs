# Run the application with its normal endpoint and no development watchers.
unless Mix.env() == :dev and System.fetch_env!("PGDATABASE") == "review_recording_check",
  do: raise("Recording checks require a disposable development database")

port = System.fetch_env!("PORT") |> String.to_integer()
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
    code_reloader: false,
    watchers: [],
    live_reload: [patterns: []]
  )
)

{:ok, _} = Application.ensure_all_started(:review_project)
Code.require_file("../playback_fixture.exs", __DIR__)
