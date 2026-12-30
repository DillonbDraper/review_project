defmodule ReviewProjectWeb.Hologram.RegistrationPage do
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{AuthCard, AuthForm, UserAuth, WorkspaceLayout}

  route "/users/register"

  layout WorkspaceLayout,
    title: "Sign up · Review",
    skip_href: "#auth",
    skip_label: "Skip to form"

  middleware UserAuth, :require_guest

  @impl Page
  def template do
    ~HOLO"""
    <AuthCard heading="Create your account" intro="Host sessions and review together.">
      <AuthForm cid="auth-form" kind="register" action="/users/registrations" button="Create account" />
    </AuthCard>
    """
  end
end
