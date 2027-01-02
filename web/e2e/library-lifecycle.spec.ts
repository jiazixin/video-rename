import { test, expect, type Page } from '@playwright/test'
import { bodyRows, settleAnimations } from './support'

const entry = (id: number, name: string, kind = 'file') => ({
  id,
  parent: 1,
  name,
  kind,
  size_bytes: 1024,
  mtime: '2026-10-01T00:00:00.000Z',
  etag: '"v1"',
  version: 1,
  processed: '',
  restore_id: 0,
  task_status: ''
})
const rows = [
  entry(10, 'first.wav'),
  entry(11, 'second.wav'),
  entry(12, 'first.png'),
  entry(13, 'second.png'),
  entry(14, 'delete.txt')
]
function directoryPage(items = rows, id = 1) {
  return {
    offset: 0,
    limit: 100,
    total: items.length,
    items,
    generation: '1',
    refreshing: false,
    refreshed: '',
    directory: entry(id, '媒体库', 'directory'),
    breadcrumbs: []
  }
}
async function login(page: Page) {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '批次记录.' })).toBeVisible()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
}
async function mockLibrary(page: Page, items = rows) {
  await page.route('**/api/directories/*/entries?*', (route) =>
    route.fulfill({ json: directoryPage(items) })
  )
  await page.route('**/api/entries/status?*', (route) => route.fulfill({ json: { items } }))
}
async function leaveLibrary(page: Page) {
  await page.goBack()
  await expect(page.getByRole('heading', { name: '批次记录.' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden')
}
async function settleUI(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            resolve()
          })
        )
      )
  )
}

for (const failed of [false, true])
  test(`关闭后重开同一条目历史忽略旧的${failed ? '错误' : '成功'}响应`, async ({ page }) => {
    await mockLibrary(page)
    await login(page)
    let release!: () => void
    const delayed = new Promise<void>((resolve) => {
      release = resolve
    })
    let requests = 0
    const records = (id: number, name: string) => [
      {
        id,
        source: 'manual',
        status: 'completed',
        old_name: 'original.txt',
        new_name: name,
        created: '2026-10-01T00:00:00.000Z'
      }
    ]
    await page.route('**/api/entries/14/history', async (route) => {
      const request = ++requests
      if (request === 1) {
        await delayed
        await route.fulfill(
          failed
            ? {
                status: 500,
                json: {
                  error: {
                    code: 'internal',
                    message: 'test failure',
                    details: { detail: '旧历史读取失败' }
                  }
                }
              }
            : { json: { items: records(1, '旧历史.txt') } }
        )
      } else await route.fulfill({ json: { items: records(2, '新历史.txt') } })
    })
    try {
      await page.getByRole('button', { name: '历史 delete.txt', exact: true }).click()
      await expect.poll(() => requests).toBe(1)
      const cancelled = page.waitForEvent('requestfailed', {
        predicate: (request) => request.url().endsWith('/api/entries/14/history')
      })
      await page
        .getByRole('dialog', { name: '命名历史' })
        .getByRole('button', { name: '关闭', exact: true })
        .last()
        .click()
      await cancelled
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.getByRole('button', { name: '历史 delete.txt', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '命名历史' })
      await expect(dialog).toContainText('新历史.txt')
      release()
      await settleUI(page)
      await expect(dialog).toContainText('新历史.txt')
      await expect(dialog.getByText('旧历史.txt')).toHaveCount(0)
      await expect(dialog.getByRole('alert')).toHaveCount(0)
    } finally {
      release()
    }
  })

for (const batch of [false, true])
  test(`${batch ? '批量' : '单项'}删除确认框在离开文件目录时关闭`, async ({ page }) => {
    await mockLibrary(page)
    await login(page)
    if (batch) {
      await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
      await page.getByLabel('选择 delete.txt', { exact: true }).check()
      await page
        .getByRole('group', { name: '批量操作' })
        .getByRole('button', { name: '删除', exact: true })
        .click()
    } else {
      await page.getByRole('button', { name: '删除 delete.txt', exact: true }).click()
    }
    await expect(page.getByRole('dialog')).toBeVisible()
    await leaveLibrary(page)
    await page.getByRole('button', { name: '文件目录', exact: true }).click()
    await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

test('单类编号记录在离开文件目录时关闭', async ({ page }) => {
  await mockLibrary(page)
  await page.route('**/api/directories/*/numberings?*', (route) =>
    route.fulfill({ json: { items: [] } })
  )
  await login(page)
  await page
    .getByRole('group', { name: '类型筛选' })
    .getByRole('button', { name: '图片', exact: true })
    .click()
  await page.getByRole('button', { name: '编号记录', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '图片编号记录' })).toBeVisible()
  await leaveLibrary(page)
})

test('音频弹窗使用自己的宽度', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mockLibrary(page)
  await login(page)
  await page.getByRole('button', { name: '播放音频 first.wav', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'first.wav', exact: true })
  await expect(dialog).toBeVisible()
  expect(await dialog.evaluate((el) => getComputedStyle(el).width)).toBe('860px')
  await expect(dialog.getByRole('button', { name: /02.*second\.wav.*1\.0 KiB/ })).toBeVisible()
})

test('浅色媒体窗口在窄屏保留扩展名、图片操作和关闭按钮', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const name = '沿海旅行记录_夏天的海岸线与灯塔_傍晚的列车_原始图片_0001.png'
  const items = [entry(12, name), entry(13, 'second.png')]
  await page.route('**/api/directories/*/entries?*', (route) =>
    route.fulfill({ json: directoryPage(items) })
  )
  await page.route('**/api/entries/status?*', (route) => route.fulfill({ json: { items } }))
  await page.route('**/api/entries/*/image', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="teal"/></svg>'
    })
  )
  await login(page)
  await page.getByRole('button', { name: '预览图片 ' + name, exact: true }).click()
  const dialog = page.getByRole('dialog', { name })
  await expect(dialog).toBeFocused()
  await expect(dialog).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(dialog.getByText('1 / 2', { exact: true })).toBeVisible()
  const extension = dialog.getByText('.png', { exact: true })
  await expect(extension).toBeInViewport({ ratio: 1 })
  expect(
    await extension.evaluate((el) => el.getClientRects().length === 1 && el.clientHeight < 30)
  ).toBe(true)
  await expect(dialog.getByRole('button', { name: '关闭' })).toBeInViewport({ ratio: 1 })
  const image = dialog.getByRole('img', { name })
  await expect(image).toBeVisible()
  await dialog.getByRole('button', { name: '旋转' }).click()
  await expect
    .poll(() =>
      image.evaluate((el) => {
        const box = el.getBoundingClientRect(),
          stage = el.parentElement?.getBoundingClientRect()
        return (
          stage && Math.abs(box.width - stage.width) < 1 && Math.abs(box.height - stage.height) < 1
        )
      })
    )
    .toBe(true)
  await dialog.getByRole('button', { name: '放大' }).click()
  await expect(dialog.getByText('150%')).toBeVisible()
  await dialog.getByRole('button', { name: '适应窗口' }).click()
  await expect(dialog.getByText('100%')).toBeVisible()
})

test('音频横屏可直接操作，列表为空和加载失败分开显示', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 })
  await mockLibrary(page)
  await login(page)
  for (const failed of [false, true]) {
    await page.route('**/api/directories/*/entries?*', (route) => {
      if (new URL(route.request().url()).searchParams.get('kind') !== 'audio')
        return route.fallback()
      return failed
        ? route.fulfill({ status: 400, json: { code: 'invalid_argument' } })
        : route.fulfill({ json: directoryPage([]) })
    })
    await page.getByRole('button', { name: '播放音频 first.wav', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'first.wav' })
    await expect(dialog.getByText(failed ? /同目录列表读取失败/ : /没有其他音频/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: '下一首' })).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('slider', { name: '音量' })).toBeInViewport({ ratio: 1 })
    await dialog.getByRole('button', { name: '关闭' }).click()
    await expect(dialog).toHaveCount(0)
  }
})

test('关闭后重开音频不会被旧的下一首响应切换', async ({ page }) => {
  await mockLibrary(page)
  await login(page)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  let requested = false
  await page.route('**/api/directories/*/entries?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('kind') === 'audio') {
      requested = true
      await delayed
      await route.fulfill({ json: directoryPage(rows.slice(0, 2)) })
    } else await route.fulfill({ json: directoryPage() })
  })
  try {
    await page.getByRole('button', { name: '播放音频 first.wav', exact: true }).click()
    await page.getByRole('button', { name: '下一首', exact: true }).click()
    await expect.poll(() => requested).toBe(true)
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('button', { name: '播放音频 first.wav', exact: true }).click()
    await expect(page.getByRole('button', { name: '下一首', exact: true })).toBeEnabled()
    const response = page.waitForResponse(
      (r) => new URL(r.url()).searchParams.get('kind') === 'audio'
    )
    release()
    await (await response).finished()
    await settleUI(page)
    await expect(page.getByRole('dialog', { name: 'first.wav', exact: true })).toBeVisible()
    await expect(
      page.getByRole('dialog').getByLabel('音频播放器', { exact: true })
    ).toHaveAttribute('src', '/api/entries/10/audio')
  } finally {
    release()
  }
})

test('关闭图片取消旧的下一张请求，重开保持当前选择', async ({ page }) => {
  await mockLibrary(page)
  await login(page)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  let requested = false
  await page.route('**/api/entries/*/image-neighbor?*', async (route) => {
    requested = true
    await delayed
    await route.fulfill({ json: rows[3] })
  })
  try {
    await page.getByRole('button', { name: '预览图片 first.png', exact: true }).click()
    await page.getByRole('button', { name: '下一张图片', exact: true }).click()
    await expect.poll(() => requested).toBe(true)
    const cancelled = page.waitForEvent('requestfailed', {
      predicate: (request) => request.url().includes('/image-neighbor?')
    })
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
    await cancelled
    await page.getByRole('button', { name: '预览图片 first.png', exact: true }).click()
    await expect(page.getByRole('button', { name: '下一张图片', exact: true })).toBeEnabled()
    release()
    await settleUI(page)
    await expect(page.getByRole('dialog', { name: 'first.png', exact: true })).toBeVisible()
  } finally {
    release()
  }
})

test('目录选择器忽略已离开目录的迟到错误', async ({ page }) => {
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  let requested = false
  await page.route('**/api/directories/*/entries?*', async (route) => {
    if (route.request().url().includes('/directories/2/')) {
      requested = true
      await delayed
      await route.fulfill({
        status: 500,
        json: {
          error: {
            code: 'internal',
            message: 'test failure',
            details: { detail: '旧目录读取失败' }
          }
        }
      })
    } else await route.fulfill({ json: directoryPage([entry(2, '子目录', 'directory')]) })
  })
  try {
    await login(page)
    await page.getByRole('button', { name: '计划管理', exact: true }).click()
    await page.getByRole('button', { name: '新建手动计划', exact: true }).click()
    const picker = page.getByRole('dialog')
    await picker.getByRole('button', { name: '子目录', exact: true }).click()
    await expect.poll(() => requested).toBe(true)
    const cancelled = page.waitForEvent('requestfailed', {
      predicate: (request) => request.url().includes('/directories/2/entries?')
    })
    await picker.getByRole('button', { name: '媒体库', exact: true }).click()
    await cancelled
    await expect(picker.getByRole('button', { name: '全选本页', exact: true })).toBeEnabled()
    release()
    await settleUI(page)
    await expect(picker.getByText('旧目录读取失败')).toHaveCount(0)
    await expect(picker.getByRole('button', { name: '全选本页', exact: true })).toBeEnabled()
  } finally {
    release()
  }
})

test('窄屏删除长文件名和路径可换行，取消后焦点回到删除按钮', async ({ page }) => {
  const file = entry(14, 'recording'.repeat(23) + '.mp4')
  const parent = 'archive'.repeat(30)
  await page.route('**/api/directories/*/entries?*', (route) =>
    route.fulfill({
      json: { ...directoryPage([file]), breadcrumbs: [{ id: 1, name: parent }] }
    })
  )
  await page.route('**/api/entries/status?*', (route) => route.fulfill({ json: { items: [file] } }))
  await login(page)
  const trigger = page.getByRole('button', { name: `删除 ${file.name}`, exact: true })
  await trigger.click()
  await page.setViewportSize({ width: 320, height: 568 })
  const dialog = page.getByRole('dialog', { name: '删除文件', exact: true })
  await expect(dialog).toContainText(file.name)
  await expect(dialog).toContainText(parent)
  await expect(dialog.getByRole('button', { name: '确认永久删除' })).toBeInViewport({ ratio: 1 })
  const content = dialog.locator('.modal-content')
  expect(await content.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('离开文件目录后批量删除的迟到失败不会重新弹框', async ({ page }) => {
  await mockLibrary(page)
  await login(page)
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  let requested = false
  await page.route('**/api/entries/14', async (route) => {
    requested = true
    await delayed
    await route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'internal',
          message: 'test failure',
          details: { detail: '模拟删除失败' }
        }
      }
    })
  })
  try {
    await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
    await page.getByLabel('选择 delete.txt', { exact: true }).check()
    await page
      .getByRole('group', { name: '批量操作' })
      .getByRole('button', { name: '删除', exact: true })
      .click()
    await page.getByRole('button', { name: '确认永久删除', exact: true }).click()
    await expect.poll(() => requested).toBe(true)
    const cancelled = page.waitForEvent('requestfailed', {
      predicate: (request) => request.url().endsWith('/api/entries/14')
    })
    await leaveLibrary(page)
    await cancelled
    release()
    await settleUI(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    release()
  }
})

test('离开文件目录后超过100个目标的标记仍完整提交', async ({ page }) => {
  const entries = Array.from({ length: 101 }, (_, i) => entry(100 + i, `image-${i}.png`))
  await page.route('**/api/directories/*/entries?*', (route) => {
    const limit = Number(new URL(route.request().url()).searchParams.get('limit'))
    return route.fulfill({
      json: { ...directoryPage(entries.slice(0, limit)), total: entries.length }
    })
  })
  await page.route('**/api/entries/status?*', (route) =>
    route.fulfill({ json: { items: entries } })
  )
  await login(page)
  await page.getByRole('combobox', { name: '每页条目数', exact: true }).click()
  await page.getByRole('option', { name: '200 项 / 页', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(101)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await page.getByRole('button', { name: '全选本页', exact: true }).click()
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
      release = resolve
    }),
    groups: number[][] = []
  await page.route('**/api/entries/processed', async (route) => {
    const body = route.request().postDataJSON()
    groups.push(body.targets)
    expect(body.marked).toBe(true)
    if (groups.length === 1) await delayed
    await route.fulfill({
      json: {
        key: route.request().headers()['idempotency-key'],
        status: 'completed',
        changed: body.targets.length,
        unchanged: 0,
        failed: 0,
        interrupted: false,
        failures: []
      }
    })
  })
  try {
    await page
      .getByRole('group', { name: '批量操作' })
      .getByRole('button', { name: '标记已处理', exact: true })
      .click()
    await page.getByRole('button', { name: '确认标记', exact: true }).click()
    await expect.poll(() => groups.length).toBe(1)
    await leaveLibrary(page)
    release()
    await expect.poll(() => groups.flat()).toEqual(entries.map((e) => e.id))
    expect(groups.map((group) => group.length)).toEqual([100, 1])
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    release()
  }
})

test('命名历史按时间显示新旧名称，区分还原与失败并加载更多', async ({ page }) => {
  const name = '海边日落.mp4'
  await mockLibrary(page, [entry(17, name)])
  await login(page)
  const base = { status: 'committed', source: 'manual', old_name: '海边散步.mp4', new_name: name }
  const records = [
    { ...base, id: 4, created: '2026-12-30T11:54:03Z' },
    {
      ...base,
      id: 3,
      created: '2026-12-30T11:53:25Z',
      source: 'restore',
      old_name: '冬日海岸.mp4',
      new_name: base.old_name
    },
    {
      ...base,
      id: 2,
      created: '2026-12-30T11:51:40Z',
      source: 'automatic',
      old_name: base.old_name,
      new_name: '冬日海岸.mp4',
      undone: true
    },
    {
      ...base,
      id: 1,
      created: '2026-12-30T11:50:00Z',
      new_name: '海岸.mp4',
      status: 'failed',
      error: { code: 'rename_conflict' }
    }
  ]
  const longName = 'footage'.repeat(27) + '.mp4'
  await page.route('**/api/entries/17/history*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor')
    return route.fulfill({
      json:
        cursor === '1'
          ? {
              items: [
                { ...base, id: 0, status: 'review', old_name: longName, new_name: base.old_name }
              ]
            }
          : { items: records, next_cursor: '1' }
    })
  })
  const trigger = page.getByRole('button', { name: '历史 ' + name, exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '命名历史' })
  const items = dialog.getByRole('listitem')
  await expect(items).toHaveCount(4)
  await expect(items.nth(0)).toContainText('成功')
  await expect(items.nth(0).locator('bdi')).toHaveText([base.old_name, name])
  await expect(items.nth(1)).toContainText('还原')
  await expect(items.nth(2)).toContainText('已还原')
  await expect(items.nth(3)).toContainText('失败')
  await expect(items.nth(3)).toContainText('拟用')
  await expect(items.nth(3)).toContainText('目标已存在')
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/naming-history.png', animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(dialog.getByRole('button', { name: '关闭' })).toBeInViewport()
  await dialog.screenshot({
    path: 'test-results/naming-history-mobile.png',
    animations: 'disabled'
  })
  await dialog.getByRole('button', { name: '加载更多' }).click()
  await expect(items).toHaveCount(5)
  await expect(items.last()).toContainText(longName)
  await expect(items.last()).toContainText('待核对')
  expect(
    await dialog.locator('.modal-content').evaluate((el) => el.scrollWidth <= el.clientWidth)
  ).toBe(true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('命名历史区分加载、出错和空记录，失败可重试', async ({ page }) => {
  await mockLibrary(page)
  await login(page)
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let retry = false
  await page.route('**/api/entries/14/history', async (route) => {
    await pending
    if (retry) return route.fulfill({ json: { items: [] } })
    return route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
  })
  await page.getByRole('button', { name: '历史 delete.txt', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '命名历史' })
  try {
    await expect(dialog.getByRole('status')).toHaveText('加载中…')
  } finally {
    release()
  }
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog).not.toContainText('暂无记录')
  retry = true
  await dialog.getByRole('button', { name: '重试' }).click()
  await expect(dialog).toContainText('暂无记录')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})
