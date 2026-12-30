defmodule ReviewProject.Accounts.UserNotifier do
  import Swoosh.Email

  alias ReviewProject.Mailer

  # Delivers the email using the application mailer.
  defp deliver(recipient, subject, body) do
    email =
      new()
      |> to(recipient)
      |> from(Application.fetch_env!(:review_project, :mail_sender))
      |> subject(subject)
      |> text_body(body)

    with {:ok, _metadata} <- Mailer.deliver(email) do
      {:ok, email}
    end
  end

  def deliver_instructions(user, "confirm", url) do
    deliver(user.email, "Confirm your Review account", """
    Hi #{user.email},

    Enter your password at the link below to confirm your email and log in to Review.
    This link expires in 24 hours.

    #{url}

    If you didn't create this account, ignore this email.
    """)
  end

  def deliver_instructions(user, "reset", url) do
    deliver(user.email, "Set or reset your Review password", """
    Hi #{user.email},

    Choose a password for your Review account using this link within 30 minutes.

    #{url}

    If you didn't request this change, ignore this email. Your account hasn't changed.
    """)
  end

  def password_changed(user) do
    deliver(user.email, "Your Review password was reset", """
    Your password for #{user.email} was reset and your sessions were signed out.
    If this wasn't you, reset your password immediately from the Review login page.
    """)
  end
end
