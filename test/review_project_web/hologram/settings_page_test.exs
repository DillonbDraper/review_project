defmodule ReviewProjectWeb.Hologram.SettingsPageTest do
  use ReviewProjectWeb.ConnCase, async: true

  import ReviewProject.AccountsFixtures

  alias Hologram.{Component, Server}
  alias ReviewProject.Accounts

  alias ReviewProjectWeb.Hologram.{
    AccountMenu,
    PasswordSettings,
    SettingsPage,
    UserAuth,
    UsernameSettings
  }

  @settings "/users/settings"

  describe "page" do
    test "is served by Hologram at the settings path" do
      assert SettingsPage.path() == @settings
    end

    test "sends logged out visitors to log in and returns afterwards", %{conn: conn} do
      conn = get(conn, @settings)

      assert redirected_to(conn) == "/users/log-in"
      assert get_session(conn, :user_return_to) == @settings

      assert get_session(conn, "phoenix_flash") == %{
               "error" => "You must log in to access this page."
             }
    end

    test "renders both forms in the workspace shell", %{conn: conn} do
      user = user_fixture()
      document = conn |> log_in_user(user) |> get(@settings) |> document()

      assert document |> LazyHTML.query("title") |> LazyHTML.text() == "Account settings · Review"
      assert count(document, ~s|.skip-link[href="#settings"]|) == 1
      assert count(document, ~s|#home-link[href="/watch"]|) == 1
      assert count(document, ~s|#back-to-workspace[href="/watch"]|) == 1
      assert count(document, "#account-menu #profile-menu-trigger") == 1
      assert count(document, "#username-form #username-input") == 1

      assert count(
               document,
               ~s|#password-form[action="/users/update-password"][method="post"]|
             ) == 1

      assert attribute(document, ~s|#password-form input[name="_csrf_token"]|, "value") != ""
      assert attribute(document, "#password-email", "value") == user.email
      assert count(document, "#reauth-notice") == 0
    end

    test "older sessions can view settings and are asked to confirm first", %{conn: conn} do
      document =
        conn
        |> log_in_user(user_fixture(), token_authenticated_at: minutes_ago(21))
        |> get(@settings)
        |> document()

      assert count(document, "#username-form") == 1
      assert count(document, "#password-form") == 1

      assert count(document, ~s|#reauth-notice #confirm-identity[href="/users/reauthenticate"]|) ==
               1
    end

    test "a password change returns here with its flash", %{conn: conn} do
      user = user_fixture()
      password = valid_user_password()

      conn =
        conn
        |> log_in_user(user)
        |> post(~p"/users/update-password",
          user: %{email: user.email, password: password, password_confirmation: password}
        )

      assert redirected_to(conn) == @settings
      document = conn |> recycle() |> get(@settings) |> document()

      assert document |> LazyHTML.query("#flash-info") |> LazyHTML.text() =~
               "Password updated successfully"
    end

    test "client state holds only the fields the page shows" do
      user = user_fixture()
      server = authenticated(user)

      page = SettingsPage.init(%{}, %Component{}, server)
      assert page.state == %{email: user.email, needs_reauth: false}

      username = UsernameSettings.init(%{}, %Component{}, server)
      refute Enum.any?(Map.values(username.state), &is_struct/1)

      {password, _server} = PasswordSettings.init(%{}, %Component{}, server)
      assert Map.keys(password.state) |> Enum.sort() == [:busy, :csrf_token, :email, :errors]
    end
  end

  describe "username" do
    test "renames twice without changing the email" do
      user = user_fixture()

      for name <- ["First_1", "Second_2"] do
        action = save_username(authenticated(user), name)

        assert action.name == :saved
        assert action.params.username == name

        saved = Accounts.get_user!(user.id)
        assert saved.username == name
        assert saved.email == user.email
      end
    end

    test "rejects invalid and taken names without saving" do
      user = user_fixture()
      {:ok, _} = Accounts.update_username(user_fixture(), %{username: "Taken"})

      for {name, message} <- [
            {"two words", "use only letters, numbers and underscores"},
            {"taken", "has already been taken"}
          ] do
        action = save_username(authenticated(user), name)

        assert action.name == :failed
        assert message in action.params.errors
      end

      refute Accounts.get_user!(user.id).username
    end

    test "older sessions must reauthenticate before saving" do
      user = user_fixture()
      action = save_username(authenticated(user, minutes_ago(21)), "Player_1")

      assert action.name == :reauthenticate
      refute Accounts.get_user!(user.id).username
    end

    test "a nineteen-minute-old authentication can still save" do
      user = user_fixture()
      assert save_username(authenticated(user, minutes_ago(19)), "Player_1").name == :saved
    end

    test "commands without a session are refused" do
      server = %Server{method: :post, path: "/hologram/command"}
      server = Hologram.Server.Middleware.run(server, UsernameSettings.__middleware__())

      assert server.status == 403
    end

    test "typing shows rule errors and saving sends only valid names" do
      component = %Component{
        state: %{saved: "", draft: "", errors: [], status: "", busy: false, request: 0}
      }

      typed = UsernameSettings.action(:edit, %{event: %{value: "two words"}}, component)
      assert typed.state.errors == ["use only letters, numbers and underscores"]

      refused = UsernameSettings.action(:save, %{event: %{"username" => "two words"}}, component)
      refute refused.next_command

      sent = UsernameSettings.action(:save, %{event: %{"username" => "Player_1"}}, component)
      assert sent.state.busy
      assert sent.next_command.name == :update_username
      assert sent.next_command.params == %{username: "Player_1", request: 1}
    end

    test "a save updates the account menu, and stale replies are ignored" do
      component = %Component{
        state: %{saved: "", draft: "New_1", errors: [], status: "", busy: true, request: 2}
      }

      stale = UsernameSettings.action(:saved, %{username: "Old_1", request: 1}, component)
      assert stale == component

      saved = UsernameSettings.action(:saved, %{username: "New_1", request: 2}, component)
      refute saved.state.busy
      assert saved.state.saved == "New_1"
      assert saved.state.status == "Username saved."
      assert saved.next_action.target == "account-menu"
      assert saved.next_action.name == :rename

      menu = %Component{state: %{label: "host@example.test", menu_open: false}}
      assert AccountMenu.action(:rename, %{label: "New_1"}, menu).state.label == "New_1"

      guest = %Component{state: %{label: nil, menu_open: false}}
      refute AccountMenu.action(:rename, %{label: "New_1"}, guest).state.label
    end
  end

  describe "password" do
    setup do
      %{
        component: %Component{
          state: %{
            email: "host@example.test",
            csrf_token: "token",
            errors: %{password: nil, password_confirmation: nil},
            busy: false
          }
        }
      }
    end

    test "changes show rule errors without keeping the password", %{component: component} do
      event = %{"user[password]" => "too short", "user[password_confirmation]" => "different"}
      validated = PasswordSettings.action(:validate, %{event: event}, component)

      assert validated.state.errors == %{
               password: "should be at least 12 character(s)",
               password_confirmation: "does not match password"
             }

      refute validated.state |> Map.values() |> Enum.member?("too short")
    end

    test "submitting checks the confirmation before posting", %{component: component} do
      password = valid_user_password()

      missing = %{"user[password]" => password, "user[password_confirmation]" => ""}
      refused = PasswordSettings.action(:save, %{event: missing}, component)
      refute refused.state.busy
      assert refused.state.errors.password_confirmation == "does not match password"

      valid = %{"user[password]" => password, "user[password_confirmation]" => password}
      assert PasswordSettings.action(:save, %{event: valid}, component).state.busy
    end
  end

  defp authenticated(user, authenticated_at \\ nil) do
    token = Accounts.generate_user_session_token(user)
    if authenticated_at, do: override_token_authenticated_at(token, authenticated_at)
    UserAuth.call(%Server{session: %{"user_token" => token}}, :mount_current_scope)
  end

  defp save_username(server, name),
    do:
      UsernameSettings.command(:update_username, %{username: name, request: 1}, server).next_action

  defp minutes_ago(minutes), do: DateTime.add(DateTime.utc_now(:second), -minutes, :minute)

  defp document(conn), do: conn |> html_response(200) |> LazyHTML.from_document()

  defp count(document, selector), do: document |> LazyHTML.query(selector) |> Enum.count()

  defp attribute(document, selector, name) do
    [value] = document |> LazyHTML.query(selector) |> LazyHTML.attribute(name)
    value
  end
end
