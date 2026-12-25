const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'file'])

/** True when keys pressed on this element belong to text editing. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type)
  return target.isContentEditable || target instanceof HTMLTextAreaElement
}
