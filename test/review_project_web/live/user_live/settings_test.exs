defmodule ReviewProjectWeb.UserLive.SettingsTest do
  use ReviewProjectWeb.ConnCase, async: true

  alias ReviewProject.Accounts
  import Phoenix.LiveViewTest
  import ReviewProject.AccountsFixtures

  describe "Settings page" do
    test "renders settings page", %{conn: conn} do
      {:ok, _lv, html} =
        conn
        |> log_in_user(user_fixture())
        |> live(~p"/users/settings")

      assert html =~ "Save Username"
      assert html =~ "Save Password"
    end

    test "redirects if user is not logged in", %{conn: conn} do
      assert {:error, redirect} = live(conn, ~p"/users/settings")

      assert {:redirect, %{to: path, flash: flash}} = redirect
      assert path == ~p"/users/log-in"
      assert %{"error" => "You must log in to access this page."} = flash
    end

    test "older sessions can view settings", %{conn: conn} do
      {:ok, view, _html} =
        conn
        |> log_in_user(user_fixture(),
          token_authenticated_at: DateTime.add(DateTime.utc_now(:second), -21, :minute)
        )
        |> live(~p"/users/settings")

      assert has_element?(view, "#username_form")
      assert has_element?(view, "#password_form")
      assert has_element?(view, "details[data-profile-menu] #account-settings")
    end

    test "older sessions must reauthenticate before either sensitive save", %{conn: conn} do
      user = user_fixture()

      conn =
        log_in_user(conn, user,
          token_authenticated_at: DateTime.add(DateTime.utc_now(:second), -21, :minute)
        )

      for {id, attrs} <- [
            {"username_form", %{username: "Player_1"}},
            {"password_form",
             %{password: valid_user_password(), password_confirmation: valid_user_password()}}
          ] do
        {:ok, view, _} = live(conn, ~p"/users/settings")
        view |> form("##{id}", user: attrs) |> render_submit()
        assert_redirect(view, ~p"/users/reauthenticate")
        refute Accounts.get_user!(user.id).username
        refute Accounts.get_user!(user.id).hashed_password
      end
    end

    test "a nineteen-minute-old authentication can still save", %{conn: conn} do
      conn =
        log_in_user(conn, user_fixture(),
          token_authenticated_at: DateTime.add(DateTime.utc_now(:second), -19, :minute)
        )

      {:ok, view, _} = live(conn, ~p"/users/settings")
      view |> form("#username_form", user: %{username: "Player_1"}) |> render_submit()
      assert has_element?(view, "#username_form")
      refute_redirected(view)
    end
  end

  test "sets and renames a username without changing email", %{conn: conn} do
    user = user_fixture()
    {:ok, view, _} = live(log_in_user(conn, user), ~p"/users/settings")
    refute has_element?(view, "#email_form")

    for name <- ["First_1", "Second_2"] do
      view
      |> element("#username_form")
      |> render_submit(user: %{username: name, email: unique_user_email()})

      saved = Accounts.get_user!(user.id)
      assert saved.username == name
      assert saved.email == user.email
    end
  end

  test "rejects invalid and taken usernames", %{conn: conn} do
    user = user_fixture()
    {:ok, _} = Accounts.update_username(user_fixture(), %{username: "Taken"})
    {:ok, view, _} = live(log_in_user(conn, user), ~p"/users/settings")
    view |> form("#username_form", user: %{username: "two words"}) |> render_change()
    assert has_element?(view, "#username_form", "use only letters")
    view |> form("#username_form", user: %{username: "taken"}) |> render_submit()
    assert has_element?(view, "#username_form", "has already been taken")
    refute Accounts.get_user!(user.id).username
  end

  describe "update password form" do
    setup %{conn: conn} do
      user = user_fixture()
      %{conn: log_in_user(conn, user), user: user}
    end

    test "updates the user password", %{conn: conn, user: user} do
      new_password = valid_user_password()

      {:ok, lv, _html} = live(conn, ~p"/users/settings")

      form =
        form(lv, "#password_form", %{
          "user" => %{
            "email" => user.email,
            "password" => new_password,
            "password_confirmation" => new_password
          }
        })

      render_submit(form)

      new_password_conn = follow_trigger_action(form, conn)

      assert redirected_to(new_password_conn) == ~p"/users/settings"

      assert get_session(new_password_conn, :user_token) != get_session(conn, :user_token)

      assert Phoenix.Flash.get(new_password_conn.assigns.flash, :info) =~
               "Password updated successfully"

      assert Accounts.get_user_by_email_and_password(user.email, new_password)
    end

    test "renders errors with invalid data (phx-change)", %{conn: conn} do
      {:ok, lv, _html} = live(conn, ~p"/users/settings")

      result =
        lv
        |> element("#password_form")
        |> render_change(%{
          "user" => %{
            "password" => "too short",
            "password_confirmation" => "does not match"
          }
        })

      assert result =~ "Save Password"
      assert result =~ "should be at least 12 character(s)"
      assert result =~ "does not match password"
    end

    test "renders errors with invalid data (phx-submit)", %{conn: conn} do
      {:ok, lv, _html} = live(conn, ~p"/users/settings")

      result =
        lv
        |> form("#password_form", %{
          "user" => %{
            "password" => "too short",
            "password_confirmation" => "does not match"
          }
        })
        |> render_submit()

      assert result =~ "Save Password"
      assert result =~ "should be at least 12 character(s)"
      assert result =~ "does not match password"
    end
  end
end
