defmodule ReviewProjectWeb.Hologram.AuthForm do
  @moduledoc "Shared native Phoenix form. Passwords stay in the inputs, never in page state."
  use Hologram.Component
  use Hologram.JS

  alias ReviewProjectWeb.Hologram.{AccountSettingsUI, AuthPassword, GoogleLogin, UserAuth}
  js_import from: "../../../assets/js/ui_dom.mjs", as: :DOM

  prop :kind, :string
  prop :action, :string
  prop :button, :string
  prop :token, :string, default: ""
  prop :email, :string, default: ""

  state :address, :string
  state :username, :string
  state :locked, :boolean
  state :csrf, :string
  state :busy, :boolean, default: false
  state :errors, :map, default: %{password: "", confirmation: ""}
  state :new_password, :boolean

  @impl Component
  def init(props, component, server) do
    {csrf, server} = UserAuth.csrf_token(server)
    scope = get_stash(server, :current_scope)
    reauth = props.kind == "log-in" and not is_nil(scope)

    address =
      cond do
        props.email != "" -> props.email
        reauth -> scope.user.email
        true -> get_session(server, "auth_email", "")
      end

    component =
      put_state(component,
        address: address,
        locked: reauth or props.email != "",
        username: get_session(server, "auth_username", ""),
        csrf: csrf,
        new_password: props.kind in ["register", "reset-password"]
      )

    {component, server |> delete_session("auth_email") |> delete_session("auth_username")}
  end

  @impl Component
  def template do
    ~HOLO"""
    {%if @kind == "log-in" || @kind == "register"}
      <GoogleLogin cid="google-login" />
    {/if}
    <form id="auth-form" action={@action} method="post" $submit="submit" $change="validate">
      <input type="hidden" name="_csrf_token" value={@csrf} />
      {%if @token != ""}
        <input type="hidden" name="token" value={@token} />
      {/if}
      <div class="auth-field">
        <label for="auth-email" class="field-label">Email</label>
        <input id="auth-email" type="email" name="user[email]" class="workspace-input" value={@address} $input="address" autocomplete="username" maxlength="160" required readonly={@locked} spellcheck="false" autocapitalize="none" />
      </div>
      {%if @kind == "register"}
        <div class="auth-field">
          <label for="auth-username" class="field-label">Username <span>(optional)</span></label>
          <input id="auth-username" type="text" name="user[username]" class="workspace-input" value={@username} $input="username" autocomplete="nickname" maxlength="30" pattern="[a-zA-Z0-9_]+" aria-describedby="auth-username-hint" spellcheck="false" />
          <p id="auth-username-hint" class="field-hint">Letters, numbers and underscores only.</p>
        </div>
      {/if}
      {%if @new_password}
        <AuthPassword cid="secret" label={if(@kind == "register", do: "Password", else: "New password")} autocomplete="new-password" error={@errors.password} />
        <AuthPassword cid="repeat" label="Confirm password" field="password_confirmation" autocomplete="new-password" error={@errors.confirmation} />
      {/if}
      {%if @kind == "log-in" || @kind == "confirm"}
        <AuthPassword cid="secret" />
        <div class="auth-options">
          <label><input id="stay-signed-in" type="checkbox" name="user[remember_me]" value="true" /> Stay signed in</label>
          <a id="forgot-password" href="/users/forgot-password">Forgot password?</a>
        </div>
      {/if}
      <button class="primary-button" type="submit" id="auth-submit" disabled={@busy}>
        {%if @busy}Please wait…{%else}{@button}{/if}
      </button>
    </form>
    {%if @kind == "log-in"}
      {%if !@locked}
        <p class="auth-footer">New to Review? <a id="create-account" href="/users/register">Sign up</a></p>
        <a class="auth-resend" href="/users/check-email">Resend confirmation email</a>
      {/if}
    {%else}
      <p class="auth-footer"><a href="/users/log-in">Back to login</a></p>
    {/if}
    """
  end

  @impl Component
  def action(:address, %{event: %{value: email}}, component),
    do: put_state(component, :address, email)

  def action(:username, %{event: %{value: name}}, component),
    do: put_state(component, :username, name)

  def action(:validate, %{event: event}, component) do
    if Map.get(event, "user[password]", "") == "",
      do: component,
      else: validate(component, event, false)
  end

  def action(:submit, %{event: event}, component) do
    component = validate(component, event, true)

    if component.state.busy || component.state.errors != %{password: "", confirmation: ""} do
      component
    else
      JS.call(:DOM, :submit, ["auth-form"])
      put_state(component, :busy, true)
    end
  end

  defp validate(component, event, final) do
    if component.state.new_password do
      errors =
        AccountSettingsUI.password_errors(
          Map.get(event, "user[password]", ""),
          Map.get(event, "user[password_confirmation]", ""),
          final
        )

      put_state(component, :errors, %{
        password: errors.password || "",
        confirmation: errors.password_confirmation || ""
      })
    else
      component
    end
  end
end
