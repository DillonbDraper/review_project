defmodule ReviewProjectWeb.Hologram.UsernameSettings do
  @moduledoc """
  Changes the signed-in user's username.

  Rules are checked in the browser as the user types; the save command checks
  recent authentication and saves through `ReviewProject.Accounts`, whose
  changeset is authoritative, such as for names already taken.
  """
  use Hologram.Component
  use Hologram.JS

  alias ReviewProject.Accounts
  alias ReviewProjectWeb.CoreComponents
  alias ReviewProjectWeb.Hologram.{AccountSettingsUI, UserAuth}

  middleware UserAuth, :require_authenticated

  js_import from: "../../../assets/js/ui_dom.mjs", as: :DOM

  @save_timeout 15_000

  state :saved, :string
  state :draft, :string
  state :errors, :list
  state :status, :string
  state :busy, :boolean
  state :request, :integer

  @impl Component
  def init(_props, component, server) do
    username =
      case get_stash(server, :current_scope) do
        %{user: %{username: username}} when is_binary(username) -> username
        _ -> ""
      end

    # Only what the template shows enters the component state, which is sent to the browser.
    put_state(component,
      saved: username,
      draft: username,
      errors: [],
      status: "",
      busy: false,
      request: 0
    )
  end

  @impl Component
  def template do
    ~HOLO"""
    <section id="username-settings" class="workspace-card settings-card" aria-labelledby="username-heading">
      <div class="settings-card-heading">
        <h2 id="username-heading">Username</h2>
        <p>Rooms you host or join show you by this name.</p>
      </div>
      <form id="username-form" class="settings-form" $submit="save">
        <label for="username-input" class="field-label">Username</label>
        <input id="username-input" name="username" type="text" class="workspace-input" value={@draft} $input="edit" maxlength="30" autocomplete="nickname" spellcheck="false" required aria-invalid={if(@errors == [], do: "false", else: "true")} aria-describedby="username-hint username-error" />
        <p id="username-hint" class="field-hint">Up to 30 letters, numbers and underscores.</p>
        <div id="username-error" class="settings-errors" role="alert">
          {%for error <- @errors}
            <p class="field-error">{error}</p>
          {/for}
        </div>
        <div class="settings-actions">
          <p id="username-status" class="settings-status" role="status">
            {%if @status != ""}
              <span class="hero-check-circle-mini" aria-hidden="true"></span>{@status}
            {/if}
          </p>
          <button id="save-username" type="submit" class="primary-button" disabled={@busy || @draft == @saved}>
            {%if @busy}Saving…{%else}Save username{/if}
          </button>
        </div>
      </form>
    </section>
    """
  end

  @impl Component
  def action(:edit, %{event: %{value: value}}, component) do
    errors =
      if value == component.state.saved, do: [], else: AccountSettingsUI.username_errors(value)

    put_state(component, draft: value, errors: errors, status: "")
  end

  def action(:save, %{event: event}, component) do
    username = Map.get(event, "username", component.state.draft)

    if component.state.busy or username == component.state.saved do
      component
    else
      case AccountSettingsUI.username_errors(username) do
        [] ->
          request = component.state.request + 1

          component
          |> put_state(draft: username, errors: [], status: "", busy: true, request: request)
          |> put_command(:update_username, %{username: username, request: request})
          |> put_action(name: :timeout, params: %{request: request}, delay: @save_timeout)

        errors ->
          put_state(component, draft: username, errors: errors, status: "")
      end
    end
  end

  def action(:saved, %{username: username, request: request}, component) do
    if request == component.state.request do
      component
      |> put_state(
        saved: username,
        draft: username,
        errors: [],
        status: "Username saved.",
        busy: false
      )
      |> put_action(target: "account-menu", name: :rename, params: %{label: username})
    else
      component
    end
  end

  def action(:failed, %{errors: errors, request: request}, component) do
    if request == component.state.request,
      do: put_state(component, errors: errors, status: "", busy: false),
      else: component
  end

  def action(:timeout, %{request: request}, component) do
    if component.state.busy and request == component.state.request,
      do: put_state(component, busy: false, errors: ["Saving took too long. Try again."]),
      else: component
  end

  # Recent authentication lapsed while the page was open. Phoenix serves the log in flow.
  def action(:reauthenticate, _params, component) do
    JS.call(:DOM, :navigate, ["/users/reauthenticate"])
    put_state(component, status: "")
  end

  @impl Component
  def command(:update_username, %{username: username, request: request}, server)
      when is_binary(username) do
    %{user: user} = get_stash(server, :current_scope)

    if Accounts.sudo_mode?(user) do
      case Accounts.update_username(user, %{username: username}) do
        {:ok, updated} ->
          put_action(server, :saved, %{username: updated.username, request: request})

        {:error, changeset} ->
          errors = CoreComponents.translate_errors(changeset.errors, :username)
          put_action(server, :failed, %{errors: errors, request: request})
      end
    else
      put_action(server, :reauthenticate, %{})
    end
  end

  def command(:update_username, %{request: request}, server),
    do: put_action(server, :failed, %{errors: ["can't be blank"], request: request})
end
