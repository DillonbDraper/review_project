// A single temporary File per document, shared by app.js and Hologram chunks.
// Committed replay and file-share resources have their own lifetimes.
export function createSourcePicker(env) {
  let file, handle, pending;
  function clear() {
    file = handle = pending = null;
  }

  function choose() {
    const dialog = env.document.getElementById("switch-video-dialog");
    const input = pending = env.document.createElement("input");
    input.type = "file";
    input.accept = ".mp4,.webm,.slp";
    input.onchange = () => {
      if (input !== pending || !dialog.isConnected || !dialog.open || !input.files[0]) return;
      pending = null;
      file = input.files[0];
      handle = env.crypto.randomUUID();
      env.Hologram.dispatchAction("picked", "video-panel", {handle, name: file.name});
    };
    input.click();
  }

  return {choose, clear, get: key => key && key === handle ? file : null};
}

function mount() {
  const picker = createSourcePicker(globalThis);
  globalThis.addEventListener?.("pagehide", picker.clear);
  globalThis.document?.addEventListener("click", event => {
    const dialog = event.target;
    if (dialog.id !== "switch-video-dialog" || !dialog.open) return;
    const {left, top, right, bottom} = dialog.getBoundingClientRect();
    const {clientX: x, clientY: y} = event;
    if (x < left || x > right || y < top || y > bottom)
      globalThis.Hologram.dispatchAction("close_switch", "video-panel");
  });
  return picker;
}

export default globalThis.ReviewSourcePicker ||= mount();
