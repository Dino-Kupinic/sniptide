function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  )
}

export function isOverlayOpen() {
  return document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null
}

export function shouldIgnoreSingleKey(event: KeyboardEvent) {
  return event.repeat || event.defaultPrevented || isTypingTarget(event.target) || isOverlayOpen()
}
