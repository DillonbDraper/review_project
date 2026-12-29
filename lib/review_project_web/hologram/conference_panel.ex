defmodule ReviewProjectWeb.Hologram.ConferencePanel do
  @moduledoc "Conference controls and client-side Elixir orchestration."
  use Hologram.Component
  use Hologram.JS
  alias ReviewProjectWeb.Hologram.{ConferenceBrowser, ConferenceState}
  js_import from: "../../../assets/js/room_browser.mjs", as: :RoomBrowser

  state :conference, :map
  state :last_control, :map
  state :connected, :boolean
  state :supported, :boolean
  state :microphone_allowed, :boolean
  state :microphone, :string
  state :microphone_error, :string
  state :error, :string
  state :ice_error, :string
  state :retry_available, :boolean
  state :peer_count, :integer
  state :connected_peers, :integer
  state :audio_blocked, :boolean
  state :tiles, :list

  @impl Component
  def init(_props, component, _server) do
    state = ConferenceState.new()
    put_state(component, Map.put(ConferenceState.view(state), :conference, state))
  end

  @impl Component
  def template do
    ~HOLO"""
    <section id="conference-panel" hidden={!@connected} aria-label="Room participants" class="workspace-card conference-panel">
      <div id="conference-tiles" class="conference-tiles">
        <span id="conference-capacity" class="room-capacity" role="status">{length(@tiles)}/5 seats</span>
        {%for tile <- @tiles}
          <article id="conference-tile-{tile.id}" class="conference-tile" data-seat-id={tile.id} data-connected={if(tile.connected, do: "true", else: "false")} data-local={if(tile.local?, do: "true", else: "false")} data-slot={tile.slot} data-speaking={if(tile.speaking?, do: "true", else: "false")} aria-labelledby="conference-name-{tile.id}">
            <ReviewProjectWeb.Hologram.Icon id="conference-avatar-{tile.id}" name="user-circle" />
            <div class="conference-caption">
              <span id="conference-name-{tile.id}" class="conference-name" title={tile.name}>{tile.name}</span>
              {%if tile.slot == 0}<span class="conference-host">Host</span>{/if}
              {%if tile.local?}<span class="conference-you">You</span>{/if}
              {%if !tile.connected}
                <span class="conference-away">{if(tile.slot == 0, do: "Away", else: "Reconnecting")}</span>
              {/if}
              {%if tile.connected && !tile.microphone?}
                <span class="conference-mic-status" role="img" aria-label="Microphone off" title="Microphone off">
                  <ReviewProjectWeb.Hologram.Icon id="conference-muted-{tile.id}" name="microphone-slash" />
                </span>
              {/if}
              {%if tile.speaking?}<span class="sr-only">Speaking</span>{/if}
            </div>
          </article>
        {/for}
      </div>
      <div class="conference-controls">
      {%if @supported}
        <div class="conference-buttons">
          {%if @audio_blocked}
            <button id="conference-enable-audio" type="button" class="primary-button" $click="enable_audio">Enable room audio</button>
          {/if}
          {%if @retry_available}
            <button id="conference-retry" type="button" class="secondary-button" $click="retry_call">Retry call connection</button>
          {/if}
        </div>
      {%else}
        <p id="conference-unsupported" role="status" class="field-hint">Calling is unavailable in this browser. You can still use the room and chat.</p>
      {/if}
      <p id="conference-microphone-error" role="status" class="field-error">{@microphone_error}</p>
      <p id="conference-error" role="status" class="field-error">{@error}</p>
      <p id="conference-network-error" role="status" class="field-error">{@ice_error}</p>
      </div>
      <div id="conference-audio" hidden></div>
    </section>
    """
  end

  @impl Component
  def action(:toggle_microphone, params, component) do
    if component.state.microphone_allowed and
         component.state.conference.generation == params.generation,
       do: transition(activity(component), :toggle, params),
       else: component
  end

  def action(event, params, component) when event in [:enable_audio, :retry_call],
    do: transition(activity(component), event, params)

  def action(:activity_result, _params, component), do: component

  def action(:sync_audio, params, component) do
    state = component.state
    ConferenceBrowser.sync_audio(state.conference)
    control = Map.take(state, [:connected, :supported, :microphone, :microphone_allowed])
    control = Map.put(control, :generation, state.conference.generation)

    if control == Map.get(state, :last_control) do
      %{component | next_action: params.next_action}
    else
      component
      |> put_state(:last_control, control)
      |> put_action(
        name: :sync,
        target: "microphone-control",
        params: %{control: control, next_action: params.next_action}
      )
    end
  end

  def action(:ice_result, params, component) do
    state = component.state.conference

    if state.connected and state.generation == params.generation and
         state.ice_request == params.request do
      {event, data} = ConferenceBrowser.retain_ice(state, params)
      transition(component, event, data)
    else
      component
    end
  end

  def action(event, params, component), do: transition(component, event, params)

  # Only explicit control actions call this. Media/signaling/recovery callbacks
  # must never extend staged-media idle retention.
  defp activity(component) do
    if component.state.conference.connected do
      JS.call(:RoomBrowser, :push, ["activity", %{}, "conference-panel", "activity_result", %{}])
    end

    component
  end

  defp transition(component, event, params) do
    {state, effects} = ConferenceState.event(component.state.conference, event, params)
    component = put_state(component, Map.put(ConferenceState.view(state), :conference, state))

    Enum.reduce(effects, component, fn effect, component ->
      Enum.reduce(
        ConferenceBrowser.perform(component.state.conference, effect),
        component,
        fn {event, params}, component -> transition(component, event, params) end
      )
    end)
    |> put_action(name: :sync_audio, params: %{next_action: Map.get(params, :next_action)})
  end
end
