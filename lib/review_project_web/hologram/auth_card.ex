defmodule ReviewProjectWeb.Hologram.AuthCard do
  use Hologram.Component
  alias ReviewProjectWeb.Hologram.WorkspaceHeader

  prop :heading, :string
  prop :intro, :string

  @impl Component
  def template do
    ~HOLO"""
    <WorkspaceHeader wordmark={true} />
    <main id="auth" class="workspace-shell auth-shell">
      <section class="workspace-card auth-card" aria-labelledby="auth-heading">
        <h1 id="auth-heading">{@heading}</h1>
        <p class="auth-intro">{@intro}</p>
        <slot />
      </section>
      <a class="settings-back" href="/watch"><span aria-hidden="true">←</span> Back to workspace</a>
    </main>
    """
  end
end
