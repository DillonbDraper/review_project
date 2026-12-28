import PlaybackInfo from "./playback_info.js"

// Native popovers escape the scrolling chat log. A source or permission
// change can remove or replace the hint while the pointer stays still.
const chatHintTarget = "[data-hint-delay-ms] .chat-message [aria-describedby]"
const chatHintObserver = new MutationObserver(hideChatHint)
let chatHintTimer, activeChatHint
function showChatHint({target, type}) {
  if (!target.matches?.(chatHintTarget)) return
  hideChatHint()
  const show = () => {
    if (!target.isConnected || !target.matches(chatHintTarget)) return
    const hint = document.getElementById(target.getAttribute("aria-describedby"))
    const anchor = target.querySelector(".chat-time-link")
    if (!hint || !anchor) return
    activeChatHint = hint
    chatHintObserver.observe(target, {attributeFilter: ["aria-describedby"]})
    hint.showPopover()
    PlaybackInfo.position(hint.id, anchor.id)
  }
  if (type === "focus") show()
  else {
    const log = target.closest("[data-hint-delay-ms]")
    chatHintTimer = setTimeout(show, Number(log.dataset.hintDelayMs))
  }
}
function hideChatHint() {
  clearTimeout(chatHintTimer)
  chatHintObserver.disconnect()
  activeChatHint?.hidePopover()
  activeChatHint = null
}
function leaveChatMessage({target}) {
  if (target.matches?.(chatHintTarget) && !target.matches(":hover, :focus-visible")) hideChatHint()
}
document.addEventListener("pointerenter", showChatHint, true)
document.addEventListener("pointerleave", leaveChatMessage, true)
document.addEventListener("focus", showChatHint, true)
document.addEventListener("blur", leaveChatMessage, true)
document.addEventListener("scroll", hideChatHint, true)
window.addEventListener("resize", hideChatHint)

document.addEventListener("keydown", event => {
  if (event.key === "Escape") hideChatHint()
  if (!event.target.dataset?.submitOnEnter || event.key !== "Enter" ||
      event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
      event.isComposing || event.keyCode === 229 || event.defaultPrevented) return

  event.preventDefault()
  const button = event.target.form.querySelector("#" + event.target.dataset.submitOnEnter)
  if (!event.repeat && button && !button.disabled) event.target.form.requestSubmit(button)
})
