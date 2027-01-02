import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { defined, settleAnimations, toasts, warnsOnLeave } from './support'

const pages = [
  { tab: 'processing', field: '同时运行批次上限', label: '保存系统设置', values: ['48', '49'] },
  { tab: 'sampling', field: '每个视频最大帧数', label: '保存抽帧设置', values: ['18', '19'] },
  { tab: 'numbering', field: '图片编号前缀', label: '保存编号规则', values: ['IMG_', 'NEW_'] },
  { tab: 'scan', field: '扫描间隔（分钟）', label: '保存扫描设置', values: ['90', '91'] },
  { tab: 'prompts', field: '固定提示词', label: '保存Prompt配置', values: ['草稿一', '草稿二'] }
] as const

async function scrollToEnd(page: Page) {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight)
  })
}

const saveBar = (page: Page) => page.getByRole('region', { name: '顶部保存栏' })

test.beforeEach(async ({ page }) => {
  const response = await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  expect(response.ok()).toBe(true)
})

// Keep writes local to a single test even when other suites share the fixture server.
async function interceptWrites(page: Page, path: string) {
  const writes: string[] = []
  await page.route('**/api/' + path, (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    const body = defined(route.request().postData())
    writes.push(body)
    return route.fulfill({ contentType: 'application/json', body })
  })
  return writes
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 }
]) {
  test(`五类设置的保存栏、放弃修改和触控布局（${viewport.width}px）`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const item of pages) {
      await page.goto('/settings/' + item.tab)
      const bar = saveBar(page)
      const save = page.getByRole('button', { name: item.label, exact: true })
      const discard = bar.getByRole('button', { name: '放弃修改' })
      const field = page.getByLabel(item.field, { exact: true })
      const original = await field.inputValue()
      await expect(save).toHaveCount(1)
      await expect(save).toBeDisabled()
      await expect(discard).toBeDisabled()
      await expect(bar.getByRole('status')).toHaveText('设置已同步')
      expect(await warnsOnLeave(page)).toBe(false)
      await field.fill(original === item.values[0] ? item.values[1] : item.values[0])
      await expect(save).toBeEnabled()
      expect(await warnsOnLeave(page)).toBe(true)
      await expect(discard).toBeEnabled()
      if (item.tab === 'scan') {
        await expect(bar.getByRole('button', { name: '立即扫描全部范围' })).toBeDisabled()
        await expect(bar).toContainText('保存后可扫描所选范围。')
      }
      await settleAnimations(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      )
      const minimum = viewport.width <= 600 ? 44 : 24
      for (const button of await bar.getByRole('button').all()) {
        const rect = defined(await button.boundingBox())
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(minimum)
        expect(rect.x).toBeGreaterThanOrEqual(0)
        expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width)
      }
      const scope = item.tab === 'scan' ? '.settings-save-bar' : 'main'
      const audit = await new AxeBuilder({ page }).include(scope).analyze()
      expect(
        audit.violations.filter(({ impact }) => impact === 'serious' || impact === 'critical'),
        item.tab
      ).toEqual([])
      await discard.click()
      await expect(field).toHaveValue(original)
      expect(await warnsOnLeave(page)).toBe(false)
      await expect(save).toBeDisabled()
      await expect(discard).toBeDisabled()
    }
  })
}

for (const width of [390, 1440]) {
  test(`滚到底部仍可原地保存，矮屏取消吸顶（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 })
    const writes = await interceptWrites(page, 'system/settings')
    await page.goto('/settings/processing')
    const bar = saveBar(page)
    const cache = page.getByRole('region', { name: '缓存状态' })
    await expect(cache).toBeVisible()
    expect(await cache.evaluate((element) => element.closest('form') === null)).toBe(true)
    expect(await cache.getByRole('button').allTextContents()).toEqual(['清空缓存', '刷新状态'])
    const batch = page.getByLabel('同时运行批次上限', { exact: true })
    await batch.fill('48')
    await page.getByLabel('同时抽帧的视频数', { exact: true }).fill('6')
    await expect(bar.getByRole('status')).toHaveText('有 2 块配置未保存（批次调度、并发抽帧）')
    await settleAnimations(page)
    await scrollToEnd(page)
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0)
    const cacheTop = defined(await cache.boundingBox()).y
    await expect(bar).toBeInViewport({ ratio: 1 })
    expect(Math.abs(defined(await bar.boundingBox()).y)).toBeLessThan(1)
    const save = bar.getByRole('button', { name: '保存系统设置' })
    await save.click()
    await expect(toasts(page).first()).toContainText('设置已保存')
    expect(writes).toHaveLength(1)
    expect(JSON.parse(defined(writes[0]))).toMatchObject({
      running_batch_limit: 48,
      extract_workers: 6
    })
    expect(Math.abs(defined(await cache.boundingBox()).y - cacheTop)).toBeLessThan(2)
    await batch.fill('52')
    await bar.getByRole('button', { name: '放弃修改' }).click()
    await expect(batch).toHaveValue('48')
    await page.setViewportSize({ width, height: 500 })
    await expect(bar).toHaveCSS('position', 'static')
    await scrollToEnd(page)
    await expect(bar).not.toBeInViewport()
  })
}

test('保存期间关闭标签页会提示，选择留下后保存完成并解除保护', async ({ page }) => {
  await page.goto('/settings/prompts')
  const field = page.getByLabel('固定提示词', { exact: true })
  const bar = saveBar(page)
  const draft = '验证保存期间保留草稿'
  await field.fill(draft)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/prompts/fixed', async (route) => {
    await gate
    await route.fulfill({ json: route.request().postDataJSON() })
  })
  try {
    const request = page.waitForRequest('**/api/prompts/fixed')
    await bar.getByRole('button', { name: '保存Prompt配置' }).click()
    await request
    await expect(field).toBeDisabled()
    const [dialog] = await Promise.all([
      page.waitForEvent('dialog', { timeout: 5000 }),
      page.close({ runBeforeUnload: true })
    ])
    await dialog.dismiss()
    expect(dialog.type()).toBe('beforeunload')
    await expect(field).toHaveValue(draft)
  } finally {
    release()
  }
  await expect(bar.getByRole('status')).toHaveText('设置已同步')
  expect(await warnsOnLeave(page)).toBe(false)
})

test('计划、模型和提示词编辑器只在内容改变时提醒离开', async ({ page }) => {
  for (const [path, button, label] of [
    ['/plans', '新建自动计划', '计划名称'],
    ['/settings/models', '新增配置', '配置名称'],
    ['/settings/prompts', '新增提示词', '提示词名称']
  ] as const) {
    await page.goto(path)
    await page.getByRole('button', { name: button, exact: true }).click()
    const editor =
      path === '/settings/prompts'
        ? page.getByRole('form', { name: button })
        : page.getByRole('dialog')
    const field = editor.getByLabel(label, { exact: true })
    const initial = await field.inputValue()
    expect(await warnsOnLeave(page), label).toBe(false)
    await field.fill('尚未保存的名称')
    expect(await warnsOnLeave(page), label).toBe(true)
    await field.fill(initial)
    expect(await warnsOnLeave(page), label).toBe(false)
  }
})

test('抽帧下拉可覆盖保存栏，滚动到底部仍能直接保存', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  const writes = await interceptWrites(page, 'sampling')
  await page.goto('/settings/sampling')
  const strategy = page.getByRole('combobox', { name: '抽帧策略' })
  await strategy.click()
  await settleAnimations(page)
  await strategy.evaluate((element) => {
    window.scrollBy(0, element.getBoundingClientRect().bottom - 8)
  })
  const option = page.getByRole('option', { name: '按视频时长', exact: true })
  const bar = saveBar(page)
  await expect
    .poll(async () => defined(await option.boundingBox()).y)
    .toBeLessThan(defined(await bar.boundingBox()).height)
  await option.click()
  await page.getByLabel('每个视频最大帧数', { exact: true }).fill('21')
  await scrollToEnd(page)
  await expect(bar).toBeInViewport({ ratio: 1 })
  expect(Math.abs(defined(await bar.boundingBox()).y)).toBeLessThan(1)
  await bar.getByRole('button', { name: '保存抽帧设置' }).click()
  await expect(bar.getByRole('status')).toHaveText('设置已同步')
  expect(writes).toHaveLength(1)
})

test('快捷键走表单校验，失败保留草稿并在保存栏内提示', async ({ page }) => {
  const writes = await interceptWrites(page, 'sampling')
  await page.goto('/settings/sampling')
  const frames = page.getByLabel('每个视频最大帧数', { exact: true })
  const bar = saveBar(page)
  await frames.fill('99')
  await page.keyboard.press('Control+s')
  await expect(frames).toBeFocused()
  expect(writes).toHaveLength(0)
  await frames.fill('17')
  await page.route(
    '**/api/sampling',
    (route) =>
      route.fulfill({
        status: 400,
        json: {
          error: {
            code: 'invalid_argument',
            details: { fields: [{ path: 'sampling.max_frames', reason: 'out_of_range' }] }
          }
        }
      }),
    { times: 1 }
  )
  await scrollToEnd(page)
  await page.keyboard.press('Meta+s')
  await expect(bar.getByRole('alert')).toContainText('1–32')
  await expect(bar.getByRole('alert')).toBeInViewport()
  await expect(frames).toBeFocused()
  await expect(frames).toHaveAccessibleDescription(/1.*32/)
  await expect(frames).toHaveValue('17')
  expect(await warnsOnLeave(page)).toBe(true)
  await expect(toasts(page)).toHaveCount(0)
  await bar.getByRole('button', { name: '放弃修改' }).click()
  await expect(frames).not.toHaveAttribute('aria-invalid')
  await expect(bar.getByRole('alert')).toHaveCount(0)
  for (const [key, value] of [
    ['Control+s', '15'],
    ['Meta+s', '14']
  ] as const) {
    await frames.fill(value)
    await page.keyboard.press(key)
    await expect(bar.getByRole('status')).toHaveText('设置已同步')
    expect(JSON.parse(defined(writes.at(-1)))).toMatchObject({
      sampling: { max_frames: Number(value) }
    })
  }
  expect(writes).toHaveLength(2)
})

test('离开确认支持继续编辑、保存并切换和放弃并切换', async ({ page }) => {
  const writes = await interceptWrites(page, 'numbering/settings')
  await page.goto('/settings/numbering')
  const prefix = page.getByLabel('图片编号前缀', { exact: true })
  await prefix.fill('EXAMPLE_')
  const target = page.getByRole('button', { name: '后台目录扫描', exact: true })
  const dialog = page.getByRole('dialog', { name: '有未保存的修改' })
  await target.click()
  await expect(dialog.locator('.dialog-target')).toHaveText('编号规则')
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/settings-unsaved.png', animations: 'disabled' })
  await dialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(target).toBeFocused()
  await expect(prefix).toHaveValue('EXAMPLE_')
  await target.click()
  await dialog.getByRole('button', { name: '保存并切换' }).click()
  await expect(page).toHaveURL(/\/settings\/scan$/)
  expect(writes).toHaveLength(1)
  await page.getByLabel('扫描间隔（分钟）', { exact: true }).fill('123')
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await expect(dialog.locator('.dialog-target')).toHaveText('后台目录扫描')
  await page.setViewportSize({ width: 320, height: 568 })
  await settleAnimations(page)
  await dialog.screenshot({
    path: 'test-results/settings-unsaved-mobile.png',
    animations: 'disabled'
  })
  for (const button of await dialog.locator('.modal-footer button').all())
    await expect(button).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await dialog.getByRole('button', { name: '放弃并切换' }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
  await expect(saveBar(page)).toHaveCount(0)
})
