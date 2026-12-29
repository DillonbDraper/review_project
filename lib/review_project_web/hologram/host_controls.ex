defmodule ReviewProjectWeb.Hologram.HostControls do
  @moduledoc "Host-only controls projected from the joined room snapshot."
  use Hologram.Component
  use Hologram.JS
  alias ReviewProjectWeb.Hologram.ToggleSwitch
  js_import from: "../../../assets/js/room_browser.mjs", as: :Browser

  state :owner, :boolean
  state :open, :boolean
  state :defaults, :list
  state :guests, :list
  state :pending, :boolean
  state :error, :string
  state :kick, :map
  state :guards, :map
  state :generation, :integer

  @impl Component
  def init(_, component, _) do
    put_state(component,
      owner: false,
      open: false,
      defaults: [],
      guests: [],
      pending: false,
      error: "",
      kick: nil,
      guards: %{},
      generation: 0
    )
  end

  @impl Component
  def template do
    ~HOLO"""
    <aside class="workspace-card host-controls" id="host-controls" hidden={!@open || !@owner} aria-labelledby="host-controls-title" $key_down.escape.prevent_default="escape">
      {%if @owner}
        <header><h2 id="host-controls-title">Host Controls</h2>
          <button type="button" id="close-host-controls" aria-label="Close host controls" class="dialog-close" $click="close">×</button>
        </header>
        <p class="field-hint">Manage what guests can do in this room. Only hosts see these controls.</p>
        <p id="host-control-error" role="alert" class="field-error">{@error}</p>
        <section aria-label="Room permissions" aria-busy={if(@pending, do: "true", else: "false")}>
          <h3>Room permissions</h3>
          <p class="field-hint">Changes apply to all current and future guests. Adjust individual access below.</p>
          {%for item <- @defaults}
            <ToggleSwitch id={item.id} target="host-controls" checked={item.enabled} label={item.label} description={item.description} disabled={@pending} />
          {/for}
        </section>
        <section aria-label="Participants">
          <h3>Participants</h3>
          {%if @guests == []}<p class="field-hint">Guests will appear here when they join.</p>{/if}
          {%for guest <- @guests}
            <fieldset id="permissions-{guest.id}">
              <legend>{guest.name}{%if !guest.connected} · Reconnecting{/if}</legend>
              <div class="guest-switches">
                {%for item <- guest.items}
                  <ToggleSwitch id={item.id} target="host-controls" checked={item.enabled} label={item.label} disabled={@pending} />
                {/for}
              </div>
              <button id="kick-{guest.id}" type="button" class="primary-button kick-button" disabled={@pending} $click={:ask_kick, seat: guest.id}>Kick participant</button>
            </fieldset>
          {/for}
        </section>
        <dialog id="kick-confirmation" class="room-dialog" aria-labelledby="kick-heading" aria-describedby="kick-description">
          {%if @kick}
            <h2 id="kick-heading">Remove {@kick.name} from this room?</h2>
            <p class="room-dialog-description" id="kick-description">They will be disconnected immediately. Their invitation link will no longer work for new joins. Other participants can stay. Anyone with a new link can rejoin, including {@kick.name}.</p>
            <div class="kick-actions">
              <button id="cancel-kick" type="button" autofocus class="secondary-button" $click="cancel_kick">Cancel</button>
              <button id="confirm-kick" type="button" class="primary-button kick-button" $click="confirm_kick" disabled={@pending}>Kick participant</button>
            </div>
          {/if}
        </dialog>
      {/if}
    </aside>
    """
  end

  @impl Component
  def action(:room, params, component) do
    s = component.state
    snapshot = params.snapshot

    component =
      cond do
        params.generation < s.generation ->
          component

        not params.owner ->
          if s.open, do: JS.call(:Browser, :hostPanel, [false])

          put_state(component,
            owner: false,
            open: false,
            pending: false,
            kick: nil,
            guests: [],
            defaults: [],
            generation: params.generation
          )

        s.owner and params.generation == s.generation and
            snapshot.permission_revision < s.guards.permission_revision ->
          component

        true ->
          guests =
            for seat <- snapshot.seats, seat.role == "guest" do
              %{
                id: seat.id,
                name: seat.display_name,
                connected: seat.connected,
                generation: seat.connection_generation,
                items: items(seat.permissions, seat.id)
              }
            end

          guards = %{
            epoch: snapshot.epoch,
            connection_generation: params.connection_generation,
            permission_revision: snapshot.permission_revision
          }

          component =
            if s.kick &&
                 not Enum.any?(
                   guests,
                   &(&1.id == s.kick.id and &1.generation == s.kick.generation)
                 ), do: action(:cancel_kick, %{}, component), else: component

          put_state(component,
            owner: true,
            defaults: items(snapshot.guest_permissions, nil),
            guests: guests,
            guards: guards,
            generation: params.generation
          )
      end

    %{component | next_action: params.next_action}
  end

  def action(:toggle, _, component) do
    if component.state.owner do
      open = not component.state.open
      JS.call(:Browser, :hostPanel, [open])
      put_state(component, open: open, error: "")
    else
      component
    end
  end

  def action(:close, _, component) do
    JS.call(:Browser, :hostPanel, [false])
    put_state(component, open: false, kick: nil)
  end

  def action(:escape, _, component) do
    if component.state.kick,
      do: action(:cancel_kick, %{}, component),
      else: action(:close, %{}, component)
  end

  def action(:toggle_switch, %{key: key}, component) do
    s = component.state
    item = Enum.find(s.defaults ++ Enum.flat_map(s.guests, & &1.items), &(&1.id == key))

    if item do
      guest = Enum.find(s.guests, &(&1.id == item.seat))

      submit(component, "set_permission", guest, %{
        permission: item.name,
        enabled: not item.enabled
      })
    else
      component
    end
  end

  def action(:ask_kick, %{seat: id}, component) do
    guest = Enum.find(component.state.guests, &(&1.id == id))
    JS.call(:Browser, :dialog, ["kick-confirmation", true])
    put_state(component, kick: guest)
  end

  def action(:cancel_kick, _, component) do
    JS.call(:Browser, :dialog, ["kick-confirmation", false])
    put_state(component, kick: nil)
  end

  def action(:confirm_kick, _, component) do
    guest = component.state.kick
    component = action(:cancel_kick, %{}, component)
    if guest, do: submit(component, "kick_participant", guest, %{}), else: component
  end

  def action(:result, params, component) do
    if params.generation == component.state.generation do
      error =
        if params.status == "ok",
          do: "",
          else: "Couldn’t confirm that change. Check the current settings and try again."

      put_state(component, pending: false, error: error)
    else
      component
    end
  end

  defp submit(component, event, guest, values) do
    s = component.state

    if s.owner and s.open and not s.pending do
      payload =
        s.guards
        |> Map.merge(values)
        |> Map.merge(%{target: guest && guest.id, target_generation: guest && guest.generation})

      JS.call(:Browser, :push, [
        event,
        payload,
        "host-controls",
        "result",
        %{generation: s.generation}
      ])

      put_state(component, pending: true, error: "")
    else
      component
    end
  end

  defp items(permissions, seat) do
    for {key, label, description} <- [
          {:microphone, if(seat, do: "Mic", else: "Microphone"),
           "Allow guests to enable their microphone and speak in the room."},
          {:playback, if(seat, do: "Playback", else: "Playback Control"),
           "Allow guests to play, pause, seek, mute, unmute and adjust video volume for everyone."},
          {:drawing, "Drawing",
           "Allow guests to pause and draw together on shared files and Slippi replays."},
          {:source, if(seat, do: "Source", else: "Source Control"),
           "Allow guests to load YouTube videos, shared files and Slippi replays."}
        ] do
      name = Atom.to_string(key)

      %{
        id: "permission-" <> (seat || "room") <> "-" <> name,
        name: name,
        seat: seat,
        label: label,
        description: description,
        enabled: Map.get(permissions, key, false)
      }
    end
  end
end
