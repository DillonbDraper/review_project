import {test} from "node:test";
import assert from "node:assert/strict";
import {recordingInput} from "../../assets/js/recording/recording-audio.mjs";
const fakeContext = () => {
  const made = [];
  return {
    made,
    createMediaStreamSource() {
      const n = {
        connect: (to) => to,
        disconnect() {
          n.disconnected = true;
        },
      };
      made.push(n);
      return n;
    },
    createGain() {
      const n = {
        gain: {value: 1},
        channelCount: 2,
        channelCountMode: "max",
        channelInterpretation: "speakers",
        connect: (to) => to,
        disconnect() {
          n.disconnected = true;
        },
      };
      made.push(n);
      return n;
    },
  };
};
globalThis.MediaStream ??= class {
  constructor(tracks) {
    this.tracks = tracks;
  }
};
test("voices keep only channel 0 so drifting duplicate channels cannot cancel", () => {
  const input = recordingInput(fakeContext(), {id: "mic"}, {}, {role: "voice"});
  assert.deepEqual(
    [input.gain.channelCount, input.gain.channelCountMode, input.gain.channelInterpretation],
    [1, "explicit", "discrete"],
  );
  assert.equal(input.gain.gain.value, 0.2);
});
test("program audio keeps its channel layout and disconnects both nodes", () => {
  const input = recordingInput(fakeContext(), {id: "loopback"}, {}, {role: "program"});
  assert.deepEqual([input.gain.channelCount, input.gain.channelCountMode], [2, "max"]);
  input.disconnect();
  assert(input.node.disconnected && input.gain.disconnected);
});
test("unknown roles are rejected", () =>
  assert.throws(() => recordingInput(fakeContext(), {}, {}, {role: "music"})));
