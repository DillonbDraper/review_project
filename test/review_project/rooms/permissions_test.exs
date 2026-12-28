defmodule ReviewProject.Rooms.PermissionsTest do
  use ExUnit.Case, async: true
  alias ReviewProject.Rooms.Permissions

  test "legacy camera keys disappear without changing other guest overrides" do
    seat = %{slot: 1, browser_identity_hash: "guest"}
    key = Base.url_encode64(seat.browser_identity_hash)

    room = %{
      guest_permissions: %{"camera" => true, "microphone" => false},
      guest_overrides: %{key => %{"camera" => false, "drawing" => true}}
    }

    assert Permissions.for_seat(room, seat) == %{
             "microphone" => false,
             "drawing" => true,
             "source" => false,
             "playback" => false
           }

    assert {:error, :invalid_operation} = Permissions.change(room, seat, "camera", true)
    assert {:ok, next} = Permissions.change(room, nil, "playback", true)
    refute Map.has_key?(next.guest_permissions, "camera")
    assert next.guest_overrides == %{key => %{"drawing" => true}}
  end
end
