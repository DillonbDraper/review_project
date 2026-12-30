defmodule ReviewProjectWeb.Hologram.LandingFeature do
  @moduledoc "A short, illustrated benefit on the public landing page."
  use Hologram.Component

  alias ReviewProjectWeb.Hologram.Icon

  prop :title, :string
  prop :icon, :string

  @impl Component
  def template do
    ~HOLO"""
    <div class="landing-feature">
      <h3 class="flex items-center gap-3">
        <Icon name={@icon} />
        {@title}
      </h3>
      <p><slot /></p>
    </div>
    """
  end
end
