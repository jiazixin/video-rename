import { usageFixture, checkTrendLabels } from './usage-fixture'
import { bodyRows, defined } from './support'
import { test, expect, type Page, type Route } from '@playwright/test'

const scatter = (page: Page) => page.getByRole('img', { name: /^批次大小与批次耗时散点图/ })
/** The hover detail of the scatter plot, apart from the line charts' tooltips. */
const scatterTip = (page: Page) =>
  page.getByRole('region', { name: '批次大小 vs 耗时' }).getByRole('status', { name: '数据点详情' })

async function login(page: Page) {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
}

function fixture() {
  const hour = 3600_000,
    now = Date.now()
  const bucket = ({
    i,
    finished,
    avg,
    done,
    skipped,
    failed
  }: {
    i: number
    finished: number
    avg: number
    done: number
    skipped: number
    failed: number
  }) => ({
    from: new Date(now - (6 - i) * hour).toISOString(),
    to: new Date(now - (5 - i) * hour).toISOString(),
    finished_batches: finished,
    avg_batch_ms: avg,
    done,
    skipped,
    failed
  })
  const batch = ({
    id,
    status,
    source,
    discovered,
    done,
    skipped,
    failed,
    duration
  }: {
    id: number
    status: string
    source: string
    discovered: number
    done: number
    skipped: number
    failed: number
    duration: number
  }) => ({
    id,
    task: 'rename',
    status,
    source,
    profile_id: 1,
    profile_title: '默认视频命名',
    model: 'vision-a',
    provider: 'custom',
    protocol: 'openai',
    created: new Date(now - 6 * hour).toISOString(),
    started: new Date(now - 5 * hour).toISOString(),
    finished: new Date(now - 2 * hour).toISOString(),
    discovered,
    done,
    skipped,
    failed,
    duration_ms: duration,
    avg_item_ms: Math.round(duration / Math.max(done, 1))
  })
  const rows = [
    batch({
      id: 31,
      status: 'completed',
      source: 'manual',
      discovered: 10,
      done: 8,
      skipped: 2,
      failed: 0,
      duration: 3_600_000
    }),
    batch({
      id: 12,
      status: 'partial_failure',
      source: 'scheduled',
      discovered: 4,
      done: 3,
      skipped: 0,
      failed: 1,
      duration: 1_800_000
    }),
    batch({
      id: 7,
      status: 'cancelled',
      source: 'manual',
      discovered: 2,
      done: 0,
      skipped: 0,
      failed: 0,
      duration: 600_000
    })
  ]
  const scatterRows = rows.map((b) => ({
    run: b.id,
    task: b.task,
    items: b.discovered,
    ms: b.duration_ms,
    status: b.status,
    source: b.source,
    profile_title: b.profile_title
  }))
  return {
    range: {
      from: new Date(now - 24 * hour).toISOString(),
      to: new Date(now).toISOString(),
      timezone: 'Asia/Shanghai',
      interval: 'hour'
    },
    totals: {
      batches: 3,
      completed: 2,
      partial_failure: 1,
      failed_batches: 0,
      cancelled: 1,
      interrupted: 0,
      active: 0,
      done: 8,
      skipped: 2,
      failed: 1,
      timed_items: 6,
      avg_batch_ms: 1_800_000,
      avg_item_ms: 45_000,
      p50_item_ms: 40_000,
      p95_item_ms: 70_000,
      throughput_per_hour: 0.46
    },
    trend: [
      bucket({ i: 0, finished: 0, avg: 0, done: 0, skipped: 0, failed: 0 }),
      bucket({ i: 1, finished: 1, avg: 600_000, done: 2, skipped: 1, failed: 0 }),
      bucket({ i: 2, finished: 0, avg: 0, done: 1, skipped: 0, failed: 0 }),
      bucket({ i: 3, finished: 1, avg: 1_800_000, done: 3, skipped: 0, failed: 1 }),
      bucket({ i: 4, finished: 1, avg: 3_600_000, done: 2, skipped: 1, failed: 0 }),
      bucket({ i: 5, finished: 0, avg: 0, done: 0, skipped: 0, failed: 0 })
    ],
    distribution: [
      { label: 'under_5s', count: 1 },
      { label: '5s_15s', count: 2 },
      { label: '15s_30s', count: 1 },
      { label: '30s_60s', count: 2 },
      { label: '1m_2m', count: 0 },
      { label: '2m_5m', count: 0 },
      { label: '5m_10m', count: 0 },
      { label: 'over_10m', count: 0 }
    ],
    profiles: [
      {
        id: 1,
        title: '默认视频命名',
        model: 'vision-a',
        provider: 'custom',
        protocol: 'openai',
        batches: 3,
        done: 8,
        skipped: 2,
        failed: 1,
        avg_item_ms: 45_000,
        p50_item_ms: 40_000,
        p95_item_ms: 70_000,
        throughput_per_hour: 0.46
      },
      {
        id: 2,
        title: '备用配置',
        model: 'vision-b',
        provider: 'custom',
        protocol: 'openai',
        batches: 0,
        done: 0,
        skipped: 0,
        failed: 0,
        avg_item_ms: 0,
        p50_item_ms: 0,
        p95_item_ms: 0,
        throughput_per_hour: 0
      }
    ],
    scatter: scatterRows,
    failures: [
      {
        error: { code: 'title_invalid' },
        count: 1,
        last_at: new Date(now - 3 * hour).toISOString()
      }
    ],
    batch_failures: [],
    batches: { items: rows, total: 3, offset: 0, limit: 20 },
    options: {
      profiles: [
        { id: 1, title: '默认视频命名' },
        { id: 2, title: '备用配置' }
      ]
    }
  }
}

test('默认打开模型用量并可从侧栏切换运行分析', async ({ page }) => {
  await login(page)
  await page.route('**/api/usage/analytics*', (route) => route.fulfill({ json: usageFixture() }))
  await page.route('**/api/runs/analytics*', (route) => route.fulfill({ json: fixture() }))
  await page.goto('/usage')
  await expect(page.getByRole('heading', { name: '模型用量.' })).toBeVisible()
  await expect(
    page.getByRole('list', { name: '用量概览' }).getByText('累计 token', { exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: '运行分析', exact: true }).click()
  await expect(page.getByText('批次成功率', { exact: true })).toBeVisible()
  await expect(page.getByRole('list', { name: '运行指标' }).getByRole('listitem')).toHaveCount(4)
  await expect(page.getByRole('list', { name: '补充指标' }).getByRole('listitem')).toHaveCount(6)
  await expect(page.getByRole('list', { name: '运行指标' })).toContainText('失败率')
  await page.goto('/usage/analysis')
  await expect(page.getByText('批次成功率', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '模型用量', exact: true }).click()
  await expect(
    page.getByRole('list', { name: '用量概览' }).getByText('累计 token', { exact: true })
  ).toBeVisible()
  await expect(page.getByRole('list', { name: '运行指标' }).getByRole('listitem')).toHaveCount(0)
})

test('指标卡、趋势图与散点渲染', async ({ page }) => {
  await login(page)
  await page.route('**/api/runs/analytics*', (route) => route.fulfill({ json: fixture() }))
  await page.goto('/usage/analysis')
  await expect(
    page.getByRole('list', { name: '运行指标' }).getByRole('listitem').first()
  ).toContainText('50.0%')
  await expect(
    page.getByRole('list', { name: '运行指标' }).getByRole('listitem').nth(2)
  ).toContainText('30m')
  await expect(
    page.getByRole('list', { name: '补充指标' }).getByRole('listitem').filter({ hasText: '吞吐' })
  ).toContainText('0.5')
  await expect(page.getByText('升级前的批次', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('img', { name: /，精确数值见下方数据表$/ })).toHaveCount(3)
  await expect(page.getByRole('list', { name: '图例' })).toHaveCount(1)
  await expect(page.getByRole('list', { name: '图例' }).getByRole('listitem')).toHaveCount(3)
  await expect(page.getByRole('list', { name: '耗时分档' }).getByRole('listitem')).toHaveCount(8)
  // Plotted marks are drawing geometry inside a single SVG image; count them by shape.
  await expect(page.locator('.scatter-dot')).toHaveCount(3)
  await page
    .getByRole('img', { name: /，精确数值见下方数据表$/ })
    .first()
    .click({ position: { x: 300, y: 100 } })
  await expect(page.getByRole('status', { name: '数据点详情' })).toBeVisible()
  await scatter(page).click({ position: { x: 300, y: 100 } })
  await expect(scatterTip(page)).toContainText('批次 #')
  await expect(page.getByText('清洗后的标题无效', { exact: false })).toBeVisible()
  await page.screenshot({
    path: 'test-results/usage-analysis-desktop.png',
    fullPage: true,
    animations: 'disabled'
  })
})

test('有数据明细窄屏标题完整且分页换行', async ({ page }) => {
  await login(page)
  await page.route('**/api/runs/analytics*', (route) => route.fulfill({ json: fixture() }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/usage/analysis')
  const title = page.getByRole('heading', { name: '批次明细', exact: true })
  const panel = page.getByRole('region', { name: '批次明细', exact: true })
  const navigation = panel.getByRole('navigation', { name: '分页导航' })
  await expect(title).toBeVisible()
  await expect
    .poll(() =>
      title.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getClientRects().length
      })
    )
    .toBe(1)
  const headingBox = defined(await title.boundingBox()),
    navigationBox = defined(await navigation.boundingBox()),
    panelBox = defined(await panel.boundingBox())
  expect(navigationBox.y).toBeGreaterThanOrEqual(headingBox.y + headingBox.height)
  expect(navigationBox.x).toBeGreaterThanOrEqual(panelBox.x)
  expect(navigationBox.x + navigationBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width)
  await expect(bodyRows(panel)).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await panel.screenshot({
    path: 'test-results/usage-analysis-detail-mobile.png',
    animations: 'disabled'
  })
})

test('明细排序与筛选请求参数', async ({ page }) => {
  await login(page)
  const data = fixture()
  const queries: string[] = []
  await page.route('**/api/runs/analytics*', async (route) => {
    queries.push(new URL(route.request().url()).searchParams.toString())
    const sorted = structuredClone(data)
    const url = new URL(route.request().url())
    if (url.searchParams.get('sort') === 'duration')
      sorted.batches.items = [defined(data.batches.items[0])]
    await route.fulfill({ json: sorted })
  })
  await page.goto('/usage/analysis')
  await expect(page.getByRole('cell', { name: 'vision-a', exact: true }).first()).toBeVisible()
  await expect(page.getByText('共 3 个批次 · 第 1 / 1 页', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '按时间排序' }).click()
  await expect(page.getByRole('button', { name: '按耗时排序' })).toBeVisible()
  expect(queries.find((q) => new URLSearchParams(q).get('sort') === 'duration')).toBeTruthy()
  await page.getByRole('combobox', { name: '模型配置' }).click()
  await page.getByRole('option', { name: '备用配置', exact: true }).click()
  const withProfile = queries
    .map((q) => new URLSearchParams(q))
    .filter((p) => p.get('profile') === '2')
    .at(-1)
  expect(withProfile).toBeTruthy()
  await page.getByRole('combobox', { name: '运行来源' }).click()
  await page.getByRole('option', { name: '自动计划', exact: true }).click()
  const withSource = queries
    .map((q) => new URLSearchParams(q))
    .filter((p) => p.get('source') === 'scheduled')
    .at(-1)
  expect(withSource).toBeTruthy()
  await page.getByRole('combobox', { name: '时间范围' }).click()
  await page.getByRole('option', { name: '最近 1 小时', exact: true }).click()
  const hourly = queries
    .map((q) => new URLSearchParams(q))
    .filter((p) => p.get('to') && p.get('from'))
    .at(-1)
  expect(hourly).toBeTruthy()
  if (hourly) {
    const from = Date.parse(defined(hourly.get('from'))),
      to = Date.parse(defined(hourly.get('to')))
    expect(to - from).toBeLessThanOrEqual(3600_000)
  }
})

test('空区间显示无数据而不是伪造零值', async ({ page }) => {
  await login(page)
  const hour = 3600_000,
    now = Date.now()
  await page.route('**/api/runs/analytics*', (route) =>
    route.fulfill({
      json: {
        range: {
          from: new Date(now - 24 * hour).toISOString(),
          to: new Date(now).toISOString(),
          timezone: 'Asia/Shanghai',
          interval: 'hour'
        },
        totals: {
          batches: 0,
          completed: 0,
          partial_failure: 0,
          failed_batches: 0,
          cancelled: 0,
          interrupted: 0,
          active: 0,
          done: 0,
          skipped: 0,
          failed: 0,
          timed_items: 0,
          avg_batch_ms: 0,
          avg_item_ms: 0,
          p50_item_ms: 0,
          p95_item_ms: 0,
          throughput_per_hour: 0
        },
        trend: Array.from({ length: 24 }, (_, i) => ({
          from: new Date(now - (24 - i) * hour).toISOString(),
          to: new Date(now - (23 - i) * hour).toISOString(),
          finished_batches: 0,
          avg_batch_ms: 0,
          done: 0,
          skipped: 0,
          failed: 0
        })),
        distribution: [
          { label: 'under_5s', count: 0 },
          { label: '5s_15s', count: 0 },
          { label: '15s_30s', count: 0 },
          { label: '30s_60s', count: 0 },
          { label: '1m_2m', count: 0 },
          { label: '2m_5m', count: 0 },
          { label: '5m_10m', count: 0 },
          { label: 'over_10m', count: 0 }
        ],
        profiles: [],
        scatter: [],
        failures: [],
        batch_failures: [],
        batches: { items: [], total: 0, offset: 0, limit: 20 },
        options: { profiles: [] }
      }
    })
  )
  await page.goto('/usage/analysis')
  await expect(page.getByRole('heading', { name: '区间内没有批次记录' })).toBeVisible()
  await expect(page.locator('.usage-trend')).toHaveCount(0)
  await expect(page.getByRole('list', { name: '运行指标' })).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('link', { name: '从文件目录开始处理' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(900)
  await page.getByRole('combobox', { name: '时间范围' }).click()
  await page.getByRole('option', { name: '最近 7 天' }).click()
  await expect(page.getByRole('combobox', { name: '时间范围' })).toContainText('最近 7 天')
  await expect(page.getByRole('heading', { name: '区间内没有批次记录' })).toBeVisible()
  await page.screenshot({
    path: 'test-results/usage-analysis-mobile.png',
    fullPage: true,
    animations: 'disabled'
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test('接口错误显示重试而不是空数据', async ({ page }) => {
  await login(page)
  await page.route('**/api/runs/analytics*', (route) =>
    route.fulfill({
      status: 500,
      json: {
        error: {
          code: 'internal',
          message: 'test failure',
          details: { detail: '数据库暂时不可用' }
        }
      }
    })
  )
  await page.goto('/usage/analysis')
  await expect(page.getByRole('alert')).toContainText('服务暂时无法完成请求')
  let recovered = false
  await page.unroute('**/api/runs/analytics*')
  await page.route('**/api/runs/analytics*', (route) => {
    recovered = true
    return route.fulfill({ json: fixture() })
  })
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('cell', { name: 'vision-a', exact: true }).first()).toBeVisible()
  expect(recovered).toBe(true)
})

test('无效自定义区间会中止上一请求并保留校验提示', async ({ page }) => {
  await login(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/runs/analytics*', async (route) => {
    await gate
    await route.fulfill({ json: fixture() })
  })
  const started = page.waitForRequest((req) => req.url().includes('/api/runs/analytics'))
  await page.goto('/usage/analysis')
  await started
  const aborted = page.waitForEvent('requestfailed', (req) =>
    req.url().includes('/api/runs/analytics')
  )
  await page.getByRole('combobox', { name: '时间范围', exact: true }).click()
  await page.getByRole('option', { name: '自定义', exact: true }).click()
  try {
    await aborted
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText('请选择起止日期后点击查询。')).toBeVisible()
    await page.getByRole('button', { name: '查询', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('请选择自定义区间的起止日期')
    await expect(page.getByRole('button', { name: '重试' })).toHaveCount(0)
    await expect(page.getByRole('list', { name: '运行指标' })).toHaveCount(0)
  } finally {
    release()
  }
})

test('非法 JSON 响应显示错误并可重试', async ({ page }) => {
  await login(page)
  let malformed = true
  await page.route('**/api/runs/analytics*', (route) =>
    malformed
      ? route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html>broken response</html>'
        })
      : route.fulfill({ json: fixture() })
  )
  await page.goto('/usage/analysis')
  await expect(page.getByRole('alert')).toContainText('服务响应异常，请重试')
  malformed = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('list', { name: '运行指标' })).toBeVisible()
})

test('抽帧明细说明不使用模型且仅抽帧时没有模型性能比较', async ({ page }) => {
  await login(page)
  const data = fixture()
  const extraction = {
    ...defined(data.batches.items[0]),
    task: 'extract',
    profile_id: 0,
    profile_title: '',
    model: '',
    provider: '',
    protocol: ''
  }
  const scheduledExtraction = {
    ...extraction,
    id: 7,
    source: 'scheduled',
    status: 'running',
    finished: '',
    duration_ms: 0
  }
  const unnamedModel = { ...defined(data.batches.items[1]), id: 9, model: '' }
  data.batches.items = [
    extraction,
    defined(data.batches.items[1]),
    scheduledExtraction,
    unnamedModel
  ]
  data.batches.total = 4
  data.profiles = data.profiles.slice(0, 1)
  data.scatter = [
    {
      run: extraction.id,
      task: extraction.task,
      items: extraction.discovered,
      ms: extraction.duration_ms,
      status: extraction.status,
      source: extraction.source,
      profile_title: ''
    }
  ]
  data.options.profiles.unshift({ id: 0, title: '' })
  let extractionFiltered = false
  await page.route('**/api/runs/analytics*', (route) => {
    extractionFiltered = new URL(route.request().url()).searchParams.get('profile') === '0'
    const response = structuredClone(data)
    if (extractionFiltered) {
      response.profiles = []
      response.batches.items = [extraction, scheduledExtraction]
      response.batches.total = 2
    }
    return route.fulfill({ json: response })
  })
  await page.goto('/usage/analysis')
  const detail = page.getByRole('region', { name: '批次明细', exact: true })
  const comparison = page.getByRole('region', { name: '模型配置性能比较', exact: true })
  for (const id of [31, 7]) {
    const row = bodyRows(detail).filter({ has: page.getByText(`#${id}`, { exact: true }) })
    await expect(row.getByText('抽帧', { exact: true })).toBeVisible()
    await expect(row.getByRole('cell', { name: '不使用模型', exact: true })).toBeVisible()
  }
  await expect(detail.getByText('配置 #0', { exact: true })).toHaveCount(0)
  await expect(detail.getByRole('cell', { name: 'vision-a', exact: true })).toBeVisible()
  await expect(detail.getByRole('cell', { name: '未记录模型', exact: true })).toBeVisible()
  await expect(bodyRows(comparison)).toHaveCount(1)
  await expect(comparison.getByText('配置 #0', { exact: true })).toHaveCount(0)
  await scatter(page).focus()
  await scatter(page).press('ArrowRight')
  await expect(scatterTip(page)).toContainText('抽帧')
  await expect(scatterTip(page)).not.toContainText('未命名配置')
  await detail.screenshot({
    path: 'test-results/usage-analysis-extraction-desktop.png',
    animations: 'disabled'
  })
  await page.getByRole('combobox', { name: '模型配置' }).click()
  await page.getByRole('option', { name: '无模型配置（抽帧或仅改名）', exact: true }).click()
  await expect(comparison.getByText('区间内没有可比较的命名批次', { exact: true })).toBeVisible()
  expect(extractionFiltered).toBe(true)
  await expect(bodyRows(detail)).toHaveCount(2)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(detail.getByText('抽帧', { exact: true })).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await detail.screenshot({
    path: 'test-results/usage-analysis-extraction-mobile.png',
    animations: 'disabled'
  })
})

test('有样本时窄屏按可用宽度排开小时和周日期，缩放后不裁切坐标', async ({ page }) => {
  await login(page)
  const now = Date.now()
  let report = fixture()
  await page.route('**/api/runs/analytics*', (route) => route.fulfill({ json: report }))
  for (const [interval, length, ms] of [
    ['hour', 25, 3_600_000],
    ['day', 8, 86_400_000],
    ['month', 15, 2_678_400_000]
  ] as const) {
    report = fixture()
    report.range.interval = interval
    report.trend = Array.from({ length }, (_, i) => ({
      ...defined(report.trend[0]),
      from: new Date(now - (length - i) * ms).toISOString(),
      to: new Date(now - (length - i - 1) * ms).toISOString()
    }))
    await page.goto('/usage/analysis')
    await checkTrendLabels(page, 3)
  }
})

for (const tab of ['analysis', 'tokens'] as const) {
  const api = tab === 'analysis' ? 'runs' : 'usage'
  const data = () => (tab === 'analysis' ? fixture() : usageFixture())
  const name = tab === 'analysis' ? '运行指标' : '用量概览'
  test(name + ' 翻页保留焦点、滚动及已展开的数据表，失败保留原页', async ({ page }) => {
    await login(page)
    const endpoint = '**/api/' + api + '/analytics*'
    const report = data()
    report.batches.total = 85
    await page.route(endpoint, (route) => route.fulfill({ json: report }))
    await page.goto('/usage/' + tab)
    await page.getByText('数据表', { exact: true }).first().click()
    const panel = page.getByRole('region', { name: '批次明细' })
    const next = panel.getByRole('button', { name: '下一页' })
    const sort = panel.getByRole('button', { name: /排序$/ })
    for (const [i, width] of [1440, 390].entries()) {
      await page.setViewportSize({ width, height: 844 })
      await next.scrollIntoViewIfNeeded()
      await next.focus()
      const before = await page.evaluate(() => scrollY)
      expect(before).toBeGreaterThan(0)
      let pending: Route | undefined
      await page.route(
        endpoint,
        (route) => {
          pending = route
        },
        { times: 1 }
      )
      await next.press('Enter')
      await expect.poll(() => pending?.request().url()).toContain(`offset=${(i + 1) * 20}`)
      await expect(next).toBeFocused()
      await expect(next).toBeDisabled()
      expect(await page.evaluate(() => scrollY)).toBe(before)
      if (i) await sort.focus()
      await defined(pending).fulfill({
        json: { ...report, batches: { ...report.batches, offset: (i + 1) * 20 } }
      })
      await expect(panel).toContainText(`第 ${i + 2} / 5 页`)
      await expect(i ? sort : next).toBeFocused()
      await expect(page.locator('.usage-trend-table').first()).toBeVisible()
      expect(await page.evaluate(() => scrollY)).toBe(before)
    }
    await page.route(
      endpoint,
      (route) =>
        route.fulfill({
          status: 500,
          json: { error: { code: 'internal' } }
        }),
      { times: 1 }
    )
    await next.press('Enter')
    await expect(panel.getByRole('alert')).toBeInViewport()
    await expect(panel).toContainText('第 3 / 5 页')
    await expect(next).toBeFocused()
    await expect(next).toBeEnabled()
  })

  test(name + ' 切换明细排序期间保留焦点、滚动和展开状态，主动移开后不抢焦点', async ({ page }) => {
    await login(page)
    const endpoint = '**/api/' + api + '/analytics*'
    const original = data()
    original.batches.offset = 20
    original.batches.total = 24
    await page.route(endpoint, (route) => route.fulfill({ json: original }))
    await page.goto('/usage/' + tab + '?page=2')
    const details = page.getByRole('region', { name: '批次明细' })
    const sort = details.getByRole('button', { name: /排序$/ })
    const period = page.getByRole('combobox', { name: '时间范围' })
    const trend = page.getByText('数据表', { exact: true }).first()
    await trend.click()
    await expect(details).toContainText('第 2 / 2 页')
    const orders = tab === 'analysis' ? ['duration', 'size'] : ['recent', 'tokens']
    for (const [i, order] of orders.entries()) {
      const leave = i === 1
      if (leave) await page.setViewportSize({ width: 390, height: 844 })
      await sort.scrollIntoViewIfNeeded()
      await sort.focus()
      const before = await page.evaluate(() => scrollY)
      let pending: Route | undefined
      await page.route(
        endpoint,
        (route) => {
          pending = route
        },
        { times: 1 }
      )
      await sort.press(leave ? 'Space' : 'Enter')
      await expect.poll(() => pending?.request().url()).toContain('sort=' + order)
      const route = defined(pending)
      expect(new URL(route.request().url()).searchParams.get('offset')).toBe('0')
      await expect(sort).toBeFocused()
      await expect(details.getByRole('status')).toHaveText('正在排序…')
      await expect(bodyRows(details)).toHaveCount(0)
      expect(await page.evaluate(() => scrollY)).toBeCloseTo(before, 0)
      if (leave) await period.focus()
      const sorted = data()
      sorted.batches.items.reverse()
      await route.fulfill({ json: sorted })
      await expect(bodyRows(details)).toHaveCount(sorted.batches.items.length)
      await expect(bodyRows(details).first().getByRole('link')).toHaveAccessibleName(
        `查看批次 #${defined(sorted.batches.items[0]).id}`
      )
      await expect(details).toContainText('第 1 / 1 页')
      await expect(leave ? period : sort).toBeFocused()
      await expect(page.locator('.usage-trend-table').first()).toBeVisible()
    }
  })

  test(name + ' 连续排序只采纳最新请求，失败时保留排序焦点并可重试', async ({ page }) => {
    await login(page)
    const endpoint = '**/api/' + api + '/analytics*'
    await page.route(endpoint, (route) => route.fulfill({ json: data() }))
    await page.goto('/usage/' + tab)
    const details = page.getByRole('region', { name: '批次明细' })
    const sort = details.getByRole('button', { name: /排序$/ })
    await sort.focus()
    const aborted = page.waitForEvent('requestfailed', (req) =>
      req.url().includes('/api/' + api + '/analytics')
    )
    let first: Route | undefined
    await page.route(
      endpoint,
      (route) => {
        first = route
      },
      { times: 1 }
    )
    await page.keyboard.press('Enter')
    await expect.poll(() => !!first).toBe(true)
    await expect(sort).toBeFocused()
    await page.route(
      endpoint,
      (route) => route.fulfill({ status: 500, json: { error: { code: 'internal' } } }),
      { times: 1 }
    )
    await page.keyboard.press('Enter')
    await aborted
    await defined(first).fulfill({ json: data() })
    await expect(details.getByRole('alert')).toContainText('服务暂时无法完成请求')
    await expect(bodyRows(details)).toHaveCount(0)
    await expect(sort).toBeFocused()
    await details.getByRole('button', { name: '重试' }).click()
    await expect(bodyRows(details)).toHaveCount(data().batches.items.length)
    await expect(details.getByRole('alert')).toHaveCount(0)
    await expect(sort).toBeFocused()
  })

  test(name + ' 窄屏明细首行显示批次和核心数据，模型与配置名称可换行', async ({ page }) => {
    await login(page)
    await page.route('**/api/' + api + '/analytics*', (route) => route.fulfill({ json: data() }))
    await page.goto('/usage/' + tab)
    const tables = page.locator('.usage-ledger')
    await expect(tables).toHaveCount(2)
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 800 })
      for (const table of await tables.all()) {
        const row = table.locator('tbody tr').first()
        const first = defined(await row.locator('td').first().boundingBox())
        const lead = defined(await row.locator('[data-emphasis=lead]').boundingBox())
        expect(Math.abs(first.y - lead.y)).toBeLessThan(2)
        expect(lead.x).toBeGreaterThan(first.x)
        expect(lead.x + lead.width).toBeLessThanOrEqual(width)
        expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        const model = defined(await row.locator('[data-caption="模型"]').boundingBox())
        expect(model.width).toBeGreaterThan(120)
      }
    }
  })
  test(name + ' 刷新失败只保留同条件数据，换来源失败不串用旧数字', async ({ page }) => {
    await login(page)
    let fail = false
    await page.route('**/api/' + api + '/analytics*', (route) =>
      route.fulfill(
        fail ? { status: 500, json: { error: { code: 'internal' } } } : { json: data() }
      )
    )
    await page.goto('/usage/' + tab)
    const overview = page.getByRole('list', { name })
    await expect(overview).toBeVisible()
    fail = true
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('仍显示')
    await expect(overview).toBeVisible()
    await page.getByRole('combobox', { name: '运行来源' }).click()
    await page.getByRole('option', { name: '自动计划', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('服务暂时无法完成请求')
    await expect(page.getByRole('alert')).not.toContainText('仍显示')
    await expect(overview).toHaveCount(0)
    await expect(page.getByRole('region', { name: '批次明细' })).toHaveCount(0)
    fail = false
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(overview).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
  test.describe(name + ' 自定义日期', () => {
    test.use({ timezoneId: 'America/New_York' })
    test('夏令时首尾日按自然日取区间，未指定时刻覆盖整天', async ({ page }) => {
      await login(page)
      let query = new URLSearchParams()
      await page.route('**/api/' + api + '/analytics*', (route) => {
        query = new URL(route.request().url()).searchParams
        return route.fulfill({ json: data() })
      })
      for (const [date, start, end] of [
        ['2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
        ['2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z']
      ] as const) {
        await page.goto('/usage/' + tab + '?period=custom&from_date=' + date + '&to_date=' + date)
        await expect(page.getByRole('list', { name })).toBeVisible()
        expect(query.get('from')).toBe(start)
        expect(query.get('to')).toBe(end)
        if (date === '2026-03-08') {
          await page.getByLabel('起始时刻').fill('02:30')
          await page.getByRole('button', { name: '查询', exact: true }).click()
          await expect(page.getByRole('alert')).toContainText('时刻在本地时区无效')
          await expect(page.getByRole('list', { name })).toHaveCount(0)
          expect(query.get('from')).toBe(start)
          await page.getByLabel('起始时刻').fill('')
        }
        await page.getByLabel('结束时刻').fill('16:30')
        await expect(page.getByRole('list', { name })).toHaveCount(0)
        await page.getByRole('button', { name: '查询', exact: true }).click()
        await expect(page.getByRole('list', { name })).toBeVisible()
        expect(query.get('to')).toBe(
          date + (date.includes('03-08') ? 'T20:30:00.000Z' : 'T21:30:00.000Z')
        )
      }
    })
  })
}
test('320 像素有数据时耗时轴包含单位、空档断线、直方图可比较，键盘离开图表时收起提示', async ({
  page
}) => {
  await login(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await page.route('**/api/runs/analytics*', (route) => route.fulfill({ json: fixture() }))
  await page.route('**/api/usage/analytics*', (route) => route.fulfill({ json: usageFixture() }))
  await page.goto('/usage/analysis')
  const region = page.getByRole('region', { name: '批次耗时趋势' })
  await expect(region.locator('polyline')).toHaveCount(1)
  await expect(region.locator('.trend-dot')).toHaveCount(1)
  expect(await region.locator('polyline').getAttribute('points')).toMatch(/^\S+ \S+$/)
  await expect(region.locator('text[text-anchor=end]').first()).toContainText('分')
  await expect(scatter(page).locator('text[text-anchor=end]').first()).toContainText(/时|分/)
  expect(
    defined(await page.locator('.analysis-hist-track').first().boundingBox()).width
  ).toBeGreaterThan(100)
  for (const chart of [
    region.getByRole('img'),
    scatter(page),
    page.getByRole('img', { name: /^Token 消耗趋势图/ })
  ]) {
    if ((await chart.count()) === 0) await page.goto('/usage/tokens')
    await chart.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('status', { name: '数据点详情' })).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('status', { name: '数据点详情' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  }
})
