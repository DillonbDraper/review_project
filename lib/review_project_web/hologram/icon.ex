defmodule ReviewProjectWeb.Hologram.Icon do
  @moduledoc "Hologram icon component for locally bundled Phosphor and Heroicons SVG masks."
  use Hologram.Component

  prop :name, :string

  @impl Component
  def template do
    ~HOLO"""
    <span class={icon_class(@name)} data-icon={@name} aria-hidden="true"></span>
    """
  end

  defp icon_class("hero-" <> _ = name), do: name
  defp icon_class(name), do: "phosphor-icon phosphor-" <> name
end
