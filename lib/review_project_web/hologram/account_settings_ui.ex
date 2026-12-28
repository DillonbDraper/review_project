defmodule ReviewProjectWeb.Hologram.AccountSettingsUI do
  @moduledoc """
  Instant feedback for the account settings forms.

  These functions run in the browser, so they use charlists and `Enum` rather
  than `Regex`. They mirror `ReviewProject.Accounts.User`'s changesets, which
  remain authoritative when the change is saved.
  """

  @username_max 30
  @password_min 12
  @password_max 72

  def username_max, do: @username_max
  def password_min, do: @password_min
  def password_max, do: @password_max

  @doc "Returns the error messages for a proposed username, in display order."
  def username_errors(username) when is_binary(username) do
    chars = String.to_charlist(username)

    if username == "" do
      ["can't be blank"]
    else
      []
      |> add_if(length(chars) > @username_max, "should be at most #{@username_max} character(s)")
      |> add_if(
        not Enum.all?(chars, &username_char?/1),
        "use only letters, numbers and underscores"
      )
      |> Enum.reverse()
    end
  end

  def username_errors(_), do: ["can't be blank"]

  @doc """
  Returns the errors for the new password and its confirmation, by field.

  While editing, an empty confirmation is not yet a mismatch. Pass `final: true`
  when submitting, where it is.
  """
  def password_errors(password, confirmation, final \\ false)

  def password_errors(password, confirmation, final)
      when is_binary(password) and is_binary(confirmation) do
    count = length(String.to_charlist(password))

    password_error =
      cond do
        password == "" -> "can't be blank"
        count < @password_min -> "should be at least #{@password_min} character(s)"
        count > @password_max -> "should be at most #{@password_max} character(s)"
        true -> nil
      end

    confirmation_error =
      if (final or confirmation != "") and confirmation != password,
        do: "does not match password"

    %{password: password_error, password_confirmation: confirmation_error}
  end

  def password_errors(_password, _confirmation, _final),
    do: %{password: "can't be blank", password_confirmation: nil}

  @doc "Whether a set of password errors has none."
  def no_password_errors?(%{password: nil, password_confirmation: nil}), do: true
  def no_password_errors?(_errors), do: false

  defp username_char?(c),
    do: (c >= ?a and c <= ?z) or (c >= ?A and c <= ?Z) or (c >= ?0 and c <= ?9) or c == ?_

  defp add_if(errors, true, message), do: [message | errors]
  defp add_if(errors, false, _message), do: errors
end
