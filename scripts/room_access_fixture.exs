# Run only with MIX_ENV=dev. Creates an isolated account without sending email.
if Mix.env() != :dev, do: raise("Ownership browser fixtures require MIX_ENV=dev")

alias ReviewProject.{Accounts, Repo}
directory = Path.expand(".spike-access")
File.mkdir_p!(directory)
File.chmod!(directory, 0o700)
path = Path.join(directory, "fixture.json")

if "--cleanup" in System.argv() do
  existing = path |> File.read!() |> Jason.decode!()
  user = Accounts.get_users!(existing["user_id"])

  true =
    user.email == existing["email"] and String.starts_with?(user.email, "room-spike-") and
      String.ends_with?(user.email, "@example.test")

  Repo.delete!(user)
  File.rm!(path)
  IO.puts("Removed only the dedicated spike-5 fixture account.")
  System.halt(0)
end

user =
  if File.exists?(path) do
    existing = path |> File.read!() |> Jason.decode!()
    user = Accounts.get_users!(existing["user_id"])

    true =
      user.email == existing["email"] and String.starts_with?(user.email, "room-spike-") and
        String.ends_with?(user.email, "@example.test")

    user
  else
    {:ok, user} =
      Accounts.register_users(%{email: "room-spike-#{Ecto.UUID.generate()}@example.test"})

    user
  end

{encoded, token} = Accounts.UsersToken.build_email_token(user, "login")
Repo.insert!(token)
File.write!(path, Jason.encode!(%{user_id: user.id, email: user.email, login_token: encoded}))
File.chmod!(path, 0o600)

IO.puts(
  "Created isolated spike-5 account; login fixture is in ignored .spike-access/fixture.json"
)
