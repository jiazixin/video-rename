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

const directory = { id: 1, name: '媒体库', kind: 'directory' }
const emptyPage = {
  directory,
  breadcrumbs: [directory],
  items: [],
  limit: 100,
  offset: 0,
  total: 0,
  generation: '1',
  refreshing: false
}

async function renderDirectory(entries: () => Promise<Response>) {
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
  return render(
    {
      setup: () => () => h(KeepAlive, () => h(LibraryPage, { ready: true }))
    },
    { global: { plugins: [router] } }
  )
}

it('distinguishes loading, a failed read, and a successfully loaded empty directory', async () => {
  const firstRead = deferred<Response>()
  const entries = vi.fn<() => Promise<Response>>().mockReturnValueOnce(firstRead.promise)
  entries.mockResolvedValueOnce(Response.json(emptyPage))
  const view = await renderDirectory(entries)
  await screen.findByRole('heading', { name: '正在读取目录' })
  expect(screen.queryByText(/共 0 项/)).not.toBeInTheDocument()
  firstRead.resolve(Response.json({}, { status: 403 }))
  const error = await screen.findByRole('alert')
  expect(error).toHaveTextContent('没有权限执行此操作')
  expect(screen.queryByText(/共 0 项/)).not.toBeInTheDocument()
  expect(within(error).queryByRole('button', { name: '返回媒体库' })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '这里还没有内容' })).not.toBeInTheDocument()
  await userEvent.setup().click(within(error).getByRole('button', { name: '重试' }))
  await screen.findByRole('heading', { name: '这里还没有内容' })
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  view.unmount()
})

it('keeps the active sort button and announced direction in sync when columns change', async () => {
  const user = userEvent.setup()
  await renderDirectory(() => Promise.resolve(Response.json(emptyPage)))
  await screen.findByRole('heading', { name: '这里还没有内容' })
  const name = screen.getByRole('button', { name: '名称 · 升序，切换名称排序' })
  const size = screen.getByRole('button', { name: '切换大小排序' })
  expect(name).toHaveClass('is-active')
  expect(screen.getByRole('columnheader', { name: '名称' })).toHaveAttribute(
    'aria-sort',
    'ascending'
  )
  await user.click(size)
  expect(name).not.toHaveClass('is-active')
  expect(screen.getByRole('columnheader', { name: '名称' })).toHaveAttribute('aria-sort', 'none')
  expect(size).toHaveClass('is-active')
  expect(screen.getByRole('columnheader', { name: '大小' })).toHaveAttribute(
    'aria-sort',
    'ascending'
  )
  await user.keyboard('{Enter}')
  expect(size).toHaveTextContent('降序')
  expect(screen.getByRole('columnheader', { name: '大小' })).toHaveAttribute(
    'aria-sort',
    'descending'
  )
  const mode = screen.getByRole('button', { name: '多选模式', pressed: false })
  await user.click(mode)
  expect(mode).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getAllByRole('columnheader')).toHaveLength(8)
  expect(screen.getByRole('columnheader', { name: '选择' })).toBeInTheDocument()
  expect(size).toHaveClass('is-active')
})
