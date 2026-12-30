defmodule ReviewProject.Accounts.UserNotifierTest do
  use ExUnit.Case, async: false

  import Swoosh.TestAssertions

  alias ReviewProject.Accounts.{User, UserNotifier}

  test "all account emails use the configured sender and preserve their contents" do
    sender = {"Review Project", "noreply@whatgrabsme.org"}

    user = %User{email: "recipient@example.org"}
    url = "https://example.org/account/token"

    for {context, subject} <- [
          {"confirm", "Confirm your Review account"},
          {"reset", "Set or reset your Review password"}
        ] do
      assert {:ok, email} = UserNotifier.deliver_instructions(user, context, url)
      assert email.from == sender
      assert email.to == [{"", user.email}]
      assert email.subject == subject
      assert email.text_body =~ url
      assert_email_sent(email)
    end
  end

  test "local and test sender remains available without production configuration" do
    assert Application.fetch_env!(:review_project, :mail_sender) ==
             {"Review Project", "noreply@whatgrabsme.org"}
  end
end
