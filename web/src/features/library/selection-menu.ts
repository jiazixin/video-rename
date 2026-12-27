import { onDeactivated, ref, useId, watch, type TemplateRef } from 'vue'

export type LibraryPageSelection = {
  canSelect: boolean
  canClear: boolean
  onSelect: (invert: boolean) => void
  onClear: () => void
}

export function useSelectionMenu(
  root: TemplateRef<HTMLElement>,
  trigger: TemplateRef<HTMLButtonElement>
) {
  const id = useId()
  const open = ref(false)

  function close(restoreFocus = false) {
    if (!open.value) return
    open.value = false
    if (restoreFocus) trigger.value?.focus({ preventScroll: true })
  }

  function dismissOutside(event: Event) {
    // A teleported panel and its trigger live in separate DOM subtrees.
    const target = event.target
    if (target instanceof Node && (root.value?.contains(target) || trigger.value?.contains(target)))
      return
    close()
  }

  watch(open, (shown, _, onCleanup) => {
    if (!shown) return
    // Safari does not focus buttons on pointer activation. Anchor Tab and
    // Escape to the opener so pointer and keyboard users share the same path.
    trigger.value?.focus({ preventScroll: true })
    const controller = new AbortController()
    const options = { signal: controller.signal, capture: true }
    document.addEventListener('pointerdown', dismissOutside, options)
    document.addEventListener('focusin', dismissOutside, options)
    document.addEventListener('scroll', dismissOutside, options)
    window.addEventListener(
      'resize',
      () => {
        close()
      },
      options
    )
    onCleanup(() => {
      controller.abort()
    })
  })
  onDeactivated(() => {
    close()
  })
  return { id, open, close }
}
