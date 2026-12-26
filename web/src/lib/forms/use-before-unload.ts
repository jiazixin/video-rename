import { watch } from 'vue'

/** Only keep a native navigation guard while this editor has work at risk. */
export function useBeforeUnload(shouldWarn: () => boolean) {
  function warn(event: BeforeUnloadEvent) {
    event.preventDefault()
  }

  watch(
    shouldWarn,
    (active, _, onCleanup) => {
      if (!active) return
      window.addEventListener('beforeunload', warn)
      onCleanup(() => {
        window.removeEventListener('beforeunload', warn)
      })
    },
    { immediate: true }
  )
}
