defmodule ReviewProject.RecordingSpike.HTTP do
  @moduledoc "Loopback-only spike control and artifact viewer; outside the Phoenix router."
  import Plug.Conn
  alias ReviewProject.RecordingSpike.Collector

  def init(opts), do: opts

  def call(conn, opts) do
    conn =
      conn
      |> put_resp_header("cache-control", "no-store")
      |> put_resp_header("access-control-allow-origin", opts[:origin])
      |> put_resp_header("access-control-allow-headers", "authorization,content-type")
      |> put_resp_header("access-control-allow-methods", "GET,POST,OPTIONS")

    cond do
      conn.method == "OPTIONS" ->
        send_resp(conn, 204, "")

      String.starts_with?(conn.request_path, "/api/") &&
          get_req_header(conn, "authorization") != ["Bearer " <> opts[:token]] ->
        send_resp(conn, 403, "Forbidden")

      true ->
        route(conn, opts)
    end
  end

  defp route(%{method: "GET", request_path: "/api/clock"} = conn, _),
    do: json(conn, %{server_ms: Collector.now_ms()})

  defp route(%{method: "POST", path_info: ["api", "attach", id]} = conn, _) do
    case Registry.lookup(ReviewProject.Rooms.Registry, id) do
      [{pid, _}] -> json(conn, Collector.attach(Collector, pid))
      [] -> send_resp(conn, 404, "No live spike room")
    end
  end

  defp route(%{method: "GET", request_path: "/api/events"} = conn, _),
    do: json(conn, Collector.snapshot(Collector))

  defp route(%{method: "POST", request_path: "/api/finish"} = conn, _),
    do: json(conn, Collector.snapshot(Collector, true))

  defp route(%{method: "GET", request_path: "/"} = conn, _),
    do: file(conn, Path.join(__DIR__, "viewer.html"), "text/html")

  defp route(%{method: "GET", path_info: [name]} = conn, _)
       when name in ["viewer.mjs", "viewer.css"] do
    file(
      conn,
      Path.join(__DIR__, name),
      if(name == "viewer.css", do: "text/css", else: "text/javascript")
    )
  end

  defp route(%{method: "GET", path_info: ["artifacts", name]} = conn, opts)
       when name in ["session.mp4", "bookmarks.json", "report.json"] do
    # Plug.Static supplies byte ranges for browser seeking. Only synthetic spike
    # output is exposed; fixtures, login tokens and raw media stay private.
    static = Plug.Static.init(at: "/artifacts", from: opts[:root], only: [name])
    conn = Plug.Static.call(conn, static)
    if conn.halted, do: conn, else: send_resp(conn, 404, "Artifact not ready")
  end

  defp route(conn, _), do: send_resp(conn, 404, "Not found")

  defp json(conn, data),
    do: conn |> put_resp_content_type("application/json") |> send_resp(200, Jason.encode!(data))

  defp file(conn, path, type), do: conn |> put_resp_content_type(type) |> send_file(200, path)
end
