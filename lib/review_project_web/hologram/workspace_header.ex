defmodule ReviewProjectWeb.Hologram.WorkspaceHeader do
  @moduledoc """
  The workspace header: brand mark and account menu.

  The account menu reads the `:current_scope` stash, so the page rendering this
  header must declare `ReviewProjectWeb.Hologram.UserAuth` middleware. Set
  `home_link` on settings to return to the workspace and `wordmark` on the
  landing page. The workspace keeps a plain mark to avoid accidental exits.
  """
  use Hologram.Component

  alias ReviewProjectWeb.Hologram.AccountMenu

  prop :wordmark, :boolean, default: false
  prop :home_link, :boolean, default: false

  @impl Component
  def template do
    ~HOLO"""
    <header class="workspace-header">
      <div class="workspace-shell flex items-center justify-between gap-4">
        {%if @home_link}
          <a id="home-link" href="/watch" class="brand-mark brand-mark-link" aria-label="Back to the workspace">r</a>
        {%else}
          <span class="wordmark">
            <span class="brand-mark" aria-hidden="true">r</span>
            {%if @wordmark}Review{/if}
          </span>
        {/if}
        <div class="workspace-header-actions">
          <AccountMenu cid="account-menu" />
        </div>
      </div>
    </header>
    """
  end
end
