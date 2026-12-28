// DOM access only; interaction policy and event bindings live in Hologram.
export default {
  focus(id) {
    document.getElementById(id)?.focus();
  },

  focusWithin(id) {
    return document.getElementById(id)?.contains(document.activeElement) || false;
  },

  // Native submission, without dispatching another submit event to Hologram.
  submit(id) {
    const form = document.getElementById(id);
    if (form instanceof HTMLFormElement) HTMLFormElement.prototype.submit.call(form);
  },

  // Full navigation, for destinations served by Phoenix rather than Hologram.
  navigate(path) {
    if (path.startsWith("/") && !path.startsWith("//")) location.assign(path);
  },
};
