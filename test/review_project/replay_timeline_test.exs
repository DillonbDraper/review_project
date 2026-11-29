defmodule ReviewProject.ReplayTimelineTest do
  use ExUnit.Case, async: true
  alias ReviewProject.ReplayTimeline

  test "annotation positions and renderer frames agree at exact floating point boundaries" do
    for frame <- [0, 1, 31, 249, 1001, 100_001] do
      assert ReplayTimeline.frame(ReplayTimeline.position(frame)) == frame
      assert ReplayTimeline.frame_at(ReplayTimeline.position(frame), 2000) == frame
    end

    assert ReplayTimeline.frame_at(60, 60) == 3599
    assert ReplayTimeline.frame_at(0, 60) == 0
    assert ReplayTimeline.frame_at(2.51, 60) == 150
  end
end
