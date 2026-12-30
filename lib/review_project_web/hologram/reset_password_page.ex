defmodule ReviewProjectWeb.Hologram.ResetPasswordPage do
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{AuthCard, AuthForm, UserAuth, WorkspaceLayout}

  route "/users/reset-password/:token"
  param :token, :string
  state :valid, :boolean
  state :email, :string

  layout WorkspaceLayout,
    title: "New password · Review",
    referrer: "no-referrer",
    skip_href: "#auth",
    skip_label: "Skip to form"

  middleware UserAuth, :mount_current_scope

  @impl Page
  def init(%{token: token}, component, _server) do
    case ReviewProject.Accounts.email_token_user(token, "reset") do
      nil -> put_state(component, valid: false, email: "")
      user -> put_state(component, valid: true, email: user.email)
    end
  end

  @impl Page
  def template do
    ~HOLO"""
    {%if @valid}
      <AuthCard heading="Choose a password" intro="Saving a new password signs you out on all devices.">
        <AuthForm cid="auth-form" kind="reset-password" action="/users/save-new-password" button="Save password" token={@token} email={@email} />
      </AuthCard>
    {%else}
      <AuthCard heading="This link has expired" intro="The link is invalid, has expired or has already been used.">
        <a class="primary-button" id="request-new-link" href="/users/forgot-password">Request a new link</a>
      </AuthCard>
    {/if}
    """
  end
end
