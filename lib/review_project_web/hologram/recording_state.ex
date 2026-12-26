defmodule ReviewProjectWeb.Hologram.RecordingState do
  @moduledoc "Recording controls and recovery policy. Only small, displayable metadata enters state."

  def new do
    %{
      generation: 0,
      owner: false,
      phase: :idle,
      dialog: nil,
      leave: false,
      started: nil,
      elapsed: 0,
      pending: nil,
      mode: nil,
      share: nil,
      error: nil,
      notice: nil
    }
  end

  # Reserve a second copy for export, with room for container metadata and pending writes.
  def space(usage, quota, recorded) when is_number(usage) and is_number(quota) do
    remaining = quota - usage - recorded * 1.05

    cond do
      remaining < 32 * 1024 * 1024 -> "stop"
      remaining < 256 * 1024 * 1024 -> "low"
      true -> "ok"
    end
  end

  def space(_, _, _), do: "unknown"

  def event(s, :room, %{generation: generation}) when generation < s.generation, do: {s, []}

  def event(s, :room, p) do
    owner = p.owner
    started = if owner, do: if(s.phase == :active, do: s.started), else: p.started

    notice =
      cond do
        started != nil and s.started == nil and not owner -> :guest
        started == nil and s.started != nil -> :stopped
        true -> s.notice
      end

    s =
      if not owner or p.generation != s.generation do
        %{s | leave: false, dialog: if(s.dialog in [:begin, :finish], do: nil, else: s.dialog)}
      else
        s
      end

    {%{s | generation: p.generation, owner: owner, started: started, notice: notice}, []}
  end

  def event(%{phase: :idle, dialog: nil} = s, :leave, _), do: {s, [:leave]}

  def event(%{phase: :active, dialog: nil, owner: true} = s, action, _)
      when action in [:leave, :toggle] do
    {%{s | dialog: :finish, leave: action == :leave}, []}
  end

  def event(%{phase: :idle, dialog: nil, owner: true} = s, :toggle, _) do
    {%{s | dialog: if(s.pending, do: :recover, else: :begin), error: nil}, []}
  end

  def event(%{dialog: :begin, owner: true} = s, :begin, _) do
    {%{s | phase: :starting, dialog: :starting, notice: nil}, [:begin]}
  end

  def event(%{dialog: :finish, owner: true} = s, :confirm, _) do
    {finishing(s), [:finish]}
  end

  def event(%{phase: :active, owner: true} = s, :resume, _), do: {s, [:resume]}

  def event(%{phase: :idle, dialog: nil, pending: pending} = s, :recover, _)
      when pending != nil do
    {%{s | dialog: :recover, error: nil}, []}
  end

  def event(%{dialog: :recover} = s, :discard, _), do: {%{s | dialog: :discard}, []}
  def event(%{dialog: :discard} = s, :cancel, _), do: {%{s | dialog: :recover}, []}

  def event(%{dialog: dialog} = s, :retry, _) when dialog in [:ready, :recover] do
    {%{s | dialog: :retry, phase: :exporting, error: nil}, [{:retry, s.pending.id}]}
  end

  def event(%{dialog: dialog} = s, :remove, _) when dialog in [:ready, :discard] do
    {%{s | dialog: :clearing, phase: :clearing}, [{:remove, s.pending.id}]}
  end

  def event(%{dialog: :ready} = s, :cancel, _), do: continue(s)

  def event(%{dialog: dialog} = s, :cancel, _)
      when dialog in [:begin, :finish, :recover, :error] do
    {%{s | dialog: nil, leave: false, error: nil}, []}
  end

  def event(s, :notice_expired, _), do: {%{s | notice: nil}, []}

  def event(s, :tick, %{started: started} = p) when started == s.started and started != nil do
    {%{s | elapsed: p.elapsed, share: if(s.owner, do: p.share)}, []}
  end

  def event(%{phase: :idle} = s, :pending, p) do
    dialog = if s.dialog == :begin and p.pending, do: :recover, else: s.dialog
    {%{s | pending: p.pending, dialog: dialog}, []}
  end

  def event(s, :account_changed, _) do
    {%{new() | mode: s.mode, generation: s.generation}, []}
  end

  def event(%{phase: :starting, owner: true} = s, :started, p) do
    {%{
       s
       | phase: :active,
         started: p.started,
         elapsed: 0,
         dialog: nil,
         notice: if(p.low, do: :low)
     }, []}
  end

  def event(%{phase: :active} = s, :low, _), do: {%{s | notice: :running_low}, []}

  def event(%{phase: phase} = s, :stopping, _) when phase in [:active, :starting],
    do: {finishing(s), []}

  def event(%{phase: phase} = s, :result, p)
      when phase in [:starting, :active, :finishing, :exporting, :clearing] do
    s = %{s | phase: :idle, pending: p.pending, error: p.error, share: nil}

    cond do
      p.error != nil ->
        {%{s | dialog: if(p.pending, do: :recover, else: :error), leave: false}, []}

      phase == :clearing ->
        continue(s)

      p.existing ->
        {%{s | dialog: :recover, leave: false}, []}

      true ->
        {%{s | dialog: :ready}, [{:download, p.pending.id}]}
    end
  end

  def event(s, _, _), do: {s, []}

  defp finishing(s) do
    %{
      s
      | phase: :finishing,
        dialog: :finishing,
        started: nil,
        share: nil,
        notice: if(s.started, do: :stopped)
    }
  end

  defp continue(s) do
    {%{s | leave: false, dialog: nil, error: nil},
     if(s.leave and s.owner, do: [:leave], else: [])}
  end
end
