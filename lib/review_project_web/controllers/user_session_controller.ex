defmodule ReviewProjectWeb.UserSessionController do
  use ReviewProjectWeb, :controller

  alias ReviewProject.Accounts
  alias ReviewProjectWeb.UserAuth

  def create(conn, %{"user" => %{"email" => email, "password" => password} = attrs})
      when is_binary(email) and is_binary(password) do
    # The signed-in account is authoritative during reauthentication.
    email = if scope = conn.assigns.current_scope, do: scope.user.email, else: email

    if user = Accounts.get_user_by_email_and_password(email, password) do
      conn
      |> put_flash(:info, "Welcome back!")
      |> UserAuth.log_in_user(user, attrs)
    else
      conn
      |> put_flash(:error, "Invalid email or password")
      |> put_session(:auth_email, String.slice(email, 0, 160))
      |> redirect(to: "/users/log-in")
    end
  end

  def create(conn, _params), do: send_resp(conn, 400, "Email and password required")

  def update_password(conn, %{"user" => user_params}) do
    user = conn.assigns.current_scope.user

    if Accounts.sudo_mode?(user) do
      save_password(conn, user, user_params)
    else
      redirect(conn, to: ~p"/users/reauthenticate")
    end
  end

  def reauthenticate(conn, _params) do
    destination = ReviewProjectWeb.Hologram.SettingsPage.path()

    if Accounts.sudo_mode?(conn.assigns.current_scope.user) do
      redirect(conn, to: destination)
    else
      conn
      |> put_session(:user_return_to, destination)
      |> put_flash(
        :info,
        "Confirm your identity to change account details. Unsaved edits must be entered again after logging in."
      )
      |> redirect(to: "/users/log-in")
    end
  end

  defp save_password(conn, user, user_params) do
    settings = ReviewProjectWeb.Hologram.SettingsPage.path()

    case Accounts.update_user_password(user, user_params) do
      {:ok, {updated_user, expired_tokens}} ->
        UserAuth.disconnect_sessions(expired_tokens)

        conn
        |> put_session(:user_return_to, settings)
        |> put_flash(:info, "Password updated successfully!")
        |> UserAuth.log_in_user(%{updated_user | authenticated_at: nil})

      # The settings page checks the same rules before posting, so this is a fallback.
      {:error, changeset} ->
        [{field, error} | _] = changeset.errors

        conn
        |> put_flash(:error, password_error(field, error))
        |> redirect(to: settings)
    end
  end

  defp password_error(:password_confirmation, error),
    do:
      "Password not updated: confirmation " <>
        ReviewProjectWeb.CoreComponents.translate_error(error) <> "."

  defp password_error(_field, error),
    do:
      "Password not updated: password " <>
        ReviewProjectWeb.CoreComponents.translate_error(error) <> "."

  def delete(conn, _params) do
    conn
    |> put_flash(:info, "Logged out successfully.")
    |> UserAuth.log_out_user()
  end
end
