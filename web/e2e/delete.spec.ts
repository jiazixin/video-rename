import { bodyRows, defined, pageReadout, settleAnimations, toasts } from './support'
import { test, expect, type Page } from '@playwright/test'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

async function setupBatch(page: Page, name: string) {
  const { mediaPath } = JSON.parse(readFileSync('test-results/fixture.json', 'utf8'))
  const path = join(mediaPath, name)
  mkdirSync(join(path, '子目录'), { recursive: true })
  writeFileSync(join(path, '子目录', '内容.txt'), 'nested fixture')
  for (let i = 0; i < 105; i++)
    writeFileSync(join(path, `file${String(i).padStart(3, '0')}.txt`), 'delete fixture')
  await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  await page.request.post('/api/directories/1/refresh', {
    data: {}
  })
  await expect
    .poll(async () => {
      const result = await (
        await page.request.get('/api/directories/1/entries?offset=0&limit=200')
      ).json()
      return result.items.some((entry: Record<string, unknown>) => entry.name === name)
    })
    .toBe(true)
  await page.goto('/')
  await page.getByRole('button', { name, exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  return path
}

test('批量删除跨页文件和非空目录，确认可取消，操作列居中', async ({ page }) => {
  const path = await setupBatch(page, '批量删除-跨页')
  const toolbar = page.getByRole('group', { name: '批量操作' }),
    remove = toolbar.getByRole('button', { name: '删除', exact: true })
  await expect(toolbar).toHaveCount(0)
  await expect(remove).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toHaveCSS(
    'text-align',
    'center'
  )
  const heading = page.locator('.library-table-header').getByText('操作', { exact: true })
  await expect(heading).toHaveCSS('text-align', 'center')
  const header = defined(await heading.boundingBox())
  // The folder and text file have different button counts but share the same axis.
  for (const name of ['子目录', 'file000.txt']) {
    const row = bodyRows(page).filter({ has: page.getByLabel(`选择 ${name}`, { exact: true }) })
    const buttons = row.locator('.row-actions button')
    const first = defined(await buttons.first().boundingBox())
    const last = defined(await buttons.last().boundingBox())
    const center = (first.x + last.x + last.width) / 2
    expect(Math.abs(center - (header.x + header.width / 2))).toBeLessThanOrEqual(1)
  }
  await page.getByLabel('选择 子目录', { exact: true }).check()
  await page.getByLabel('选择 file000.txt', { exact: true }).check()
  await expect(toolbar).toBeInViewport({ ratio: 1 })
  await expect(toolbar).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(toolbar.getByRole('button')).toHaveText([
    '已选 2 项',
    '抽帧',
    '自动命名',
    '标记已处理',
    '更多',
    ''
  ])
  await expect(toolbar.getByRole('button', { name: '清空所有页的勾选' })).toBeEnabled()
  await expect(toolbar.locator('.divider')).toHaveCount(2)
  await toolbar.getByRole('button', { name: '已选 2 项' }).click()
  for (const name of ['全选本页', '反选本页', '清空全部选择'])
    await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const more = toolbar.getByRole('button', { name: '更多', exact: true })
  await more.click()
  for (const name of ['取消标记', '还原', '删除'])
    await expect(toolbar.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
  await remove.hover()
  await expect(remove).toHaveCSS('background-color', 'rgb(255, 240, 240)')
  await page.keyboard.press('Escape')
  await expect(remove).toHaveCount(0)
  await page.screenshot({ path: 'test-results/batch-delete-desktop.png' })
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByLabel('选择 file104.txt', { exact: true }).check()
  await more.click()
  await remove.click()
  const dialog = page.getByRole('dialog', { name: '批量删除', exact: true })
  await expect(dialog).toContainText('3 个条目')
  await expect(dialog.getByRole('listitem')).toHaveText([
    '子目录（目录）',
    'file000.txt',
    'file104.txt'
  ])
  await expect(dialog).toContainText('所有文件和子目录')
  await expect(dialog).toContainText('不进入回收站')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  for (const name of ['子目录/内容.txt', 'file000.txt', 'file104.txt'])
    expect(existsSync(join(path, name))).toBe(true)
  await expect(toolbar.getByText(/^已选 /)).toHaveText('已选 3 项')
  await page.setViewportSize({ width: 390, height: 844 })
  await settleAnimations(page)
  await expect(toolbar.getByRole('button', { name: '批量操作', exact: true })).toBeVisible()
  await expect(toolbar).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/batch-delete-mobile.png' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await toolbar.getByRole('button', { name: '批量操作', exact: true }).click()
  await remove.click()
  await dialog.getByRole('button', { name: '确认永久删除', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(toolbar).toHaveCount(0)
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await expect(
    pageReadout(page.getByRole('navigation', { name: '分页导航', exact: true }).last())
  ).toHaveText(/^2\//)
  for (const name of ['子目录', 'file000.txt', 'file104.txt'])
    expect(existsSync(join(path, name))).toBe(false)
  expect(existsSync(join(path, 'file001.txt'))).toBe(true)
})

test('批量删除部分失败保留勾选，执行中禁止重复提交，重试仅删除失败项', async ({ page }) => {
  const path = await setupBatch(page, '批量删除-失败')
  for (const name of ['file000.txt', 'file001.txt'])
    await page.getByLabel(`选择 ${name}`, { exact: true }).check()
  const failedID = await bodyRows(page)
    .filter({ has: page.getByLabel('选择 file001.txt', { exact: true }) })
    .getAttribute('data-entry-id')
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
      release = resolve
    }),
    deleted: string[] = []
  await page.route('**/api/entries/*', async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue()
      return
    }
    deleted.push(defined(route.request().url().split('/').pop()))
    expect(route.request().postDataJSON().confirmed).toBe(true)
    if (route.request().url().endsWith(`/${failedID}`)) {
      await delayed
      await route.fulfill({
        status: 409,
        json: { error: { code: 'descendant_busy', message: 'a descendant has an active job' } }
      })
    } else await route.continue()
  })
  try {
    const toolbar = page.getByRole('group', { name: '批量操作' })
    await toolbar.getByRole('button', { name: '更多', exact: true }).click()
    await toolbar.getByRole('button', { name: '删除', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '批量删除', exact: true })
    await dialog.getByRole('button', { name: '确认永久删除', exact: true }).click()
    await expect.poll(() => deleted.length).toBe(2)
    await expect(dialog.getByRole('button', { name: '正在删除…', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    release()
    await expect(dialog.getByRole('alert')).toContainText('已删除 1 项，失败 1 项')
    await expect(dialog.getByRole('alert')).toContainText('file001.txt：目录内有活动任务')
    await expect(dialog.getByRole('listitem')).toHaveText(['file001.txt'])
    // The open dialog reports the outcome; a toast would repeat it.
    await expect(toasts(page)).toHaveCount(0)
    await expect(page.getByRole('group', { name: '批量操作' }).getByText(/^已选 /)).toHaveText(
      '已选 1 项'
    )
    expect(existsSync(join(path, 'file000.txt'))).toBe(false)
    expect(existsSync(join(path, 'file001.txt'))).toBe(true)
    await page.unroute('**/api/entries/*')
    await dialog.getByRole('button', { name: '确认永久删除', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(existsSync(join(path, 'file001.txt'))).toBe(false)
    await expect(toolbar).toHaveCount(0)
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
  } finally {
    release()
  }
})

test('文件和非空目录确认后真实删除，取消保留磁盘内容', async ({ page }) => {
  const { mediaPath } = JSON.parse(readFileSync('test-results/fixture.json', 'utf8'))
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  for (const name of ['删除测试.txt', '删除目录测试']) {
    const remove = page.getByRole('button', { name: `更多操作 ${name}`, exact: true })
    await remove.click()
    await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(name)
    await expect(dialog).toContainText('无法通过还原功能恢复')
    if (name === '删除目录测试') await expect(dialog).toContainText('所有文件和子目录')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    expect(existsSync(join(mediaPath, name))).toBe(true)
    await expect(remove).toBeVisible()
    await remove.click()
    await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: '确认永久删除', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(remove).toHaveCount(0)
    expect(existsSync(join(mediaPath, name))).toBe(false)
  }
  await page.reload()
  await expect(
    page.getByRole('button', { name: '更多操作 删除目录测试', exact: true })
  ).toHaveCount(0)
})
