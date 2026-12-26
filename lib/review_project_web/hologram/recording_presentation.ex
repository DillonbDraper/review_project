defmodule ReviewProjectWeb.Hologram.RecordingPresentation do
  @moduledoc "Client-side recording controls, notices, and confirmation copy."

  def view(s) do
    {heading, description, buttons} = dialog(s.dialog, s)
    {note, action} = sharing(s.share, s.mode)
    active = s.phase == :active

    %{
      owner: s.owner,
      busy: s.phase not in [:idle, :active],
      label: if(active, do: "Finish Recording", else: "Begin Recording"),
      icon: if(active, do: "video-camera-slash", else: "video-camera"),
      recording: s.started != nil,
      duration: duration(s.elapsed),
      notice: notice(s.notice),
      pending: s.pending != nil,
      recovery:
        if(s.pending && s.pending.ready, do: "Download recording", else: "Recover recording"),
      audio_off: s.share != nil and s.share.audio_off,
      share_note: note,
      share_action: action,
      heading: heading,
      description: description,
      buttons: buttons
    }
  end

  def duration(ms) do
    seconds = div(max(0, trunc(ms)), 1000)

    pad(div(seconds, 3600)) <>
      ":" <> pad(rem(div(seconds, 60), 60)) <> ":" <> pad(rem(seconds, 60))
  end

  defp pad(number), do: String.pad_leading(Integer.to_string(number), 2, "0")

  defp summary(p) do
    tenths = round(p.bytes / 100_000)

    p.date <>
      " · " <>
      duration(p.duration) <>
      " · " <>
      Integer.to_string(div(tenths, 10)) <>
      "." <> Integer.to_string(rem(tenths, 10)) <> " MB"
  end

  defp notice(:guest),
    do: "The host is recording shared media, drawings and voices. Cameras are excluded."

  defp notice(:stopped), do: "Recording has stopped."
  defp notice(:low), do: "Storage is low. Only a short recording may fit."
  defp notice(:running_low), do: "Storage is running low. Finish soon to save your recording."
  defp notice(nil), do: ""

  defp instructions("tab"),
    do: "Choose this tab with tab audio. The recording includes what you hear in the tab."

  defp instructions("window"),
    do:
      "Choose this Firefox window and keep the player visible. Firefox records voices without YouTube audio. Use Chromium for tab audio."

  defp instructions(_), do: "Use desktop Chromium or Firefox to capture YouTube video."

  defp sharing(%{problem: problem, attempted: attempted}, mode) when problem != nil do
    action =
      cond do
        mode == nil -> ""
        attempted -> "Resume Video Capture"
        true -> "Share YouTube Video"
      end

    {problem_text(problem) <> " Voices are still recording. " <> instructions(mode), action}
  end

  defp sharing(_, _), do: {"", ""}

  defp problem_text("ended"), do: "Sharing stopped."
  defp problem_text("denied"), do: "Sharing was canceled or denied."
  defp problem_text("invalid"), do: "Couldn’t verify the shared player."
  defp problem_text("hidden"), do: "Keep the entire player visible."
  defp problem_text("crop"), do: "Can’t verify the player in this window."
  defp problem_text("failed"), do: "Couldn’t capture this player."
  defp problem_text(_), do: "YouTube video isn’t being captured."

  defp error("QuotaExceededError"),
    do: "Storage is full. Free disk space without clearing this site’s data, then retry."

  defp error("disconnected"),
    do: "Connection lost. Capture stopped. You can save the recorded portion."

  defp error("space"),
    do: "There’s too little browser storage to start recording. Free space and try again."

  defp error("channel"),
    do: "Couldn’t confirm recording with the room. Check your connection and try again."

  defp error(message), do: message || "Recording failed. Please try again."

  defp dialog(nil, _), do: {"", "", []}

  defp dialog(:begin, s) do
    {"Begin recording?",
     "This browser records the shared media, drawings and participant voices. Cameras are excluded. Everyone in the room will see a recording indicator.\n\n" <>
       "YouTube needs a separate sharing step. " <>
       instructions(s.mode) <>
       " Sharing stays on across source changes until you stop it or finish recording. Until you share, only voices are recorded during YouTube playback.\n\n" <>
       "Recording can use significant processing power and about 1.2 GB per hour. We recommend at least 5 GB free.\n\n" <>
       "Keep this tab open until you save the video. Disconnecting stops capture. If you don’t return in this browser, you’ll lose access to the recording. Recovery isn’t guaranteed. No recording is uploaded.",
     [button("cancel", "Cancel", :cancel), primary("begin", "Begin Recording", :begin)]}
  end

  defp dialog(:finish, s) do
    note =
      if s.leave,
        do: "Leaving the room ends recording.",
        else: "Your video will be prepared for download."

    label = if s.leave, do: "Finish & Leave", else: "Finish & Download"

    {"Finish recording?", duration(s.elapsed) <> " recorded. " <> note,
     [button("cancel", "Keep Recording", :cancel), primary("confirm", label, :confirm)]}
  end

  defp dialog(:starting, _),
    do: {"Getting ready…", "Checking this browser and available storage.", []}

  defp dialog(:finishing, _),
    do: {"Preparing your recording…", "Keep this tab open while we finish the video.", []}

  defp dialog(:retry, _), do: {"Preparing your recording…", "Checking the saved video.", []}

  defp dialog(:clearing, _),
    do: {"Clearing browser copy…", "Downloaded files are unaffected.", []}

  defp dialog(:recover, s) do
    title = if s.pending.ready, do: "Your recording is ready", else: "Recover recording?"
    label = if s.pending.ready, do: "Download Video", else: "Recover & Download"
    note = if s.error, do: error(s.error) <> "\n\n", else: ""

    {title,
     note <>
       summary(s.pending) <>
       "\n\nSave or discard this browser’s copy before starting another recording.",
     [
       button("later", "Later", :cancel),
       button("discard", "Discard", :discard),
       primary("retry", label, :retry)
     ]}
  end

  defp dialog(:discard, _) do
    {"Discard recording?",
     "This permanently removes the browser’s copy. Downloaded files are unaffected.",
     [button("cancel", "Cancel", :cancel), primary("delete", "Discard Recording", :remove)]}
  end

  defp dialog(:ready, s) do
    later = if s.leave, do: "Leave & Keep Copy", else: "Keep for Later"

    {"Your video is ready",
     summary(s.pending) <>
       "\n\nCheck your downloads. Keep the browser copy until you confirm the video has saved.",
     [
       button("later", later, :cancel),
       button("download", "Download Again", :retry),
       primary("saved", "I’ve Saved My Recording", :remove)
     ]}
  end

  defp dialog(:error, s),
    do: {"Recording unavailable", error(s.error), [primary("close", "Close", :cancel)]}

  defp button(id, label, action),
    do: %{id: id, label: label, action: action, class: "secondary-button"}

  defp primary(id, label, action),
    do: %{id: id, label: label, action: action, class: "primary-button"}
end
