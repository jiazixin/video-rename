import { shallowRef } from 'vue'

type Layer = {
  backdrop: HTMLElement
  feedback: HTMLElement
  trigger: HTMLElement | null
  focusInitial: () => void
}
const layers: Layer[] = []
export const modalFeedback = shallowRef<HTMLElement>()

let oldOverflow = ''
let oldPadding = ''

/** Locks document scrolling until every open dialog has released its lock. */
export function lockScroll(layer: Layer): void {
  const previous = layers.at(-1)
  if (previous) {
    previous.backdrop.inert = true
    previous.backdrop.setAttribute('aria-hidden', 'true')
  }
  layers.push(layer)
  modalFeedback.value = layer.feedback
  if (previous) return
  oldOverflow = document.body.style.overflow
  oldPadding = document.body.style.paddingRight
  const gap = window.innerWidth - document.documentElement.clientWidth
  document.body.style.overflow = 'hidden'
  if (gap) document.body.style.paddingRight = `${gap}px`
}

/** Returns focus to the exposed layer and restores scrolling after the last dialog. */
export function unlockScroll(backdrop: HTMLElement): void {
  const index = layers.findIndex((layer) => layer.backdrop === backdrop)
  if (index < 0) return
  const [removed] = layers.splice(index, 1)
  const trigger = removed?.trigger ?? null
  // A discard decision may remove the editor before its confirmation.
  const above = layers[index]
  if (above) {
    above.trigger = trigger
    return
  }
  const top = layers.at(-1)
  modalFeedback.value = top?.feedback
  if (top) {
    top.backdrop.removeAttribute('aria-hidden')
    top.backdrop.inert = false
    if (trigger && top.backdrop.contains(trigger)) trigger.focus({ preventScroll: true })
    if (!top.backdrop.contains(document.activeElement)) top.focusInitial()
    return
  }
  document.body.style.overflow = oldOverflow
  document.body.style.paddingRight = oldPadding
  trigger?.focus({ preventScroll: true })
}
