import { expect, test, type Page } from '@playwright/test'
import { bodyRows, defined, settleAnimations } from './support'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await button(page, '登录').click()
  await expect(button(page, '多选模式')).toBeVisible()
})

test('筛选保留已选数量，自动命名确认展示隐藏的选择和目标主机', async ({ page }) => {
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
            model: 'vision',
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
  await button(page, '多选模式').click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  await page.getByLabel('搜索当前目录').fill('片段_0229')
  await expect(page.getByLabel('选择 片段_0000.mp4', { exact: true })).toHaveCount(0)
  await expect(page.getByText('本页可见 0 项')).toBeVisible()
  await expect(page.getByText('已选 1 项', { exact: true })).toBeVisible()
  await button(page, '自动命名所选项').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: '模型', exact: true })).toHaveText(
    '测试配置 · vision'
  )
  await expect(dialog).toContainText('1 个视频')
  await expect(dialog.getByText('片段_0000.mp4')).toBeHidden()
  await dialog.getByText('明细', { exact: true }).click()
  await expect(dialog.getByText('片段_0000.mp4')).toBeVisible()
  await expect(dialog).not.toContainText('片段_0229.mp4')
  await expect(dialog.getByText(/example.invalid/)).toBeHidden()
  await dialog.getByText('提示词', { exact: true }).click()
  await expect(dialog.getByText(/example.invalid:8443/)).toBeVisible()
  await expect(dialog.getByText(/fallback.invalid/)).toBeVisible()
  await expect(dialog).not.toContainText('private')
  await expect(dialog).not.toContainText('secret=test')
  await expect(dialog).not.toContainText(/截图和提示词|可能产生费用|创建一个批次|已命名和正在处理/)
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
  const all = dialog.getByRole('radio', { name: /^全部记录/ })
  await expect(all).not.toBeChecked()
  await expect(button(page, '确认清除')).toBeDisabled()
  await all.check()
  await expect(dialog.getByText('成功记录', { exact: true })).toBeVisible()
  await expect(button(page, '清除全部（73 条）')).toBeEnabled()
  await expect(dialog).toContainText('含执行前新增记录，清除后无法恢复')
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/log-clear.png', animations: 'disabled' })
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
    await button(page, path === 'history' ? '重新加载记录' : '重试').click()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}

test('手机日期、文件操作、展开导航均可直接使用', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.route('**/api/library/scan', (route) =>
    route.fulfill({
      json: {
        settings: { enabled: false, interval_minutes: 60, targets: [1] },
        status: {
          id: 'done',
          status: 'completed',
          source: 'manual',
          started: '2026-12-01T01:00:00Z',
          finished: '2026-12-01T01:00:03Z',
          directories: 5,
          files: 3,
          added: 3,
          changed: 0,
          removed: 0,
          error_count: 0
        }
      }
    })
  )
  await page.reload()
  await expect(page.getByText('扫描完成', { exact: true })).toBeVisible()
  await button(page, '扫描详情').click()
  await expect(page.getByText('已扫描目录')).toBeVisible()
  await button(page, '收起详情').click()
  await button(page, '分页测试').click()
  const more = button(page, '更多操作 片段_0000.mp4')
  await expect(more).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await more.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const menu = page.getByRole('menu', { name: '片段_0000.mp4' })
  await expect(menu.getByRole('menuitem', { name: '播放视频' })).toBeFocused()
  await expect(menu.getByRole('menuitem', { name: '手动改名' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
  await button(page, '双击或按 Enter 重命名 片段_0000.mp4').dblclick()
  await expect(page.getByLabel('编辑 片段_0000.mp4')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, '双击或按 Enter 重命名 片段_0000.mp4')).toBeFocused()
  await page
    .getByRole('group', { name: '类型筛选' })
    .getByRole('button', { name: '图片', exact: true })
    .click()
  await button(page, '多选模式').click()
  const numbering = button(page, '一键编号')
  await expect(numbering).toBeVisible()
  for (const control of [numbering, button(page, '编号记录'), page.getByLabel('搜索当前目录')]) {
    expect(await control.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  expect(defined(await page.getByLabel('搜索当前目录').boundingBox()).width).toBeGreaterThan(48)
  await button(page, '展开导航').click()
  await page.getByRole('dialog').getByRole('button', { name: '抽帧记录' }).click()
  await expect(button(page, '起始日期')).toHaveCount(0)
  await button(page, '筛选').click()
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
  const discard = page.getByRole('dialog', { name: '放弃模型配置修改？' })
  await expect(discard.locator('.dialog-target strong')).toHaveText('保留草稿')
  await expect(discard).not.toContainText('密钥')
  await discard.screenshot({ path: 'test-results/model-discard.png', animations: 'disabled' })
  const underlay = page.locator('.modal-backdrop[inert]')
  await expect(underlay).toHaveCount(1)
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page.getByRole('banner')).toHaveCount(0)
  await button(page, '继续编辑').click()
  await expect(underlay).toHaveCount(0)
  await expect(input).toHaveValue('保留草稿')
  await page.keyboard.press('Escape')
  await button(page, '放弃修改').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('混合选择时核对递归目录和未参与抽帧的图片', async ({ page }) => {
  await button(page, '多选模式').click()
  await page.getByLabel('选择 分页测试', { exact: true }).check()
  await page.getByLabel('选择 photo.png', { exact: true }).check()
  await page.getByRole('group', { name: '批量操作' }).getByRole('button', { name: '抽帧' }).click()
  const dialog = page.getByRole('dialog', { name: '批量抽帧' })
  await expect(dialog).toContainText('1 个目录')
  await expect(dialog).toContainText('已选 2 项 · 排除 1 项')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  const recursive = dialog.getByRole('switch', { name: '包含子目录' })
  await expect(recursive).toBeChecked()
  const list = dialog.getByRole('list', { name: '所选明细' })
  await expect(list).toBeHidden()
  await dialog.screenshot({ path: 'test-results/batch-extract.png', animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 568 })
  await recursive.uncheck()
  await dialog.getByText('明细', { exact: true }).click()
  await expect(list.getByText('分页测试')).toBeVisible()
  await expect(list.getByRole('listitem').filter({ hasText: 'photo.png' })).toContainText(
    '排除 · 不是视频或目录'
  )
  await expect(recursive).not.toBeChecked()
  await expect(button(page, '开始抽帧')).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.screenshot({ path: 'test-results/batch-extract-mobile.png', animations: 'disabled' })
  await button(page, '取消').click()
  await expect(dialog).toHaveCount(0)
})

test('批量抽帧的目标长名单可用键盘滚动，关闭后焦点回到抽帧按钮', async ({ page }) => {
  await button(page, '分页测试').click()
  await button(page, '多选模式').click()
  await expect(page.getByLabel('选择 片段_0099.mp4', { exact: true })).toBeVisible()
  await button(page, '全选本页').click()
  const extract = button(page, '抽帧所选项')
  await extract.press('Enter')
  const dialog = page.getByRole('dialog', { name: '批量抽帧' })
  await expect(dialog).toContainText('100 个视频')
  await expect(dialog.getByRole('button', { name: '关闭' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  const list = dialog.getByRole('list')
  await expect(list.getByRole('listitem')).toHaveCount(100)
  await page.keyboard.press('Tab')
  await expect(list).toBeFocused()
  await page.keyboard.press('PageDown')
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  await expect(extract).toBeFocused()
})

test('计划按指定时区预览，修改时间即时清除，放弃前可恢复草稿', async ({ page }) => {
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  const preview = page.getByRole('list', { name: '执行时间预览' })
  const hour = page.getByLabel('小时', { exact: true })
  await button(page, '预览执行时间').click()
  await expect(preview.getByRole('listitem').first()).toContainText('02:30')
  await hour.fill('19')
  await expect(preview).toHaveCount(0)
  await page.getByLabel('分钟', { exact: true }).fill('45')
  await button(page, '预览执行时间').click()
  await expect(preview.getByRole('listitem').first()).toContainText('19:45')
  await page.getByLabel('时区', { exact: true }).fill('America/New_York')
  await expect(preview).toHaveCount(0)
  await button(page, '预览执行时间').click()
  await expect(preview.getByRole('listitem').first()).toContainText('19:45')
  await expect(page.getByRole('dialog')).toContainText('America/New_York')
  await page.keyboard.press('Escape')
  await button(page, '继续编辑').click()
  await expect(hour).toHaveValue('19')
  await button(page, '取消').click()
  await button(page, '放弃修改').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('浏览器后退时模型草稿可保留，明确放弃才离开', async ({ page }) => {
  await page.getByRole('navigation').getByRole('button', { name: '系统设置', exact: true }).click()
  await button(page, '模型配置').click()
  await button(page, '新增配置').click()
  const input = page.getByLabel('API 密钥', { exact: true })
  await input.fill('temporary-test-value')
  await page.goBack()
  const discard = page.getByRole('dialog', { name: '放弃模型配置修改？' })
  await expect(discard).toContainText('本次输入的密钥也会丢失')
  await expect(discard).not.toContainText('temporary-test-value')
  await button(page, '继续编辑').click()
  await expect(input).toHaveValue('temporary-test-value')
  await expect(page).toHaveURL(/settings\/models/)
  await page.goBack()
  await button(page, '放弃修改').click()
  await expect(page.getByRole('heading', { name: '批次调度' })).toBeVisible()
  await page.goBack()
  await expect(button(page, '多选模式')).toBeVisible()
})

test('兜底服务未知时计划需主动确认，重新核对后只显示主机', async ({ page }) => {
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: [
          { id: 1, title: '当前服务', ready: true, base_url: 'https://primary.invalid/v1' },
          {
            id: 2,
            title: '备用服务',
            ready: true,
            base_url: 'https://backup.invalid/path?token=private'
          }
        ]
      }
    })
  )
  await page.route('**/api/system/settings', (route) =>
    route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
  )
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  await page.getByLabel('计划名称', { exact: true }).fill('核对服务')
  await page.getByLabel('选择当前目录', { exact: true }).check()
  const save = button(page, '保存计划')
  const acknowledge = page.getByRole('checkbox', { name: /仍同意发送/ })
  await expect(acknowledge).not.toBeChecked()
  await expect(save).toBeDisabled()
  await acknowledge.check()
  await expect(save).toBeEnabled()
  await page.getByRole('combobox', { name: '模型', exact: true }).click()
  await page.getByRole('option', { name: '备用服务' }).click()
  await expect(save).toBeDisabled()
  await expect(acknowledge).not.toBeChecked()
  await page.route('**/api/system/settings', (route) =>
    route.fulfill({ json: { settings: { retry_enabled: true, fallback_model_id: 1 } } })
  )
  await button(page, '重新核对').click()
  await expect(save).toBeEnabled()
  await expect(acknowledge).toHaveCount(0)
  await expect(page.getByRole('dialog')).toContainText('primary.invalid')
  await expect(page.getByRole('dialog')).not.toContainText('token=private')
})

test('收起的模型高级参数有误时自动展开并显示字段提示', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings/models')
  await button(page, '新增配置').click()
  const save = button(page, '保存配置')
  await expect(save).toBeInViewport({ ratio: 1 })
  const advanced = page.getByText('高级参数', { exact: true })
  const workers = page.getByLabel('并发任务数', { exact: true })
  await expect(workers).toBeHidden()
  await advanced.click()
  await workers.fill('0')
  await advanced.click()
  await save.click()
  await expect(workers).toBeVisible()
  await expect(save).toBeInViewport({ ratio: 1 })
})

test('抽帧筛选无结果时可一次重置条件并保留当前分类', async ({ page }) => {
  await page.goto('/extractions?category=failure&q=unmatched')
  await expect(page.getByText('没有符合条件的抽帧记录')).toBeVisible()
  await button(page, '重置筛选').click()
  await expect(page.getByLabel('搜索抽帧记录')).toHaveValue('')
  await expect(button(page, '失败记录')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('没有符合条件的抽帧记录')).toHaveCount(0)
})

test('多选默认隔离全目录动作，所选目标分别计数，恢复目录动作需明确展开', async ({ page }) => {
  const whole = page.getByRole('group', { name: '当前目录操作' })
  await expect(whole).toBeVisible()
  await button(page, '多选模式').click()
  await expect(whole).toHaveCount(0)
  await page.getByLabel('选择 photo.png', { exact: true }).check()
  await page.getByLabel('选择 VID_20260920_001.mp4', { exact: true }).check()
  const actions = page.getByRole('group', { name: '批量操作' })
  await expect(actions.getByRole('button', { name: '抽帧所选项' })).toHaveAccessibleDescription(
    '符合 1 项'
  )
  await expect(actions.getByRole('button', { name: '标记已处理' })).toHaveAccessibleDescription(
    '符合 2 项'
  )
  await button(page, '整个目录操作').click()
  await expect(whole).toContainText('不受勾选限制')
  await button(page, '抽帧当前目录').click()
  await expect(page.getByRole('dialog')).toContainText('忽略搜索、筛选和勾选')
  await page.keyboard.press('Escape')
  await expect(actions).toContainText('已选 2 项')
})

test('320 像素短屏滚动后可直接全选，短文件保留后缀', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await button(page, '分页测试').click()
  await button(page, '更多操作 片段_0000.mp4').waitFor()
  await button(page, '多选模式').click()
  await expect(page.getByRole('group', { name: '类型筛选' })).toBeVisible()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  const tail = button(page, '双击或按 Enter 重命名 片段_0000.mp4').locator('bdi')
  await expect(tail).toContainText('.mp4')
  expect(
    await tail.evaluate((el) => {
      const r = document.createRange()
      if (!el.firstChild) return false
      r.setStart(el.firstChild, el.textContent.length - 4)
      r.setEndAfter(el.firstChild)
      const suffix = r.getBoundingClientRect(),
        slot = el.parentElement?.getBoundingClientRect()
      return !!slot && suffix.right <= slot.right + 1 && suffix.left >= slot.left
    })
  ).toBe(true)
  await page.evaluate(() => {
    window.scrollTo(0, 1200)
  })
  await expect(button(page, '批量操作')).toBeInViewport({ ratio: 1 })
  await expect(page.getByLabel('搜索当前目录')).not.toBeInViewport()
  const head = defined(await page.locator('.library-table-header').boundingBox())
  expect(head.y + head.height).toBeLessThan(170)
  await expect(button(page, '已选 1 项')).toHaveCount(0)
  await expect(button(page, '全选本页')).toBeInViewport({ ratio: 1 })
  await button(page, '全选本页').click()
  await expect(button(page, '反选本页')).toBeInViewport({ ratio: 1 })
  await expect(page.getByText('已选 100 项', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
test('仅在表格横向溢出时提供名称旁菜单，平铺操作可直接点击', async ({ page }) => {
  await page.setViewportSize({ width: 801, height: 860 })
  const first = bodyRows(page).first()
  const more = first.getByRole('button', { name: /^更多操作 / })
  await expect(more).toBeInViewport({ ratio: 1 })
  await more.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: '手动改名' })).toBeFocused()
  await expect(menu.getByRole('menuitem', { name: '历史' })).toBeVisible()
  await page.keyboard.press('End')
  await expect(menu.getByRole('menuitem', { name: '删除' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await expect(menu).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 900 })
  const scroller = page.locator('.library-file-rows .table-scroll')
  for (const multi of [false, true]) {
    if (multi) await button(page, '多选模式').click()
    await expect(more).toHaveCount(0)
    for (const action of ['历史', '取消已处理标记', '删除'])
      await expect(first.getByRole('button', { name: new RegExp(`^${action} `) })).toBeInViewport({
        ratio: 1
      })
    await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  // Just above the mobile breakpoint, the menu must leave room for the name.
  await page.setViewportSize({ width: 961, height: 900 })
  await expect(more).toBeInViewport({ ratio: 1 })
  await expect(first.locator('.name-text')).toBeVisible()
  await expect(first.locator('.name-text')).toBeInViewport({ ratio: 1 })
  await more.click()
  await menu.getByRole('menuitem', { name: '删除' }).click()
  const confirm = page.getByRole('dialog', { name: '删除目录' })
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(more).toBeFocused()
  await expect(menu).toHaveCount(0)
})

test('搜索失败时不能操作旧页，重试后可清空本页和隐藏的选择', async ({ page }) => {
  await button(page, '分页测试').click()
  await button(page, '多选模式').click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  const fail = '**/api/directories/*/entries?*q=*0229*'
  await page.route(fail, (route) =>
    route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
  )
  await page.getByLabel('搜索当前目录').fill('0229')
  const group = page.getByRole('group', { name: '批量操作' })
  await expect(page.getByRole('alert')).toContainText('新条件未加载成功')
  await expect(bodyRows(page)).toHaveCount(0)
  await expect(page.getByText(/共 230 项/)).toHaveCount(0)
  await expect(button(page, '全选本页')).toBeDisabled()
  await expect(group.getByRole('button', { name: '删除' })).toBeDisabled()
  await expect(group.getByRole('button', { name: '抽帧所选项' })).toBeDisabled()
  await expect(group).toContainText('已选 1 项')
  await page.unroute(fail)
  await button(page, '重试').click()
  await expect(page.getByLabel('选择 片段_0229.mp4', { exact: true })).toBeVisible()
  await button(page, '全选本页').click()
  await expect(group).toContainText('已选 2 项')
  await expect(group).toContainText('本页可见 1 项')
  await expect(page.getByLabel('选择 片段_0229.mp4', { exact: true })).toBeChecked()
  await expect(group.getByRole('button', { name: '删除' })).toBeEnabled()
  await button(page, '清空全部选择').click()
  await expect(group).toHaveCount(0)
  await expect(page.getByLabel('选择 片段_0229.mp4', { exact: true })).not.toBeChecked()
  await expect(group.getByRole('button', { name: '删除' })).toHaveCount(0)
  await expect(button(page, '清空全部选择')).toBeDisabled()
})
test('逆向键盘浏览与空格编辑始终位于吸顶栏下方，窄屏不重复停靠行操作', async ({
  page,
  browserName
}) => {
  // macOS WebKit's default Tab visits text controls. Option+Tab visits every button.
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  await button(page, '分页测试').click()
  const name = button(page, '双击或按 Enter 重命名 片段_0010.mp4')
  for (const width of [390, 801, 1150, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await settleAnimations(page)
    await name.evaluate((el) => {
      el.scrollIntoView({ block: 'start' })
    })
    await name.focus()
    await page.keyboard.press('Shift+' + tab)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.activeElement
          if (!(el instanceof HTMLElement) || !el.closest('tbody')) return false
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        })
      )
      .toBeTruthy()
    await page.keyboard.press(tab)
    await expect(name).toBeFocused()
    await page.keyboard.press('Space')
    const input = page.getByLabel('编辑 片段_0010.mp4', { exact: true })
    await expect(input).toBeFocused()
    await expect
      .poll(async () => (await input.boundingBox())?.y ?? -1)
      .toBeGreaterThanOrEqual(
        await page
          .locator('.library-table-header')
          .evaluate((el) => el.getBoundingClientRect().bottom - 1)
      )
    await page.keyboard.press('Escape')
    await expect(name).toBeFocused()
    await page.keyboard.press(tab)
    if (width <= 960) {
      await expect(button(page, '更多操作 片段_0010.mp4')).toBeFocused()
      await page.keyboard.press(tab)
      await expect(button(page, '播放视频 片段_0011.mp4')).toBeFocused()
    } else {
      const auto = button(page, '自动命名 片段_0010.mp4')
      const firstAction = (await auto.isEnabled()) ? auto : button(page, '标记已处理 片段_0010.mp4')
      await expect(firstAction).toBeFocused()
    }
  }
})
test('先访问记录页再切换报表，筛选不会受历史样式或前进后退影响', async ({ page }) => {
  const source = page.getByRole('combobox', { name: '运行来源' })
  for (const [from, to] of [
    ['运行记录', '模型用量'],
    ['抽帧记录', '运行分析']
  ] as const) {
    await button(page, from).click()
    await expect(page.getByRole('heading', { name: from + '.' })).toBeVisible()
    await button(page, to).click()
    for (const width of [961, 960, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(source).toBeVisible()
      await expect(page.locator('.usage-filters').getByRole('combobox')).toHaveCount(
        to === '运行分析' ? 3 : 4
      )
    }
    await page.goBack()
    await expect(page.getByRole('heading', { name: from + '.' })).toBeVisible()
    await page.goForward()
    await expect(source).toBeVisible()
  }
})

test('计划目录跨层可复核和移除，模型空列表不展开且可保留草稿补配置', async ({ page }) => {
  await page.route('**/api/model-configs', (route) => route.fulfill({ json: { items: [] } }))
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  const dialog = page.getByRole('dialog', { name: '新建自动计划' })
  const title = dialog.getByLabel('计划名称', { exact: true })
  await title.fill('未保存的手动核对')
  const picker = dialog.getByRole('combobox', { name: '模型' })
  await expect(picker).toBeDisabled()
  await expect(picker).toHaveAttribute('aria-expanded', 'false')
  await expect(picker).not.toHaveAttribute('aria-activedescendant', /.+/)
  const setup = dialog.getByRole('link', { name: /去配置模型/ })
  await expect(setup).toHaveAttribute('href', '/settings/models')
  await expect(setup).toHaveAttribute('target', '_blank')
  await dialog.getByLabel('选择当前目录', { exact: true }).check()
  await dialog.getByLabel('选择 分页测试', { exact: true }).check()
  await dialog.getByRole('button', { name: '分页测试', exact: true }).click()
  const scope = dialog.getByRole('region', { name: '实际处理范围' })
  await expect(scope).toContainText('整个媒体库')
  await expect(dialog.locator('.modal-footer')).toContainText('整个媒体库 · 含全部子目录')
  await expect(scope).toContainText('已含在父目录中')
  await scope.getByRole('button', { name: '移除目标 整个媒体库' }).click()
  await expect(scope).not.toContainText('整个媒体库')
  await expect(scope).toContainText('分页测试')
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 1,
            title: '新配置',
            is_default: true,
            ready: true,
            base_url: 'https://test.invalid'
          }
        ]
      }
    })
  )
  await button(page, '重新读取配置').click()
  await expect(picker).toHaveText('新配置')
  await expect(title).toHaveValue('未保存的手动核对')
  await expect(scope.getByRole('listitem')).toHaveCount(1)
})
test('立即运行命名计划先核对目标与主备服务，展示计划时区，等待期间只发一次请求', async ({
  page
}) => {
  const plan = {
    id: 71,
    name: '异地计划',
    task: 'rename',
    model_config_id: 2,
    targets: [1, 2],
    target_names: ['/', '旅行记录'],
    recursive: true,
    kind: 'daily',
    expression: '0 2 * * *',
    timezone: 'America/New_York',
    enabled: true,
    next: '2026-12-26T07:00:00Z',
    etag: '"v3"',
    version: 3
  }
  await page.route('**/api/system', (route) =>
    route.fulfill({ json: { ready: true, model: 'fixture' } })
  )
  await page.route('**/api/system/settings', (route) =>
    route.fulfill({ json: { settings: { retry_enabled: true, fallback_model_id: 1 } } })
  )
  await page.route('**/api/schedules', (route) => route.fulfill({ json: { items: [plan] } }))
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 1,
            title: '兜底',
            ready: true,
            is_default: true,
            body: '兜底正文',
            base_url: 'https://retry.invalid/v1?token=redacted'
          },
          {
            id: 2,
            title: '异地主模型',
            ready: true,
            body: '选定正文',
            base_url: 'https://primary.invalid/hidden'
          }
        ]
      }
    })
  )
  await page.route('**/api/prompts', (route) =>
    route.fulfill({ json: { fixed_prompt: '系统固定输入' } })
  )
  let count = 0,
    tag = ''
  let finish = () => {}
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  await page.route('**/api/schedules/71/run', async (route) => {
    count++
    tag = route.request().headers()['if-match'] ?? ''
    await pending
    await route.fulfill({ json: { id: 19 }, status: 202 })
  })
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/plans')
  const card = page.getByRole('article', { name: '异地计划' })
  await expect(card).toContainText('GMT-5')
  await expect(card).toContainText('02:00')
  await expect(card.getByRole('heading', { name: '异地计划' })).toBeInViewport({ ratio: 1 })
  await card.scrollIntoViewIfNeeded()
  await expect(card.getByRole('button', { name: '删除 异地计划' })).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await button(page, '立即运行').click()
  const dialog = page.getByRole('dialog', { name: '核对命名计划' })
  await expect(dialog).toContainText('整个媒体库')
  await expect(dialog).toContainText('含子目录')
  await expect(dialog).toContainText('异地主模型')
  await expect(dialog).toContainText('primary.invalid')
  await expect(dialog).toContainText('retry.invalid')
  await expect(dialog).not.toContainText('redacted')
  await expect(dialog).toContainText('费用')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  await expect(dialog).not.toContainText('本次立即执行一次')
  await expect(dialog.getByText('选定正文', { exact: true })).toBeHidden()
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/plan-review-mobile.png', animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await dialog.screenshot({ path: 'test-results/plan-review.png', animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 700 })
  await dialog.getByText('提示词', { exact: true }).click()
  for (const body of ['选定正文', '兜底正文', '系统固定输入'])
    await expect(dialog).toContainText(body)
  expect(count).toBe(0)
  try {
    await button(page, '确认运行').click()
    const wait = dialog.getByRole('button', { name: '正在提交…' })
    await expect(wait).toBeDisabled()
    await wait.evaluate((el) => {
      ;(el as HTMLButtonElement).click()
    })
    await expect.poll(() => count).toBe(1)
    expect(tag).toBe('"v3"')
  } finally {
    finish()
  }
  await expect(dialog).toHaveCount(0)
  await expect(button(page, '立即运行')).toBeEnabled()
  expect(count).toBe(1)
})

test('模型读取失败时不误导新建，重试成功后保留计划草稿', async ({ page }) => {
  let unavailable = true
  await page.route('**/api/model-configs', (route) =>
    unavailable
      ? route.fulfill({ status: 500, json: { error: { code: 'internal_error' } } })
      : route.fulfill({
          json: {
            items: [{ id: 3, title: '恢复可用', ready: true, base_url: 'https://model.invalid' }]
          }
        })
  )
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  const dialog = page.getByRole('dialog', { name: '新建自动计划' })
  await dialog.getByLabel('计划名称', { exact: true }).fill('视频归档')
  const error = dialog.getByRole('alert')
  await expect(error).toBeVisible()
  await expect(dialog).not.toContainText('暂无可用')
  await expect(dialog.getByRole('link', { name: /去配置模型/ })).toHaveCount(0)
  await expect(button(page, '保存计划')).toBeDisabled()
  unavailable = false
  await error.getByRole('button', { name: '重试' }).click()
  await expect(dialog.getByRole('combobox', { name: '模型' })).toHaveText('恢复可用')
  await expect(dialog.getByLabel('计划名称', { exact: true })).toHaveValue('视频归档')
})

test('视频首次读取失败后原位重新播放，窄屏错误不遮住重试和切集按钮', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  let broken = true
  let requests = 0
  await page.route('**/api/entries/*/video', (route) => {
    requests++
    return broken ? route.fulfill({ status: 404, body: '' }) : route.continue()
  })
  await button(page, '播放视频 preview.webm').click()
  const player = page.getByRole('dialog')
  await expect(player.getByRole('alert')).toContainText(/无法播放|播放未能开始/)
  const retry = button(page, '重新播放')
  for (const control of [retry, button(page, '上一集'), button(page, '下一集')]) {
    await expect(control).toBeInViewport({ ratio: 1 })
    await expect
      .poll(() =>
        control.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        })
      )
      .toBeTruthy()
  }
  const initial = requests
  expect(initial).toBeGreaterThan(0)
  broken = false
  await retry.click()
  const video = player.getByLabel('视频画面', { exact: true })
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThanOrEqual(2)
  expect(requests).toBeGreaterThan(initial)
  await expect(player.getByRole('alert')).toHaveCount(0)
  await expect(retry).toHaveCount(0)
})

test('中文组词期间 Enter 和 Escape 不触发改名，确认输入后只提交完整名称', async ({
  page,
  browserName
}) => {
  const sent: string[] = []
  await page.route('**/api/entries/*/rename', (route) => {
    sent.push(String(route.request().postDataJSON().name))
    return route.fulfill({ status: 409, json: { error: { code: 'rename_conflict' } } })
  })
  const name = 'VID_20260920_001.mp4'
  await button(page, '双击或按 Enter 重命名 ' + name).press('F2')
  const input = page.getByLabel('编辑 ' + name, { exact: true })
  await input.fill('旅行')
  if (browserName === 'chromium') {
    const ime = await page.context().newCDPSession(page)
    for (const key of ['Escape', 'Enter']) {
      await ime.send('Input.imeSetComposition', {
        text: 'riji',
        selectionStart: 4,
        selectionEnd: 4
      })
      await page.keyboard.press(key)
      await expect(input).toBeFocused()
      await expect(input).not.toHaveAttribute('readonly', '')
      expect(sent).toEqual([])
    }
    await ime.send('Input.insertText', { text: '日记' })
    await ime.detach()
  } else {
    await input.dispatchEvent('compositionstart', { data: 'ri' })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
    expect(sent).toEqual([])
    await input.dispatchEvent('compositionend', { data: '日记' })
    await input.fill('旅行日记')
  }
  await expect(input).toHaveValue('旅行日记')
  await input.press('Enter')
  await expect.poll(() => sent).toEqual(['旅行日记.mp4'])
  await expect(input).toBeFocused()
})
test('窄屏选择触控区和批量弹窗返回焦点', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, '多选模式').click()
  const row = page.getByLabel('选择 VID_20260920_001.mp4', { exact: true })
  const hit = row.locator('..')
  const box = defined(await hit.boundingBox())
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40)
  await hit.click({ position: { x: 4, y: 8 } })
  await expect(row).toBeChecked()
  const launcher = button(page, '批量操作')
  await launcher.press('Enter')
  await expect(button(page, '查看已选')).toHaveCount(0)
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  await page.keyboard.press(tab)
  await expect(button(page, '抽帧所选项')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(launcher).toBeFocused()
})

test('矮屏确认编号前直接看见原名与新名，展开规则后仍能滚动核对', async ({ page }) => {
  await button(page, '矮屏编号预览测试').click()
  await expect(page.getByText('photo.JPG', { exact: true })).toBeVisible()
  await button(page, '编号').click()
  const dialog = page.getByRole('dialog', { name: '目录编号预览' })
  const first = bodyRows(dialog).first()
  await expect(first).toContainText('photo.JPG1.jpg')
  const preview = dialog.getByRole('region', { name: '核对目录、原名和新名' })
  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [844, 390],
    [568, 320]
  ] as const) {
    await page.setViewportSize({ width, height })
    await settleAnimations(page)
    await expect(preview).toBeInViewport()
    await expect(first).toBeInViewport({ ratio: 0.99 })
    await expect(dialog.getByRole('columnheader', { name: '原名' })).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('columnheader', { name: '新名' })).toBeInViewport({ ratio: 1 })
    await expect(button(page, '确认编号')).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('button', { name: '跳转' })).toHaveCount(0)
    expect(await preview.evaluate((el) => el.clientHeight)).toBeGreaterThan(100)
  }
  await dialog.getByRole('button', { name: '编号规则' }).click()
  await expect(dialog).toContainText('跳过已标记')
  await first.scrollIntoViewIfNeeded()
  await expect(first).toBeInViewport({ ratio: 0.99 })
  await expect(button(page, '确认编号')).toBeInViewport({ ratio: 1 })
})

test('播放器窄屏控件和矮屏倍速完整，音量方向键不改变播放时间', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await button(page, '播放视频 preview.webm').click()
  const media = page.getByLabel('视频画面', { exact: true })
  await expect(media).toHaveJSProperty('disablePictureInPicture', true)
  await expect
    .poll(() => media.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThanOrEqual(2)
  await media.evaluate((v: HTMLVideoElement) => {
    v.pause()
    v.currentTime = 12
  })
  const volume = page.getByRole('slider', { name: '音量' })
  await volume.fill('0.4')
  await volume.press('ArrowRight')
  await expect(volume).toHaveValue('0.45')
  await expect.poll(() => media.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(12, 0)
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [568, 320],
    [844, 390]
  ] as const) {
    await page.setViewportSize({ width, height })
    await settleAnimations(page)
    const speed = page.getByRole('button', { name: /^播放速度 / })
    for (const control of [speed, button(page, '全屏播放'), volume])
      await expect(control).toBeInViewport({ ratio: 0.99 })
    await speed.click()
    const options = page.getByRole('menuitemradio')
    await expect(options.first()).toBeInViewport({ ratio: 0.99 })
    await expect(options.last()).toBeInViewport({ ratio: 0.99 })
    await page.keyboard.press('Escape')
    await expect(speed).toBeFocused()
  }
})
test('未配置模型时在目录和记录间往返不会累积偏移，勾选不变', async ({ page }) => {
  await page.route('**/api/system', (route) =>
    route.fulfill({ json: { model: '', ready: false, problem: { code: 'no_ready_model' } } })
  )
  await page.reload()
  await expect(page.getByText(/自动命名尚未配置/)).toBeVisible()
  await button(page, '分页测试').click()
  await button(page, '多选模式').click()
  const item = page.getByLabel('选择 片段_0014.mp4', { exact: true })
  await item.check()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await settleAnimations(page)
    await item.evaluate((el) => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
    const top = await page.evaluate(() => window.scrollY)
    expect(top).toBeGreaterThan(600)
    for (const target of ['运行记录', '批次记录']) {
      await button(page, target).click()
      await expect(page.getByRole('heading', { name: target + '.' })).toBeVisible()
      await button(page, '文件目录').click()
      await expect(item).toBeChecked()
      await settleAnimations(page)
      await expect
        .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - top))
        .toBeLessThan(2)
    }
  }
})
test('放弃嵌套编辑弹窗后焦点回到初始按钮', async ({ page }) => {
  for (const [path, action, field] of [
    ['/settings/models', '新增配置', '配置名称'],
    ['/plans', '新建自动计划', '计划名称']
  ] as const) {
    await page.goto(path)
    const launch = button(page, action)
    await launch.press('Enter')
    await page.getByLabel(field, { exact: true }).fill('草稿')
    await page.keyboard.press('Escape')
    await button(page, '放弃修改').press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(launch).toBeFocused()
  }
})

test('预览等待期间退出放弃确认，焦点和正反向 Tab 留在计划窗内', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 650 })
  let release: () => void = () => {
    throw new Error('preview gate not ready')
  }
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  await page.route('**/api/schedules/preview', async (route) => {
    requests++
    await gate
    await route.fulfill({ json: { items: ['2026-09-21T02:30:00+08:00'] } })
  })
  await page.goto('/plans')
  await button(page, '新建自动计划').press('Enter')
  const editor = page.getByRole('dialog', { name: '新建自动计划' })
  const name = editor.getByLabel('计划名称', { exact: true })
  await name.fill('整理旅行视频')
  const preview = button(page, '预览执行时间')
  await preview.press('Enter')
  await expect.poll(() => requests).toBe(1)
  const pending = button(page, '正在预览…')
  await expect(pending).toBeDisabled()
  await expect(pending).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  const discard = page.getByRole('dialog', { name: '放弃计划修改？' })
  await expect(discard.getByRole('button', { name: '关闭' })).toBeFocused()
  await expect(discard).toContainText('整理旅行视频')
  await settleAnimations(page)
  await discard.screenshot({ path: 'test-results/plan-discard.png', animations: 'disabled' })
  release()
  await expect(page.getByText(/接下来 1 次执行/)).toBeAttached()
  await page.keyboard.press('Escape')
  await expect(preview).toBeFocused()
  await expect(name).toHaveValue('整理旅行视频')
  expect(requests).toBe(1)
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  for (const key of [tab, 'Shift+' + tab, 'Shift+' + tab]) {
    await page.keyboard.press(key)
    expect(await editor.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  }
})

test('计划频率和时区之间保留完整的网格间距与焦点环', async ({ page, browserName }) => {
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  const editor = page.getByRole('dialog', { name: '新建自动计划' })
  const frequency = editor.getByRole('combobox', { name: '执行频率' })
  const timezone = editor.getByLabel('时区', { exact: true })
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 })
    await frequency.focus()
    await page.keyboard.press(
      browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    )
    await expect(timezone).toBeFocused()
    await settleAnimations(page)
    const left = defined(await frequency.boundingBox())
    const right = defined(await timezone.boundingBox())
    const hour = defined(await editor.getByLabel('小时', { exact: true }).boundingBox())
    const minute = defined(await editor.getByLabel('分钟', { exact: true }).boundingBox())
    const gap = right.x - left.x - left.width
    expect(gap).toBeCloseTo(minute.x - hour.x - hour.width, 0)
    const ring = await timezone.evaluate((el) => {
      const style = getComputedStyle(el)
      return parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth)
    })
    expect(ring).toBeGreaterThan(0)
    expect(gap).toBeGreaterThan(ring)
  }
})

test('同名同主机的模型仍能按模型名和配置编号核对', async ({ page }) => {
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: ['slow-vision', 'fast-vision'].map((model, index) => ({
          id: index + 14,
          model,
          title: '影片命名',
          ready: true,
          base_url: 'https://same.invalid/path'
        }))
      }
    })
  )
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  const picker = page.getByRole('combobox', { name: '模型', exact: true })
  await picker.click()
  await expect(page.getByRole('option', { name: '影片命名（#14） · slow-vision' })).toBeVisible()
  await page.getByRole('option', { name: '影片命名（#15） · fast-vision' }).click()
  await expect(picker).toHaveText('影片命名（#15） · fast-vision')
  await expect(page.getByRole('dialog')).not.toContainText('/path')
})
test('计划预览和保存都指向星期，时区提示可纠正，整库范围和通用错误留在底栏', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  let posts = 0
  await page.route('**/api/schedules', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    posts++
    return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
  })
  await page.goto('/plans')
  await button(page, '新建自动计划').click()
  const dialog = page.getByRole('dialog', { name: '新建自动计划' })
  await dialog.getByRole('combobox', { name: '计划任务类型' }).click()
  await page.getByRole('option', { name: '抽帧', exact: true }).click()
  await dialog.getByLabel('计划名称', { exact: true }).fill('每周整理')
  await dialog.getByRole('combobox', { name: '执行频率' }).click()
  await page.getByRole('option', { name: '按周' }).click()
  const weekday = dialog.getByRole('checkbox', { name: '周一' })
  await weekday.uncheck()
  const firstDay = dialog.getByRole('checkbox', { name: /^周/ }).first()
  await dialog.getByLabel('选择当前目录', { exact: true }).check()
  const footer = dialog.locator('.modal-footer')
  await expect(footer).toContainText('整个媒体库 · 含全部子目录')
  for (const action of ['保存计划', '预览执行时间']) {
    await button(page, action).click()
    await expect(dialog.getByText('请至少选择一天')).toBeInViewport()
    await expect(firstDay).toBeFocused()
    await expect(dialog.getByLabel('小时', { exact: true })).not.toHaveAttribute(
      'aria-invalid',
      'true'
    )
    expect(posts).toBe(0)
  }
  await weekday.check()
  await expect(dialog.getByText('请至少选择一天')).toHaveCount(0)
  const tz = dialog.locator('[name=timezone]')
  await tz.fill('北京')
  await button(page, '预览执行时间').click()
  const hint = dialog.getByText(/时区无效.*Asia\/Shanghai/)
  await expect(hint).toHaveCount(1)
  await expect(hint).toBeInViewport({ ratio: 1 })
  await expect(tz).toBeFocused()
  await tz.fill('Asia/Shanghai')
  await expect(hint).toHaveCount(0)
  await button(page, '保存计划').click()
  const notice = footer.getByRole('alert')
  await expect(notice).toBeInViewport({ ratio: 1 })
  await expect(notice).toBeFocused()
  await expect(button(page, '保存计划')).toBeInViewport({ ratio: 1 })
  expect(posts).toBe(1)
})
test('缺少提示词时完整显示提示，选择后取消无效标识，模型保存失败在底栏反馈', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.route('**/api/model-configs', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
      : route.continue()
  )
  await page.goto('/settings/models')
  await button(page, '新增配置').click()
  const dialog = page.getByRole('dialog', { name: '新增模型配置' })
  await dialog.getByLabel('配置名称', { exact: true }).fill('户外')
  await dialog.getByLabel('服务 URL', { exact: true }).fill('https://model.invalid')
  await dialog.getByLabel('模型名称', { exact: true }).fill('test')
  const save = button(page, '保存配置')
  await save.click()
  const prompt = dialog.getByRole('combobox', { name: '命名提示词' })
  await expect(prompt).toBeFocused()
  await expect(prompt).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('请选择提示词', { exact: true })).toBeInViewport({ ratio: 1 })
  await prompt.click()
  await page.getByRole('option', { name: '默认提示词', exact: true }).click()
  await expect(prompt).not.toHaveAttribute('aria-invalid', 'true')
  await expect(dialog).not.toContainText('请选择提示词')
  await dialog.locator('.modal-content').evaluate((el) => {
    el.scrollTop = 0
  })
  await save.click()
  const alert = dialog.locator('.modal-footer').getByRole('alert')
  await expect(alert).toBeFocused()
  await expect(alert).toBeInViewport({ ratio: 1 })
  await expect(save).toBeInViewport({ ratio: 1 })
})

test('320 像素短屏先展示文件行，展开概况可查扫描和进度，收起不丢勾选', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const expand = button(page, '目录概况与扫描')
  const scan = button(page, '扫描子目录（含当前目录）')
  const first = bodyRows(page).first()
  await expect(expand).toBeVisible()
  await expect(scan).toBeHidden()
  // Detailed columns scroll inside the tray. The full height and primary controls
  // must fit immediately without any horizontal or vertical user scrolling.
  await expect(first.getByRole('button', { name: '2026 · 旅行记录', exact: true })).toBeInViewport({
    ratio: 1
  })
  await expect(first.locator('.entry-more')).toBeInViewport({ ratio: 1 })
  const rowBox = defined(await first.boundingBox())
  expect(rowBox.y).toBeGreaterThan(0)
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(568)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await button(page, '多选模式').click()
  const select = first.getByRole('checkbox')
  await select.check()
  await expand.click()
  await expect(scan).toBeVisible()
  await expect(page.getByRole('list', { name: '当前目录内容（仅直接子项）' })).toBeVisible()
  await button(page, '收起概况').click()
  await expect(select).toBeChecked()
  await expect(select).toBeInViewport({ ratio: 1 })
})
