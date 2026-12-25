import { expect, test, type Page } from '@playwright/test'
import { defined, settleAnimations } from './support'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await button(page, '登录').click()
  await expect(button(page, '多选')).toBeVisible()
})

test('隐藏的选择在筛选和确认时都可核对，自动命名只展示目标主机', async ({ page }) => {
  await page.route('**/api/system', (route) =>
    route.fulfill({ json: { ready: true, model: 'fixture' } })
  )
  await page.route('**/api/system/settings', (route) =>
    route.fulfill({ json: { settings: { retry_enabled: true, fallback_model_id: 2 } } })
  )
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 1,
            title: '测试配置',
            ready: true,
            base_url: 'https://example.invalid:8443/private?secret=test'
          },
          {
            id: 2,
            title: '兜底配置',
            ready: true,
            base_url: 'https://fallback.invalid/private?secret=test'
          }
        ]
      }
    })
  )
  await page.reload()
  await button(page, '分页测试').click()
  await button(page, '多选').click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  await page.getByLabel('搜索当前目录').fill('片段_0229')
  await expect(page.getByLabel('选择 片段_0000.mp4', { exact: true })).toHaveCount(0)
  await expect(page.getByText('本页可见 0 项')).toBeVisible()
  await button(page, '查看已选').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('片段_0000.mp4')
  await page.keyboard.press('Escape')
  await button(page, '自动命名所选项').click()
  await expect(dialog).toContainText('片段_0000.mp4')
  await expect(dialog).not.toContainText('片段_0229.mp4')
  await expect(dialog).toContainText('example.invalid:8443')
  await expect(dialog).toContainText('fallback.invalid')
  await expect(dialog).not.toContainText('private')
  await expect(dialog).not.toContainText('secret=test')
  await expect(dialog).toContainText('可能产生费用')
  await expect(dialog.getByRole('switch')).toHaveCount(0)
})

test('零匹配时清除全部需要主动选择，并核对未筛选数量', async ({ page }) => {
  await page.route('**/api/logs?*', (route) =>
    route.fulfill({
      json: {
        items: [],
        offset: 0,
        limit: 50,
        total: new URL(route.request().url()).searchParams.get('q') ? 0 : 73
      }
    })
  )
  await page.goto('/history?q=missing')
  await expect(page.getByRole('heading', { name: '没有符合条件的记录' })).toBeVisible()
  await button(page, '清除记录').click()
  const dialog = page.getByRole('dialog')
  const all = dialog.getByRole('radio', { name: /当前分类的全部/ })
  await expect(all).not.toBeChecked()
  await expect(button(page, '确认清除')).toBeDisabled()
  await all.check()
  await expect(button(page, '清除全部成功记录（73 条）')).toBeEnabled()
})

for (const [path, api, empty] of [
  ['history', 'logs', '还没有成功记录'],
  ['extractions', 'extractions', '暂无抽帧成功记录'],
  ['runs', 'runs', '暂无批次记录']
] as const) {
  test(path + ' 读取失败不呈现零条或引导创建', async ({ page }) => {
    await page.route('**/api/' + api + '?*', (route) =>
      route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
    )
    await page.goto('/' + path)
    await expect(page.getByRole('alert')).toContainText('服务暂时无法完成请求')
    await expect(page.getByText(empty, { exact: false })).toHaveCount(0)
    await expect(page.getByText(/共 0 (项|个批次)/)).toHaveCount(0)
    await page.unroute('**/api/' + api + '?*')
    await button(page, '重试').click()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}

test('手机日期、文件操作、展开导航均可直接使用', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await button(page, '分页测试').click()
  const more = button(page, '更多操作 片段_0000.mp4')
  await expect(more).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await more.click()
  await expect(page.getByRole('dialog')).toContainText('片段_0000.mp4')
  await page.getByRole('dialog').getByRole('button', { name: '手动改名' }).click()
  await expect(page.getByLabel('编辑 片段_0000.mp4')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, '双击或按 Enter 重命名 片段_0000.mp4')).toBeFocused()
  await button(page, '筛选').click()
  await page.getByRole('combobox', { name: '类型筛选' }).click()
  await page.getByRole('option', { name: '图片' }).click()
  await button(page, '多选').click()
  const numbering = button(page, '一键编号')
  await expect(numbering).toBeVisible()
  for (const control of [numbering, button(page, '编号记录'), page.getByLabel('搜索当前目录')]) {
    expect(await control.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  expect(defined(await page.getByLabel('搜索当前目录').boundingBox()).width).toBeGreaterThan(48)
  await button(page, '展开导航').click()
  await page.getByRole('dialog').getByRole('button', { name: '抽帧记录' }).click()
  const start = button(page, '起始日期'),
    end = button(page, '结束日期')
  await expect(end).toBeVisible()
  await settleAnimations(page)
  const a = defined(await start.boundingBox()),
    b = defined(await end.boundingBox())
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height)
  expect(b.width).toBeGreaterThanOrEqual(140)
})

test('模型草稿关闭前可继续编辑或明确放弃', async ({ page }) => {
  await page.goto('/settings/models')
  await button(page, '新增配置').click()
  const input = page.getByLabel('配置名称', { exact: true })
  await input.fill('保留草稿')
  await page.keyboard.press('Escape')
  await button(page, '继续编辑').click()
  await expect(input).toHaveValue('保留草稿')
  await page.keyboard.press('Escape')
  await button(page, '放弃修改').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('混合选择时核对递归目录和未参与抽帧的图片', async ({ page }) => {
  await button(page, '多选').click()
  await page.getByLabel('选择 分页测试', { exact: true }).check()
  await page.getByLabel('选择 photo.png', { exact: true }).check()
  await page.getByRole('group', { name: '批量操作' }).getByRole('button', { name: '抽帧' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('已选 2 项，符合 1 项，排除 1 项')
  await expect(dialog.getByText('分页测试（目录）')).toBeVisible()
  await expect(dialog).toContainText('实际视频数以扫描结果为准')
  await dialog.getByText('查看排除原因').click()
  await expect(dialog.getByText('photo.png · 不是视频或目录')).toBeVisible()
})
