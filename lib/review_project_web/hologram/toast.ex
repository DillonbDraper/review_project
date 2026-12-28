defmodule ReviewProjectWeb.Hologram.Toast do
  @moduledoc "A transient notice. Give each appearance a fresh id and handle :dismiss_toast on the target."
  use Hologram.Component

  prop :id, :string
  prop :message, :string
  prop :variant, :string
  prop :target, :string
  prop :order, :integer, default: 0

  @impl Component
  def template do
    ~HOLO"""
    <div id={@id} class="workspace-toast" data-variant={@variant} data-dismiss-target={@target} style="order: {@order}">
      {%if @variant == "granted"}
        <span aria-hidden="true" class="hero-check-circle-mini"></span>
      {%else}
        <span aria-hidden="true" class="hero-minus-circle-mini"></span>
      {/if}
      <p>{@message}</p>
      <button type="button" id="{@id}-dismiss" class="toast-dismiss" aria-label="Dismiss notification" $click={:dismiss_toast, target: @target, id: @id}>
        <span aria-hidden="true" class="hero-x-mark-micro"></span>
      </button>
    </div>
    """
  end
end
