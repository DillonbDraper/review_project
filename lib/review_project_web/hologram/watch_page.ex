defmodule ReviewProjectWeb.Hologram.WatchPage do
  @moduledoc "Video review workspace with conferencing, playback, and chat."
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{
    ChatPanel,
    ConferencePanel,
    RoomPanel,
    UserAuth,
    VideoPanel,
    WorkspaceHeader,
    WorkspaceLayout
  }

  route "/"
  layout WorkspaceLayout

  middleware UserAuth, :mount_current_scope

  @impl Page
  def init(_params, component, _server), do: put_state(component, room_id: "")

  @impl Page
  def template do
    ~HOLO"""
    <WorkspaceHeader />

    <main id="workspace" class="workspace-shell">
      <RoomPanel cid="room-controls" room_id={@room_id} />

      <div class="workspace-grid">
        <ConferencePanel cid="conference-panel" />
        <VideoPanel cid="video-panel" room_id={@room_id} />
        <ChatPanel cid="chat-panel" room_id={@room_id} />
        <ReviewProjectWeb.Hologram.HostControls cid="host-controls" />
      </div>

      <footer class="workspace-footer">
      </footer>
    </main>
    """
  end
end
