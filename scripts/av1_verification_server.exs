# Isolated local verification using the normal AV1 policy and file-size cap.
# First create/migrate the disposable PGDATABASE with the normal Mix tasks.
# PGDATABASE=review_av1_verify HOLOGRAM_START=1 mix run --no-start --no-halt scripts/av1_verification_server.exs
if Mix.env() != :dev, do: raise("AV1 verification requires MIX_ENV=dev")
database = System.fetch_env!("PGDATABASE")

unless String.starts_with?(database, "review_av1_"),
  do: raise("Use a disposable review_av1_ database")

root = Path.join(System.tmp_dir!(), "review-av1-media-#{System.pid()}")
port = System.get_env("PORT", "4482") |> String.to_integer()
unless port in 1024..65535 and port != 4000, do: raise("Use a separate local verification port")

uploads = Application.fetch_env!(:review_project, :uploaded_video)

Application.put_env(
  :review_project,
  :uploaded_video,
  Keyword.merge(uploads,
    enabled: true,
    root: root
  )
)

endpoint = Application.fetch_env!(:review_project, ReviewProjectWeb.Endpoint)

Application.put_env(
  :review_project,
  ReviewProjectWeb.Endpoint,
  Keyword.merge(endpoint,
    http: [ip: {127, 0, 0, 1}, port: port],
    url: [host: "localhost", port: port],
    server: true,
    watchers: []
  )
)

{:ok, _} = Application.ensure_all_started(:review_project)
Code.require_file("playback_fixture.exs", __DIR__)

IO.puts(
  "AV1 verification: http://localhost:#{port}, disposable media root #{root}, normal upload policy"
)
