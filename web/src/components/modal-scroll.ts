import { shallowRef } from 'vue'

type Layer = { backdrop: HTMLElement; feedback: HTMLElement; trigger: HTMLElement | null }
const layers: Layer[] = []
export const modalFeedback = shallowRef<HTMLElement>()

let oldOverflow = ''
let oldPadding = ''

/** Locks document scrolling until every open dialog has released its lock. */
export function lockScroll(
  backdrop: HTMLElement,
  feedback: HTMLElement,
  trigger: HTMLElement | null
): void {
  const previous = layers.at(-1)
  if (previous) {
    previous.backdrop.inert = true
    previous.backdrop.setAttribute('aria-hidden', 'true')
  }
  layers.push({ backdrop, feedback, trigger })
  modalFeedback.value = feedback
  if (previous) return
  oldOverflow = document.body.style.overflow
  oldPadding = document.body.style.paddingRight
  const gap = window.innerWidth - document.documentElement.clientWidth
  document.body.style.overflow = 'hidden'
  if (gap) document.body.style.paddingRight = `${gap}px`
}

/** Restores the document's previous scrolling styles after the last dialog. */
export function unlockScroll(backdrop: HTMLElement): HTMLElement | null {
  const index = layers.findIndex((layer) => layer.backdrop === backdrop)
  if (index < 0) return null
  const [removed] = layers.splice(index, 1)
  const trigger = removed?.trigger ?? null
  // A discard decision may remove the editor before its confirmation.
  const above = layers[index]
  if (above) {
    above.trigger = trigger
    return null
  }
  const top = layers.at(-1)
  modalFeedback.value = top?.feedback
  if (top) {
    top.backdrop.removeAttribute('aria-hidden')
    top.backdrop.inert = false
    return trigger
  }
  document.body.style.overflow = oldOverflow
  document.body.style.paddingRight = oldPadding
  return trigger
}
