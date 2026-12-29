defmodule ReviewProjectWeb.Hologram.MicrophoneControl do
  @moduledoc "Source bar control for the current participant's conference microphone."
  use Hologram.Component

  state :visible, :boolean
  state :generation, :integer
  state :allowed, :boolean
  state :on, :boolean
  state :pending, :boolean
  state :label, :string

  @impl Component
  def init(_, component, _), do: put_state(component, visible: false)

  @impl Component
  def template do
    ~HOLO"""
    <div id="microphone-control" hidden={!@visible}>
      {%if @visible}
        <div class="microphone-button" tabindex={if(!@allowed, do: "0")} aria-describedby={if(!@allowed, do: "microphone-restriction")}>
          <button id="conference-microphone" class="secondary-button" type="button" $click="toggle" disabled={!@allowed} aria-label={@label} title={if(@allowed, do: @label)} aria-pressed={if(@on, do: "true", else: "false")} aria-busy={if(@pending, do: "true", else: "false")}>
            <ReviewProjectWeb.Hologram.Icon id="microphone-icon" name={if(@on, do: "microphone", else: "microphone-slash")} />
          </button>
          {%if !@allowed}
            <span role="tooltip" id="microphone-restriction">The host has disabled your microphone.</span>
          {/if}
        </div>
      {/if}
    </div>
    """
  end

  @impl Component
  def action(:sync, %{control: control, next_action: next_action}, component) do
    label =
      cond do
        not control.microphone_allowed -> "Microphone disabled by host"
        control.microphone == "starting" -> "Cancel microphone request"
        control.microphone == "on" -> "Mute microphone"
        true -> "Turn on microphone"
      end

    component =
      put_state(component,
        visible: control.connected and control.supported,
        generation: control.generation,
        allowed: control.microphone_allowed,
        on: control.microphone == "on",
        pending: control.microphone == "starting",
        label: label
      )

    %{component | next_action: next_action}
  end

  def action(:toggle, _, component) do
    if component.state.visible and component.state.allowed do
      put_action(component,
        name: :toggle_microphone,
        target: "conference-panel",
        params: %{generation: component.state.generation}
      )
    else
      component
    end
  end
end
