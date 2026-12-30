defmodule ReviewProjectWeb.Hologram.LandingSection do
  @moduledoc "Pairs a group of product screenshots with its feature descriptions."
  use Hologram.Component

  prop :id, :string
  prop :title, :string
  prop :images, :list

  @impl Component
  def template do
    ~HOLO"""
    <section id={@id} class="landing-section" aria-labelledby="{@id}-title">
      <h2 id="{@id}-title">{@title}</h2>
      <div class="landing-columns">
        <div class="landing-images">
          {%for image <- @images}
            <img src={image.src} alt={image.alt} width={image.width} height={image.height} loading="lazy" decoding="async" />
          {/for}
        </div>
        <div class="grid gap-4"><slot /></div>
      </div>
    </section>
    """
  end
end
