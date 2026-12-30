defmodule ReviewProject.Accounts do
  @moduledoc """
  The Accounts context.
  """

  import Ecto.Query, warn: false
  alias ReviewProject.Repo

  alias ReviewProject.Accounts.{User, UserIdentity, UserToken, UserNotifier}

  ## Database getters

  @doc """
  Gets a user by email.

  ## Examples

      iex> get_user_by_email("foo@example.com")
      %User{}

      iex> get_user_by_email("unknown@example.com")
      nil

  """
  def get_user_by_email(email) when is_binary(email) do
    Repo.get_by(User, email: email)
  end

  @doc """
  Gets a user by email and password.

  ## Examples

      iex> get_user_by_email_and_password("foo@example.com", "correct_password")
      %User{}

      iex> get_user_by_email_and_password("foo@example.com", "invalid_password")
      nil

  """
  def get_user_by_email_and_password(email, password)
      when is_binary(email) and is_binary(password) do
    user = Repo.get_by(User, email: email)
    if User.valid_password?(user, password) and not is_nil(user.confirmed_at), do: user
  end

  @doc """
  Gets a single user.

  Raises `Ecto.NoResultsError` if the User does not exist.

  ## Examples

      iex> get_user!(123)
      %User{}

      iex> get_user!(456)
      ** (Ecto.NoResultsError)

  """
  def get_user!(id), do: Repo.get!(User, id)

  ## User registration

  @doc """
  Registers a user.

  ## Examples

      iex> register_user(%{field: value})
      {:ok, %User{}}

      iex> register_user(%{field: bad_value})
      {:error, %Ecto.Changeset{}}

  """
  def register_user(attrs) do
    %User{}
    |> User.registration_changeset(attrs)
    |> Repo.insert()
  end

  ## Settings

  @doc """
  Checks whether the user is in sudo mode.

  The user is in sudo mode when the last authentication was done no further
  than 20 minutes ago. The limit can be given as second argument in minutes.
  """
  def sudo_mode?(user, minutes \\ -20)

  def sudo_mode?(%User{authenticated_at: ts}, minutes) when is_struct(ts, DateTime) do
    DateTime.after?(ts, DateTime.utc_now() |> DateTime.add(minutes, :minute))
  end

  def sudo_mode?(_user, _minutes), do: false

  def change_username(user, attrs) do
    user |> User.username_changeset(attrs) |> Ecto.Changeset.validate_required([:username])
  end

  def update_username(user, attrs) do
    user |> change_username(attrs) |> Repo.update()
  end

  @doc """
  Returns an `%Ecto.Changeset{}` for changing the user password.

  See `ReviewProject.Accounts.User.password_changeset/3` for a list of supported options.

  ## Examples

      iex> change_user_password(user)
      %Ecto.Changeset{data: %User{}}

  """
  def change_user_password(user, attrs \\ %{}, opts \\ []) do
    User.password_changeset(user, attrs, opts)
  end

  @doc """
  Updates the user password.

  Returns a tuple with the updated user, as well as a list of expired tokens.

  ## Examples

      iex> update_user_password(user, %{password: ...})
      {:ok, {%User{}, [...]}}

      iex> update_user_password(user, %{password: "too short"})
      {:error, %Ecto.Changeset{}}

  """
  def update_user_password(user, attrs) do
    user
    |> User.password_changeset(attrs)
    |> update_user_and_delete_all_tokens()
  end

  ## Session

  @doc """
  Generates a session token.
  """
  def generate_user_session_token(user) do
    {token, user_token} = UserToken.build_session_token(user)
    Repo.insert!(user_token, log: false)
    token
  end

  @doc """
  Gets the user with the given signed token.

  If the token is valid `{user, token_inserted_at}` is returned, otherwise `nil` is returned.
  """
  def get_user_by_session_token(token) do
    {:ok, query} = UserToken.verify_session_token_query(token)
    Repo.one(query, log: false)
  end

  ## Email verification and password recovery

  def email_token_user(token, context) do
    case UserToken.verify_email_token_query(token, context) do
      {:ok, query} -> Repo.one(query, log: false)
      :error -> nil
    end
  end

  def confirm_user(token, password) do
    with %User{confirmed_at: nil} = user <- email_token_user(token, "confirm"),
         true <- is_binary(password) and User.valid_password?(user, password) do
      consume_email_token(user, token, "confirm", User.confirm_changeset(user))
    else
      false -> {:error, :invalid_password}
      _ -> {:error, :invalid_token}
    end
  end

  def reset_user_password(token, attrs) do
    case email_token_user(token, "reset") do
      nil ->
        {:error, :invalid_token}

      user ->
        changeset = User.password_changeset(user, attrs, require_confirmation: true)
        changeset = if user.confirmed_at, do: changeset, else: User.confirm_changeset(changeset)
        consume_email_token(user, token, "reset", changeset)
    end
  end

  # Hash outside the transaction. Serialize consumers on the account, then
  # recheck the token after any competing password change has committed.
  defp consume_email_token(user, token, context, changeset) do
    Repo.transact(fn ->
      Repo.one(from u in User, where: u.id == ^user.id, lock: "FOR UPDATE")

      if email_token_user(token, context) do
        update_user_and_delete_all_tokens(changeset)
      else
        {:error, :invalid_token}
      end
    end)
  end

  @doc "Issue at most three messages per account and purpose in a rolling hour."
  def deliver_instructions(email, context, url_fun) when context in ["confirm", "reset"] do
    result =
      Repo.transact(fn ->
        user = Repo.one(from u in User, where: u.email == ^email, lock: "FOR UPDATE")

        cond do
          is_nil(user) ->
            {:error, :unavailable}

          context == "confirm" and (user.confirmed_at != nil or is_nil(user.hashed_password)) ->
            {:error, :unavailable}

          true ->
            issue_email_token(user, context)
        end
      end)

    with {:ok, {user, token}} <- result do
      UserNotifier.deliver_instructions(user, context, url_fun.(token))
    end
  end

  defp issue_email_token(user, context) do
    recent =
      from t in UserToken,
        where: t.user_id == ^user.id and t.context == ^context and t.inserted_at > ago(1, "hour")

    if Repo.aggregate(recent, :count) < 3 do
      {encoded, token} = UserToken.build_email_token(user, context)
      Repo.insert!(token, log: false)
      {:ok, {user, encoded}}
    else
      {:error, :rate_limited}
    end
  end

  @doc """
  Logs the user in by an identity verified by an external provider, such as Google.

  The `attrs` map must contain:

    * `:provider` - the provider name, such as `"google"`
    * `:uid` - the provider's stable identifier for the account
    * `:email` - the account's email address at the provider
    * `:email_verified` - whether the provider verified the email address
    * `:email_authoritative` - whether the provider vouches that the address still
      belongs to the account holder, for example Google for Gmail addresses

  There are four cases to consider:

  1. The identity was linked before. The user is logged in, even if either email
     address has changed since.

  2. No user has the verified email address. A confirmed user is registered and
     linked to the identity.

  3. A user has the email address and the provider is authoritative for it. The
     identity is linked and the user is logged in. An unconfirmed account
     can only be linked if it has no password.

  4. Otherwise, the identity is not linked, as merely verified addresses may
     have changed hands since. The user must log in with their email instead.
  """
  def login_user_by_identity(scope \\ nil, %{provider: provider, uid: uid} = attrs)
      when is_binary(provider) and is_binary(uid) do
    Repo.transact(fn ->
      identity_user =
        Repo.one(
          from i in UserIdentity,
            join: u in assoc(i, :user),
            where: i.provider == ^provider and i.provider_uid == ^uid,
            select: u
        )

      result =
        if identity_user,
          do: {:ok, {identity_user, []}},
          else: link_or_register_user_by_identity(attrs)

      case result do
        {:ok, {user, _}} when not is_nil(scope) and user.id != scope.user.id ->
          {:error, :wrong_account}

        _ ->
          result
      end
    end)
  end

  defp link_or_register_user_by_identity(%{email: email, email_verified: true} = attrs)
       when is_binary(email) do
    case Repo.get_by(User, email: email) do
      nil ->
        with {:ok, user} <-
               %User{}
               |> User.email_changeset(%{email: email})
               |> User.confirm_changeset()
               |> Repo.insert(),
             {:ok, _identity} <- insert_user_identity(user, attrs) do
          {:ok, {user, []}}
        end

      user when attrs.email_authoritative == true ->
        link_user_identity(user, attrs)

      _user ->
        {:error, :email_taken}
    end
  end

  defp link_or_register_user_by_identity(_attrs), do: {:error, :email_not_verified}

  # Never activate a password chosen by someone else through Google sign-in.
  defp link_user_identity(%User{confirmed_at: nil, hashed_password: nil} = user, attrs) do
    with {:ok, {user, expired_tokens}} <-
           user
           |> User.confirm_changeset()
           |> update_user_and_delete_all_tokens(),
         {:ok, _identity} <- insert_user_identity(user, attrs) do
      {:ok, {user, expired_tokens}}
    end
  end

  defp link_user_identity(%User{confirmed_at: nil}, _attrs), do: {:error, :email_taken}

  defp link_user_identity(user, attrs) do
    with {:ok, _identity} <- insert_user_identity(user, attrs) do
      {:ok, {user, []}}
    end
  end

  defp insert_user_identity(user, %{provider: provider, uid: uid}) do
    user
    |> UserIdentity.link_changeset(provider, uid)
    |> Repo.insert()
  end

  @doc """
  Deletes the signed token with the given context.
  """
  def delete_user_session_token(token) do
    Repo.delete_all(from(UserToken, where: [token: ^token, context: "session"]), log: false)
    :ok
  end

  ## Token helper

  defp update_user_and_delete_all_tokens(changeset) do
    Repo.transact(fn ->
      with {:ok, user} <- Repo.update(changeset) do
        tokens_to_expire = Repo.all_by(UserToken, user_id: user.id)

        Repo.delete_all(from(t in UserToken, where: t.id in ^Enum.map(tokens_to_expire, & &1.id)))

        {:ok, {user, tokens_to_expire}}
      end
    end)
  end
end
