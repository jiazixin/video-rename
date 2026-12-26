import { render, screen } from '@testing-library/vue'
import { expect, it } from 'vitest'
import type { Entry } from '../../app/contracts'
import DirectoryStatus from './DirectoryStatus.vue'

it('updates the directory badge while the batch still holds the directory', async () => {
  const entry: Entry = {
    id: 2,
    parent: 1,
    name: 'videos',
    kind: 'directory',
    size_bytes: 0,
    mtime: '2026-11-20T00:00:00.000Z',
    etag: 'etag-2',
    version: 1,
    processed: '',
    restore_id: 0,
    task_status: 'running'
  }
  const progress = { total: 3, processed: 3, unknown: 0, active: 0 }
  const view = render(DirectoryStatus, {
    props: { entry: { ...entry, progress: { ...progress, active: 1 } } }
  })
  expect(screen.getByText('运行中')).toHaveAttribute('data-status', 'running')
  expect(screen.getByText('1 个处理中')).toBeVisible()
  await view.rerender({ entry: { ...entry, progress } })
  expect(screen.getByText('全部已处理')).toHaveAttribute('data-status', 'completed')
  expect(screen.queryByText('1 个处理中')).not.toBeInTheDocument()
  await view.rerender({ entry: { ...entry, progress: { ...progress, processed: 2 } } })
  expect(screen.getByText('部分已处理')).toBeVisible()
  await view.rerender({ entry: { ...entry, progress: { ...progress, unknown: 1 } } })
  expect(screen.getByText('进度待统计')).toBeVisible()
  await view.rerender({ entry: { ...entry, task_status: 'scanning', progress } })
  expect(screen.getByText('扫描与稳定性检查')).toBeVisible()
})
