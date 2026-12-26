defmodule ReviewProjectWeb.UserLive.Settings do
  use ReviewProjectWeb, :live_view

  alias ReviewProject.Accounts

  @impl true
  def render(assigns) do
    ~H"""
    <Layouts.app flash={@flash} current_scope={@current_scope}>
      <div class="text-center">
        <.header>
          Account Settings
          <:subtitle>Manage your account username and password settings</:subtitle>
        </.header>
      </div>

      <.form
        for={@username_form}
        id="username_form"
        phx-submit="update_username"
        phx-change="validate_username"
      >
        <.input
          field={@username_form[:username]}
          type="text"
          label="Username"
          autocomplete="nickname"
          maxlength="30"
          spellcheck="false"
          required
        />
        <.button variant="primary" phx-disable-with="Changing...">Save Username</.button>
      </.form>

      <div class="divider" />

      <.form
        for={@password_form}
        id="password_form"
        action={~p"/users/update-password"}
        method="post"
        phx-change="validate_password"
        phx-submit="update_password"
        phx-trigger-action={@trigger_submit}
      >
        <input
          name={@password_form[:email].name}
          type="hidden"
          id="hidden_user_email"
          spellcheck="false"
          value={@current_email}
        />
        <.input
          field={@password_form[:password]}
          type="password"
          label="New password"
          autocomplete="new-password"
          spellcheck="false"
          required
        />
        <.input
          field={@password_form[:password_confirmation]}
          type="password"
          label="Confirm new password"
          autocomplete="new-password"
          spellcheck="false"
        />
        <.button variant="primary" phx-disable-with="Saving...">
          Save Password
        </.button>
      </.form>
    </Layouts.app>
    """
  end

  @impl true
  def mount(_params, _session, socket) do
    user = socket.assigns.current_scope.user
    username_changeset = Accounts.change_username(user, %{})
    password_changeset = Accounts.change_user_password(user, %{}, hash_password: false)

    socket =
      socket
      |> assign(:current_email, user.email)
      |> assign(:username_form, to_form(username_changeset))
      |> assign(:password_form, to_form(password_changeset))
      |> assign(:trigger_submit, false)

    {:ok, socket}
  end

  @impl true
  def handle_event("validate_username", %{"user" => params}, socket) do
    changeset = Accounts.change_username(socket.assigns.current_scope.user, params)
    {:noreply, assign(socket, username_form: to_form(changeset, action: :validate))}
  end

  def handle_event("update_username", %{"user" => params}, socket) do
    user = socket.assigns.current_scope.user

    if Accounts.sudo_mode?(user) do
      case Accounts.update_username(user, params) do
        {:ok, updated} ->
          socket =
            socket
            |> assign(:current_scope, %{socket.assigns.current_scope | user: updated})
            |> assign(:username_form, to_form(Accounts.change_username(updated, %{})))
            |> put_flash(:info, "Username saved.")

          {:noreply, socket}

        {:error, changeset} ->
          {:noreply, assign(socket, username_form: to_form(changeset))}
      end
    else
      {:noreply, redirect(socket, to: ~p"/users/reauthenticate")}
    end
  end

  def handle_event("validate_password", params, socket) do
    %{"user" => user_params} = params

    password_form =
      socket.assigns.current_scope.user
      |> Accounts.change_user_password(user_params, hash_password: false)
      |> Map.put(:action, :validate)
      |> to_form()

    {:noreply, assign(socket, password_form: password_form)}
  end

  def handle_event("update_password", params, socket) do
    %{"user" => user_params} = params
    user = socket.assigns.current_scope.user

    case Accounts.change_user_password(user, user_params) do
      %{valid?: true} = changeset ->
        if Accounts.sudo_mode?(user) do
          {:noreply, assign(socket, trigger_submit: true, password_form: to_form(changeset))}
        else
          {:noreply, redirect(socket, to: ~p"/users/reauthenticate")}
        end

      changeset ->
        {:noreply, assign(socket, password_form: to_form(changeset, action: :insert))}
    end
  end
end
