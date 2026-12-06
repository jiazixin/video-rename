import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { h, KeepAlive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, expect, it, vi } from 'vitest'
import { deferred } from '../../test/deferred'
import LibraryPage from './LibraryPage.vue'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('distinguishes loading, a failed read, and a successfully loaded empty directory', async () => {
  const firstRead = deferred<Response>()
  const directory = { id: 1, name: '媒体库', kind: 'directory' }
  const entries = vi.fn<() => Promise<Response>>().mockReturnValueOnce(firstRead.promise)
  entries.mockResolvedValueOnce(
    Response.json({
      directory,
      breadcrumbs: [directory],
      items: [],
      limit: 100,
      offset: 0,
      total: 0,
      generation: '1',
      refreshing: false
    })
  )
  vi.stubGlobal('fetch', (url: string) => {
    if (url.startsWith('/api/directories/1/entries?')) return entries()
    if (url === '/api/library/scan') return Promise.resolve(Response.json({ status: {} }))
    if (url === '/api/directories/1/state')
      return Promise.resolve(Response.json({ generation: '1' }))
    throw new Error(`Unexpected fixture request: ${url}`)
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'library', path: '/library', component: LibraryPage }]
  })
  await router.push('/library')
  const view = render(
    {
      setup: () => () => h(KeepAlive, () => h(LibraryPage, { ready: true }))
    },
    { global: { plugins: [router] } }
  )
  await screen.findByRole('heading', { name: '正在读取目录' })
  firstRead.resolve(Response.json({}, { status: 403 }))
  const error = await screen.findByRole('alert')
  expect(error).toHaveTextContent('没有权限执行此操作')
  expect(screen.queryByRole('heading', { name: '这里还没有内容' })).not.toBeInTheDocument()
  await userEvent.setup().click(within(error).getByRole('button', { name: '重试' }))
  await screen.findByRole('heading', { name: '这里还没有内容' })
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  view.unmount()
})
