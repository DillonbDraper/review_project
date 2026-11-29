defmodule ReviewProjectWeb.Hologram.Icon do
  @moduledoc "Hologram icon component for locally bundled Phosphor SVG masks."
  use Hologram.Component

  prop :name, :string

  @impl Component
  def template do
    ~HOLO"""
    <span class="phosphor-icon phosphor-{@name}" data-icon={@name} aria-hidden="true"></span>
    """
  end
end
