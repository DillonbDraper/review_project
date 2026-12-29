defmodule ReviewProjectWeb.Hologram.RoomPage do
  @moduledoc "Public invitation entry; the room transport authorizes admission."
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{UserAuth, WatchPage, WorkspaceLayout}

  route "/rooms/:room_id"
  param :room_id, :string
  layout WorkspaceLayout

  middleware UserAuth, :mount_current_scope

  @impl Page
  def template, do: WatchPage.template()
end
