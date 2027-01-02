import { toasts } from './support'
import { test, expect, type Page } from '@playwright/test'

// A failed write is reported once: next to the control when a dialog or form
// has an error region, otherwise as a toast.
test('写入失败只提示一次：弹窗内就地显示，卡片操作使用浮动通知', async ({ page }) => {
  const plan = {
    id: 71,
    name: '每日旅行整理',
    task: 'extract',
    model_config_id: 0,
    targets: [1],
    target_names: ['2026/旅行记录'],
    recursive: true,
    kind: 'daily',
    expression: '02:00',
    timezone: 'Asia/Shanghai',
    enabled: true,
    next: '2026-11-12T02:00:00+08:00',
    last: '',
    etag: '"plan-71-1"',
    version: 1
  }
  const failure = (status: number, code: string) => ({
    status,
    json: { error: { code, message: 'test failure' } }
  })
  await page.route('**/api/schedules', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { items: [plan] } })
      : route.fulfill(failure(500, 'internal'))
  )
  await page.route('**/api/schedules/71', (route) => route.fulfill(failure(409, 'conflict')))
  await page.route('**/api/schedules/71/run', (route) => route.fulfill(failure(500, 'internal')))

  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '计划管理', exact: true }).click()
  const card = page.getByRole('article', { name: '每日旅行整理', exact: true })
  await expect(card).toBeVisible()

  // A card has no error region, so its actions report through a toast only.
  await card.getByRole('switch', { name: '暂停 每日旅行整理' }).click()
  await expect(toasts(page)).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await toasts(page).getByRole('button', { name: '关闭提示' }).click()
  await expect(toasts(page)).toHaveCount(0)
  await card.getByRole('button', { name: '立即运行', exact: true }).click()
  await expect(toasts(page)).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await toasts(page).getByRole('button', { name: '关闭提示' }).click()
  await expect(toasts(page)).toHaveCount(0)

  // The delete confirmation shows the failure itself and stays open for a retry.
  await card.getByRole('button', { name: '删除 每日旅行整理' }).click()
  const confirm = page.getByRole('dialog')
  await confirm.getByRole('button', { name: '删除计划', exact: true }).click()
  await expect(confirm.getByRole('alert')).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(toasts(page)).toHaveCount(0)
  await expect(confirm.getByRole('button', { name: '删除计划', exact: true })).toBeEnabled()
  await confirm.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // So does the plan form.
  await page.getByRole('button', { name: '新建自动计划', exact: true }).click()
  const form = page.getByRole('dialog')
  // A frame extraction plan needs no model configuration.
  await form.getByRole('combobox', { name: '计划任务类型' }).click()
  await page.getByRole('option', { name: '抽帧', exact: true }).click()
  await form.getByLabel('计划名称', { exact: true }).fill('每周整理')
  await form.getByLabel('选择 2026 · 旅行记录', { exact: true }).check()
  await form.getByRole('button', { name: '保存计划', exact: true }).click()
  await expect(form.getByRole('alert')).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(toasts(page)).toHaveCount(0)
  await expect(form.getByLabel('计划名称', { exact: true })).toHaveValue('每周整理')
})

async function openRestoreLibrary(page: Page) {
  const entry = (id: number) => ({
    id,
    parent: 1,
    name: `还原-${id}.mp4`,
    kind: 'file',
    size_bytes: 1,
    mtime: '2026-10-01T00:00:00.000Z',
    etag: '"v1"',
    version: 1,
    processed: '',
    restore_id: id + 5000,
    task_status: ''
  })
  const entries = [
    { ...entry(2001), name: '旅拍素材', kind: 'directory' },
    entry(2002),
    { ...entry(2003), name: '封面.png', restore_id: 0 }
  ]
  await page.route('**/api/directories/*/entries?*', (route) =>
    route.fulfill({
      json: {
        offset: 0,
        limit: 100,
        total: entries.length,
        items: entries,
        generation: '1',
        refreshing: false,
        refreshed: '',
        directory: { ...entry(1), name: '媒体库', kind: 'directory', restore_id: 0 },
        breadcrumbs: []
      }
    })
  )
  await page.route('**/api/entries/status?*', (route) =>
    route.fulfill({ json: { items: entries } })
  )
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  return entries
}

test('还原预览等待读取匹配记录，空结果可重试，长名称在窄屏换行', async ({ page }) => {
  await openRestoreLibrary(page)
  const original = 'footage'.repeat(25) + '.MP4'
  let attempts = 0
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/entries/2002/history*', async (route) => {
    if (++attempts === 1) {
      await ready
      return route.fulfill({ json: { items: [] } })
    }
    if (!new URL(route.request().url()).searchParams.has('cursor'))
      return route.fulfill({
        json: { items: [{ id: 7003, old_name: '无关记录.mp4' }], next_cursor: '7003' }
      })
    return route.fulfill({ json: { items: [{ id: 7002, old_name: original }] } })
  })
  const trigger = page.getByRole('button', { name: '还原 还原-2002.mp4', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '还原名称' })
  const confirm = dialog.getByRole('button', { name: '确认还原' })
  try {
    await expect(dialog.getByRole('status')).toHaveText('读取中…')
    await expect(confirm).toBeDisabled()
  } finally {
    release()
  }
  await expect(dialog.getByRole('alert')).toHaveText('未找到可还原的名称')
  await expect(confirm).toHaveCount(0)
  await dialog.getByRole('button', { name: '重新读取' }).click()
  await expect(dialog).toContainText(original)
  await expect(dialog).not.toContainText('无关记录.mp4')
  await expect(confirm).toBeEnabled()
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(confirm).toBeInViewport()
  expect(await dialog.getByRole('form').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true
  )
  await dialog.screenshot({ path: 'test-results/restore-mobile.png', animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('批量还原部分失败只在弹窗内汇总，不再弹浮动通知', async ({ page }) => {
  const entries = await openRestoreLibrary(page)
  await page.route('**/api/operations/*/restore', (route) =>
    route.request().url().includes('/7002/')
      ? route.fulfill({
          status: 409,
          json: { error: { code: 'conflict', message: 'test failure' } }
        })
      : route.fulfill({ json: {} })
  )
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  for (const e of entries) await page.getByLabel(`选择 ${e.name}`, { exact: true }).check()
  await page
    .getByRole('group', { name: '批量操作' })
    .getByRole('button', { name: '还原', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: '批量还原', exact: true })
  await expect(dialog).toContainText('1 个视频 · 1 个目录')
  await expect(dialog).toContainText('已选 3 项 · 排除 1 项')
  await expect(dialog).toContainText('目录仅还原自身名称')
  await page.setViewportSize({ width: 320, height: 568 })
  await dialog.getByText('明细', { exact: true }).click()
  const details = dialog.getByRole('list', { name: '所选明细' })
  await expect(details.getByRole('listitem').filter({ hasText: '封面.png' })).toContainText(
    '无可还原记录'
  )
  await dialog.screenshot({ path: 'test-results/batch-restore-mobile.png', animations: 'disabled' })
  const confirm = dialog.getByRole('button', { name: '确认还原', exact: true })
  await expect(confirm).toBeInViewport()
  await confirm.click()
  await expect(dialog.getByRole('alert')).toContainText('已还原 1 项，失败 1 项')
  await expect(dialog.getByRole('alert')).toContainText('还原-2002.mp4：')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(details).not.toContainText('旅拍素材')
  await expect(confirm).toBeEnabled()
  await expect(confirm).toBeInViewport()
  await expect(toasts(page)).toHaveCount(0)
})
