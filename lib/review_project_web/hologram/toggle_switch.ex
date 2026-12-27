defmodule ReviewProjectWeb.Hologram.ToggleSwitch do
  @moduledoc "A controlled switch. The parent supplies the value and handles changes."
  use Hologram.Component

  prop :id, :string
  prop :label, :string
  prop :checked, :boolean
  prop :disabled, :boolean, default: false
  prop :target, :string
  prop :description, :string, default: ""

  @impl Component
  def template do
    ~HOLO"""
    <button type="button" id={@id} role="switch" class="permission-switch" aria-checked={if(@checked, do: "true", else: "false")} disabled={@disabled} $click={:toggle_switch, target: @target, key: @id}>
      <span>{@label}</span><span class="switch-track" aria-hidden="true"></span>
      {%if @description != ""}<small>{@description}</small>{/if}
    </button>
    """
  end
end
