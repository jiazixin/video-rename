import { effectScope, nextTick, ref } from 'vue'
import { expect, it } from 'vitest'
import { useBeforeUnload } from './use-before-unload'

function canLeave() {
  return window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
}

it('tracks independent editors and removes the last guard on disposal', async () => {
  const form = effectScope()
  const modal = effectScope()
  const dirty = ref(false)
  try {
    form.run(() => {
      useBeforeUnload(() => dirty.value)
    })
    expect(canLeave()).toBe(true)
    dirty.value = true
    await nextTick()
    expect(canLeave()).toBe(false)

    modal.run(() => {
      useBeforeUnload(() => true)
    })
    dirty.value = false
    await nextTick()
    expect(canLeave()).toBe(false)
    modal.stop()
    expect(canLeave()).toBe(true)

    dirty.value = true
    await nextTick()
    expect(canLeave()).toBe(false)
  } finally {
    modal.stop()
    form.stop()
  }
  expect(canLeave()).toBe(true)
})
