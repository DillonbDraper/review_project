defmodule ReviewProjectWeb.Hologram.GoogleLogin do
  use Hologram.Component

  state :enabled, :boolean
  state :logo, :string

  @impl Component
  def init(_props, component, _server) do
    put_state(component,
      enabled: ReviewProjectWeb.UserAuth.oauth_provider_enabled?("google"),
      logo: ReviewProjectWeb.Endpoint.static_path("/images/google.svg")
    )
  end

  @impl Component
  def template do
    ~HOLO"""
    {%if @enabled}
      <a id="google-log-in" class="auth-google" href="/users/auth/google">
        <img src={@logo} alt="" width="20" height="20" /> Continue with Google
      </a>
      <div class="auth-divider">or</div>
    {/if}
    """
  end
end
