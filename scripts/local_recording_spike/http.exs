defmodule ReviewProject.LocalRecordingSpike.HTTP do
  @moduledoc "Explicit local research wrapper; ordinary requests use the existing endpoint."
  import Plug.Conn
  def init(opts), do: opts

  def call(%{method: "GET", request_path: "/__local_recording"} = conn, _opts),
    do: conn |> put_resp_header("location", "/__local_recording/") |> send_resp(302, "")

  def call(%{method: "GET", request_path: "/__local_recording/"} = conn, _opts),
    do:
      conn
      |> put_resp_header("cache-control", "no-store")
      |> put_resp_content_type("text/html")
      |> send_file(200, Path.join(__DIR__, "index.html"))

  def call(
        %{method: "GET", request_path: "/__local_recording/generated/canvg.mjs"} = conn,
        _opts
      ) do
    conn
    |> put_resp_header("cache-control", "no-store")
    |> put_resp_content_type("text/javascript")
    |> send_file(200, Path.join(__DIR__, "generated/canvg.mjs"))
  end

  def call(
        %{method: "GET", request_path: "/__local_recording/generated/mediabunny-preserving.mjs"} =
          conn,
        _opts
      ) do
    conn
    |> put_resp_header("cache-control", "no-store")
    |> put_resp_content_type("text/javascript")
    |> send_file(200, Path.join(__DIR__, "generated/mediabunny-preserving.mjs"))
  end

  # Exact, local package asset: never expose arbitrary node_modules paths.
  def call(
        %{
          method: "GET",
          request_path: "/__local_recording/node_modules/mediabunny/dist/bundles/mediabunny.mjs"
        } = conn,
        _opts
      ) do
    conn
    |> put_resp_header("cache-control", "no-store")
    |> put_resp_content_type("text/javascript")
    |> send_file(200, Path.join(__DIR__, "node_modules/mediabunny/dist/bundles/mediabunny.mjs"))
  end

  def call(%{method: "GET", path_info: ["__local_recording", name]} = conn, opts) do
    case name do
      media when media in ["fixture.mp4", "embedded-a.mp4", "embedded-b.mp4"] ->
        Plug.Static.call(
          conn,
          Plug.Static.init(at: "/__local_recording", from: opts[:root], only: [name])
        )

      "fixture.json" ->
        # Disposable local account only; never present in a deployed endpoint.
        data = Path.join(opts[:root], name) |> File.read!() |> Jason.decode!()
        user = ReviewProject.Repo.get!(ReviewProject.Accounts.User, data["user_id"])
        {encoded, token} = ReviewProject.Accounts.UserToken.build_email_token(user, "login")
        ReviewProject.Repo.insert!(token)

        conn
        |> put_resp_header("cache-control", "no-store")
        |> put_resp_content_type("application/json")
        |> send_resp(200, Jason.encode!(%{login_token: encoded, app: data["app"]}))

      _
      when name in [
             "",
             "index.html",
             "app.mjs",
             "source-adapters.mjs",
             "switching-source.mjs",
             "canvg-source.mjs",
             "svg-snapshot.mjs",
             "display-audio-router.mjs",
             "source-timeline.mjs",
             "workspace-capture.mjs",
             "window-capture.mjs",
             "delivery-probe.mjs",
             "loopback-input.mjs",
             "direct-recorder.mjs",
             "media-clock.mjs",
             "tagged-crop.mjs",
             "controlled-media.html",
             "controlled-media.mjs",
             "recorder.mjs",
             "recording-quality.mjs",
             "recording-audio.mjs",
             "reference-sampler.mjs",
             "storage.mjs",
             "webm.mjs",
             "frame-clock.mjs",
             "deadline-clock.mjs",
             "remux.mjs",
             "journal-source.mjs",
             "mediabunny-remux.mjs",
             "timestamp-repair.mjs",
             "bookmarks.mjs",
             "style.css"
           ] ->
        path = Path.join(__DIR__, if(name == "", do: "index.html", else: name))

        type =
          cond do
            String.ends_with?(path, ".mjs") -> "text/javascript"
            String.ends_with?(path, ".css") -> "text/css"
            true -> "text/html"
          end

        conn
        |> put_resp_header("cache-control", "no-store")
        |> put_resp_content_type(type)
        |> send_file(200, path)

      _ ->
        send_resp(conn, 404, "Not found")
    end
  end

  def call(conn, _opts), do: ReviewProjectWeb.Endpoint.call(conn, [])
end
