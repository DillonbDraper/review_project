defmodule ReviewProjectWeb.Hologram.WorkspaceHeader do
  @moduledoc """
  The workspace header: brand mark and account menu.

  The account menu reads the `:current_scope` stash, so the page rendering this
  header must declare `ReviewProjectWeb.Hologram.UserAuth` middleware. Set
  `home_link` on pages away from the workspace; the workspace itself keeps a
  plain mark so a stray click never leaves a room.
  """
  use Hologram.Component

  alias ReviewProjectWeb.Hologram.AccountMenu

  prop :home_link, :boolean, default: false

  @impl Component
  def template do
    ~HOLO"""
    <header class="workspace-header">
      <div class="workspace-shell flex items-center justify-between gap-4">
        {%if @home_link}
          <a id="home-link" href="/" class="brand-mark brand-mark-link" aria-label="Back to the workspace">r</a>
        {%else}
          <span class="brand-mark" aria-hidden="true">r</span>
        {/if}
        <div class="workspace-header-actions">
          <AccountMenu cid="account-menu" />
        </div>
      </div>
    </header>
    """
  end
end
