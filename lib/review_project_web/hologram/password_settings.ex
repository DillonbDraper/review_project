defmodule ReviewProjectWeb.Hologram.PasswordSettings do
  @moduledoc """
  Changes the signed-in user's password.

  The form posts natively to `/users/update-password`, because saving renews
  the session: the controller checks recent authentication, signs out other
  sessions, logs this browser in again and returns to settings with a flash.
  Hologram only checks the rules first, and never keeps the password in its
  state.
  """
  use Hologram.Component
  use Hologram.JS

  alias ReviewProjectWeb.Hologram.{AccountSettingsUI, UserAuth}

  js_import from: "../../../assets/js/ui_dom.mjs", as: :DOM

  @no_errors %{password: nil, password_confirmation: nil}

  state :email, :string
  state :csrf_token, :string
  state :errors, :map
  state :busy, :boolean

  @impl Component
  def init(_props, component, server) do
    email =
      case get_stash(server, :current_scope) do
        %{user: %{email: email}} -> email
        _ -> ""
      end

    {csrf_token, server} = UserAuth.csrf_token(server)

    # The email lets password managers file the new password under this account.
    {put_state(component, email: email, csrf_token: csrf_token, errors: @no_errors, busy: false),
     server}
  end

  @impl Component
  def template do
    ~HOLO"""
    <section id="password-settings" class="workspace-card settings-card" aria-labelledby="password-heading">
      <div class="settings-card-heading">
        <h2 id="password-heading">Password</h2>
        <p>Saving signs out your other sessions. You stay signed in here.</p>
      </div>
      <form id="password-form" class="settings-form" action="/users/update-password" method="post" $change="validate" $submit="save">
        <input type="hidden" name="_csrf_token" value={@csrf_token} />
        <input id="password-email" type="hidden" name="user[email]" value={@email} autocomplete="username" />
        <label for="new-password" class="field-label">New password</label>
        <input id="new-password" name="user[password]" type="password" class="workspace-input" autocomplete="new-password" spellcheck="false" required aria-invalid={if(@errors.password, do: "true", else: "false")} aria-describedby="new-password-hint new-password-error" />
        <p id="new-password-hint" class="field-hint">At least 12 characters.</p>
        <p id="new-password-error" class="field-error" role="alert">{@errors.password}</p>
        <label for="password-confirmation" class="field-label">Confirm new password</label>
        <input id="password-confirmation" name="user[password_confirmation]" type="password" class="workspace-input" autocomplete="new-password" spellcheck="false" aria-invalid={if(@errors.password_confirmation, do: "true", else: "false")} aria-describedby="password-confirmation-error" />
        <p id="password-confirmation-error" class="field-error" role="alert">{@errors.password_confirmation}</p>
        <div class="settings-actions">
          <button id="save-password" type="submit" class="primary-button" disabled={@busy}>
            {%if @busy}Saving…{%else}Save password{/if}
          </button>
        </div>
      </form>
    </section>
    """
  end

  @impl Component
  def action(:validate, %{event: event}, component) do
    put_state(component, :errors, errors(event, false))
  end

  def action(:save, %{event: event}, component) do
    errors = errors(event, true)

    cond do
      component.state.busy ->
        component

      AccountSettingsUI.no_password_errors?(errors) ->
        JS.call(:DOM, :submit, ["password-form"])
        put_state(component, errors: errors, busy: true)

      true ->
        put_state(component, :errors, errors)
    end
  end

  defp errors(event, final) do
    AccountSettingsUI.password_errors(
      Map.get(event, "user[password]", ""),
      Map.get(event, "user[password_confirmation]", ""),
      final
    )
  end
end
