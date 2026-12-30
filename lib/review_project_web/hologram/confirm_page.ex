defmodule ReviewProjectWeb.Hologram.ConfirmPage do
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{AuthCard, AuthForm, UserAuth, WorkspaceLayout}

  route "/users/confirm/:token"
  param :token, :string
  state :valid, :boolean
  state :email, :string

  layout WorkspaceLayout,
    title: "Confirm email · Review",
    referrer: "no-referrer",
    skip_href: "#auth",
    skip_label: "Skip to form"

  middleware UserAuth, :require_guest

  @impl Page
  def init(%{token: token}, component, _server) do
    case ReviewProject.Accounts.email_token_user(token, "confirm") do
      nil -> put_state(component, valid: false, email: "")
      user -> put_state(component, valid: true, email: user.email)
    end
  end

  @impl Page
  def template do
    ~HOLO"""
    {%if @valid}
      <AuthCard heading="Confirm your email" intro="Enter the password you chose when you signed up.">
        <AuthForm cid="auth-form" kind="confirm" action="/users/confirm-email" button="Confirm and log in" token={@token} email={@email} />
      </AuthCard>
    {%else}
      <AuthCard heading="This link has expired" intro="The link is invalid, has expired or has already been used.">
        <a class="primary-button" id="request-new-link" href="/users/check-email">Request a new link</a>
      </AuthCard>
    {/if}
    """
  end
end
