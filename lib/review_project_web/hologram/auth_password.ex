defmodule ReviewProjectWeb.Hologram.AuthPassword do
  use Hologram.Component
  alias ReviewProjectWeb.Hologram.Icon

  prop :field, :string, default: "password"
  prop :label, :string, default: "Password"
  prop :autocomplete, :string, default: "current-password"
  prop :error, :string, default: ""
  state :visible, :boolean, default: false

  @impl Component
  def template do
    ~HOLO"""
    <div class="auth-field">
      <label class="field-label" for="auth-{@field}">{@label}</label>
      <div class="auth-secret">
        <input id="auth-{@field}" class="workspace-input" name="user[{@field}]" type={if(@visible, do: "text", else: "password")} required autocomplete={@autocomplete} spellcheck="false" autocapitalize="none" aria-invalid={if(@error == "", do: "false", else: "true")} aria-describedby="{@field}-feedback" />
        <button id="toggle-{@field}" type="button" class="auth-toggle" aria-label={if(@visible, do: "Hide password", else: "Show password")} aria-controls="auth-{@field}" $click="toggle">
          <Icon name={if(@visible, do: "hero-eye-slash", else: "hero-eye")} />
        </button>
      </div>
      <div id="{@field}-feedback" aria-live="polite">
        {%if @error != ""}
          <p class="field-error">{@error}</p>
        {%else}
          {%if @field == "password" && @autocomplete == "new-password"}
            <p class="field-hint">Use 12 to 72 characters.</p>
          {/if}
        {/if}
      </div>
    </div>
    """
  end

  @impl Component
  def action(:toggle, _, component),
    do: put_state(component, :visible, not component.state.visible)
end
