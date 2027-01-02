import { bodyRows, defined, pageReadout, settleAnimations } from './support'
import { test, expect, type Page } from '@playwright/test'

async function openHistory({
  page,
  longContent = false,
  modelSources = false
}: {
  page: Page
  longContent?: boolean
  modelSources?: boolean
}) {
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 1,
            title: '原模型',
            base_url: 'https://primary.invalid',
            ready: true,
            is_default: true,
            body: '原提示词'
          },
          {
            id: 2,
            title: '备用模型',
            base_url: 'https://backup.invalid',
            ready: true,
            is_default: false,
            body: '新提示词'
          }
        ]
      }
    })
  )
  await page.route('**/api/logs/retry-scope', (route) =>
    route.fulfill({ json: { rename_only: false } })
  )
  await page.route('**/api/logs/batches', (route) => route.fulfill({ json: { items: [7] } }))
  await page.route('**/api/logs?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    const limit = Number(params.get('limit')) || 50
    const category = params.get('category'),
      index = Math.floor(Number(params.get('offset') || 0) / limit) + 1 || 1
    const items = Array.from({ length: 4 }, (_, i) => ({
      id: 10 - i,
      entry: 10 - i,
      category,
      action: 'automatic',
      can_restore: category === 'success' && modelSources && i < 3,
      has_request: true,
      has_response: true,
      has_processing_log: false,
      run: 7,
      old_path: longContent
        ? `素材库/旅行记录/2026年秋天/片段${10 - i}_` + '山间晨雾与日出'.repeat(8) + '.mp4'
        : `目录/片段${10 - i}.mp4`,
      new_path: longContent
        ? '素材库/旅行记录/2026年秋天/' + '秋日清晨山间云海与日出'.repeat(8) + '.mp4'
        : '新名称.mp4',
      model_config_title: '原模型',
      model: 'vision-test',
      tokens: 123456,
      token_estimated: true,
      error:
        category === 'failure'
          ? { code: 'title_invalid', details: { reason: 'multiline' } }
          : undefined,
      created: '2026-09-30T08:00:00.000Z'
    }))
    if (modelSources) {
      Object.assign(defined(items[0]), { model_source: 'primary', operation: 110 })
      Object.assign(defined(items[1]), {
        model_source: 'fallback',
        model_config_title: '备用模型',
        model: 'fallback-vision',
        operation: 109
      })
      Object.assign(defined(items[2]), { model_source: 'unknown', operation: 108 })
      Object.assign(defined(items[3]), {
        action: 'manual',
        has_request: false,
        has_response: false,
        model_config_title: '',
        model: ''
      })
    }
    const source = params.get('model_source')
    const filtered = source
      ? items.filter((item) => 'model_source' in item && item.model_source === source)
      : items
    return route.fulfill({
      json: {
        items: filtered,
        retryable_total: category === 'failure' ? 249 : 0,
        total: source ? filtered.length : 251,
        offset: (index - 1) * limit,
        limit
      }
    })
  })
  await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  await page.goto('/history')
  await expect(page.getByRole('heading', { name: '运行记录.' })).toBeVisible()
  await expect(page.getByText('共 251 项 · 4 项 / 当前页')).toBeVisible()
}

test('空分类禁用清除记录，筛选零匹配仍能核对该分类的全部记录', async ({ page }) => {
  await page.route('**/api/logs?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const total = query.get('category') === 'failure' && !query.get('q') ? 1 : 0
    return route.fulfill({ json: { items: [], total, retryable_total: 0, offset: 0, limit: 50 } })
  })
  await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  await page.goto('/history')
  const clear = page.getByRole('button', { name: '清除记录', exact: true })
  await expect(page.getByRole('heading', { name: '还没有成功记录' })).toBeVisible()
  await expect(clear).toBeDisabled()
  await page.goto('/history?category=failure&q=missing')
  await expect(page.getByRole('heading', { name: '没有符合条件的记录' })).toBeVisible()
  await expect(clear).toBeEnabled()
  await clear.click()
  const dialog = page.getByRole('dialog', { name: '清除运行记录' })
  await expect(dialog.getByRole('radio', { name: /全部记录.*1 条/ })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: '确认清除' })).toBeDisabled()
})

test('清除总数读取失败可重试，窄屏确认保留分类和焦点', async ({ page }) => {
  await openHistory({ page })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.route(
    '**/api/logs?*',
    (route) =>
      route.fulfill({
        status: 500,
        json: { error: { code: 'internal' } }
      }),
    { times: 1 }
  )
  const trigger = page.getByRole('button', { name: '清除记录', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '清除运行记录' })
  const all = dialog.getByRole('radio', { name: /^全部记录/ })
  await expect(all).toBeDisabled()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await dialog.getByRole('alert').getByRole('button', { name: '重试' }).click()
  await expect(all).toBeEnabled()
  await expect(all).not.toBeChecked()
  await dialog.getByText('全部记录 251 条').click()
  await expect(all).toBeChecked()
  await expect(dialog.getByRole('button', { name: '清除全部（251 条）' })).toBeInViewport()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('模型配置列直接区分主模型和兜底模型，详情说明来源，缺失记录和手动操作不误判', async ({
  page
}) => {
  await openHistory({ page: page, longContent: false, modelSources: true })
  const table = page.getByRole('table')
  for (const category of ['成功记录', '失败记录']) {
    await page.getByRole('button', { name: category, exact: true }).click()
    const rows = bodyRows(table).filter({
      has: page.getByRole('button', { name: '详情', exact: true })
    })
    await expect(rows.nth(0).getByRole('note')).toHaveText('主模型')
    await expect(rows.nth(1).getByText('备用模型', { exact: true })).toBeVisible()
    await expect(rows.nth(1).getByRole('note')).toHaveText('兜底模型')
    await expect(rows.nth(1).getByRole('note')).toHaveAccessibleName(
      category === '成功记录' ? '本次标题由兜底模型生成' : '最后一次模型请求使用兜底模型'
    )
    await expect(rows.nth(2).getByRole('note')).toHaveText('未记录')
    await expect(rows.nth(2).getByRole('note')).toHaveAccessibleName(/无法确认实际模型来源/)
    await expect(rows.nth(3).getByRole('note')).toHaveCount(0)
    await page.screenshot({
      path: `test-results/history-model-source-${category}.png`,
      fullPage: true
    })
    await rows
      .filter({ has: page.getByRole('note').filter({ hasText: '兜底模型' }) })
      .getByRole('button', { name: '详情', exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: '运行记录详情', exact: true })
    await expect(dialog.getByText('备用模型', { exact: true })).toBeVisible()
    await expect(dialog).not.toContainText('操作已成功完成')
    await expect(dialog).not.toContainText('仅最近一次')
    await settleAnimations(page)
    await dialog.screenshot({
      path: 'test-results/log-' + (category === '成功记录' ? 'success' : 'failure') + '.png',
      animations: 'disabled'
    })
    await expect(dialog.getByRole('note')).toHaveText('兜底模型')
    await expect(dialog.getByText('fallback-vision', { exact: true })).toBeVisible()
    await expect(
      dialog.getByText(category === '成功记录' ? '模型来源' : '最后请求来源', { exact: true })
    ).toBeVisible()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  }
  await page.getByRole('button', { name: '成功记录', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(table.getByRole('note')).toHaveText(['主模型', '兜底模型', '未记录'])
  await page.screenshot({ path: 'test-results/history-model-source-mobile.png', fullPage: true })
})

test('成功记录按实际模型来源筛选，换筛选清空选择并回到第一页', async ({ page }) => {
  await openHistory({ page: page, longContent: false, modelSources: true })
  await page.getByRole('button', { name: '下一页运行记录', exact: true }).click()
  await expect(pageReadout(page.getByLabel('分页导航'))).toHaveText(/^2\//)
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择记录 10', exact: true }).check()
  await expect(page.getByRole('button', { name: '重新命名所选', exact: true })).toBeEnabled()
  const source = page.getByRole('combobox', { name: '模型来源', exact: true })
  for (const [label, value] of [
    ['兜底模型', 'fallback'],
    ['主模型', 'primary'],
    ['来源未记录', 'unknown']
  ] as const) {
    await source.click()
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/api/logs?') &&
        new URL(r.url()).searchParams.get('model_source') === value
    )
    await page.getByRole('option', { name: label, exact: true }).click()
    const params = new URL((await response).url()).searchParams
    expect(params.get('category')).toBe('success')
    expect(String(Math.floor(Number(params.get('offset') || 0) / 100) + 1)).toBe('1')
    await expect(pageReadout(page.getByLabel('分页导航'))).toHaveText(/^1\//)
    await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 0 项')
    await expect(page.getByRole('button', { name: '重新命名所选', exact: true })).toBeDisabled()
    await expect(page.getByRole('note')).toHaveText([label === '来源未记录' ? '未记录' : label])
  }
  await page.screenshot({ path: 'test-results/history-model-source-filter.png', fullPage: true })
})

test('成功记录仅重试所选结果，确认说明保护标记和历史保留，取消不提交', async ({ page }) => {
  await openHistory({ page: page, longContent: false, modelSources: true })
  await page.getByRole('combobox', { name: '模型来源', exact: true }).click()
  await page.getByRole('option', { name: '兜底模型', exact: true }).click()
  await expect(page.getByRole('note')).toHaveText(['兜底模型'])
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择记录 9', exact: true }).check()
  let calls = 0
  await page.route('**/api/logs/retry', (route) => {
    calls++
    expect(route.request().postDataJSON()).toMatchObject({
      category: 'success',
      ids: [9],
      model_config_id: 2
    })
    expect(route.request().postDataJSON()).not.toHaveProperty('all')
    return route.fulfill({ json: { accepted: [9], runs: [500], errors: [], skipped: 0 } })
  })
  await page.route('**/api/runs/500', (route) =>
    route.fulfill({ json: { id: 500, status: 'completed' } })
  )
  await page.route('**/api/system/settings', (route) =>
    route.fulfill({
      json: { settings: { retry_enabled: true, fallback_model_id: 2 } }
    })
  )
  await page.getByRole('button', { name: '重新命名所选', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: '重新命名', exact: true })
  await expect(dialog).toContainText('保留已处理标记和原成功记录')
  await expect(dialog).toContainText('主机 · primary.invalid')
  await expect(dialog).toContainText('兜底 · backup.invalid')
  await expect(dialog.getByText('原提示词', { exact: true })).toBeHidden()
  await dialog.getByText('提示词', { exact: true }).click()
  await expect(dialog.getByText('原提示词', { exact: true })).toBeVisible()
  await expect(dialog.getByText('新提示词', { exact: true })).toBeVisible()
  await expect(dialog).not.toContainText('使用所选模型配置的最新设置')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(calls).toBe(0)
  await expect(page.getByRole('checkbox', { name: '选择记录 9', exact: true })).toBeChecked()
  await page.getByRole('button', { name: '批量重新命名（1）', exact: true }).click()
  dialog = page.getByRole('dialog', { name: '重新命名', exact: true })
  await dialog.getByRole('combobox', { name: '模型', exact: true }).click()
  await page.getByRole('option', { name: '备用模型', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dialog.getByRole('button', { name: '确认重新命名', exact: true })).toBeInViewport()
  await page.screenshot({ path: 'test-results/history-success-retry-mobile.png', fullPage: true })
  await dialog.getByRole('button', { name: '确认重新命名', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('原记录保留，完成后新增命名记录')
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 0 项')
  expect(calls).toBe(1)
})

test('宽屏成功和失败记录及诊断行占满表格，多选和窄屏保持列对齐', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.route('**/api/logs/*/diagnostics', (route) =>
    route.fulfill({ json: { request: '长请求内容'.repeat(600), response: '模型响应' } })
  )
  await openHistory({ page: page, longContent: true })
  const table = page.getByRole('table')
  async function expectAligned() {
    const edges = await table.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      const header = element.querySelector('thead tr')
      const rows = element.querySelectorAll('tbody tr')
      return {
        right: bounds.right,
        header: header?.lastElementChild?.getBoundingClientRect().right ?? NaN,
        record: rows[0]?.lastElementChild?.getBoundingClientRect().right ?? NaN,
        secondRecord: rows[1]?.lastElementChild?.getBoundingClientRect().right ?? NaN
      }
    })
    for (const right of [edges.header, edges.record, edges.secondRecord])
      expect(Math.abs(right - edges.right)).toBeLessThan(2)
  }
  for (const category of ['成功记录', '失败记录']) {
    await page.getByRole('button', { name: category, exact: true }).click()
    await expect(page.getByText('共 251 项 · 4 项 / 当前页')).toBeVisible()
    await expectAligned()
    const finalColumn = category === '成功记录' ? '新文件名' : '失败原因'
    await expect(table.getByRole('columnheader')).toHaveText([
      '时间',
      '操作',
      '模型配置',
      '批次',
      'token数',
      '目录',
      '旧文件名',
      finalColumn,
      '记录操作'
    ])
    await expect(bodyRows(table).first().getByRole('cell').nth(3)).toHaveText('#7')
    await expect(bodyRows(table).first().getByRole('cell').nth(4)).toHaveText('≈123.5K')
    const compactWidths: number[][] = []
    for (const width of [1440, 2560]) {
      await page.setViewportSize({ width, height: 1440 })
      const widths = await table
        .getByRole('columnheader')
        .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width))
      compactWidths.push(widths.slice(3, 5))
      expect(widths[3]).toBeLessThan(90)
      expect(widths[4]).toBeLessThan(100)
      expect(widths[6]).toBeGreaterThan(defined(widths[5]))
      expect(widths[6]).toBeGreaterThan(defined(widths[4]) * 1.8)
      expect(widths[7]).toBeGreaterThanOrEqual(defined(widths[6]) - 2)
      await expectAligned()
      await table.screenshot({
        path: `test-results/history-columns-${category}-${width}.png`,
        animations: 'disabled'
      })
    }
    for (let i = 0; i < 2; i++)
      expect(
        Math.abs(defined(defined(compactWidths[0])[i]) - defined(defined(compactWidths[1])[i]))
      ).toBeLessThan(2)
    await expect(table.getByRole('button', { name: '原始请求', exact: true })).toHaveCount(0)
    await bodyRows(table).first().getByRole('button', { name: '详情' }).click()
    const details = page.getByRole('dialog', { name: '运行记录详情' })
    await details.getByRole('button', { name: '原始请求', exact: true }).click()
    await expect(
      details.getByRole('group', { name: category === '成功记录' ? '模型请求详情' : '失败诊断' })
    ).toContainText('长请求内容')
    expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await details.getByRole('button', { name: '关闭', exact: true }).click()
    await expectAligned()
    await page.getByRole('button', { name: '多选', exact: true }).click()
    await expectAligned()
    await page.screenshot({ path: `test-results/history-wide-${category}.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(bodyRows(table).first().getByRole('button', { name: '详情' })).toBeInViewport({
      ratio: 1
    })
    expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 2560, height: 1440 })
    await page.getByRole('button', { name: '退出多选', exact: true }).click()
    await expectAligned()
  }
})

test('成功失败记录按需开启多选，支持全选反选清空与 Shift 连选', async ({ page }) => {
  await openHistory({ page: page })
  await expect(
    page
      .getByRole('group', { name: '记录操作' })
      .getByRole('button', { name: '重试全部失败项（249）', exact: true })
  ).toHaveCount(0)
  await expect(page.getByRole('table').getByRole('checkbox')).toHaveCount(0)
  await expect(page.getByRole('group', { name: '批量操作' })).toHaveCount(0)
  await page.getByRole('button', { name: '多选', exact: true }).click()
  const header = page.getByRole('checkbox', { name: '选择本页记录', exact: true })
  const count = defined(await page.getByText('已选 0 项', { exact: true }).boundingBox())
  const all = defined(await page.getByRole('button', { name: '全选本页' }).boundingBox())
  const invert = defined(await page.getByRole('button', { name: '反选本页' }).boundingBox())
  expect(all.x).toBeGreaterThan(count.x + count.width)
  expect(all.x - count.x - count.width).toBeLessThanOrEqual(12)
  expect(invert.x - all.x - all.width).toBeLessThanOrEqual(12)
  await page.getByRole('checkbox', { name: '选择记录 10', exact: true }).click()
  await page
    .getByRole('checkbox', { name: '选择记录 8', exact: true })
    .click({ modifiers: ['Shift'] })
  for (const id of [10, 9, 8])
    await expect(page.getByRole('checkbox', { name: `选择记录 ${id}`, exact: true })).toBeChecked()
  await expect(header).toHaveJSProperty('indeterminate', true)
  await page.getByRole('button', { name: '反选本页', exact: true }).click()
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 1 项')
  await expect(page.getByRole('checkbox', { name: '选择记录 7', exact: true })).toBeChecked()
  await page.getByRole('button', { name: '全选本页', exact: true }).click()
  await expect(header).toBeChecked()
  await page.getByRole('button', { name: '清空全部选择', exact: true }).click()
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 0 项')
  await header.check()
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 4 项')
  await header.uncheck()
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 0 项')
  await page.getByRole('button', { name: '全选本页', exact: true }).click()
  await page.getByRole('button', { name: '退出多选', exact: true }).click()
  await expect(page.getByRole('table').getByRole('checkbox')).toHaveCount(0)
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await expect(
    page
      .getByRole('group', { name: '记录操作' })
      .getByRole('button', { name: '重试全部失败项（249）', exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 0 项')
  await expect(page.getByRole('button', { name: '批量重试（0）', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '全选本页', exact: true }).click()
  await expect(page.getByRole('button', { name: '批量重试（4）', exact: true })).toBeEnabled()
  await page.screenshot({ path: 'test-results/history-selection.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: '退出多选', exact: true })).toBeInViewport()
  await expect(
    page
      .getByRole('group', { name: '记录操作' })
      .getByRole('button', { name: '重试全部失败项（249）', exact: true })
  ).toBeInViewport()
  await page.screenshot({ path: 'test-results/history-selection-mobile.png', fullPage: true })
})

test('右上角重试全部失败不带筛选或选中 ID，提交时防重复点击', async ({ page }) => {
  await openHistory({ page: page })
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择记录 10', exact: true }).check()
  await page.getByRole('button', { name: '下一页运行记录', exact: true }).click()
  await expect(pageReadout(page.getByLabel('分页导航'))).toHaveText(/^2\//)
  await page.getByLabel('搜索运行记录').fill('片段')
  await expect(pageReadout(page.getByLabel('分页导航'))).toHaveText(/^1\//)
  await page.getByRole('checkbox', { name: '选择记录 10', exact: true }).check()
  let calls = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/logs/retry', async (route) => {
    calls++
    expect(route.request().postDataJSON()).toMatchObject({
      all: true,
      model_config_id: 2
    })
    expect(route.request().headers()['idempotency-key']).toBeTruthy()
    expect(route.request().postDataJSON()).not.toHaveProperty('key')
    expect(route.request().postDataJSON()).not.toHaveProperty('ids')
    expect(route.request().postDataJSON()).not.toHaveProperty('q')
    await gate
    await route.fulfill({ json: { accepted: [10, 9, 8, 7], runs: [500], errors: [], skipped: 2 } })
  })
  await page.route('**/api/runs/500', (route) =>
    route.fulfill({ json: { id: 500, status: 'completed' } })
  )
  await page
    .getByRole('group', { name: '记录操作' })
    .getByRole('button', { name: '重试全部失败项（249）', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: '重试失败记录', exact: true })
  await expect(dialog).toContainText('跨页 · 不受筛选和勾选限制')
  expect(calls).toBe(0)
  await dialog.getByRole('combobox', { name: '模型', exact: true }).click()
  await page.getByRole('option', { name: '备用模型', exact: true }).click()
  await dialog.getByRole('button', { name: '确认重试全部失败项', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '正在提交…', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeVisible()
  expect(calls).toBe(1)
  release()
  await expect(page.getByRole('status')).toContainText('已提交 4 条失败记录重试')
  await expect(page.getByRole('status')).toContainText('2 条记录不支持自动重试，已保留')
  await expect(page.getByRole('group', { name: '批量操作' })).toContainText('已选 0 项')
  await page.getByRole('button', { name: '成功记录', exact: true }).click()
  await expect(
    page
      .getByRole('group', { name: '记录操作' })
      .getByRole('button', { name: '重试全部失败项（249）', exact: true })
  ).toHaveCount(0)
})

for (const mode of ['单条', '详情', '多选'])
  test(`${mode}重试确认后使用所选模型，取消不提交`, async ({ page }) => {
    await openHistory({ page: page })
    await page.getByRole('button', { name: '失败记录', exact: true }).click()
    const requests: unknown[] = []
    await page.route('**/api/logs/retry', async (route) => {
      const body = route.request().postDataJSON()
      requests.push(body)
      await route.fulfill({ json: { accepted: body.ids, runs: [], errors: [] } })
    })
    async function openRetry() {
      if (mode === '多选') {
        if (await page.getByRole('button', { name: '多选', exact: true }).count())
          await page.getByRole('button', { name: '多选', exact: true }).click()
        await page.getByRole('checkbox', { name: '选择记录 10', exact: true }).check()
        await page.getByRole('checkbox', { name: '选择记录 9', exact: true }).check()
        await page.getByRole('button', { name: '批量重试（2）', exact: true }).click()
      } else if (mode === '详情') {
        await bodyRows(page.getByRole('table'))
          .first()
          .getByRole('button', { name: '详情', exact: true })
          .click()
        await page
          .getByRole('dialog', { name: '运行记录详情', exact: true })
          .getByRole('button', { name: '重试', exact: true })
          .click()
      } else await page.getByRole('button', { name: '重试记录 10', exact: true }).click()
    }
    await openRetry()
    let dialog = page.getByRole('dialog', { name: '重试失败记录', exact: true })
    await expect(dialog.getByRole('combobox', { name: '模型', exact: true })).toHaveText('原模型')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    expect(requests).toHaveLength(0)
    await openRetry()
    dialog = page.getByRole('dialog', { name: '重试失败记录', exact: true })
    await dialog.getByRole('combobox', { name: '模型', exact: true }).click()
    await page.getByRole('option', { name: '备用模型', exact: true }).click()
    await expect(dialog).toContainText(mode === '多选' ? '已选 2 条' : '片段10.mp4')
    await expect(dialog).toContainText('主机 · backup.invalid')
    await settleAnimations(page)
    await dialog.screenshot({
      path: 'test-results/log-retry-' + mode + '.png',
      animations: 'disabled'
    })
    await page.screenshot({ path: `test-results/history-retry-${mode}.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(dialog.getByRole('button', { name: '确认重试', exact: true })).toBeInViewport()
    await page.screenshot({ path: `test-results/history-retry-${mode}-mobile.png` })
    await dialog.getByRole('button', { name: '确认重试', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ ids: mode === '多选' ? [10, 9] : [10], model_config_id: 2 })
    expect(requests[0]).not.toHaveProperty('all')
  })

test('重试提交失败保留弹窗、选择和模型，修正后可重试', async ({ page }) => {
  await openHistory({ page: page })
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  let calls = 0
  await page.route('**/api/logs/retry', async (route) => {
    calls++
    await route.fulfill({
      json:
        calls === 1
          ? {
              accepted: [],
              runs: [],
              errors: [
                {
                  record: 10,
                  error: {
                    code: 'model_config_not_found',
                    message: 'model configuration does not exist'
                  }
                }
              ]
            }
          : { accepted: [10], runs: [], errors: [] }
    })
  })
  await page.getByRole('button', { name: '重试记录 10', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '重试失败记录', exact: true })
  await expect(dialog.getByRole('button', { name: '确认重试', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '确认重试', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('所选模型配置不存在或已删除')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog.getByRole('combobox', { name: '模型', exact: true })).toHaveText('原模型')
  await dialog.getByRole('combobox', { name: '模型', exact: true }).click()
  await page.getByRole('option', { name: '备用模型', exact: true }).click()
  await dialog.getByRole('button', { name: '确认重试', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(calls).toBe(2)
})

test('运行记录刷新失败保留上次读取的页码和勾选，重试后恢复', async ({ page }) => {
  await openHistory({ page })
  await page.getByRole('button', { name: '下一页运行记录', exact: true }).click()
  await expect(page).toHaveURL(/page=2/)
  await page.getByRole('button', { name: '多选', exact: true }).click()
  const checkbox = page.getByRole('checkbox', { name: '选择记录 10', exact: true })
  await checkbox.check()
  await page.route(
    '**/api/logs?*',
    (route) => route.fulfill({ status: 500, json: { error: { code: 'internal' } } }),
    { times: 1 }
  )
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('上次更新于')
  await expect(checkbox).toBeChecked()
  await expect(page).toHaveURL(/page=2/)
  await page.getByRole('alert').getByRole('button', { name: '重新加载记录' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(checkbox).toBeChecked()
  await expect(page).toHaveURL(/page=2/)
})

test('手机直接对照新旧名和失败原因，跨分类筛选可重新展开和清除', async ({ page }) => {
  await openHistory({ page, modelSources: true })
  for (const width of [320, 390, 800, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    const row = bodyRows(page).first()
    await expect(row.getByText('片段10.mp4', { exact: true })).toBeInViewport({ ratio: 1 })
    await expect(row.getByText('新名称.mp4', { exact: true })).toBeInViewport({ ratio: 1 })
    await expect(row.getByRole('button', { name: '详情', exact: true })).toBeInViewport({
      ratio: 1
    })
    expect(await page.getByRole('table').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    )
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '失败记录' }).click()
  const failure = bodyRows(page).first()
  await expect(failure.locator('.error-summary')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('combobox', { name: '模型来源' })).toBeHidden()
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  await page.getByRole('combobox', { name: '模型来源' }).click()
  await page.getByRole('option', { name: '兜底模型', exact: true }).click()
  await page.getByRole('button', { name: '筛选（1）' }).click()
  await expect(page.getByRole('combobox', { name: '模型来源' })).toBeHidden()
  await page.getByRole('button', { name: '重置筛选' }).click()
  await expect(bodyRows(page)).toHaveCount(4)
  await expect(page.getByRole('button', { name: '筛选', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
})

test('全量重试使用未筛选条数，不把筛选空态当作零条，有读取错误时禁止提交', async ({ page }) => {
  await openHistory({ page })
  let count = 0
  let fail = false
  await page.route('**/api/logs?*', (route) =>
    route.fulfill(
      fail
        ? { status: 500, json: { error: { code: 'internal' } } }
        : { json: { items: [], total: 0, limit: 50, offset: 0, retryable_total: count } }
    )
  )
  await page.getByRole('button', { name: '失败记录' }).click()
  await expect(page.getByRole('button', { name: '重试全部失败项（0）' })).toBeDisabled()
  count = 19
  await page.getByLabel('搜索运行记录').fill('missing')
  const retry = page.getByRole('button', { name: '重试全部失败项（19）' })
  await retry.click()
  const dialog = page.getByRole('dialog', { name: '重试失败记录' })
  await expect(dialog).toContainText('19 条')
  await expect(dialog).toContainText('不受筛选')
  await dialog.getByRole('button', { name: '取消' }).click()
  fail = true
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('button', { name: '重新加载记录' })).toBeVisible()
  await expect(retry).toBeDisabled()
})

test('桌面和窄屏多选记录的操作按钮等高对齐，不遮挡时间', async ({ page }) => {
  await openHistory({ page, modelSources: true })
  for (const category of ['成功记录', '失败记录']) {
    await page.getByRole('button', { name: category, exact: true }).click()
    await page.getByRole('button', { name: '多选', exact: true }).click()
    const group = page.getByRole('group', { name: '批量操作' })
    await group.getByRole('button', { name: '全选本页', exact: true }).click()
    await expect(group).toContainText('已选 4 项')
    for (const width of [320, 390, 600, 1024, 1773]) {
      await page.setViewportSize({ width, height: 850 })
      const row = bodyRows(page).first()
      const clock = defined(await row.locator('time').boundingBox())
      const actions = defined(
        await row
          .getByRole('button', { name: category === '成功记录' ? /^重新命名记录/ : /^重试记录/ })
          .boundingBox()
      )
      const details = defined(
        await row.getByRole('button', { name: '详情', exact: true }).boundingBox()
      )
      expect(actions.height).toBe(details.height)
      expect(actions.y).toBe(details.y)
      expect(
        clock.x + clock.width <= actions.x ||
          clock.y >= actions.y + actions.height ||
          clock.y + clock.height <= actions.y
      ).toBe(true)
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true)
    }
    await page.getByRole('button', { name: '退出多选', exact: true }).click()
  }
})

test('改名失败展示具体原因和生成文件名，单条、多选及全部重试均不选择模型', async ({ page }) => {
  await openHistory({ page })
  const name = '山间晨雾与日出'.repeat(10) + ' (2).mp4'
  const item = {
    id: 42,
    category: 'failure',
    action: 'automatic',
    entry: 18,
    run: 7,
    old_path: '目录/old.mp4',
    attempted_name: name,
    retry_mode: 'rename',
    error: { code: 'rename_failed', details: { detail: 'device or resource busy' } },
    created: '2027-01-02T10:05:42.936Z'
  }
  await page.route('**/api/logs?*', (route) =>
    route.fulfill({ json: { items: [item], total: 1, retryable_total: 1, offset: 0, limit: 50 } })
  )
  await page.route('**/api/logs/retry-scope', (route) =>
    route.fulfill({ json: { rename_only: true } })
  )
  const bodies: unknown[] = []
  await page.route('**/api/logs/retry', (route) => {
    bodies.push(route.request().postDataJSON())
    return route.fulfill({ json: { accepted: [42], runs: [], errors: [], skipped: 0 } })
  })
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await expect(page.getByText(/设备或资源正忙/)).toBeVisible()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '运行记录详情' })
  await expect(dialog).toContainText(name)
  await expect(dialog).toContainText('设备或资源正忙')
  await expect(dialog).toContainText('device or resource busy')
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 820 })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await dialog.getByRole('button', { name: '仅重试改名' }).click()
  const retry = page.getByRole('dialog', { name: '重试失败记录' })
  await expect(retry).toContainText(name)
  async function confirmRename() {
    await expect(retry).toContainText('不调用模型')
    await expect(retry.getByRole('combobox')).toHaveCount(0)
    await retry.getByRole('button', { name: '确认仅重试改名' }).click()
    await expect(retry).toHaveCount(0)
  }
  await confirmRename()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择记录 42', exact: true }).check()
  await page.getByRole('button', { name: /批量重试/ }).click()
  await confirmRename()
  await page.getByRole('button', { name: '重试全部失败项（1）', exact: true }).click()
  await confirmRename()
  const single = { category: 'failure', ids: [42], rename_only: true }
  expect(bodies).toEqual([single, single, { category: 'failure', all: true, rename_only: true }])
})
