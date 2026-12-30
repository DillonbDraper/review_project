defmodule ReviewProjectWeb.UserRegistrationController do
  use ReviewProjectWeb, :controller

  require Logger
  alias ReviewProject.Accounts
  alias ReviewProject.Accounts.UserNotifier
  alias ReviewProjectWeb.{CoreComponents, Endpoint, UserAuth}

  plug :require_guest when action in [:create, :confirm]

  defp require_guest(conn, _) do
    if conn.assigns.current_scope, do: conn |> redirect(to: "/watch") |> halt(), else: conn
  end

  def create(conn, %{"user" => attrs}) when is_map(attrs) do
    case Accounts.register_user(attrs) do
      {:ok, user} ->
        conn =
          case send_instructions(user.email, "confirm") do
            :ok ->
              conn

            :error ->
              put_flash(
                conn,
                :error,
                "We couldn't send the confirmation email. Please try resending it."
              )
          end

        conn
        |> put_session(:auth_email, user.email)
        |> redirect(to: "/users/check-email")

      {:error, changeset} ->
        conn
        |> put_session(:auth_email, draft(attrs["email"], 160))
        |> put_session(:auth_username, draft(attrs["username"], 30))
        |> form_error(changeset, "/users/register")
    end
  end

  def create(conn, _), do: send_resp(conn, 400, "Invalid registration")

  def confirm(conn, %{"token" => token, "user" => %{"password" => password} = attrs}) do
    case Accounts.confirm_user(token, password) do
      {:ok, {user, expired}} ->
        UserAuth.disconnect_sessions(expired)

        conn
        |> put_flash(:info, "Email confirmed. Welcome to Review!")
        |> UserAuth.log_in_user(user, attrs)

      {:error, :invalid_password} ->
        conn
        |> put_flash(:error, "That password didn't match. Try again or reset your password.")
        |> redirect(to: "/users/confirm/" <> URI.encode_www_form(token))

      {:error, :invalid_token} ->
        invalid_link(conn, "/users/check-email")
    end
  end

  def confirm(conn, _), do: invalid_link(conn, "/users/check-email")

  def resend(conn, params), do: request_email(conn, params, "confirm", "/users/check-email")

  def request_reset(conn, params),
    do: request_email(conn, params, "reset", "/users/forgot-password")

  defp request_email(conn, params, context, path) do
    email =
      case params do
        %{"user" => %{"email" => email}} when is_binary(email) -> String.trim(email)
        _ -> ""
      end

    # Keep account lookup and mail provider latency outside the response.
    if byte_size(email) in 3..640 do
      Task.Supervisor.start_child(Accounts.MailTasks, fn -> send_instructions(email, context) end)
    end

    conn
    |> put_flash(:info, "If this address is eligible, you'll receive an email shortly.")
    |> put_session(:auth_email, draft(email, 160))
    |> redirect(to: path)
  end

  defp send_instructions(email, context) do
    path = if context == "confirm", do: "/users/confirm/", else: "/users/reset-password/"

    case Accounts.deliver_instructions(email, context, fn token ->
           Endpoint.url() <> path <> token
         end) do
      {:ok, _} ->
        :ok

      {:error, reason} when reason in [:unavailable, :rate_limited] ->
        :ok

      {:error, _} ->
        Logger.warning("Could not send Review account instructions")
        :error
    end
  end

  def reset(conn, %{"token" => token, "user" => attrs}) when is_map(attrs) do
    case Accounts.reset_user_password(token, attrs) do
      {:ok, {user, expired}} ->
        UserAuth.disconnect_sessions(expired)

        Task.Supervisor.start_child(Accounts.MailTasks, fn ->
          UserNotifier.password_changed(user)
        end)

        conn
        |> put_session(:auth_email, user.email)
        |> put_flash(:info, "Password saved. Log in with your new password.")
        |> redirect(to: "/users/log-in")

      {:error, :invalid_token} ->
        invalid_link(conn, "/users/forgot-password")

      {:error, changeset} ->
        form_error(conn, changeset, "/users/reset-password/" <> URI.encode_www_form(token))
    end
  end

  def reset(conn, _), do: invalid_link(conn, "/users/forgot-password")

  def retired_link(conn, _) do
    conn
    |> put_flash(
      :info,
      "Email login links have been retired. Set a password to log in with email."
    )
    |> redirect(to: "/users/forgot-password")
  end

  defp invalid_link(conn, path) do
    conn
    |> put_flash(:error, "This link is invalid or expired. Request a new one.")
    |> redirect(to: path)
  end

  defp form_error(conn, changeset, path) do
    [{field, error} | _] = changeset.errors
    label = Phoenix.Naming.humanize(field)

    conn
    |> put_flash(:error, "#{label} #{CoreComponents.translate_error(error)}")
    |> redirect(to: path)
  end

  defp draft(value, max) when is_binary(value) and byte_size(value) <= max * 4,
    do: String.slice(value, 0, max)

  defp draft(_, _), do: ""
end
