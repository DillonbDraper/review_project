defmodule ReviewProjectWeb.Hologram.CheckEmailPage do
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{AuthCard, AuthForm, UserAuth, WorkspaceLayout}

  route "/users/check-email"

  layout WorkspaceLayout,
    title: "Check your email · Review",
    skip_href: "#auth",
    skip_label: "Skip to form"

  middleware UserAuth, :mount_current_scope

  @impl Page
  def template do
    ~HOLO"""
    <AuthCard heading="Check your email" intro="Open the confirmation email and enter your password to finish signing up. Need another copy?">
      <AuthForm cid="auth-form" kind="check-email" action="/users/resend-confirmation" button="Resend confirmation" />
    </AuthCard>
    """
  end
end
