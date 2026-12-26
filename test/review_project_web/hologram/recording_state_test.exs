defmodule ReviewProjectWeb.Hologram.RecordingStateTest do
  use ExUnit.Case, async: true
  alias ReviewProjectWeb.Hologram.{RecordingPresentation, RecordingState}
  import RecordingState, only: [event: 3, new: 0]

  @owner %{owner: true, generation: 2, started: nil}
  @exported %{id: "video", duration: 3_662_999, bytes: 12_345_678, date: "today", ready: true}
  @result %{pending: @exported, existing: false, error: nil}

  test "quota reserves a second copy and a margin for muxing" do
    mb = 1024 * 1024
    assert RecordingState.space(nil, nil, 0) == "unknown"
    assert RecordingState.space(nil, mb, 0) == "unknown"
    assert RecordingState.space(500 * mb, 1024 * mb, 200 * mb) == "ok"
    assert RecordingState.space(500 * mb, 1024 * mb, 300 * mb) == "low"
    assert RecordingState.space(500 * mb, 1024 * mb, 470 * mb) == "stop"
  end

  test "requires owner confirmation and ignores duplicate starts and stale room events" do
    {host, []} = event(new(), :room, @owner)
    assert event(host, :begin, %{}) == {host, []}
    {prompt, []} = event(host, :toggle, %{})
    assert event(prompt, :cancel, %{}) == {host, []}
    {starting, [:begin]} = event(prompt, :begin, %{})
    assert event(starting, :begin, %{}) == {starting, []}
    assert event(starting, :leave, %{}) == {starting, []}
    assert event(starting, :room, %{generation: 1}) == {starting, []}
    {active, []} = event(starting, :started, %{started: 100, low: true})
    assert active.notice == :low
    assert {%{notice: :running_low}, []} = event(active, :low, %{})
    assert event(active, :tick, %{started: 99}) == {active, []}
    assert event(active, :resume, %{}) == {active, [:resume]}
  end

  test "leaving waits for finish, download and the explicit keep or cleanup choice" do
    active = recording()
    {prompt, []} = event(active, :leave, %{})
    assert event(prompt, :cancel, %{}) == {active, []}
    {finishing, [:finish]} = event(prompt, :confirm, %{})
    assert event(finishing, :confirm, %{}) == {finishing, []}
    assert event(finishing, :cancel, %{}) == {finishing, []}
    {ready, [{:download, "video"}]} = event(finishing, :result, @result)
    assert RecordingPresentation.view(ready).description =~ "01:01:02 · 12.3 MB"
    {later, [:leave]} = event(ready, :cancel, %{})
    assert later.pending == @exported
    {clearing, [{:remove, "video"}]} = event(ready, :remove, %{})
    {done, [:leave]} = event(clearing, :result, %{@result | pending: nil})
    assert done.pending == nil
    assert done.phase == :idle
    {rejoined, []} = event(ready, :room, %{@owner | generation: 3})
    assert {_, []} = event(rejoined, :cancel, %{})
  end

  test "disconnect offers recovery without automatically downloading, leaving or restarting" do
    {prompt, []} = event(recording(), :leave, %{})
    {stopped, []} = event(prompt, :stopping, %{})
    {lost, []} = event(stopped, :room, %{owner: false, generation: 3, started: nil})
    {recovery, []} = event(lost, :result, %{@result | error: "disconnected"})
    assert recovery.dialog == :recover
    assert RecordingPresentation.view(recovery).description =~ "Connection lost"
    {retrying, [{:retry, "video"}]} = event(recovery, :retry, %{})
    {failed, []} = event(retrying, :result, %{@result | error: "QuotaExceededError"})
    assert RecordingPresentation.view(failed).description =~ "Storage is full"
    {retrying, [{:retry, "video"}]} = event(failed, :retry, %{})
    {ready, [{:download, "video"}]} = event(retrying, :result, @result)
    assert {_, []} = event(ready, :cancel, %{})
  end

  test "a pending journal discovered under the lock blocks a new recording" do
    {host, []} = event(new(), :room, @owner)
    {prompt, []} = event(host, :toggle, %{})
    {starting, [:begin]} = event(prompt, :begin, %{})
    {recover, []} = event(starting, :result, %{@result | existing: true})
    assert recover.dialog == :recover
    {later, []} = event(recover, :cancel, %{})
    assert event(later, :toggle, %{}) == {recover, []}
    assert event(recover, :remove, %{}) == {recover, []}
    {discard, []} = event(recover, :discard, %{})
    assert event(discard, :cancel, %{}) == {recover, []}
    assert {_, [{:remove, "video"}]} = event(discard, :remove, %{})
    {other, []} = event(discard, :account_changed, %{})
    refute other.pending
    refute other.dialog
  end

  test "errors without recoverable chunks unblock the next attempt" do
    {host, []} = event(new(), :room, @owner)
    {prompt, []} = event(host, :toggle, %{})
    {starting, [:begin]} = event(prompt, :begin, %{})
    {error, []} = event(starting, :result, %{pending: nil, error: "space"})
    assert error.dialog == :error
    assert RecordingPresentation.view(error).description =~ "too little browser storage"
    assert event(error, :cancel, %{}) == {host, []}
  end

  test "room closure offers a download and clears an outstanding leave continuation" do
    {prompt, []} = event(recording(), :leave, %{})
    {stopped, []} = event(prompt, :stopping, %{})
    {closed, []} = event(stopped, :room, %{owner: false, generation: 3, started: nil})
    {ready, [{:download, "video"}]} = event(closed, :result, @result)
    assert {_, []} = event(ready, :cancel, %{})
  end

  defp recording do
    {host, []} = event(new(), :room, @owner)
    {prompt, []} = event(host, :toggle, %{})
    {starting, [:begin]} = event(prompt, :begin, %{})
    {active, []} = event(starting, :started, %{started: 1, low: false})
    active
  end
end
