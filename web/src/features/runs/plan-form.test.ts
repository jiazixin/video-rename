import { effectScope, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { usePlanForm } from './plan-form'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('cancels pending previews and drops late results when any schedule field changes', async () => {
  const scope = effectScope()
  const form = scope.run(() =>
    usePlanForm({
      editor: shallowRef(null),
      mode: 'plan',
      source: null,
      notify: vi.fn(),
      onSaved: vi.fn()
    })
  )
  if (!form) throw new Error('missing form')
  try {
    for (const change of [
      () => {
        form.hour.value = 18
      },
      () => {
        form.minute.value = 45
      },
      () => {
        form.timezone.value = 'UTC'
      },
      () => {
        form.kind.value = 'weekly'
      },
      () => {
        form.days.value.push(3)
      },
      () => {
        form.kind.value = 'cron'
      },
      () => {
        form.cron.value = '10 2 * * *'
      }
    ]) {
      let resolve: (result: Response) => void = () => {
        throw new Error('missing resolver')
      }
      const promise = new Promise<Response>((done) => {
        resolve = done
      })
      const fetch = vi.fn<(path: string, options: RequestInit) => Promise<Response>>(() => promise)
      vi.stubGlobal('fetch', fetch)
      const result = form.showPreview()
      expect(form.previewing.value).toBe(true)
      change()
      expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true)
      resolve(Response.json({ items: ['2026-09-01T00:00:00Z'] }))
      await result
      expect(form.preview.value).toEqual([])
      expect(form.previewing.value).toBe(false)
      expect(form.previewError.value).toBe('')
    }
  } finally {
    scope.stop()
  }
})
