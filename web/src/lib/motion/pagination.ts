import type { Directive } from 'vue'

// Measure before Vue removes the old rows. For an in-list filter reserve only
// the visible part of the document, not the entire previous list below it.
export const vHoldHeight: Directive<HTMLElement, boolean, 'viewport'> = {
  beforeUpdate(el, { value, oldValue, modifiers }) {
    if (value && !oldValue) {
      const below = modifiers.viewport
        ? Math.max(0, document.documentElement.scrollHeight - window.innerHeight - window.scrollY)
        : 0
      const height = el.getBoundingClientRect().height - below
      if (height > 0) el.style.minHeight = `${Math.ceil(height)}px`
    } else if (!value && oldValue) el.style.removeProperty('min-height')
  }
}

// A change in row count can push the focused control several screens away.
// Only follow a control that was visible and still owns focus after the request.
const anchors = new WeakMap<HTMLElement, { control: HTMLElement; top: number; scroll: number }>()
export const vKeepPageVisible: Directive<HTMLElement, boolean> = {
  updated(el, { value, oldValue }) {
    if (value === oldValue) return
    const active = document.activeElement
    if (value) {
      if (active instanceof HTMLElement && el.contains(active)) {
        const rect = active.getBoundingClientRect()
        if (rect.top >= 0 && rect.bottom <= window.innerHeight)
          anchors.set(el, { control: active, top: rect.top, scroll: window.scrollY })
      }
      return
    }
    const anchor = anchors.get(el)
    anchors.delete(el)
    if (!anchor || anchor.control !== active || window.scrollY !== anchor.scroll) return
    const delta = anchor.control.getBoundingClientRect().top - anchor.top
    if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' })
  }
}
