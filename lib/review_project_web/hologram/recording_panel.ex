defmodule ReviewProjectWeb.Hologram.RecordingPanel do
  @moduledoc "Host recording controls, local recovery and the shared recording indicator."
  use Hologram.Component
  alias ReviewProjectWeb.Hologram.{RecordingBrowser, RecordingPresentation, RecordingState}

  state :recorder, :map
  state :owner, :boolean
  state :busy, :boolean
  state :label, :string
  state :icon, :string
  state :recording, :boolean
  state :duration, :string
  state :notice, :string
  state :pending, :boolean
  state :recovery, :string
  state :audio_off, :boolean
  state :share_note, :string
  state :share_action, :string
  state :heading, :string
  state :description, :string
  state :buttons, :list

  @impl Component
  def init(_, component, _), do: render(component, RecordingState.new())

  @impl Component
  def template do
    ~HOLO"""
    <div id="recording-host" class="contents">
      <div id="recording-controls" hidden={!@owner}>
        {%if @owner}
          <button type="button" id="recording-toggle" class="secondary-button recording-toggle" $click="toggle" aria-haspopup="dialog" aria-controls="recording-dialog" aria-label={@label} title={@label} disabled={@busy}>
            <ReviewProjectWeb.Hologram.Icon id="recording-camera" name={@icon} />
          </button>
        {/if}
      </div>
      <div id="recording-indicator" class="recording-indicator" hidden={!@recording}>
        {%if @recording}
          {%if @owner}
            <button id="recording-finish" type="button" class="recording-badge" title="Finish recording" $click="toggle">
              <span class="recording-dot"></span>Recording <span class="recording-time">{@duration}</span>
              <span class="recording-audio-note" role="status" hidden={!@audio_off}>Tab audio off</span>
            </button>
          {%else}
            <span class="recording-badge"><span class="recording-dot"></span>Recording <span class="recording-time">{@duration}</span></span>
          {/if}
        {/if}
      </div>
      <div id="recording-notice" class="recording-notice" role="status" hidden={@notice == ""}>{@notice}</div>
      <dialog id="recording-dialog" class="room-dialog recording-dialog" aria-labelledby="recording-heading" aria-describedby="recording-description" $key_down.escape.prevent_default="cancel">
        <span class="eyebrow">{%if @recording}● RECORDING{%else}SESSION RECORDING{/if}</span>
        <h2 id="recording-heading">{@heading}</h2>
        <p id="recording-description" class="room-dialog-description">{@description}</p>
        <div class="recording-actions">
          {%for button <- @buttons}
            <button type="button" id="recording-{button.id}" class={button.class} $click={:control, operation: button.action}>{button.label}</button>
          {/for}
        </div>
      </dialog>
      <button type="button" id="recording-pending" class="recording-pending" hidden={!@pending} $click="recover">{@recovery}</button>
      <aside id="recording-share" class="recording-share" hidden={@share_note == ""}>
        <p role="status">{@share_note}</p>
        <div class="recording-actions">
          <button type="button" id="recording-resume" class="primary-button" hidden={@share_action == ""} $click="resume">{@share_action}</button>
          <button type="button" id="recording-share-finish" class="secondary-button" $click="toggle">Finish Recording</button>
        </div>
      </aside>
    </div>
    """
  end

  @impl Component
  def action(:mounted, %{mode: mode}, component) do
    render(component, %{RecordingState.new() | mode: mode})
  end

  def action(:room, params, component) do
    updated = transition(component, :room, params)
    %{updated | next_action: params.next_action}
  end

  def action(:control, %{operation: operation}, component),
    do: transition(component, operation, %{})

  def action(name, params, component), do: transition(component, name, params)

  defp transition(component, event, params) do
    previous = component.state.recorder
    {state, effects} = RecordingState.event(previous, event, params)
    RecordingBrowser.sync(previous, state)

    Enum.reduce(effects, render(component, state), fn
      :leave, c ->
        put_action(c,
          name: :recording_leave,
          target: "room-controls",
          params: %{generation: state.generation}
        )

      effect, c ->
        RecordingBrowser.perform(effect)
        c
    end)
  end

  defp render(component, state) do
    put_state(component, Map.put(RecordingPresentation.view(state), :recorder, state))
  end
end
