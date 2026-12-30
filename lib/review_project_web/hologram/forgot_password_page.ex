defmodule ReviewProjectWeb.Hologram.ForgotPasswordPage do
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{AuthCard, AuthForm, UserAuth, WorkspaceLayout}

  route "/users/forgot-password"

  layout WorkspaceLayout,
    title: "Password help · Review",
    skip_href: "#auth",
    skip_label: "Skip to form"

  middleware UserAuth, :mount_current_scope

  @impl Page
  def template do
    ~HOLO"""
    <AuthCard heading="Set or reset a password" intro="Enter your email to choose a new password, even if you previously used email links.">
      <AuthForm cid="auth-form" kind="forgot-password" action="/users/request-password-reset" button="Send reset link" />
    </AuthCard>
    """
  end
end
