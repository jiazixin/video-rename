import { createApp, effectScope, nextTick, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { activeDraftKey, type FormDraft, useFormDraft } from './use-form-draft'

describe('useFormDraft', () => {
  it('isolates nested edits, clears feedback and unregisters navigation on disposal', async () => {
    const scope = effectScope()
    const active = shallowRef<FormDraft>()
    const app = createApp({})
    app.provide(activeDraftKey, active)
    const form = ref<{ targets: number[] }>()
    const formError = shallowRef<unknown>()
    const saveError = ref('')
    const save = vi.fn(() => Promise.resolve())
    const editor = shallowRef(document.createElement('form'))
    const draft = app.runWithContext(() =>
      scope.run(() =>
        useFormDraft(form, { editor, save, isBusy: () => false, formError, saveError })
      )
    )
    if (!draft) throw new Error('missing draft')
    const server = { targets: [1] }
    draft.accept(server)
    server.targets.push(2)
    expect(draft.dirty.value).toBe(false)
    form.value?.targets.push(3)
    expect(draft.dirty.value).toBe(true)
    expect(await active.value?.saveBeforeLeaving()).toBe(false)
    expect(save).toHaveBeenCalledOnce()
    saveError.value = '保存失败'
    formError.value = new Error('invalid target')
    draft.discard()
    expect(form.value?.targets).toEqual([1])
    expect(saveError.value).toBe('')
    expect(formError.value).toBeUndefined()
    draft.accept({ targets: [4] })
    form.value?.targets.push(5)
    await nextTick()
    formError.value = new Error('invalid target')
    form.value?.targets.pop()
    await nextTick()
    expect(formError.value).toBeUndefined()
    expect(form.value?.targets).toEqual([4])
    scope.stop()
    expect(active.value).toBeUndefined()
  })
})
