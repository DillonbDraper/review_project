import test from "node:test";
import assert from "node:assert/strict";
import {createSourcePicker} from "../../assets/js/source_picker.mjs";

function fixture() {
  const dialog = {open: true, isConnected: true};
  const events = [], inputs = [];
  const picker = createSourcePicker({
    crypto,
    document: {
      getElementById: () => dialog,
      createElement: () => ({click() { inputs.push(this); }})
    },
    Hologram: {dispatchAction: (...args) => events.push(args)}
  });
  function choose(file) {
    picker.choose();
    const input = inputs.at(-1);
    input.files = [file];
    return input.onchange;
  }
  return {picker, choose, dialog, events};
}

test("only an opaque handle and the name cross into Hologram", () => {
  const {picker, choose, events} = fixture();
  const first = new File(["first"], "video.webm");
  choose(first)();
  const handle = events[0][2].handle;
  assert.deepEqual(events[0], ["picked", "video-panel", {handle, name: first.name}]);
  assert.equal(picker.get(handle), first);
  const second = new File(["second"], "replay.slp");
  choose(second)();
  assert.equal(picker.get(handle), null);
  assert.equal(picker.get(events[1][2].handle), second);
  picker.clear();
  assert.equal(picker.get(events[1][2].handle), null);
});

test("a delayed chooser cannot restore a cancelled, replaced or detached selection", () => {
  const {picker, choose, dialog, events} = fixture();
  const file = new File([], "old.mp4");
  const cancelled = choose(file);
  picker.clear();
  cancelled();
  const stale = choose(file);
  const latest = choose(file);
  stale();
  dialog.open = false;
  latest();
  dialog.open = true;
  dialog.isConnected = false;
  choose(file)();
  assert.deepEqual(events, []);
});
