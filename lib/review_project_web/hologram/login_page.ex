defmodule ReviewProjectWeb.Hologram.LoginPage do
  use Hologram.Page

  alias ReviewProjectWeb.Hologram.{AuthCard, AuthForm, UserAuth, WorkspaceLayout}

  route "/users/log-in"
  state :reauth, :boolean
  layout WorkspaceLayout, title: "Log in · Review", skip_href: "#auth", skip_label: "Skip to form"
  middleware UserAuth, :mount_current_scope

  @impl Page
  def init(_params, component, server) do
    put_state(component, :reauth, get_stash(server, :current_scope) != nil)
  end

  @impl Page
  def template do
    ~HOLO"""
    <AuthCard heading={if(@reauth, do: "Confirm it’s you", else: "Welcome back")} intro={if(@reauth, do: "Log in again to make changes to your account.", else: "Log in to your Review account.")}>
      <AuthForm cid="auth-form" kind="log-in" action="/users/session" button="Log in" />
    </AuthCard>
    """
  end
end
