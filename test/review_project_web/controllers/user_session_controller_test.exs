defmodule ReviewProjectWeb.UserSessionControllerTest do
  use ReviewProjectWeb.ConnCase, async: true

  import ReviewProject.AccountsFixtures
  alias ReviewProject.Accounts

  setup do
    %{unconfirmed_user: unconfirmed_user_fixture(), user: user_fixture()}
  end

  describe "settings reauthentication" do
    test "stores only a local return destination and consumes it after login", %{
      conn: conn,
      user: user
    } do
      user = set_password(user)

      conn =
        conn
        |> log_in_user(user,
          token_authenticated_at: DateTime.add(DateTime.utc_now(:second), -21, :minute)
        )
        |> get(
          ~p"/users/reauthenticate?#{[email_token: "confirmation-token", return_to: "https://example.com"]}"
        )

      assert redirected_to(conn) == ~p"/users/log-in"

      assert get_session(conn, :user_return_to) ==
               "/users/settings"

      failed =
        post(recycle(conn), ~p"/users/log-in", user: %{email: user.email, password: "wrong"})

      assert get_session(failed, :user_return_to) ==
               "/users/settings"

      logged_in =
        post(recycle(failed), ~p"/users/log-in",
          user: %{email: user.email, password: valid_user_password()}
        )

      assert redirected_to(logged_in) == "/users/settings"
      refute get_session(logged_in, :user_return_to)
    end

    test "recent authentication returns directly to settings", %{conn: conn, user: user} do
      conn = conn |> log_in_user(user) |> get(~p"/users/reauthenticate")
      assert redirected_to(conn) == "/users/settings"
      refute get_session(conn, :user_return_to)
    end

    test "a direct password POST cannot bypass recent authentication", %{conn: conn, user: user} do
      conn =
        conn
        |> log_in_user(user,
          token_authenticated_at: DateTime.add(DateTime.utc_now(:second), -21, :minute)
        )
        |> post(~p"/users/update-password",
          user: %{
            email: user.email,
            password: valid_user_password(),
            password_confirmation: valid_user_password()
          }
        )

      assert redirected_to(conn) == ~p"/users/reauthenticate"
      refute Accounts.get_user!(user.id).hashed_password
    end
  end

  describe "POST /users/update-password" do
    test "renews the session as the signed-in account, whatever email is posted", %{
      conn: conn,
      user: user
    } do
      password = valid_user_password()
      conn = log_in_user(conn, user)

      updated =
        post(conn, ~p"/users/update-password",
          user: %{email: "other@example.com", password: password, password_confirmation: password}
        )

      assert redirected_to(updated) == "/users/settings"
      assert get_session(updated, :user_token) != get_session(conn, :user_token)
      assert Phoenix.Flash.get(updated.assigns.flash, :info) =~ "Password updated successfully"
      assert Accounts.get_user_by_email_and_password(user.email, password)
    end

    test "invalid params return to settings without changing the password", %{
      conn: conn,
      user: user
    } do
      conn =
        conn
        |> log_in_user(user)
        |> post(~p"/users/update-password",
          user: %{email: user.email, password: "too short", password_confirmation: "too short"}
        )

      assert redirected_to(conn) == "/users/settings"

      assert Phoenix.Flash.get(conn.assigns.flash, :error) ==
               "Password not updated: password should be at least 12 character(s)."

      refute Accounts.get_user!(user.id).hashed_password
    end
  end

  describe "POST /users/log-in - email and password" do
    test "logs the user in", %{conn: conn, user: user} do
      user = set_password(user)

      conn =
        post(conn, ~p"/users/log-in", %{
          "user" => %{"email" => user.email, "password" => valid_user_password()}
        })

      assert get_session(conn, :user_token)
      assert redirected_to(conn) == "/"

      # Now do a logged in request and assert on the menu
      document = conn |> get("/") |> html_response(200) |> LazyHTML.from_document()
      assert document |> LazyHTML.query("#account-email") |> LazyHTML.text() == user.email
      assert document |> LazyHTML.query("#log-out-form") |> Enum.count() == 1
    end

    test "logs the user in with remember me", %{conn: conn, user: user} do
      user = set_password(user)

      conn =
        post(conn, ~p"/users/log-in", %{
          "user" => %{
            "email" => user.email,
            "password" => valid_user_password(),
            "remember_me" => "true"
          }
        })

      assert conn.resp_cookies["_review_project_web_user_remember_me"]
      assert redirected_to(conn) == "/"
    end

    test "logs the user in with return to", %{conn: conn, user: user} do
      user = set_password(user)

      conn =
        conn
        |> init_test_session(user_return_to: "/foo/bar")
        |> post(~p"/users/log-in", %{
          "user" => %{
            "email" => user.email,
            "password" => valid_user_password()
          }
        })

      assert redirected_to(conn) == "/foo/bar"
      assert Phoenix.Flash.get(conn.assigns.flash, :info) =~ "Welcome back!"
    end

    test "redirects to login page with invalid credentials", %{conn: conn, user: user} do
      conn =
        post(conn, ~p"/users/log-in?mode=password", %{
          "user" => %{"email" => user.email, "password" => "invalid_password"}
        })

      assert Phoenix.Flash.get(conn.assigns.flash, :error) == "Invalid email or password"
      assert redirected_to(conn) == ~p"/users/log-in"
    end
  end

  describe "POST /users/log-in - magic link" do
    test "logs the user in", %{conn: conn, user: user} do
      {token, _hashed_token} = generate_user_magic_link_token(user)

      conn =
        post(conn, ~p"/users/log-in", %{
          "user" => %{"token" => token}
        })

      assert get_session(conn, :user_token)
      assert redirected_to(conn) == "/"

      # Now do a logged in request and assert on the menu
      document = conn |> get("/") |> html_response(200) |> LazyHTML.from_document()
      assert document |> LazyHTML.query("#account-email") |> LazyHTML.text() == user.email
      assert document |> LazyHTML.query("#log-out-form") |> Enum.count() == 1
    end

    test "confirms unconfirmed user", %{conn: conn, unconfirmed_user: user} do
      {token, _hashed_token} = generate_user_magic_link_token(user)
      refute user.confirmed_at

      conn =
        post(conn, ~p"/users/log-in", %{
          "user" => %{"token" => token},
          "_action" => "confirmed"
        })

      assert get_session(conn, :user_token)
      assert redirected_to(conn) == "/"
      assert Phoenix.Flash.get(conn.assigns.flash, :info) =~ "User confirmed successfully."

      assert Accounts.get_user!(user.id).confirmed_at

      # Now do a logged in request and assert on the menu
      document = conn |> get("/") |> html_response(200) |> LazyHTML.from_document()
      assert document |> LazyHTML.query("#account-email") |> LazyHTML.text() == user.email
      assert document |> LazyHTML.query("#log-out-form") |> Enum.count() == 1
    end

    test "redirects to login page when magic link is invalid", %{conn: conn} do
      conn =
        post(conn, ~p"/users/log-in", %{
          "user" => %{"token" => "invalid"}
        })

      assert Phoenix.Flash.get(conn.assigns.flash, :error) ==
               "The link is invalid or it has expired."

      assert redirected_to(conn) == ~p"/users/log-in"
    end
  end

  describe "DELETE /users/log-out" do
    test "logs the user out", %{conn: conn, user: user} do
      conn = conn |> log_in_user(user) |> delete(~p"/users/log-out")
      assert redirected_to(conn) == "/"
      refute get_session(conn, :user_token)
      assert Phoenix.Flash.get(conn.assigns.flash, :info) =~ "Logged out successfully"
    end

    test "succeeds even if the user is not logged in", %{conn: conn} do
      conn = delete(conn, ~p"/users/log-out")
      assert redirected_to(conn) == "/"
      refute get_session(conn, :user_token)
      assert Phoenix.Flash.get(conn.assigns.flash, :info) =~ "Logged out successfully"
    end
  end
end
