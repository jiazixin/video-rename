import { test, expect, type Page } from '@playwright/test'
import { bodyRows, settleAnimations, warnsOnLeave } from './support'

async function openNotifications(page: Page) {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '通知设置', exact: true }).click()
}

test('通知渠道顺序、发送记录分页、刷新、条数和窄屏', async ({ page }) => {
  let rows = Array.from({ length: 123 }, (_, i) => ({
    id: 123 - i,
    run: 123 - i,
    kind: 'dingtalk',
    status: 'sent',
    attempts: 1,
    updated: '2026-10-01T01:00:00.000Z'
  }))
  let requests = 0
  await page.route('**/api/notifications/history?*', (route) => {
    requests++
    const query = new URL(route.request().url()).searchParams
    const size = Number(query.get('limit')),
      current = Math.min(
        Math.floor(Number(query.get('offset') || 0) / size) + 1,
        Math.max(1, Math.ceil(rows.length / size))
      )
    return route.fulfill({
      json: {
        items: rows.slice((current - 1) * size, current * size),
        total: rows.length,
        offset: (current - 1) * size,
        limit: size
      }
    })
  })
  await openNotifications(page)
  await expect(page.getByRole('form').getByRole('heading', { level: 2 })).toHaveText([
    '钉钉',
    '企业微信',
    'Bark',
    'Telegram',
    '自定义'
  ])
  const pager = page.getByLabel('通知发送记录分页', { exact: true }),
    table = page.getByRole('table')
  await expect(pager).toContainText('共 123 条记录 · 第 1 / 3 页 · 当前页 50 条')
  await expect(bodyRows(table)).toHaveCount(50)
  await expect(bodyRows(table).first().getByRole('cell').last()).toHaveText('—')
  await expect(pager.getByRole('button', { name: '上一页发送记录' })).toBeDisabled()
  await pager.getByRole('button', { name: '下一页发送记录' }).click()
  await expect(pager).toContainText('第 2 / 3 页')
  await expect(pager.getByRole('button', { name: '下一页发送记录' })).toBeFocused()
  await expect(bodyRows(table).first().getByRole('cell').first()).toHaveText('#73')
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(pager).toContainText('第 2 / 3 页')
  const before = requests
  await expect.poll(() => requests, { timeout: 10000 }).toBeGreaterThan(before)
  await expect(bodyRows(table).first().getByRole('cell').first()).toHaveText('#73')
  await pager.getByLabel('跳转页码', { exact: true }).fill('3')
  await pager.getByRole('button', { name: '跳转', exact: true }).click()
  await expect(pager).toContainText('第 3 / 3 页 · 当前页 23 条')
  await expect(pager.getByRole('button', { name: '下一页发送记录' })).toBeDisabled()
  await pager.getByRole('combobox', { name: '每页发送记录数' }).click()
  await page.getByRole('option', { name: '100 条 / 页', exact: true }).click()
  await expect(pager).toContainText('第 1 / 2 页 · 当前页 100 条')
  await expect(pager.getByRole('combobox', { name: '每页发送记录数' })).toBeFocused()
  await expect(pager.getByRole('combobox', { name: '每页发送记录数' })).toBeInViewport()
  await pager.getByRole('combobox', { name: '每页发送记录数' }).click()
  await page.getByRole('option', { name: '200 条 / 页', exact: true }).click()
  await expect(pager).toContainText('第 1 / 1 页 · 当前页 123 条')
  await pager.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/notification-pagination-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await pager.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.screenshot({ path: 'test-results/notification-pagination-mobile.png' })
  rows = []
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(pager).toContainText('共 0 条记录 · 第 1 / 1 页 · 当前页 0 条')
  await expect(
    page.getByText('暂无发送记录。保存并启用渠道后，新批次结束时会在这里显示结果。', {
      exact: true
    })
  ).toBeVisible()
})

test('发送记录迟到响应不会覆盖新的每页条数', async ({ page }) => {
  let release!: () => void
  const delayed = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/notifications/history?*', async (route) => {
    const query = new URL(route.request().url()).searchParams,
      size = Number(query.get('limit'))
    if (size === 50) await delayed
    const rows = Array.from({ length: size }, (_, i) => ({
      id: size - i,
      run: size - i,
      kind: 'bark',
      status: 'sent',
      attempts: 1,
      updated: '2026-10-01T01:00:00.000Z'
    }))
    await route.fulfill({ json: { items: rows, total: 123, offset: 0, limit: 100, size } })
  })
  await openNotifications(page)
  const pager = page.getByLabel('通知发送记录分页', { exact: true })
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: (request) => request.url().includes('/api/notifications/history?offset=0&limit=50')
  })
  await pager.getByRole('combobox', { name: '每页发送记录数' }).click()
  await page.getByRole('option', { name: '100 条 / 页', exact: true }).click()
  await cancelled
  await expect(pager).toContainText('第 1 / 2 页 · 当前页 100 条')
  release()
  await expect(bodyRows(page.getByRole('table'))).toHaveCount(100)
  await expect(pager.getByRole('combobox', { name: '每页发送记录数' })).toContainText('100 条 / 页')
})

test('记录失败独立重试，切换设置保护通知草稿，有改动的渠道不会向旧地址发送测试', async ({
  page
}) => {
  let healthy = false,
    reads = 0,
    sent = 0,
    saves = 0
  await page.route('**/api/notifications', (route) => {
    reads++
    return route.fulfill({
      json: {
        items: [
          {
            kind: 'wecom',
            enabled: false,
            has_endpoint: true,
            has_secret: false,
            has_token: false,
            chat_id: '',
            failure_only: false
          }
        ]
      }
    })
  })
  await page.route('**/api/notifications/wecom/test', (route) => {
    sent++
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/notifications/wecom', (route) => {
    saves++
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/notifications/history?*', (route) =>
    healthy
      ? route.fulfill({ json: { items: [], offset: 0, limit: 50, total: 0 } })
      : route.fulfill({ status: 500, json: { error: { code: 'internal_error' } } })
  )
  await openNotifications(page)
  const form = page.getByRole('form', { name: '企业微信' })
  const endpoint = form.getByLabel('企业微信推送地址')
  const send = form.getByRole('button', { name: '发送测试' })
  const notice = page.getByRole('alert').filter({ hasText: '发送记录读取失败' })
  await expect(notice).toBeVisible()
  await expect(page.getByText(/暂无发送记录|共 0 条记录/)).toHaveCount(0)
  await expect(send).toBeEnabled()
  expect(await warnsOnLeave(page)).toBe(false)
  await endpoint.fill('https://example.invalid/hook')
  expect(await warnsOnLeave(page)).toBe(true)
  await form.getByRole('switch', { name: '启用企业微信' }).check()
  await expect(send).toBeDisabled()
  await expect(form).toContainText('请先保存')
  healthy = true
  await notice.getByRole('button', { name: '重试' }).click()
  await expect(page.getByText(/暂无发送记录/)).toBeVisible()
  expect(reads).toBe(1)
  const switchTo = page.getByRole('button', { name: '抽帧设置', exact: true })
  await switchTo.click()
  const leave = page.getByRole('dialog', { name: '放弃通知设置修改？' })
  await expect(leave.locator('.dialog-target')).toHaveText('企业微信')
  await expect(leave).not.toContainText('example.invalid')
  await settleAnimations(page)
  await leave.screenshot({ path: 'test-results/notification-discard.png', animations: 'disabled' })
  await leave.getByRole('button', { name: '继续编辑' }).click()
  await expect(endpoint).toHaveValue('https://example.invalid/hook')
  await expect(form.getByRole('switch', { name: '启用企业微信' })).toBeChecked()
  await form.getByRole('button', { name: '保存设置' }).click()
  await expect(send).toBeEnabled()
  expect(sent).toBe(0)
  expect(saves).toBe(1)
  await expect(endpoint).toHaveValue('')
  expect(await warnsOnLeave(page)).toBe(false)
  await endpoint.fill('unsubmitted')
  await switchTo.click()
  await leave.getByRole('button', { name: '放弃修改' }).click()
  await expect(page).toHaveURL(/settings\/sampling/)
  expect(await warnsOnLeave(page)).toBe(false)
  expect(saves).toBe(1)
  expect(sent).toBe(0)
})

test('换页读取失败显示最后成功的页码和记录，错误就地可见', async ({ page }) => {
  await page.route('**/api/notifications/history?*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'))
    if (offset) return route.fulfill({ status: 500, json: { error: { code: 'internal_error' } } })
    return route.fulfill({
      json: {
        items: [
          {
            id: 150,
            run: 151,
            kind: 'bark',
            status: 'sent',
            attempts: 1,
            updated: '2026-10-01T01:00:00.000Z'
          }
        ],
        total: 51,
        offset: 0,
        limit: 50
      }
    })
  })
  await openNotifications(page)
  await page.getByRole('button', { name: '下一页发送记录' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '发送记录读取失败' })).toContainText(
    '读取的第 1 页'
  )
  await expect(page.getByLabel('通知发送记录分页')).toContainText('第 1 / 2 页')
  await expect(page.getByRole('link', { name: '查看批次 #151' })).toBeVisible()
})
