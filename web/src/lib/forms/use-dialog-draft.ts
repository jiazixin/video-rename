import { onScopeDispose, shallowRef } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { useBeforeUnload } from './use-before-unload'

type DraftGuard = {
  isDirty: () => boolean
  isBusy: () => boolean
  isSaving?: () => boolean
}

export function useDiscardGuard(options: DraftGuard) {
  const isSaving = options.isSaving ?? options.isBusy
  useBeforeUnload(() => options.isDirty() || isSaving())
  const pending = shallowRef<(discard: boolean) => void>()
  function decide(discard: boolean) {
    pending.value?.(discard)
    pending.value = undefined
  }
  function canLeave() {
    if (options.isBusy() || pending.value) return false
    if (!options.isDirty()) return true
    return new Promise<boolean>((resolve) => {
      pending.value = resolve
    })
  }
  onBeforeRouteLeave(canLeave)
  onBeforeRouteUpdate((to, from) => to.path === from.path || canLeave())
  onScopeDispose(() => {
    decide(false)
  })
  return { pending, decide, canLeave }
}

/** Use the same discard decision for Escape, cancel and in-app navigation. */
export function useDialogDraft(options: DraftGuard & { discard: () => void }) {
  const { pending, decide, canLeave } = useDiscardGuard(options)
  async function close() {
    if (await canLeave()) options.discard()
  }
  return { pending, decide, close }
}
