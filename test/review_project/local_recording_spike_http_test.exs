Code.require_file("../../scripts/local_recording_spike/http.exs", __DIR__)

defmodule ReviewProject.LocalRecordingSpikeHTTPTest do
  use ExUnit.Case, async: true
  alias ReviewProject.LocalRecordingSpike.HTTP

  test "the trailing-slash research page serves HTML instead of redirecting recursively" do
    conn = Plug.Test.conn(:get, "/__local_recording/") |> HTTP.call(root: System.tmp_dir!())
    assert conn.status == 200
    assert Plug.Conn.get_resp_header(conn, "content-type") == ["text/html; charset=utf-8"]
  end

  test "normalizes the page URL and refuses unknown research assets" do
    conn = Plug.Test.conn(:get, "/__local_recording") |> HTTP.call([])
    assert conn.status == 302
    assert Plug.Conn.get_resp_header(conn, "location") == ["/__local_recording/"]
    assert (Plug.Test.conn(:get, "/__local_recording/private.env") |> HTTP.call([])).status == 404
  end
end
