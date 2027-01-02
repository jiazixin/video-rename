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

it('exposes every applicable row action directly and keeps deletion guarded', async () => {
  const user = userEvent.setup()
  const items = [
    { ...directory, id: 2, name: '素材', restore_id: 7 },
    { id: 3, kind: 'file', name: '片段.mp4', etag: 'v3', size_bytes: 1024, task_status: 'running' }
  ]
  await renderDirectory(() =>
    Promise.resolve(Response.json({ ...emptyPage, items, total: items.length }))
  )
  const row = within(await screen.findByRole('row', { name: /素材/ }))
  expect(row.queryByRole('button', { name: /更多操作/ })).not.toBeInTheDocument()
  for (const label of [
    '手动改名',
    '自动命名',
    '标记已处理',
    '取消已处理标记',
    '还原',
    '历史',
    '删除'
  ]) {
    expect(row.getByRole('button', { name: `${label} 素材` })).toBeEnabled()
  }
  expect(screen.queryByRole('button', { name: '手动改名 片段.mp4' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '删除 片段.mp4' })).toBeDisabled()
  const remove = row.getByRole('button', { name: '删除 素材' })
  await user.click(remove)
  const confirmation = within(await screen.findByRole('dialog', { name: '删除目录' }))
  await user.click(confirmation.getByRole('button', { name: '取消' }))
  expect(remove).toHaveFocus()
})

it('keeps the active sort button and announced direction in sync when columns change', async () => {
  const user = userEvent.setup()
  await renderDirectory(() => Promise.resolve(Response.json(emptyPage)))
  await screen.findByRole('heading', { name: '这里还没有内容' })
  const name = screen.getByRole('button', { name: '名称 · 升序，切换名称排序' })
  const size = screen.getByRole('button', { name: '切换大小排序' })
  expect(name).toHaveClass('is-active')
  expect(name).toHaveTextContent(/^名称$/)
  expect(name).toHaveAttribute('title', '按名称降序排列')
  expect(screen.getByRole('columnheader', { name: '名称' })).toHaveAttribute(
    'aria-sort',
    'ascending'
  )
  await user.click(size)
  expect(name).not.toHaveClass('is-active')
  expect(screen.getByRole('columnheader', { name: '名称' })).toHaveAttribute('aria-sort', 'none')
  expect(size).toHaveClass('is-active')
  expect(size).toHaveAccessibleName('大小 · 升序，切换大小排序')
  expect(screen.getByRole('columnheader', { name: '大小' })).toHaveAttribute(
    'aria-sort',
    'ascending'
  )
  await user.keyboard('{Enter}')
  expect(size).toHaveFocus()
  expect(size).toHaveTextContent(/^大小$/)
  expect(size).toHaveAccessibleName('大小 · 降序，切换大小排序')
  expect(size).toHaveAttribute('title', '按大小升序排列')
  expect(screen.getByRole('columnheader', { name: '大小' })).toHaveAttribute(
    'aria-sort',
    'descending'
  )
  const mode = screen.getByRole('button', { name: '多选模式', pressed: false })
  await user.click(mode)
  expect(mode).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getAllByRole('columnheader')).toHaveLength(8)
  expect(screen.getByRole('columnheader', { name: '选择' })).toBeInTheDocument()
  for (const name of ['全选本页', '反选本页', '清空全部选择']) {
    expect(screen.getByRole('button', { name })).toBeDisabled()
  }
  expect(size).toHaveClass('is-active')
})

it('keeps the selection commands in the toolbar before and after a selection', async () => {
  const user = userEvent.setup()
  const items = [
    { ...directory, id: 2, name: '素材' },
    { ...directory, id: 3, name: '备份' }
  ]
  await renderDirectory(() =>
    Promise.resolve(Response.json({ ...emptyPage, items, total: items.length }))
  )
  await screen.findByRole('row', { name: /素材/ })
  const mode = screen.getByRole('button', { name: '多选模式' })
  expect(screen.queryByRole('button', { name: '全选本页' })).not.toBeInTheDocument()
  await user.click(mode)
  expect(screen.queryByRole('button', { name: '选择' })).not.toBeInTheDocument()
  const all = screen.getByRole('button', { name: '全选本页' })
  const invert = screen.getByRole('button', { name: '反选本页' })
  const clear = screen.getByRole('button', { name: '清空全部选择' })
  expect(clear).toBeDisabled()
  await user.tab()
  expect(all).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
  await user.tab()
  expect(invert).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
  expect(invert).toHaveFocus()
  await user.click(screen.getByRole('checkbox', { name: '选择 素材' }))
  await user.click(invert)
  expect(screen.getByRole('checkbox', { name: '选择 备份' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: '选择 素材' })).not.toBeChecked()
  await user.tab()
  expect(clear).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(clear).toBeDisabled()
  expect(all).toHaveFocus()
  expect(screen.queryByRole('group', { name: '批量操作' })).not.toBeInTheDocument()
  await user.click(mode)
  expect(all).not.toBeInTheDocument()
})
