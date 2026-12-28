defmodule ReviewProjectWeb.Hologram.AccountSettingsUITest do
  use ExUnit.Case, async: true

  alias ReviewProject.Accounts
  alias ReviewProject.Accounts.User
  alias ReviewProjectWeb.CoreComponents
  alias ReviewProjectWeb.Hologram.AccountSettingsUI

  test "username rules agree with the changeset" do
    for name <- [
          "",
          "Player_1",
          "two words",
          "émile",
          String.duplicate("a", 30),
          String.duplicate("a", 31)
        ] do
      changeset = Accounts.change_username(%User{}, %{username: name})
      expected = CoreComponents.translate_errors(changeset.errors, :username)

      assert Enum.sort(AccountSettingsUI.username_errors(name)) == Enum.sort(expected),
             "for #{inspect(name)}"
    end
  end

  test "password rules agree with the changeset" do
    for {password, confirmation} <- [
          {"", ""},
          {"too short", "too short"},
          {"hello world!", "hello world!"},
          {"hello world!", "hello world?"},
          {String.duplicate("a", 72), String.duplicate("a", 72)},
          {String.duplicate("a", 73), String.duplicate("a", 73)}
        ] do
      changeset =
        Accounts.change_user_password(
          %User{},
          %{password: password, password_confirmation: confirmation},
          hash_password: false
        )

      errors = AccountSettingsUI.password_errors(password, confirmation, true)

      assert errors.password ==
               List.first(CoreComponents.translate_errors(changeset.errors, :password))

      assert errors.password_confirmation ==
               List.first(
                 CoreComponents.translate_errors(changeset.errors, :password_confirmation)
               )
    end
  end

  test "an empty confirmation is only a mismatch on submit" do
    refute AccountSettingsUI.password_errors("hello world!", "").password_confirmation

    assert AccountSettingsUI.password_errors("hello world!", "", true).password_confirmation ==
             "does not match password"
  end
end
