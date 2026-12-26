import {
  computed,
  inject,
  onScopeDispose,
  shallowRef,
  toRaw,
  watch,
  type InjectionKey,
  type Ref,
  type ShallowRef
} from 'vue'
import { useBeforeUnload } from './use-before-unload'

/** Navigation actions for a mounted editor. */
export type FormDraft = {
  dirty: Readonly<Ref<boolean>>
  isBusy: () => boolean
  canSave: Readonly<Ref<boolean>>
  saveBeforeLeaving: () => Promise<boolean>
}

/** Lets the nearest route guard consult just the currently mounted editor. */
export const activeDraftKey: InjectionKey<ShallowRef<FormDraft | undefined>> = Symbol('activeDraft')

type Options = {
  editor: Readonly<Ref<HTMLFormElement | null>>
  formError: Ref<unknown>
  saveError: Ref<string>
  isBusy: () => boolean
  isBlocked?: () => boolean
  save: () => Promise<void>
}

/** Keeps a detached snapshot of a JSON form, independent of background reads. */
export function useFormDraft<T extends object>(form: Ref<T | undefined>, options: Options) {
  const saved = shallowRef<T>()
  const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(saved.value))
  const canSave = computed(() => dirty.value && !options.isBusy() && !options.isBlocked?.())

  // Saves start dirty and keep the old snapshot until accept(). Other busy actions
  // (e.g. clearing caches) do not put a draft at risk.
  useBeforeUnload(() => dirty.value)

  function clearErrors() {
    options.saveError.value = ''
    options.formError.value = undefined
  }
  function discard() {
    if (!saved.value) return
    form.value = structuredClone(saved.value)
    clearErrors()
  }
  function accept(value: T) {
    saved.value = structuredClone(toRaw(value))
    discard()
  }
  watch(dirty, (changed) => {
    if (!changed) clearErrors()
  })

  const active = inject(activeDraftKey, undefined)
  if (active) {
    const draft = {
      dirty,
      canSave,
      isBusy: options.isBusy,
      async saveBeforeLeaving() {
        if (!canSave.value || !options.editor.value?.reportValidity()) return false
        await options.save()
        return !dirty.value
      }
    }
    active.value = draft
    onScopeDispose(() => {
      if (active.value === draft) active.value = undefined
    })
  }
  return { saved, dirty, canSave, accept, discard }
}
