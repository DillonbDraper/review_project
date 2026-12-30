# Local-only login fixture; no email is sent. Use with the isolated dev database.
if Mix.env() != :dev, do: raise("Playback fixtures require MIX_ENV=dev")
Logger.configure(level: :warning)
Application.ensure_all_started(:ecto_sql)
Application.ensure_all_started(:postgrex)
if Process.whereis(ReviewProject.Repo) == nil, do: ReviewProject.Repo.start_link()

alias ReviewProject.{Accounts, Repo}
path = System.get_env("PLAYBACK_FIXTURE", "/tmp/review-playback-prod-fixture.json")
existing = if File.exists?(path), do: path |> File.read!() |> Jason.decode!(), else: %{}
user = existing["user_id"] && Repo.get(Accounts.User, existing["user_id"])

password = Base.url_encode64(:crypto.strong_rand_bytes(24), padding: false)
attrs = %{password: password, password_confirmation: password}

user =
  if user do
    unless String.starts_with?(user.email, "playback-") and
             String.ends_with?(user.email, "@example.test"),
           do: raise("Refusing to reuse an unrelated account")

    {:ok, {updated, _}} = Accounts.update_user_password(user, attrs)
    updated
  else
    {:ok, user} =
      Accounts.register_user(Map.put(attrs, :email, "playback-#{Ecto.UUID.generate()}@example.test"))

    user
  end

user = if user.confirmed_at, do: user, else: Repo.update!(Accounts.User.confirm_changeset(user))
File.touch!(path)
File.chmod!(path, 0o600)
File.write!(path, Jason.encode!(%{email: user.email, password: password, user_id: user.id}))
IO.puts("Playback login fixture written to #{path}. No email was sent.")
