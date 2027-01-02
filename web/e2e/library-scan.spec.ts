import { bodyRows, defined, libraryDirectory, settleAnimations, toasts } from './support'
import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

async function login(page: Page) {
  await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
}

test('后台扫描默认关闭、间隔一小时，范围与间隔保存后重开保持，窄屏可操作', async ({ page }) => {
  await login(page)
  const original = (await (await page.request.get('/api/library/scan')).json()).settings
  expect(original.enabled).toBe(false)
  expect(original.interval_minutes).toBe(60)
  try {
    await page.getByRole('button', { name: '系统设置', exact: true }).click()
    await page.getByRole('button', { name: '后台目录扫描', exact: true }).click()
    const panel = page.getByRole('region', { name: '后台目录扫描', exact: true })
    await expect(panel.getByLabel('开启定时扫描', { exact: true })).not.toBeChecked()
    await expect(panel.getByLabel('扫描间隔（分钟）', { exact: true })).toHaveValue('60')
    await panel.getByLabel('扫描间隔（分钟）', { exact: true }).fill('120')
    await panel.getByLabel('开启定时扫描', { exact: true }).check()
    await expect(
      panel.getByRole('button', { name: '立即扫描全部范围', exact: true })
    ).toBeDisabled()
    await panel.getByRole('button', { name: '保存扫描设置', exact: true }).click()
    await expect(toasts(page).first()).toContainText('扫描设置已保存')
    await page.reload()
    await expect(panel.getByLabel('扫描间隔（分钟）', { exact: true })).toHaveValue('120')
    await expect(panel.getByLabel('开启定时扫描', { exact: true })).toBeChecked()
    await expect(panel.getByRole('region', { name: '扫描范围', exact: true })).toContainText(
      '整个媒体库'
    )
    await panel.getByRole('button', { name: '从扫描范围移除 整个媒体库', exact: true }).click()
    await expect(panel.getByRole('button', { name: '保存扫描设置', exact: true })).toBeDisabled()
    await expect(panel.getByText('请选择 1–100 个扫描目录。', { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: '添加扫描范围', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '选择扫描范围' })
    await dialog.getByLabel('选择当前目录', { exact: true }).check()
    await expect(dialog.locator('.modal-footer')).toContainText('已选 1 / 100 · 含子目录')
    await expect(dialog.locator('.directory-progress')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '上页目录' })).toHaveCount(0)
    await settleAnimations(page)
    await dialog.screenshot({ path: 'test-results/scan-targets.png', animations: 'disabled' })
    await dialog.getByRole('button', { name: '确认选择', exact: true }).click()
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({
      path: 'test-results/library-scan-settings-desktop.png',
      fullPage: true
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await panel.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: 'test-results/library-scan-settings-mobile.png', fullPage: true })
  } finally {
    expect((await page.request.put('/api/library/scan/settings', { data: original })).ok()).toBe(
      true
    )
  }
})

test('手动递归扫描发现多个目录中新视频和新子目录，不创建处理批次', async ({ page }) => {
  const { mediaPath } = JSON.parse(readFileSync('test-results/fixture.json', 'utf8'))
  const name = '后台扫描发现测试',
    folder = join(mediaPath, name)
  mkdirSync(join(folder, '甲目录'), { recursive: true })
  mkdirSync(join(folder, '乙目录'), { recursive: true })
  await login(page)
  await page.request.post('/api/directories/1/refresh', { data: {} })
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByRole('button', { name, exact: true }).click()
  await expect(page.getByRole('button', { name: '甲目录', exact: true })).toBeVisible()
  const id = libraryDirectory(page.url())
  writeFileSync(join(folder, '甲目录', '新视频甲.mp4'), 'scan fixture')
  writeFileSync(join(folder, '乙目录', '新视频乙.mp4'), 'scan fixture')
  mkdirSync(join(folder, '全新目录', '深层'), { recursive: true })
  writeFileSync(join(folder, '全新目录', '深层', '深层新增.mp4'), 'scan fixture')
  const beforeResponse = await page.request.get('/api/runs?category=all&offset=0&limit=50')
  expect(beforeResponse.ok()).toBe(true)
  const before = await beforeResponse.json()
  expect(Number.isInteger(before.total)).toBe(true)
  await page.getByRole('button', { name: '扫描子目录（含当前目录）', exact: true }).click()
  await expect(page.getByRole('region', { name: '媒体索引扫描状态' })).toContainText('扫描完成', {
    timeout: 15000
  })
  await expect(page.getByRole('button', { name: '全新目录', exact: true })).toBeVisible({
    timeout: 15000
  })
  const parent = await (await page.request.get(`/api/directories/${id}/entries?offset=0`)).json()
  for (const [dirName, fileName] of [
    ['甲目录', '新视频甲.mp4'],
    ['乙目录', '新视频乙.mp4']
  ] as const) {
    const child = parent.items.find((e: Record<string, unknown>) => e.name === dirName)
    const files = await (
      await page.request.get(`/api/directories/${child.id}/entries?offset=0`)
    ).json()
    expect(files.items.map((e: Record<string, unknown>) => e.name)).toContain(fileName)
    expect(files.items.find((e: Record<string, unknown>) => e.name === fileName).processed).toBe('')
  }
  const fresh = parent.items.find((e: Record<string, unknown>) => e.name === '全新目录')
  const nested = await (
    await page.request.get(`/api/directories/${fresh.id}/entries?offset=0`)
  ).json()
  const deep = nested.items.find((e: Record<string, unknown>) => e.name === '深层')
  const deepFiles = await (
    await page.request.get(`/api/directories/${deep.id}/entries?offset=0`)
  ).json()
  expect(deepFiles.items.map((e: Record<string, unknown>) => e.name)).toEqual(['深层新增.mp4'])
  const afterResponse = await page.request.get('/api/runs?category=all&offset=0&limit=50')
  expect(afterResponse.ok()).toBe(true)
  const after = await afterResponse.json()
  expect(after.total).toBe(before.total)
})

const entry = (id: number, name: string, kind = 'file') => ({
  id,
  parent: 1,
  name,
  kind,
  size: 1,
  mtime: '2026-10-03T00:00:00.000Z',
  etag: '"v1"',
  version: 1,
  processed: '',
  restore_id: 0,
  task_status: ''
})
const idleStatus = {
  id: '',
  status: 'idle',
  source: '',
  targets: [],
  started: '',
  finished: '',
  next_scan: '',
  current_path: '',
  directories: 0,
  files: 0,
  added: 0,
  changed: 0,
  removed: 0,
  error_count: 0,
  errors: []
}

const scanModes = {
  'auto': '自动显示新增文件',
  'auto-delayed': '慢速读取时静默更新',
  'selected': '等待确认并保留勾选',
  'late-selection': '忽略读取期间的新选择'
} as const

for (const mode of ['auto', 'auto-delayed', 'selected', 'late-selection'] as const)
  test(`后台索引更新${scanModes[mode]}，离页停止轮询`, async ({ page }) => {
    const selected = mode === 'selected',
      selectLate = mode === 'late-selection',
      delayList = selectLate || mode === 'auto-delayed'
    let generation = '1',
      scanRequests = 0,
      stateRequests = 0,
      listRequests = 0
    let release!: () => void,
      listWaiting = false
    const delayed = new Promise<void>((resolve) => {
      release = resolve
    })
    const initial = [entry(10, '保留.mp4'), entry(11, '原有.mp4')]
    await page.route('**/api/library/scan', (route) => {
      scanRequests++
      return route.fulfill({
        json: {
          settings: { enabled: true, interval_minutes: 60, targets: [1], excluded_targets: [] },
          status: idleStatus
        }
      })
    })
    await page.route('**/api/directories/1/state', (route) => {
      stateRequests++
      return route.fulfill({ json: { generation, refreshed: '', refreshing: false } })
    })
    await page.route('**/api/directories/1/entries?*', async (route) => {
      listRequests++
      const items = generation === '1' ? initial : [...initial, entry(12, '新增.mp4')]
      if (delayList && generation === '2') {
        listWaiting = true
        await delayed
      }
      return route.fulfill({
        json: {
          offset: 0,
          limit: 100,
          total: items.length,
          items,
          generation,
          refreshed: '',
          refreshing: false,
          directory: entry(1, '媒体库', 'directory'),
          breadcrumbs: []
        }
      })
    })
    await page.route('**/api/entries/status?*', (route) =>
      route.fulfill({ json: { items: initial } })
    )
    await page.clock.install()
    await login(page)
    await expect(bodyRows(page)).toHaveCount(2)
    await expect.poll(() => scanRequests).toBeGreaterThan(0)
    await page.evaluate(() => {
      const state = window as typeof window & { directoryNotices: number }
      state.directoryNotices = 0
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (
              node instanceof Element &&
              (node.matches('.directory-update-notice') ||
                node.querySelector('.directory-update-notice'))
            )
              state.directoryNotices++
      }).observe(document.body, { childList: true, subtree: true })
    })
    if (selected) {
      await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
      await page.getByLabel('选择 保留.mp4', { exact: true }).check()
    }
    const previousLists = listRequests
    generation = '2'
    await page.clock.runFor(6000)
    await expect.poll(() => stateRequests).toBeGreaterThan(0)
    if (delayList) {
      await expect.poll(() => listWaiting).toBe(true)
      if (selectLate) {
        await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
        await page.getByLabel('选择 保留.mp4', { exact: true }).check()
      } else {
        await expect(page.getByRole('status', { name: '目录有更新' })).toHaveCount(0)
        await expect(bodyRows(page)).toHaveCount(2)
      }
      const response = page.waitForResponse((r) => r.url().includes('/api/directories/1/entries?'))
      release()
      await (await response).finished()
    }
    if (selected || selectLate) {
      await expect(page.getByRole('status', { name: '目录有更新' })).toContainText('目录有更新')
      expect(listRequests).toBe(previousLists + (selectLate ? 1 : 0))
      await expect(bodyRows(page)).toHaveCount(2)
      await page.getByRole('button', { name: '更新文件列表', exact: true }).click()
      await expect(page.getByLabel('选择 保留.mp4', { exact: true })).toBeChecked()
      await expect(page.getByRole('group', { name: '批量操作' }).getByText(/^已选 /)).toHaveText(
        '已选 1 项'
      )
    }
    await expect(bodyRows(page)).toHaveCount(3)
    await expect(page.getByRole('status', { name: '目录有更新' })).toHaveCount(0)
    if (!selected && !selectLate)
      expect(
        await page.evaluate(
          () => (window as typeof window & { directoryNotices: number }).directoryNotices
        )
      ).toBe(0)
    await page.getByRole('button', { name: '批次记录', exact: true }).click()
    await expect(page.getByRole('heading', { name: '批次记录.' })).toBeVisible()
    const requests = [scanRequests, stateRequests]
    await page.clock.runFor(15000)
    expect([scanRequests, stateRequests]).toEqual(requests)
    release()
  })

async function mockDirectoryUpdates(
  page: Page,
  initial = [entry(10, '保留.mp4'), entry(11, '原有.mp4')]
) {
  const updates = {
    generation: '1',
    refreshing: false,
    added: [entry(100, '新增.mp4')],
    failNextState: false,
    requests: { scan: 0, state: 0, list: 0 }
  }
  await page.route('**/api/library/scan', (route) => {
    updates.requests.scan++
    return route.fulfill({
      json: {
        settings: { enabled: true, interval_minutes: 60, targets: [1], excluded_targets: [] },
        status: idleStatus
      }
    })
  })
  await page.route('**/api/directories/1/state', (route) => {
    updates.requests.state++
    if (updates.failNextState) {
      updates.failNextState = false
      return route.fulfill({
        status: 500,
        json: {
          error: {
            code: 'internal',
            message: 'test failure',
            details: { detail: '暂时断开' }
          }
        }
      })
    }
    return route.fulfill({
      json: { generation: updates.generation, refreshed: '', refreshing: false }
    })
  })
  await page.route('**/api/directories/1/entries?*', (route) => {
    updates.requests.list++
    const items = updates.generation === '1' ? initial : [...initial, ...updates.added]
    return route.fulfill({
      json: {
        offset: 0,
        limit: 100,
        total: items.length,
        items,
        generation: updates.generation,
        refreshed: '',
        refreshing: updates.refreshing,
        directory: entry(1, '媒体库', 'directory'),
        breadcrumbs: []
      }
    })
  })
  await page.route('**/api/entries/status?*', (route) =>
    route.fulfill({ json: { items: initial } })
  )
  await page.clock.install()
  await login(page)
  await expect(bodyRows(page)).toHaveCount(initial.length)
  await expect.poll(() => updates.requests.scan).toBeGreaterThan(0)
  return updates
}

async function directoryPosition(page: Page) {
  return page.locator('.library-directory-overview').evaluate((element) => ({
    top: element.getBoundingClientRect().top + window.scrollY,
    scrollY: window.scrollY
  }))
}

test('自动更新目录仍在刷新时，后续重试保留新勾选并提示手动应用', async ({ page }) => {
  const updates = await mockDirectoryUpdates(page)
  updates.generation = '2'
  updates.refreshing = true
  await page.clock.runFor(6000)
  await expect(bodyRows(page)).toHaveCount(3)
  await expect(page.getByRole('status', { name: '目录有更新' })).toHaveCount(0)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await page.getByLabel('选择 保留.mp4', { exact: true }).check()
  const before = await directoryPosition(page),
    lists = updates.requests.list
  updates.generation = '3'
  updates.refreshing = false
  updates.added.push(entry(101, '稍后新增.mp4'))
  await page.clock.runFor(1600)
  await expect.poll(() => updates.requests.list).toBe(lists + 1)
  await expect(page.getByRole('status', { name: '目录有更新' })).toBeVisible()
  await expect(bodyRows(page)).toHaveCount(3)
  await expect(page.getByLabel('选择 保留.mp4', { exact: true })).toBeChecked()
  expect(await directoryPosition(page)).toEqual(before)
  await page.getByRole('button', { name: '更新文件列表', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(4)
  await expect(page.getByRole('status', { name: '目录有更新' })).toHaveCount(0)
  await expect(page.getByLabel('选择 保留.mp4', { exact: true })).toBeChecked()
})

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 }
])
  test(`目录更新浮动提示在${viewport.width === 390 ? '窄屏' : '桌面'}保持列表位置，多次轮询不重建通知`, async ({
    page
  }) => {
    await page.setViewportSize(viewport)
    const initial = Array.from({ length: 40 }, (_, index) => entry(10 + index, `条目_${index}.mp4`))
    const updates = await mockDirectoryUpdates(page, initial)
    await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
    await page.getByLabel('选择 条目_0.mp4', { exact: true }).check()
    await page.evaluate(() => {
      window.scrollTo({ top: 400, behavior: 'instant' })
    })
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(400)
    const before = await directoryPosition(page),
      lists = updates.requests.list
    updates.generation = '2'
    await page.clock.runFor(6000)
    const notice = page.getByRole('status', { name: '目录有更新' })
    await expect(notice).toContainText('目录有更新')
    await expect(notice).toHaveCSS('position', 'fixed')
    expect(await directoryPosition(page)).toEqual(before)
    const noticeElement = await notice.elementHandle(),
      bounds = await notice.boundingBox()
    expect(defined(bounds).x).toBeGreaterThanOrEqual(0)
    expect(defined(bounds).x + defined(bounds).width).toBeLessThanOrEqual(viewport.width)
    expect(defined(bounds).y + defined(bounds).height).toBeLessThanOrEqual(viewport.height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({
      path: `test-results/directory-update-notice-${viewport.width === 390 ? 'mobile' : 'desktop'}.png`
    })

    const dock = page.getByRole('group', { name: '批量操作', exact: true })
    const menu = dock.getByRole('button', { name: '批量操作', exact: true })
    if (viewport.width === 390) await menu.click()
    await dock.getByRole('button', { name: '删除', exact: true }).click({ trial: true })
    if (viewport.width === 390) {
      await page.keyboard.press('Escape')
      await expect(menu).toBeFocused()
    }

    updates.generation = '3'
    const states = updates.requests.state
    await page.clock.runFor(6000)
    await expect.poll(() => updates.requests.state).toBeGreaterThan(states)
    expect(await noticeElement.evaluate((element) => element.isConnected)).toBe(true)
    expect(await directoryPosition(page)).toEqual(before)
    expect(updates.requests.list).toBe(lists)
    await expect(page.getByLabel('选择 条目_0.mp4', { exact: true })).toBeChecked()

    updates.failNextState = true
    await page.clock.runFor(6000)
    const pollError = page
      .getByRole('alert')
      .filter({ hasText: '目录更新检查失败：服务暂时无法完成请求' })
    await expect(pollError).toBeVisible()
    expect(await noticeElement.evaluate((element) => element.isConnected)).toBe(true)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const hiddenRequests = { ...updates.requests }
    await page.clock.runFor(15000)
    expect(updates.requests).toEqual(hiddenRequests)
    expect(await noticeElement.evaluate((element) => element.isConnected)).toBe(true)
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(pollError).toHaveCount(0)
    expect(await noticeElement.evaluate((element) => element.isConnected)).toBe(true)
    expect(await directoryPosition(page)).toEqual(before)

    await notice.getByRole('button', { name: '更新文件列表', exact: true }).click()
    await expect(bodyRows(page)).toHaveCount(initial.length + 1)
    await expect(notice).toHaveCount(0)
    await expect(page.getByLabel('选择 条目_0.mp4', { exact: true })).toBeChecked()
    expect(await directoryPosition(page)).toEqual(before)
    updates.generation = '4'
    await page.clock.runFor(6000)
    await expect(notice).toBeVisible()
    await page.getByRole('button', { name: '批次记录', exact: true }).click()
    await expect(page.getByRole('heading', { name: '批次记录.' })).toBeVisible()
    await expect(notice).toHaveCount(0)
  })

for (const interaction of ['editing', 'media'])
  test(`目录更新保留${interaction === 'editing' ? '未保存的行内编辑' : '正在查看的媒体'}，操作结束后应用新列表`, async ({
    page
  }) => {
    await page.route('**/api/entries/10/video', (route) => route.fulfill({ status: 204 }))
    const updates = await mockDirectoryUpdates(page)
    const editor = page.getByRole('textbox', { name: '编辑 保留.mp4', exact: true })
    if (interaction === 'editing') {
      await page
        .getByRole('button', { name: '双击或按 Enter 重命名 保留.mp4', exact: true })
        .dblclick()
      await editor.fill('未保存的新标题')
    } else {
      await page.getByRole('button', { name: '播放视频 保留.mp4', exact: true }).click()
      await expect(page.getByLabel('视频画面', { exact: true })).toBeVisible()
    }
    const before = await directoryPosition(page),
      lists = updates.requests.list
    updates.generation = '2'
    await page.clock.runFor(6000)
    const notice = page.getByRole('status', { name: '目录有更新' })
    await expect(notice).toHaveCount(1)
    await expect(notice.getByRole('button', { name: '更新文件列表', exact: true })).toBeDisabled()
    expect(updates.requests.list).toBe(lists)
    expect(await directoryPosition(page)).toEqual(before)
    await expect(bodyRows(page)).toHaveCount(2)
    if (interaction === 'editing') {
      await expect(editor).toHaveValue('未保存的新标题')
      await expect(editor).toBeFocused()
      await editor.press('Escape')
    } else {
      await expect(page.getByRole('dialog', { name: '保留.mp4', exact: true })).toBeVisible()
      await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
      await expect(page.getByLabel('视频画面', { exact: true })).toHaveCount(0)
    }
    await notice.getByRole('button', { name: '更新文件列表', exact: true }).click()
    await expect(bodyRows(page)).toHaveCount(3)
    await expect(notice).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '双击或按 Enter 重命名 保留.mp4', exact: true })
    ).toBeVisible()
  })

test('扫描失败和取消反馈清晰，不覆盖尚未保存的扫描间隔', async ({ page }) => {
  let status = {
    ...idleStatus,
    id: 'scan-test',
    status: 'scanning',
    source: 'manual',
    started: '2026-10-03T00:00:00.000Z',
    current_path: 'NAS/目录'
  }
  await page.route('**/api/library/scan', (route) =>
    route.fulfill({
      json: {
        settings: { enabled: true, interval_minutes: 60, targets: [1], excluded_targets: [] },
        status
      }
    })
  )
  await page.route('**/api/library/scan/cancel', (route) => {
    status = { ...status, status: 'cancelled' }
    return route.fulfill({ json: status })
  })
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '后台目录扫描', exact: true }).click()
  const panel = page.getByRole('region', { name: '后台目录扫描', exact: true })
  await expect(panel).toContainText('正在扫描')
  await panel.getByLabel('扫描间隔（分钟）', { exact: true }).fill('120')
  await panel.getByRole('button', { name: '停止扫描', exact: true }).click()
  await expect(panel).toContainText('扫描已停止')
  await expect(panel.getByLabel('扫描间隔（分钟）', { exact: true })).toHaveValue('120')
  await page.route(
    '**/api/library/scan',
    (route) =>
      route.fulfill({
        status: 500,
        json: {
          error: {
            code: 'internal',
            message: 'test failure',
            details: { detail: 'NAS 连接中断' }
          }
        }
      }),
    { times: 1 }
  )
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(panel.getByRole('alert')).toContainText('服务暂时无法完成请求')
  await panel.getByRole('button', { name: '重新读取状态', exact: true }).click()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(panel.getByLabel('扫描间隔（分钟）', { exact: true })).toHaveValue('120')
})

test('扫描中长路径和大计数保持布局，范围整行且窄屏不溢出', async ({ page }) => {
  const longPath = Array(25).fill('很长的媒体文件夹名称').join(' / ')
  const status = {
    ...idleStatus,
    id: 'layout-scan',
    status: 'scanning',
    source: 'manual',
    started: new Date().toISOString(),
    current_path: longPath,
    directories: 2361,
    files: 92426,
    added: 314,
    changed: 4
  }
  await page.route('**/api/library/scan', (route) =>
    route.fulfill({
      json: {
        settings: { enabled: true, interval_minutes: 60, targets: [1], excluded_targets: [] },
        status
      }
    })
  )
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '后台目录扫描', exact: true }).click()
  const panel = page.getByRole('region', { name: '后台目录扫描', exact: true })
  await panel.scrollIntoViewIfNeeded()
  await expect(panel).toContainText('正在扫描')
  const path = panel.getByTitle(longPath, { exact: true })
  await expect(path).toBeVisible()
  await expect(panel.getByRole('button', { name: '停止扫描', exact: true })).toBeEnabled()
  const fields = await panel.locator('.scan-settings-fields').boundingBox()
  const scope = await panel.locator('.scan-settings-scope').boundingBox()
  expect(defined(scope).width).toBeGreaterThan(defined(fields).width * 0.9)
  await panel.screenshot({ path: 'test-results/library-scan-active-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await panel.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const pathBox = await path.boundingBox()
  expect(defined(pathBox).x + defined(pathBox).width).toBeLessThanOrEqual(390)
  await panel.screenshot({ path: 'test-results/library-scan-active-mobile.png' })
})

test('排除目录可多选、取消、移除和保存，两个范围共用弹窗且焦点恢复', async ({ page }) => {
  await login(page)
  const original = (await (await page.request.get('/api/library/scan')).json()).settings
  try {
    await page.getByRole('button', { name: '系统设置', exact: true }).click()
    await page.getByRole('button', { name: '后台目录扫描', exact: true }).click()
    const panel = page.getByRole('region', { name: '后台目录扫描', exact: true })
    const excluded = panel.getByRole('region', { name: '排除目录', exact: true })
    const add = excluded.getByRole('button', { name: '添加排除目录' })
    await expect(excluded).toContainText('未设置排除目录')
    await add.click()
    const dialog = page.getByRole('dialog', { name: '选择排除目录' })
    await dialog.getByLabel('选择 家庭影像', { exact: true }).check()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(excluded.getByRole('listitem')).toHaveCount(0)
    await expect(add).toBeFocused()
    await add.press('Enter')
    await expect(dialog.getByLabel('选择 家庭影像', { exact: true })).not.toBeChecked()
    await dialog.getByLabel('选择 家庭影像', { exact: true }).check()
    await dialog.getByLabel('选择 工作素材', { exact: true }).check()
    await expect(dialog.locator('.modal-footer')).toContainText('已选 2 / 100 · 含子目录')
    await expect(dialog).not.toContainText('确认后加入设置草稿')
    await dialog.getByRole('button', { name: '确认选择', exact: true }).click()
    await expect(excluded.getByRole('listitem')).toHaveCount(2)
    await expect(add).toBeFocused()
    await panel.getByRole('button', { name: '保存扫描设置', exact: true }).click()
    await expect(toasts(page).first()).toContainText('扫描设置已保存')
    await page.reload()
    await expect(excluded.getByRole('listitem')).toHaveCount(2)
    await expect(excluded).toContainText('家庭影像')
    await expect(excluded).toContainText('工作素材')
    await page.screenshot({ path: 'test-results/scan-exclusions-desktop.png', fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await add.click()
    await expect(dialog.getByLabel('选择 家庭影像', { exact: true })).toBeChecked()
    await dialog.getByRole('button', { name: '关闭', exact: true }).focus()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: '确认选择', exact: true })).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await settleAnimations(page)
    await dialog.screenshot({ path: 'test-results/scan-exclude.png', animations: 'disabled' })
    await page.screenshot({ path: 'test-results/scan-exclusions-modal-mobile.png', fullPage: true })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(add).toBeFocused()
    await excluded.getByRole('button', { name: '从排除目录移除 家庭影像', exact: true }).click()
    await excluded.getByRole('button', { name: '从排除目录移除 工作素材', exact: true }).click()
    await panel.getByRole('button', { name: '保存扫描设置', exact: true }).click()
    await expect(toasts(page).first()).toContainText('扫描设置已保存')
    await page.reload()
    await expect(excluded).toContainText('未设置排除目录')
  } finally {
    expect((await page.request.put('/api/library/scan/settings', { data: original })).ok()).toBe(
      true
    )
  }
})

test('目录选择弹窗加载失败可重试，长路径列表在窄屏不溢出', async ({ page }) => {
  await login(page)
  const longPath = Array(20).fill('很长的目录名称').join(' / ')
  await page.route('**/api/library/scan', (route) =>
    route.fulfill({
      json: {
        settings: { enabled: false, interval_minutes: 60, targets: [1], excluded_targets: [987] },
        status: idleStatus,
        directory_paths: { 1: '整个媒体库', 987: longPath }
      }
    })
  )
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '后台目录扫描', exact: true }).click()
  await page.setViewportSize({ width: 320, height: 844 })
  const excluded = page.getByRole('region', { name: '排除目录', exact: true })
  await expect(excluded.getByRole('listitem')).toContainText(longPath)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/scan-exclusions-long-320.png', fullPage: true })
  await page.route(
    '**/api/directories/1/entries?kind=directory*',
    (route) =>
      route.fulfill({
        status: 500,
        json: {
          error: {
            code: 'internal',
            message: 'test failure',
            details: { detail: '测试目录暂时不可用' }
          }
        }
      }),
    { times: 1 }
  )
  await excluded.getByRole('button', { name: '添加排除目录' }).click()
  const dialog = page.getByRole('dialog', { name: '选择排除目录' })
  await expect(dialog.getByRole('alert')).toContainText('服务暂时无法完成请求')
  await expect(dialog.getByText('没有子目录', { exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('选择当前目录', { exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '重试', exact: true }).click()
  await expect(dialog.getByLabel('选择 家庭影像', { exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(excluded.getByRole('listitem')).toContainText(longPath)
})

test('选择排除目录跨页保留勾选，超出上限时底栏禁止确认', async ({ page }) => {
  await login(page)
  await page.goto('/settings/scan')
  await page.getByRole('button', { name: '添加排除目录' }).click()
  const dialog = page.getByRole('dialog', { name: '选择排除目录' })
  await dialog.getByRole('button', { name: '返回定位测试', exact: true }).click()
  const all = dialog.getByRole('button', { name: '全选本页' })
  const next = dialog.getByRole('button', { name: '下页目录' })
  const confirm = dialog.getByRole('button', { name: '确认选择' })
  const footer = dialog.locator('.modal-footer')
  for (const offset of [0, 50]) {
    await expect(
      dialog.getByLabel('选择 目录_' + String(offset).padStart(3, '0'), { exact: true })
    ).toBeVisible()
    await all.click()
    await expect(footer).toContainText('已选 ' + String(offset + 50) + ' / 100')
    await next.click()
  }
  await page.setViewportSize({ width: 320, height: 568 })
  const extra = dialog.getByLabel('选择 目录_100', { exact: true })
  await extra.check()
  await expect(footer.getByRole('alert')).toHaveText('已选 101 个，最多 100 个')
  await expect(confirm).toBeDisabled()
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await extra.uncheck()
  await expect(confirm).toBeEnabled()
  await dialog.getByRole('button', { name: '上页目录' }).click()
  await expect(dialog.getByLabel('选择 目录_050', { exact: true })).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByRole('region', { name: '排除目录', exact: true }).getByRole('listitem')
  ).toHaveCount(0)
})
