defmodule ReviewProjectWeb.UserSessionController do
  use ReviewProjectWeb, :controller

  alias ReviewProject.Accounts
  alias ReviewProjectWeb.UserAuth

  def create(conn, %{"_action" => "confirmed"} = params) do
    create(conn, params, "User confirmed successfully.")
  end

  def create(conn, params) do
    create(conn, params, "Welcome back!")
  end

  # magic link login
  defp create(conn, %{"user" => %{"token" => token} = user_params}, info) do
    case Accounts.login_user_by_magic_link(token) do
      {:ok, {user, tokens_to_disconnect}} ->
        UserAuth.disconnect_sessions(tokens_to_disconnect)

        conn
        |> put_flash(:info, info)
        |> UserAuth.log_in_user(user, user_params)

      _ ->
        conn
        |> put_flash(:error, "The link is invalid or it has expired.")
        |> redirect(to: ~p"/users/log-in")
    end
  end

  # email + password login
  defp create(conn, %{"user" => user_params}, info) do
    %{"email" => email, "password" => password} = user_params

    if user = Accounts.get_user_by_email_and_password(email, password) do
      conn
      |> put_flash(:info, info)
      |> UserAuth.log_in_user(user, user_params)
    else
      # In order to prevent user enumeration attacks, don't disclose whether the email is registered.
      conn
      |> put_flash(:error, "Invalid email or password")
      |> put_flash(:email, String.slice(email, 0, 160))
      |> redirect(to: ~p"/users/log-in")
    end
  end

  def update_password(conn, %{"user" => user_params} = params) do
    user = conn.assigns.current_scope.user

    if Accounts.sudo_mode?(user) do
      save_password(conn, user, user_params, params)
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
      |> redirect(to: ~p"/users/log-in")
    end
  end

  defp save_password(conn, user, user_params, params) do
    settings = ReviewProjectWeb.Hologram.SettingsPage.path()

    case Accounts.update_user_password(user, user_params) do
      {:ok, {_user, expired_tokens}} ->
        # disconnect all existing LiveViews with old sessions
        UserAuth.disconnect_sessions(expired_tokens)

        # Log in again as the account that was changed, never as a submitted email.
        params = put_in(params, ["user", "email"], user.email)

        conn
        |> put_session(:user_return_to, settings)
        |> create(params, "Password updated successfully!")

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
