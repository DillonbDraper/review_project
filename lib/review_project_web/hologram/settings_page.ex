defmodule ReviewProjectWeb.Hologram.SettingsPage do
  @moduledoc """
  Account settings for signed-in users: username and password.

  Anyone signed in can view the page. Saving requires authentication within the
  last 20 minutes; older sessions are told up front and sent through
  `/users/reauthenticate`, which returns here after logging in.
  """
  use Hologram.Page

  alias ReviewProject.Accounts

  alias ReviewProjectWeb.Hologram.{
    PasswordSettings,
    UserAuth,
    UsernameSettings,
    WorkspaceHeader,
    WorkspaceLayout
  }

  route "/users/settings"

  layout WorkspaceLayout,
    title: "Account settings · Review",
    skip_href: "#settings",
    skip_label: "Skip to settings"

  middleware UserAuth, :require_authenticated

  state :email, :string
  state :needs_reauth, :boolean

  @doc "The page's path, for Phoenix redirects and links."
  def path, do: Hologram.Router.Helpers.page_path(__MODULE__)

  @impl Page
  def init(_params, component, server) do
    %{user: user} = get_stash(server, :current_scope)

    # Only what the template shows enters the page state, which is sent to the browser.
    put_state(component, email: user.email, needs_reauth: not Accounts.sudo_mode?(user))
  end

  @impl Page
  def template do
    ~HOLO"""
    <WorkspaceHeader home_link={true} />

    <main id="settings" class="workspace-shell settings-shell">
      <div class="settings-column">
        <div class="settings-intro">
          <a id="back-to-workspace" href="/watch" class="settings-back"><span aria-hidden="true">←</span> Back to workspace</a>
          <p class="eyebrow">YOUR ACCOUNT</p>
          <h1 class="settings-title">Account settings</h1>
          <p id="settings-email" class="settings-lede">Signed in as <strong>{@email}</strong></p>
        </div>

        {%if @needs_reauth}
          <div id="reauth-notice" class="settings-notice" role="note">
            <div>
              <p class="settings-notice-title">Confirm it’s you before saving</p>
              <p>For your security, changes need a sign-in from the last 20 minutes.</p>
            </div>
            <a id="confirm-identity" href="/users/reauthenticate" class="secondary-button">Confirm it’s you</a>
          </div>
        {/if}

        <UsernameSettings cid="username-settings" />
        <PasswordSettings cid="password-settings" />
      </div>
    </main>
    """
  end
end
