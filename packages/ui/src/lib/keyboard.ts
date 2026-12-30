/** Controls which own character keys must keep their native keyboard behavior. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(
    target.isContentEditable ||
    target.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='searchbox'], [role='combobox'], [role='spinbutton'], [role='slider']"
    )
  )
}

/** Modal and composite popups own navigation/typeahead while mounted and open. */
export function hasShortcutOverlay(): boolean {
  return Array.from(
    document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="select-content"]'
    )
  ).some(
    (element) =>
      !element.closest('[hidden], [aria-hidden="true"], [data-closed]')
  )
}

export function isShortcutBlocked(event: KeyboardEvent): boolean {
  return (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.keyCode === 229 ||
    isTypingTarget(event.target) ||
    hasShortcutOverlay()
  )
}
