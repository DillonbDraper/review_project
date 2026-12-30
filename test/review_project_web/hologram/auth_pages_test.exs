defmodule ReviewProjectWeb.Hologram.AuthPagesTest do
  use ReviewProjectWeb.ConnCase, async: true

  import ReviewProject.AccountsFixtures
  alias ReviewProject.Accounts

  defp document(conn), do: conn |> html_response(200) |> LazyHTML.from_document()

  defp has?(doc, selector), do: Enum.count(LazyHTML.query(doc, selector)) == 1

  test "public forms use the workspace shell, links and Phoenix form destinations", %{conn: conn} do
    for {path, action} <- [
          {"log-in", "session"},
          {"register", "registrations"},
          {"check-email", "resend-confirmation"},
          {"forgot-password", "request-password-reset"}
        ] do
      doc = document(get(conn, "/users/" <> path))
      assert has?(doc, ".review-workspace #auth .auth-card")
      assert has?(doc, ~s|#auth-form[action="/users/#{action}"][method="post"]|)
      assert has?(doc, ~s|#auth-form input[name="_csrf_token"][value]:not([value=""])|)
      assert has?(doc, "#auth-email[required]")
      assert has?(doc, "#auth-submit")

      assert has?(doc, "#google-log-in[href='/users/auth/google']") ==
               path in ["log-in", "register"]
    end

    login = document(get(conn, "/users/log-in"))
    assert has?(login, "#auth-password[autocomplete=current-password]")
    assert has?(login, "#stay-signed-in:not([checked])")
    assert has?(login, "#forgot-password[href='/users/forgot-password']")
    assert has?(login, "#create-account[href='/users/register']")

    signup = document(get(conn, "/users/register"))
    assert has?(signup, "#auth-username:not([required])")
    assert has?(signup, "#auth-password_confirmation[required]")
    assert has?(signup, "#auth-password[autocomplete=new-password]")
  end

  test "registration and confirmation preserve a room destination and require the password", %{
    conn: conn
  } do
    attrs = valid_user_attributes(username: "Host_1")
    path = "/rooms/" <> Ecto.UUID.generate()

    conn =
      conn |> init_test_session(user_return_to: path) |> post("/users/registrations", user: attrs)

    assert redirected_to(conn) == "/users/check-email"
    refute get_session(conn, :user_token)
    assert_receive {:email, email}
    [_, token] = Regex.run(~r|/users/confirm/(\S+)|, email.text_body)
    conn = get(recycle(conn), "/users/confirm/" <> token)
    assert has?(document(conn), "#auth-form[action='/users/confirm-email'] #auth-email[readonly]")
    refute Accounts.get_user_by_email(attrs.email).confirmed_at

    bad = post(recycle(conn), "/users/confirm-email", token: token, user: %{password: "bad"})
    assert redirected_to(bad) == "/users/confirm/" <> token
    refute get_session(bad, :user_token)

    confirmed =
      post(recycle(bad), "/users/confirm-email", token: token, user: %{password: attrs.password})

    assert redirected_to(confirmed) == path
    assert get_session(confirmed, :user_token)
    refute get_session(confirmed, :user_return_to)
    assert Accounts.get_user_by_email(attrs.email).username == "Host_1"
    assert has?(document(get(build_conn(), "/users/confirm/" <> token)), "#request-new-link")
  end

  @tag capture_log: true
  test "a failed initial delivery leaves a recoverable signup", %{conn: conn} do
    Swoosh.Adapters.Test.fail_next_delivery(:timeout)
    attrs = valid_user_attributes()
    conn = post(conn, "/users/registrations", user: attrs)
    assert redirected_to(conn) == "/users/check-email"
    doc = document(get(recycle(conn), "/users/check-email"))
    assert has?(doc, "#flash-error")
    assert has?(doc, "#auth-form[action='/users/resend-confirmation']")
    assert has?(doc, "#auth-email[value='#{attrs.email}']")
    refute Accounts.get_user_by_email(attrs.email).confirmed_at
  end

  test "registration errors retain only safe fields and display once", %{conn: conn} do
    user_fixture(username: "Host_1")
    attrs = valid_user_attributes(username: "host_1")
    conn = post(conn, "/users/registrations", user: attrs)
    assert redirected_to(conn) == "/users/register"
    refute inspect(get_session(conn)) =~ attrs.password
    conn = get(recycle(conn), "/users/register")
    doc = document(conn)
    assert has?(doc, "#auth-email[value='#{attrs.email}']")
    assert has?(doc, "#auth-username[value='host_1']")
    assert has?(doc, "#flash-error")
    refute has?(doc, "#auth-password[value]")
    refute has?(document(get(recycle(conn), "/users/register")), "#flash-error")
  end

  test "signed-in users reauthenticate as themselves and skip signup", %{conn: conn} do
    user = user_fixture()
    conn = log_in_user(conn, user)
    assert redirected_to(get(conn, "/users/register")) == "/watch"

    assert has?(
             document(get(conn, "/users/log-in")),
             "#auth-email[readonly][value='#{user.email}']"
           )

    incoming =
      post(conn, "/users/session",
        user: %{email: unique_user_email(), password: valid_user_password()}
      )

    assert redirected_to(incoming) == "/users/settings"
    assert {account, _} = Accounts.get_user_by_session_token(get_session(incoming, :user_token))
    assert account.id == user.id
  end

  test "resend issues a confirmation token without logging in", %{conn: conn} do
    user = unconfirmed_user_fixture()
    conn = post(conn, "/users/resend-confirmation", user: %{email: user.email})
    assert redirected_to(conn) == "/users/check-email"
    refute get_session(conn, :user_token)
    assert_receive {:email, mail}, 1000
    assert mail.text_body =~ "/users/confirm/"
  end

  test "recovery is generic and only a successful POST changes the password", %{conn: conn} do
    user = user_fixture()
    session = Accounts.generate_user_session_token(user)
    request = fn email -> post(conn, "/users/request-password-reset", user: %{email: email}) end
    unknown = request.(unique_user_email())
    known = request.(user.email)
    assert redirected_to(known) == redirected_to(unknown)
    assert known.assigns.flash == unknown.assigns.flash
    assert_receive {:email, mail}, 1000
    [_, token] = Regex.run(~r|/users/reset-password/(\S+)|, mail.text_body)
    path = "/users/reset-password/" <> token
    doc = document(get(conn, path))
    assert has?(doc, "#auth-form[action='/users/save-new-password'] input[name=token]")
    assert Accounts.get_user_by_session_token(session)

    password = "new password for testing"
    bad = post(conn, "/users/save-new-password", token: token, user: %{password: password})
    assert redirected_to(bad) == path
    assert Accounts.get_user_by_session_token(session)

    saved =
      post(conn, "/users/save-new-password",
        token: token,
        user: %{password: password, password_confirmation: password}
      )

    assert redirected_to(saved) == "/users/log-in"
    refute get_session(saved, :user_token)
    refute Accounts.get_user_by_session_token(session)
    refute Accounts.get_user_by_email_and_password(user.email, valid_user_password())
    assert Accounts.get_user_by_email_and_password(user.email, password)
    assert has?(document(get(conn, path)), "#request-new-link[href='/users/forgot-password']")
    assert_receive {:email, %{subject: "Your Review password was reset"}}, 1000
  end

  test "email credentials are excluded from endpoint logs and referrers", %{conn: conn} do
    for action <- ["confirm", "reset-password"] do
      path = "/users/#{action}/invalid"

      refute ReviewProjectWeb.Endpoint.request_log_level(%{
               path_info: ["users", action, "invalid"]
             })

      assert has?(document(get(conn, path)), "meta[name=referrer][content=no-referrer]")
    end
  end

  test "old links and token-only submissions never create a session", %{conn: conn} do
    {token, _} = generate_email_token(user_fixture(), "login")
    retired = get(conn, "/users/log-in/" <> token)
    assert redirected_to(retired) == "/users/forgot-password"
    refute get_session(retired, :user_token)
    rejected = post(conn, "/users/session", user: %{token: token})
    assert rejected.status == 400
    refute get_session(rejected, :user_token)
  end
end
