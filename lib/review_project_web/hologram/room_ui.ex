defmodule ReviewProjectWeb.Hologram.RoomUI do
  @moduledoc "Shared presentation and client validation for the Hologram room workspace."

  def message_media_available?(media, context) do
    media != nil and context.available and
      media.epoch == context.epoch and media.video_id == context.video_id
  end

  def can_seek_message?(media, context) do
    context.ready and context.can_play and message_media_available?(media, context)
  end

  def display_name(raw) when is_binary(raw) do
    name = String.trim(raw)
    chars = String.to_charlist(name)

    if name == "" or length(chars) > 60 or Enum.any?(chars, &(&1 < 32 or &1 == 127)) do
      {:error, "Choose a display name of 1–60 characters without control characters."}
    else
      {:ok, name}
    end
  end

  def display_name(_),
    do: {:error, "Choose a display name of 1–60 characters without control characters."}

  def invitation_url(_origin, _id, ""), do: ""

  def invitation_url(origin, id, token),
    do: origin <> "/rooms/" <> id <> "#invitation=" <> URI.encode_www_form(token)

  @permissions [
    {:microphone, "You can now use your microphone.", "Your microphone access was revoked."},
    {:playback, "You can now control playback.", "You can no longer control playback."},
    {:drawing, "You can now draw on shared videos and replays.", "You can no longer draw."},
    {:source, "You can now change the video source.",
     "You can no longer change the video source."}
  ]

  # Hologram reuses list elements by position. Keep a stable slot for each
  # permission so that adding or removing a sibling never resets its timer.
  def toast_slots(toasts) do
    for {key, _, _} <- @permissions do
      Enum.find(toasts, &(&1.permission == key))
    end
  end

  def permission_toasts(previous, current, revision) do
    for {key, granted, revoked} <- @permissions,
        Map.get(current, key) != Map.get(previous, key) do
      enabled = Map.get(current, key)

      %{
        id: "toast-#{key}-#{revision}",
        revision: revision,
        permission: key,
        variant: if(enabled, do: "granted", else: "revoked"),
        message: if(enabled, do: granted, else: revoked)
      }
    end
  end

  def error(%{reason: "validation", errors: errors}) do
    Enum.map_join(errors, " ", fn {field, messages} ->
      label = if to_string(field) == "display_name", do: "Display name", else: "Room name"
      label <> " " <> Enum.join(messages, ", ") <> "."
    end)
  end

  def error(%{reason: reason}) do
    case reason do
      "kicked" ->
        "The host removed you from this room. Ask the host for a new invitation to rejoin."

      "invalid_invitation" ->
        "This invitation is invalid or has been replaced. Ask the host for a new link."

      "invalid_display_name" ->
        "Choose a display name of 1–60 characters without control characters."

      "room_full" ->
        "This room is full. There’s space for the host and four guests. Try again when a seat opens."

      "room_closed" ->
        "The host has closed this room."

      "room_expired" ->
        "This room has expired after three hours without participants. Create a new room to continue."

      "closed" ->
        "The host has closed this room."

      "not_found" ->
        "We couldn’t find this room. Check the invitation link."

      "not_joined" ->
        "The room restarted. Please join again."

      "session_expired" ->
        "Your sign-in expired. Sign in again to rejoin."

      "joined_another_tab" ->
        "You have joined the room in another tab.  Close this tab or rejoin in it to continue."

      "left" ->
        ""

      _ ->
        "Couldn’t connect to the room. Please try again."
    end
  end

  def error(_), do: "Couldn’t connect to the room. Please try again."

  def chat_error(%{reason: "validation", errors: %{body: messages}}),
    do: Enum.map_join(messages, " ", &("Message " <> &1 <> "."))

  def chat_error(%{reason: reason})
      when reason in ["not_joined", "authentication_required", "session_expired"],
      do: "Rejoin the room before sending messages."

  def chat_error(%{reason: "room_closed"}), do: "This room is closed."
  def chat_error(_), do: "Couldn’t complete the chat request. Please try again."
end
