defmodule ReviewProjectWeb.Hologram.SessionTest do
  use ExUnit.Case, async: true

  alias Hologram.Runtime.Session

  test "initializing a session assigns a stable v4 UUID" do
    conn =
      :get
      |> Plug.Test.conn("/")
      |> Plug.Test.init_test_session(%{})
      |> Session.init()

    session_id = Session.get_session_id(conn)

    assert {:ok, info} = UUID.info(session_id)
    assert info[:version] == 4
    assert Session.get_session_id(Session.init(conn)) == session_id
  end
end
