defmodule ReviewProjectWeb.EndpointSocketTest do
  use ExUnit.Case, async: false

  test "the compiled test endpoint excludes raw signaling but retains conference transport" do
    sockets = ReviewProjectWeb.Endpoint.__sockets__()
    refute List.keymember?(sockets, "/signaling", 0)

    assert {"/room-socket", ReviewProjectWeb.RoomSocket, _} =
             List.keyfind(sockets, "/room-socket", 0)
  end
end
