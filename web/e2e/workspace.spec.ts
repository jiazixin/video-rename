import {
  bodyRows,
  defined,
  libraryDirectory,
  pageReadout,
  settleAnimations,
  toasts
} from './support'
import { fileRecords, recordPage } from './run-record-pages'
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { mockRunPages } from './run-pages'
const modelURL = () => JSON.parse(readFileSync('test-results/fixture.json', 'utf8')).modelURL
test.beforeAll(async ({ request }) => {
  await request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  // Playwright restarts the worker after a failure; setup must not duplicate shared data.
  const library = await (await request.get('/api/prompts')).json()
  let prompt = library.prompts.find((p: Record<string, unknown>) => p.title === '测试提示词')
  if (!prompt) {
    const response = await request.post('/api/prompts', {
      data: { title: '测试提示词', body: '用于测试的独立提示词：只输出标题' }
    })
    expect(response.ok()).toBeTruthy()
    prompt = await response.json()
  }
  const profiles = (await (await request.get('/api/model-configs')).json()).items
  const response = await request.patch('/api/model-configs/1', {
    headers: { 'If-Match': profiles.find((p: Record<string, unknown>) => p.id === 1).etag },
    data: {
      title: '默认视频命名',
      prompt_id: prompt.id,
      provider: 'custom',
      protocol: 'openai',
      base_url: modelURL(),
      model: '视觉模型 · 本地测试',
      timeout_ms: 10000,
      temperature: 0.7,
      max_tokens: 1024,
      api_key: 'test-fixture-key'
    }
  })
  expect(response.ok()).toBeTruthy()
})
// Reproduce LAN HTTP browsers: randomUUID is restricted to secure contexts.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
  })
})
async function login(page: Page) {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
  await expect(page.getByText('VID_20260920_001.mp4', { exact: true })).toBeVisible({
    timeout: 10000
  })
}
test('登录、目录、手动改名、冲突保护和还原', async ({ page }) => {
  await page.goto('/')
  await page.screenshot({ path: 'test-results/login-desktop.png', fullPage: true })
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('incorrect-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('账号或密码错误')
  await login(page)
  await page.screenshot({ path: 'test-results/library-desktop.png', fullPage: true })
  await page.getByRole('button', { name: '双击或按 Enter 重命名 VID_20260920_001.mp4' }).dblclick()
  const editor = page.getByRole('textbox', { name: '编辑 VID_20260920_001.mp4' })
  await editor.fill('已占用名称')
  await editor.press('Enter')
  await expect(bodyRows(page).getByRole('alert')).toContainText('目标已存在')
  await expect(bodyRows(page).getByRole('alert')).toContainText('原文件未改名')
  await expect(editor).toBeFocused()
  await expect(editor).toHaveAttribute('aria-invalid', 'true')
  await editor.fill('海边散步')
  await editor.press('Enter')
  await expect(page.getByText('海边散步.mp4', { exact: true })).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: '还原 海边散步.mp4', exact: true }).click()
  const restore = page.getByRole('dialog', { name: '还原名称', exact: true })
  await expect(restore.getByRole('definition')).toHaveText(['海边散步.mp4', 'VID_20260920_001.mp4'])
  await restore.screenshot({ path: 'test-results/restore.png', animations: 'disabled' })
  await restore.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(bodyRows(page).getByText('VID_20260920_001.mp4', { exact: true })).toBeVisible({
    timeout: 10000
  })
  await expect(
    page.getByRole('button', { name: '自动命名 VID_20260920_001.mp4', exact: true })
  ).toBeEnabled()
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await expect(bodyRows(page).getByText('手动命名', { exact: true }).first()).toBeVisible()
  await bodyRows(page)
    .filter({ hasText: '海边散步.mp4' })
    .filter({ hasText: '手动命名' })
    .first()
    .getByRole('button', { name: '详情' })
    .click()
  await expect(page.getByRole('dialog')).toContainText('本次改名已还原')
  await expect(page.getByRole('dialog')).toContainText('还原操作 #')
  await expect(page.getByRole('button', { name: '还原此次命名' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await expect(
    bodyRows(page)
      .getByText(/目标已存在/)
      .first()
  ).toBeVisible()
  await bodyRows(page)
    .filter({ hasText: 'VID_20260920_001.mp4' })
    .first()
    .getByRole('button', { name: '详情' })
    .click()
  await expect(page.getByRole('dialog')).toContainText('已占用名称.mp4（未生效）')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '登录工作台' })).toBeVisible()
})
test('惰性子目录、分页、筛选与窄屏', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(page.getByText('片段_0000.mp4', { exact: true })).toBeVisible({ timeout: 10000 })
  await page.reload()
  await expect(page.getByText('片段_0000.mp4', { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('VID_20260920_001.mp4', { exact: true })).toBeVisible()
  await page.goForward()
  await expect(page.getByText('片段_0000.mp4', { exact: true })).toBeVisible()
  await expect(bodyRows(page)).toHaveCount(100)
  await expect(page.getByTitle('共 230 项 · 100 项 / 当前页', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.getByText('片段_0100.mp4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(page.getByText('片段_0000.mp4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '切换名称排序' }).click()
  await expect(page.getByText('片段_0229.mp4', { exact: true })).toBeVisible()
  const search = page.getByLabel('搜索当前目录')
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await search.fill('0229')
  await expect(bodyRows(page)).toHaveCount(1)
  await expect(page.getByTitle('共 1 项 · 1 项 / 当前页', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/library-mobile.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await expect(bodyRows(page)).toHaveCount(100)
})
test('计划创建、Cron 预览、暂停、编辑和删除', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '计划管理', exact: true }).click()
  await page.getByRole('button', { name: '新建自动计划', exact: true }).click()
  await page.getByLabel('计划名称', { exact: true }).fill('每日旅行整理')
  const editor = page.getByRole('dialog', { name: '新建自动计划' })
  await expect(editor.getByRole('combobox', { name: '模型', exact: true })).toContainText(
    '视觉模型 · 本地测试'
  )
  await expect(editor).not.toContainText(
    /新文件会先|视频截图和提示词|原视频|已命名或手动标记|勾选上方目录/
  )
  await expect(editor.getByRole('region', { name: '实际处理范围' })).toHaveCount(0)
  await settleAnimations(page)
  await editor.screenshot({ path: 'test-results/plan-create.png', animations: 'disabled' })
  await page.getByRole('button', { name: '预览执行时间' }).click()
  await expect(page.getByRole('dialog').getByRole('list').getByRole('listitem')).toHaveCount(5)
  await page.getByLabel('选择 2026 · 旅行记录', { exact: true }).check()
  await page.getByRole('button', { name: '保存计划', exact: true }).click()
  await expect(page.getByRole('heading', { name: '每日旅行整理', exact: true })).toBeVisible()
  await page.getByRole('switch', { name: '暂停 每日旅行整理' }).click()
  await expect(page.getByText('已暂停', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑 每日旅行整理' }).click()
  await page.getByRole('combobox', { name: '执行频率' }).click()
  await page.getByRole('option', { name: 'Cron 表达式', exact: true }).click()
  await page.getByLabel('Cron 表达式', { exact: true }).fill('0 */6 * * *')
  await page.getByRole('button', { name: '保存计划', exact: true }).click()
  await page.screenshot({ path: 'test-results/runs-desktop.png', fullPage: true })
  await page.getByRole('button', { name: '删除 每日旅行整理' }).click()
  const deletion = page.getByRole('dialog', { name: '删除运行计划' })
  await expect(deletion).toContainText('每日旅行整理')
  await expect(deletion).toContainText('保留已有批次和记录')
  await settleAnimations(page)
  await deletion.screenshot({ path: 'test-results/plan-delete.png', animations: 'disabled' })
  await page.getByRole('button', { name: '删除计划', exact: true }).click()
  await expect(page.getByRole('heading', { name: '每日旅行整理', exact: true })).toHaveCount(0)
})
test('提示词新增、持久化、编辑和计划选择', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: 'Prompt配置', exact: true }).click()
  await expect(page.getByLabel('固定提示词', { exact: true })).toHaveValue(
    /标题正文不少于25个中文字符/
  )
  await expect(page.getByRole('heading', { name: '默认提示词', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '新增提示词', exact: true }).click()
  await page.getByLabel('提示词名称', { exact: true }).fill('旅行专用提示词')
  await page
    .getByLabel('提示词内容', { exact: true })
    .fill('用于测试的独立提示词：准确描述旅行风景，只输出中文标题。')
  await page.getByRole('button', { name: '保存提示词', exact: true }).click()
  await expect(page.getByRole('heading', { name: '旅行专用提示词', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '旅行专用提示词', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑提示词 旅行专用提示词', exact: true }).click()
  await page
    .getByLabel('提示词内容', { exact: true })
    .fill('用于测试的独立提示词：准确描述旅行风景，不编造内容，只输出中文标题。')
  await page.getByRole('button', { name: '保存提示词', exact: true }).click()
  await expect(page.getByRole('article', { name: '旅行专用提示词' })).toContainText('不编造内容')
  await page.screenshot({ path: 'test-results/prompts-desktop.png', fullPage: true })
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '新增配置', exact: true }).click()
  await page.getByLabel('配置名称', { exact: true }).fill('旅行专用提示词')
  await page.getByLabel('服务 URL', { exact: true }).fill(modelURL())
  await page.getByLabel('模型名称', { exact: true }).fill('视觉模型 · 本地测试')
  await page.getByRole('combobox', { name: '命名提示词', exact: true }).click()
  await page.getByRole('option', { name: '旅行专用提示词', exact: true }).click()
  const modelEditor = page.getByRole('dialog', { name: '新增模型配置' })
  const preview = modelEditor.getByText('预览', { exact: true })
  const promptBody = modelEditor.getByText(/准确描述旅行风景/)
  await expect(promptBody).toBeHidden()
  await expect(modelEditor.locator('.help')).toHaveCount(0)
  await modelEditor.screenshot({ path: 'test-results/model-create.png', animations: 'disabled' })
  await preview.click()
  await expect(promptBody).toBeVisible()
  await preview.click()
  await expect(promptBody).toBeHidden()
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '旅行专用提示词', exact: true }).first()
  ).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '旅行专用提示词', exact: true }).first()
  ).toBeVisible()
  await page
    .getByRole('article')
    .filter({ hasText: '旅行专用提示词' })
    .getByText('命名提示词 · 旅行专用提示词', { exact: true })
    .click()
  await expect(
    page.getByText('用于测试的独立提示词：准确描述旅行风景，不编造内容，只输出中文标题。', {
      exact: true
    })
  ).toBeVisible()
  const defaultModel = page.getByRole('radio', { name: '设为全局默认 旅行专用提示词', exact: true })
  await defaultModel.check()
  await expect(toasts(page).first()).toContainText('默认模型已更新')
  await expect(defaultModel).toBeEnabled()
  await page.reload()
  await expect(defaultModel).toBeChecked()
  await page.getByRole('button', { name: '计划管理', exact: true }).click()
  await page.getByRole('button', { name: '新建自动计划', exact: true }).click()
  await page.getByLabel('计划名称', { exact: true }).fill('提示词绑定测试')
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toHaveText(
    '旅行专用提示词 · 视觉模型 · 本地测试'
  )
  await page.getByLabel('选择 2026 · 旅行记录', { exact: true }).check()
  await page.getByLabel('保存后启用', { exact: true }).uncheck()
  await page.getByRole('button', { name: '保存计划', exact: true }).click()
  await expect(page.getByRole('heading', { name: '提示词绑定测试', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑 提示词绑定测试' }).click()
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toHaveText(
    '旅行专用提示词 · 视觉模型 · 本地测试'
  )
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
})
test('真实 FFmpeg 抽帧、测试模型、自动命名与再次跳过', async ({ page }) => {
  test.setTimeout(120000)
  await login(page)
  const defaultResponse = await page.request.post('/api/model-configs/1/default', {
    data: {}
  })
  expect(defaultResponse.ok()).toBeTruthy()
  await page.getByRole('button', { name: '自动命名测试', exact: true }).click()
  await expect(page.getByText('clip.mp4', { exact: true })).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: '自动命名整个目录', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toHaveText(
    '默认视频命名 · 视觉模型 · 本地测试'
  )
  await page.getByRole('button', { name: '开始改名', exact: true }).click()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await expect(page.getByRole('article').first().getByText('已完成', { exact: true })).toBeVisible({
    timeout: 65000
  })
  const successfulRun = page.getByRole('article').first()
  await successfulRun.getByRole('button', { name: '详情', exact: true }).click()
  const detail = page.getByRole('dialog')
  await expect(fileRecords(detail)).toHaveCount(1)
  await expect(fileRecords(detail)).toContainText('clip.mp4')
  await expect(fileRecords(detail)).toContainText('山间晨雾与日出.mp4')
  await expect(fileRecords(detail)).not.toContainText('未记录改名结果')
  await page.screenshot({ path: 'test-results/real-rename-record-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await fileRecords(detail).scrollIntoViewIfNeeded()
  await expect(detail.getByText('山间晨雾与日出.mp4', { exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/real-rename-record-mobile.png' })
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(successfulRun.getByRole('button', { name: '详情', exact: true })).toBeFocused()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const successes = (await (
    await page.request.get('/api/logs?category=success&action=automatic')
  ).json()) as { items: { id: number }[] }
  const diagnostics = await (
    await page.request.get(`/api/logs/${defined(successes.items[0]).id}/diagnostics`)
  ).json()
  expect(diagnostics.request).toContain('messages')
  expect(diagnostics.response).toContain('choices')
  expect(diagnostics.request).not.toContain('base64,')
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await expect(page.getByText('山间晨雾与日出.mp4', { exact: true })).toBeVisible({
    timeout: 10000
  })
  await page.getByRole('button', { name: '自动命名整个目录', exact: true }).click()
  await page.getByRole('button', { name: '开始改名', exact: true }).click()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await expect(page.getByRole('article').first()).toContainText('已完成', { timeout: 10000 })
  await expect(
    page
      .getByRole('article')
      .first()
      .getByText(/^跳过 \d+$/)
  ).toHaveText('跳过 1')
  await expect(page.getByRole('article').first().getByTitle('暂无模型请求记录')).toHaveText('—')
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await page.getByRole('button', { name: '还原 山间晨雾与日出.mp4', exact: true }).click()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(page.getByRole('button', { name: '自动命名 clip.mp4', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '自动命名整个目录', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toHaveText(
    '默认视频命名 · 视觉模型 · 本地测试'
  )
  await page.getByRole('button', { name: '开始改名', exact: true }).click()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await expect(page.getByRole('article').first().getByText('已完成', { exact: true })).toBeVisible({
    timeout: 65000
  })
  await expect(
    page
      .getByRole('article')
      .first()
      .getByText(/^成功 \d+$/)
  ).toHaveText('成功 1')
  await expect(
    page
      .getByRole('article')
      .first()
      .getByText(/^跳过 \d+$/)
  ).toHaveText('跳过 0')
})

test('目录日志分列与统一下拉框键盘操作', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '目录日志测试', exact: true }).click()
  await expect(page.getByText('IMG_20260901.mp4', { exact: true })).toBeVisible()
  const types = page.getByRole('group', { name: '类型筛选' })
  const other = types.getByRole('button', { name: '其他', exact: true })
  await other.press('Enter')
  await expect(other).toHaveAttribute('aria-pressed', 'true')
  await expect(bodyRows(page)).toHaveCount(0)
  await types.getByRole('button', { name: '全部', exact: true }).press('Space')
  await expect(page.getByText('IMG_20260901.mp4', { exact: true })).toBeVisible()
  const status = page.getByRole('combobox', { name: '处理状态筛选' })
  await status.click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await status.press('End')
  await status.press('Enter')
  await expect(status).toHaveText('自动命名')
  await expect(bodyRows(page)).toHaveCount(0)
  await status.click()
  await status.press('Home')
  await status.press('Enter')
  await expect(status).toHaveText('全部状态')
  await page.getByRole('button', { name: '双击或按 Enter 重命名 IMG_20260901.mp4' }).dblclick()
  const imgEditor = page.getByRole('textbox', { name: '编辑 IMG_20260901.mp4' })
  await imgEditor.fill('已占用名称')
  await imgEditor.press('Enter')
  await expect(bodyRows(page).getByRole('alert')).toContainText('目标已存在')
  await imgEditor.fill('旅行回忆')
  await imgEditor.press('Enter')
  await expect(page.getByText('旅行回忆.mp4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  const row = bodyRows(page).filter({ hasText: '旅行回忆.mp4' }).first()
  // Directory, old name and new name are separate cells; each holds only its own value.
  await expect(row.getByRole('cell', { name: '目录日志测试', exact: true })).toBeVisible()
  await expect(row.getByRole('cell', { name: 'IMG_20260901.mp4', exact: true })).toBeVisible()
  await expect(row.getByRole('cell', { name: '旅行回忆.mp4', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: '操作类型' }).click()
  await page.screenshot({ path: 'test-results/logs-dropdown.png', fullPage: true })
  await page.getByRole('heading', { name: '运行记录.' }).click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await expect(page.getByRole('columnheader', { name: '目录', exact: true })).toBeVisible()
  await expect(
    bodyRows(page)
      .filter({ hasText: 'IMG_20260901.mp4' })
      .first()
      .getByRole('cell', { name: '目录日志测试', exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: '计划管理', exact: true }).click()
  await page.getByRole('button', { name: '新建自动计划', exact: true }).click()
  const frequency = page.getByRole('combobox', { name: '执行频率' })
  await frequency.click()
  await frequency.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await frequency.click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.screenshot({ path: 'test-results/plan-dropdown.png', fullPage: true })
  await expect(page.getByRole('listbox')).toBeVisible()
})

test('取消运行必须确认，返回和关闭均不提交取消', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '取消测试', exact: true }).click()
  await expect(page.getByText('pending.mp4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '自动命名整个目录', exact: true }).click()
  await page.getByRole('button', { name: '开始改名', exact: true }).click()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  let cancellations = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/runs\/\d+\/cancel$/.test(request.url())) cancellations++
  })
  const row = page.getByRole('article').first()
  await row.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '取消运行' })).toBeVisible()
  expect(cancellations).toBe(0)
  await page.getByRole('dialog').getByRole('button', { name: '返回', exact: true }).click()
  expect(cancellations).toBe(0)
  await row.getByRole('button', { name: '取消', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(cancellations).toBe(0)
  await row.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.screenshot({ path: 'test-results/cancel-confirm.png', animations: 'disabled' })
  await page.getByRole('button', { name: '确认取消', exact: true }).click()
  await expect(row).toContainText('已取消', { timeout: 10000 })
  expect(cancellations).toBe(1)
})

test('状态颜色、每页居中和日志日历', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  const perPage = page.getByRole('combobox', { name: '每页条目数' })
  const alignment = await perPage.evaluate((el) => {
    const a = el.getBoundingClientRect(),
      b = el.querySelector('span')?.getBoundingClientRect()
    return b ? Math.abs(a.x + a.width / 2 - b.x - b.width / 2) : Infinity
  })
  expect(alignment).toBeLessThan(1)
  await perPage.click()
  await page.getByRole('option', { name: '50 项 / 页', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(50)
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  const today = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  await page.getByRole('button', { name: '起始日期', exact: true }).click()
  const calendar = page.getByRole('dialog', { name: '起始日期日历' })
  await expect(calendar).toBeVisible()
  await page.screenshot({ path: 'test-results/log-calendar.png', animations: 'disabled' })
  const request = page.waitForRequest(
    (r) => r.url().includes('/api/logs?') && new URL(r.url()).searchParams.get('from') !== ''
  )
  await calendar.getByRole('button', { name: today, exact: true }).click()
  const sent = await request
  const expected = await page.evaluate((day) => new Date(day + 'T00:00:00').toISOString(), today)
  expect(new URL(sent.url()).searchParams.get('from')).toBe(expected)
  await page.getByRole('button', { name: '结束日期', exact: true }).click()
  await page
    .getByRole('dialog', { name: '结束日期日历' })
    .getByRole('button', { name: '今天', exact: true })
    .click()
  await expect(page.getByRole('button', { name: '结束日期', exact: true })).toContainText(today)
  await page.getByRole('button', { name: '起始日期', exact: true }).click()
  await page
    .getByRole('dialog', { name: '起始日期日历' })
    .getByRole('button', { name: '清除', exact: true })
    .click()
  await expect(page.getByRole('button', { name: '起始日期', exact: true })).toHaveText('起始日期')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '筛选（1）', exact: true }).click()
  await page.getByRole('button', { name: '结束日期', exact: true }).click()
  const bounds = await page.getByRole('dialog', { name: '结束日期日历' }).boundingBox()
  expect(defined(bounds).x).toBeGreaterThanOrEqual(0)
  expect(defined(bounds).x + defined(bounds).width).toBeLessThanOrEqual(390)
  await page.screenshot({ path: 'test-results/log-calendar-mobile.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mockRunPages(
    page,
    [
      'queued',
      'scanning',
      'running',
      'completed',
      'partial_failure',
      'failed',
      'cancelled',
      'skipped'
    ].map((status, i) => ({
      id: i + 100,
      source: 'manual',
      targets: [1],
      recursive: true,
      status,
      created: new Date().toISOString(),
      finished: '',
      discovered: 1,
      done: 0,
      skipped: 0,
      failed: 0,
      plan: 0,
      model_config_id: 1,
      model_config_title: '',
      prompt_body: ''
    }))
  )
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  // Badge colours are a visual style check; the badge has no role of its own.
  await expect(page.locator('.status-badge')).toHaveCount(8)
  const colors = await page
    .locator('.status-badge')
    .evaluateAll((elements) =>
      Object.fromEntries(
        elements.map((e) => [e.getAttribute('data-status'), getComputedStyle(e).color])
      )
    )
  expect(colors.scanning).toBe(colors.running)
  expect(
    new Set(
      ['queued', 'running', 'completed', 'partial_failure', 'failed'].map(
        (status) => colors[status]
      )
    ).size
  ).toBe(5)
  await page.screenshot({
    path: 'test-results/status-colors.png',
    fullPage: true,
    animations: 'disabled'
  })
})

test('目录和批量自动命名区分处理范围，保留子目录选择和排除明细', async ({ page }) => {
  await login(page)
  const dialog = page.getByRole('dialog')
  const start = dialog.getByRole('button', { name: '开始改名' })
  const recursive = dialog.getByRole('switch', { name: '包含子目录' })
  await page.getByRole('button', { name: '自动命名整个目录' }).click()
  await expect(dialog).toContainText('忽略搜索、筛选和勾选')
  await expect(dialog).not.toContainText(/截图和提示词|已命名的视频|批次记录|当前模型/)
  await expect(start).toBeEnabled()
  await expect(recursive).toBeChecked()
  await dialog.screenshot({ path: 'test-results/directory-naming.png', animations: 'disabled' })
  await recursive.uncheck()
  await dialog.getByText('提示词', { exact: true }).click()
  await expect(dialog.getByText(/用于测试的独立提示词/)).toBeVisible()
  await expect(recursive).not.toBeChecked()
  await dialog.getByRole('button', { name: '取消' }).click()

  await page.getByRole('button', { name: '多选模式', exact: true }).click()
  for (const name of ['分页测试', 'VID_20260920_001.mp4', 'photo.png']) {
    await page.getByLabel('选择 ' + name, { exact: true }).check()
  }
  await page.getByRole('button', { name: '自动命名所选项' }).click()
  await expect(dialog).toContainText('1 个视频 · 1 个目录')
  await expect(dialog).toContainText('已选 3 项 · 排除 1 项')
  await expect(recursive).toBeChecked()
  await expect(start).toBeEnabled()
  await dialog.screenshot({ path: 'test-results/batch-naming.png', animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 568 })
  await dialog.getByText('明细', { exact: true }).click()
  const list = dialog.getByRole('list', { name: '所选明细' })
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(list.getByText('分页测试')).toBeVisible()
  await expect(list.getByText('VID_20260920_001.mp4')).toBeVisible()
  await expect(list.getByRole('listitem').filter({ hasText: 'photo.png' })).toContainText(
    '排除 · 不是视频或目录'
  )
  await expect(start).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.screenshot({ path: 'test-results/batch-naming-mobile.png', animations: 'disabled' })
  await recursive.uncheck()
  await page.route('**/api/runs', (route) =>
    route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
  )
  const request = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/runs'))
  await start.click()
  const body = (await request).postDataJSON()
  expect(body.targets).toHaveLength(2)
  expect(body.recursive).toBe(false)
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(recursive).not.toBeChecked()
  await expect(list).toBeVisible()
})

test('多选命名入队后不等待慢速状态查询', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  await page.getByLabel('选择 片段_0001.mp4', { exact: true }).check()
  await page.route('**/api/runs/999', (route) =>
    route.fulfill({ json: { id: 999, status: 'completed' } })
  )
  await page.route('**/api/runs', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    expect(route.request().postDataJSON().targets).toHaveLength(2)
    await route.fulfill({ status: 202, json: { id: 999 } })
  })
  let release!: () => void, started!: () => void
  const wait = new Promise<void>((resolve) => {
      release = resolve
    }),
    queryStarted = new Promise<void>((resolve) => {
      started = resolve
    })
  await page.route('**/api/entries/status?*', async (route) => {
    started()
    await wait
    await route.continue()
  })
  try {
    await page.getByRole('button', { name: '自动命名所选项', exact: true }).click()
    await page.getByRole('button', { name: '开始改名', exact: true }).click()
    await queryStarted
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(
      page.getByRole('status').filter({ hasText: '重命名批次 #999 已加入队列' })
    ).toBeVisible()
    // A delayed status refresh must not keep the shared saving flag locked.
    await page.getByRole('button', { name: '整个目录操作', exact: true }).click()
    await page
      .getByRole('group', { name: '当前目录操作' })
      .getByRole('button', { name: '标记', exact: true })
      .click()
    await expect(page.getByRole('button', { name: '确认标记', exact: true })).toBeEnabled()
    await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  } finally {
    release()
  }
})

for (const count of [1, 2])
  test(`多选 ${count} 项后迟到的目录刷新不移动勾选行`, async ({ page }) => {
    await login(page)
    await page.getByRole('button', { name: '分页测试', exact: true }).click()
    await expect(bodyRows(page)).toHaveCount(100)
    const directory = libraryDirectory(page.url())
    const snapshot = await (
      await page.request.get(`/api/directories/${directory}/entries?limit=100`)
    ).json()
    let releaseRefresh!: () => void, refreshStarted!: () => void
    const delayed = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    const started = new Promise<void>((resolve) => {
      refreshStarted = resolve
    })
    let requests = 0
    // The initial index has not included its first file yet. Its complete,
    // naturally sorted page arrives only after the user has selected files.
    await page.route(`**/api/directories/${directory}/entries?*`, async (route) => {
      if (++requests === 1) {
        await route.fulfill({
          json: { ...snapshot, items: snapshot.items.slice(1), refreshing: true }
        })
        return
      }
      refreshStarted()
      await delayed
      await route.fulfill({ json: { ...snapshot, refreshing: false } })
    })
    await page.reload()
    await expect(bodyRows(page)).toHaveCount(99)
    await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
    await page.route('**/api/runs/999', (route) =>
      route.fulfill({ json: { id: 999, status: 'completed' } })
    )
    await page.route('**/api/runs', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue()
        return
      }
      expect(route.request().postDataJSON().targets).toEqual(
        snapshot.items.slice(1, count + 1).map((e: Record<string, unknown>) => e.id)
      )
      await route.fulfill({ json: { id: 999 } })
    })
    try {
      for (let i = 1; i <= count; i++)
        await page.getByLabel(`选择 片段_000${i}.mp4`, { exact: true }).check()
      await started
      await page.getByRole('button', { name: '自动命名所选项', exact: true }).click()
      const refreshed = page.waitForResponse((r) =>
        r.url().includes(`/api/directories/${directory}/entries?`)
      )
      releaseRefresh()
      await refreshed
      await expect(page.getByRole('dialog')).toContainText(`${count} 个视频`)
      await expect(bodyRows(page).first().getByRole('checkbox')).toBeChecked()
      await expect(bodyRows(page).first()).toContainText('片段_0001.mp4')
      await expect(bodyRows(page).getByRole('checkbox', { checked: true })).toHaveCount(count)
      const updated = page.waitForResponse((r) => r.url().includes('/api/entries/status?'))
      await page.getByRole('button', { name: '开始改名', exact: true }).click()
      await updated
      await expect(page.getByRole('group', { name: '批量操作' }).getByText(/^已选 /)).toHaveText(
        `已选 ${count} 项`
      )
      await expect(bodyRows(page).getByRole('checkbox', { checked: true })).toHaveCount(count)
      await page.getByRole('button', { name: '刷新', exact: true }).click()
      await expect(bodyRows(page).first()).toContainText('片段_0000.mp4')
      await expect(bodyRows(page).getByRole('checkbox', { checked: true })).toHaveCount(count)
    } finally {
      releaseRefresh()
    }
  })

test('弹窗锁滚动、多选反选、批量还原和视频播放', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  const toolbar = page.getByRole('group', { name: '批量操作' })
  await page.getByRole('button', { name: '反选本页', exact: true }).click()
  await expect(bodyRows(page).getByRole('checkbox', { checked: true })).toHaveCount(99)
  await page.getByRole('button', { name: '反选本页', exact: true }).click()
  await expect(bodyRows(page).getByRole('checkbox', { checked: true })).toHaveCount(1)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.getByText('已选 1 项', { exact: true })).toBeVisible()
  await page.getByLabel('选择 片段_0100.mp4', { exact: true }).check()
  await page.route('**/api/runs/999', (route) =>
    route.fulfill({ json: { id: 999, status: 'completed' } })
  )
  await page.route('**/api/runs', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON().targets).toHaveLength(2)
      await route.fulfill({ json: { id: 999 } })
    } else await route.continue()
  })
  await page.getByRole('button', { name: '自动命名所选项', exact: true }).click()
  await page.getByRole('button', { name: '开始改名', exact: true }).click()
  await expect(
    page.getByRole('status').filter({ hasText: '重命名批次 #999 已加入队列' })
  ).toBeVisible()
  await page.unroute('**/api/runs')
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  for (const n of ['0000', '0001']) {
    await page.getByRole('button', { name: `双击或按 Enter 重命名 片段_${n}.mp4` }).dblclick()
    const batchEditor = page.getByRole('textbox', { name: `编辑 片段_${n}.mp4` })
    await batchEditor.fill(`批量_${n}`)
    await batchEditor.press('Enter')
    await expect(page.getByText(`批量_${n}.mp4`, { exact: true })).toBeVisible()
    await page.getByLabel(`选择 批量_${n}.mp4`, { exact: true }).check()
  }
  await toolbar.getByRole('button', { name: '还原', exact: true }).click()
  const restore = page.getByRole('dialog', { name: '批量还原', exact: true })
  await expect(restore).toContainText('2 个视频')
  const targets = restore.getByRole('list', { name: '所选明细' })
  await expect(targets).toBeHidden()
  await restore.getByText('明细', { exact: true }).click()
  await expect(targets).toContainText('批量_0000.mp4')
  await expect(targets).toContainText('批量_0001.mp4')
  await restore.screenshot({ path: 'test-results/batch-restore.png', animations: 'disabled' })
  await restore.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '已还原 2 项，失败 0 项' })).toBeVisible()
  await expect(page.getByText('片段_0000.mp4', { exact: true })).toBeVisible()
  await expect(page.getByText('片段_0001.mp4', { exact: true })).toBeVisible()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  await page.getByLabel('选择 片段_0001.mp4', { exact: true }).check()
  await page.screenshot({ path: 'test-results/library-multiselect.png', animations: 'disabled' })
  await page.getByRole('button', { name: '计划管理', exact: true }).click()
  await page.getByRole('button', { name: '新建手动计划', exact: true }).click()
  const before = await page.evaluate(() => window.scrollY)
  await page.mouse.move(400, 400)
  await page.mouse.wheel(0, 1200)
  // Measures that the locked page stays still after the wheel event settles.
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => window.scrollY)).toBe(before)
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden')
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await page.getByRole('button', { name: '媒体库', exact: true }).click()
  await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
  await expect(page.getByLabel('视频画面', { exact: true })).toBeVisible()
  await expect
    .poll(() =>
      page.getByLabel('视频画面', { exact: true }).evaluate((v: HTMLVideoElement) => v.readyState)
    )
    .toBeGreaterThanOrEqual(2)
  await expect(page.getByLabel('视频画面', { exact: true })).not.toHaveAttribute('controls')
  const seek = page.getByRole('slider', { name: '播放进度' })
  await expect(seek).toBeEnabled()
  await page.getByLabel('视频画面', { exact: true }).evaluate((v: HTMLVideoElement) => {
    v.pause()
  })
  await seek.fill('0.5')
  await expect
    .poll(() =>
      page.getByLabel('视频画面', { exact: true }).evaluate((v: HTMLVideoElement) => v.currentTime)
    )
    .toBeCloseTo(0.5, 1)
  await page.getByRole('button', { name: '静音', exact: true }).click()
  expect(
    await page.getByLabel('视频画面', { exact: true }).evaluate((v: HTMLVideoElement) => v.muted)
  ).toBe(true)
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.5')
  expect(
    await page.getByLabel('视频画面', { exact: true }).evaluate((v: HTMLVideoElement) => v.volume)
  ).toBe(0.5)
  await page.mouse.move(0, 0)
  // Measures that the controls stay visible past the 3 s idle hide delay while paused.
  await page.waitForTimeout(3200)
  await expect(seek).toBeVisible()
  await page.screenshot({ path: 'test-results/video-modal.png', animations: 'disabled' })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByLabel('视频画面', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
  // The point lies on the backdrop, outside the dialog.
  await page.mouse.click(5, 5)
  await expect(page.getByLabel('视频画面', { exact: true })).toHaveCount(0)
})

test('模型 URL 预设、检测模型、密钥保留与编辑参数', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '新增配置', exact: true }).click()
  const presets = [
    ['智谱', 'https://open.bigmodel.cn/api/paas/v4'],
    ['DeepSeek', 'https://api.deepseek.com/v1'],
    ['OpenAI', 'https://api.openai.com/v1'],
    ['Claude', 'https://api.anthropic.com/v1'],
    ['Ollama', 'http://127.0.0.1:11434/v1'],
    ['自定义', '']
  ] as const
  for (const [name, url] of presets) {
    await page.getByRole('combobox', { name: '服务类型', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
    await expect(page.getByLabel('服务 URL', { exact: true })).toHaveValue(url)
  }
  await page.getByLabel('配置名称', { exact: true }).fill('检测与密钥测试')
  await page.getByLabel('服务 URL', { exact: true }).fill(modelURL())
  await page.getByLabel('API 密钥', { exact: true }).fill('ui-secret-not-in-response')
  await page
    .getByLabel('模型名称', { exact: true })
    .fill('/models/Qwen3-VL-8B-Instruct-heretic-Q8_0.gguf')
  const detectControlsDoNotOverlap = () =>
    page.locator('.model-detect').evaluate((row) => {
      const bounds = row.getBoundingClientRect()
      const controls = [row.querySelector('input'), row.querySelector(':scope > button')].map(
        (e) => e?.getBoundingClientRect() ?? new DOMRect(NaN, NaN, NaN, NaN)
      )
      return controls.every(
        (a, i) =>
          a.left >= bounds.left - 1 &&
          a.right <= bounds.right + 1 &&
          controls
            .slice(i + 1)
            .every(
              (b) =>
                a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
            )
      )
    })
  expect(await detectControlsDoNotOverlap()).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await detectControlsDoNotOverlap()).toBe(true)
  await page.screenshot({ path: 'test-results/model-detect-mobile.png', animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  const detectionRequest = page.waitForRequest((r) => r.url().endsWith('/model-configs/detect'))
  await page.getByRole('button', { name: '检测可用模型', exact: true }).click()
  expect((await detectionRequest).postDataJSON().detect_timeout_seconds).toBeUndefined()
  await expect(page.getByText('检测到 2 个模型', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: '检测到的模型', exact: true }).click()
  await page.getByRole('option', { name: 'second-model', exact: true }).click()
  await expect(page.getByLabel('模型名称', { exact: true })).toHaveValue('second-model')
  await page.getByText('高级参数', { exact: true }).click()
  await page.getByLabel('温度', { exact: true }).fill('0')
  await page.getByLabel('最大输出 token', { exact: true }).fill('2048')
  await page.getByRole('combobox', { name: '命名提示词', exact: true }).click()
  await page.getByRole('option', { name: '测试提示词', exact: true }).click()
  await page.screenshot({ path: 'test-results/model-config-form.png', animations: 'disabled' })
  const savedResponse = page.waitForResponse(
    (r) => r.url().endsWith('/api/model-configs') && r.request().method() === 'POST'
  )
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  const saved = await (await savedResponse).json()
  expect(saved.has_api_key).toBe(true)
  expect(saved.api_key).toBeUndefined()
  expect(JSON.stringify(saved)).not.toContain('ui-secret-not-in-response')
  await page.reload()
  const card = page.getByRole('article', { name: '检测与密钥测试' })
  await expect(card).toContainText('second-model')
  await expect(card).toContainText('2048')
  await page.screenshot({ path: 'test-results/model-configs-desktop.png', animations: 'disabled' })
  await page.getByRole('button', { name: '编辑模型配置 检测与密钥测试', exact: true }).click()
  await expect(page.getByLabel('API 密钥', { exact: true })).toHaveValue('')
  const editor = page.getByRole('dialog', { name: '编辑模型配置' })
  await expect(editor.getByRole('switch', { name: '清除已保存密钥' })).not.toBeChecked()
  await editor.screenshot({ path: 'test-results/model-edit.png', animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await editor.screenshot({ path: 'test-results/model-edit-mobile.png', animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByText('高级参数', { exact: true }).click()
  await expect(page.getByLabel('温度', { exact: true })).toHaveValue('0')
  await page.getByLabel('温度', { exact: true }).fill('0.5')
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(card).toContainText('已设置')
  await page.getByRole('button', { name: '编辑模型配置 检测与密钥测试', exact: true }).click()
  await page.getByLabel('服务 URL', { exact: true }).fill(`${modelURL()}/changed`)
  await page.getByRole('button', { name: '检测可用模型', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('重新填写密钥')
  await page.getByLabel('服务 URL', { exact: true }).fill(modelURL())
  await page.getByLabel('清除已保存密钥', { exact: true }).check()
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(card).toContainText('未设置')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/model-configs-mobile.png', animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test('运行记录文件名分列、省略与操作颜色', async ({ page }) => {
  await login(page)
  const old = '旧文件名'.repeat(35) + '.mp4',
    next = '新文件名'.repeat(35) + '.mp4'
  await page.route('**/api/logs?*', (route) =>
    route.fulfill({
      json: {
        items: ['manual', 'automatic', 'restore', 'scan', 'run', 'schedule'].map((action, i) => ({
          id: 100 + i,
          category: 'success',
          action,
          old_path: '测试目录/' + old,
          new_path: '测试目录/' + next,
          created: new Date().toISOString(),
          run: 1,
          model: action === 'automatic' ? 'fixture-model' : '',
          model_config_title: action === 'automatic' ? 'fixture profile' : ''
        })),
        total: 6,
        offset: 0,
        limit: 100
      }
    })
  )
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await expect(page.getByRole('columnheader', { name: '旧文件名', exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '新文件名', exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '模型配置', exact: true })).toBeVisible()
  const records = bodyRows(page.getByRole('table')).filter({
    has: page.getByRole('button', { name: '详情', exact: true })
  })
  // The date and time stack on two lines inside the first cell.
  await expect(
    records.first().getByRole('cell').first().locator('.stacked-date-time span')
  ).toHaveCount(2)
  await expect(records.nth(1).getByText('fixture profile', { exact: true })).toBeVisible()
  const cell = page.getByTitle(old, { exact: true }).first()
  expect(
    await cell.evaluate(
      (e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow === 'ellipsis'
    )
  ).toBeTruthy()
  await cell.hover()
  // Action badge colours are a visual style check.
  const colors = await page
    .locator('.action-badge')
    .evaluateAll((elements) => elements.map((e) => getComputedStyle(e).color))
  expect(new Set(colors).size).toBe(6)
  await page.screenshot({ path: 'test-results/task-history.png', animations: 'disabled' })
})

test('表格内容与下拉面板中轴对齐', async ({ page }) => {
  await login(page)
  expect(
    await page.locator('.file-table th,.file-table td').evaluateAll((cells) =>
      cells.every((cell) => {
        const expected = cell.classList.contains('filename-cell') ? 'left' : 'center'
        return getComputedStyle(cell).textAlign === expected
      })
    )
  ).toBe(true)
  await expect(page.locator('.file-table .row-actions').first()).toHaveCSS(
    'justify-content',
    'center'
  )
  for (const label of ['处理状态筛选', '每页条目数']) {
    const combo = page.getByRole('combobox', { name: label })
    const outer = await combo.boundingBox(),
      inner = await combo.locator('span').boundingBox()
    expect(
      Math.abs(
        defined(outer).x + defined(outer).width / 2 - defined(inner).x - defined(inner).width / 2
      )
    ).toBeLessThan(1)
    await combo.click()
    const triggerBox = await combo.boundingBox(),
      menuBox = await page.getByRole('listbox').boundingBox()
    expect(
      Math.abs(
        defined(triggerBox).x +
          defined(triggerBox).width / 2 -
          defined(menuBox).x -
          defined(menuBox).width / 2
      )
    ).toBeLessThan(1)
    const option = page.getByRole('option').first()
    const ob = await option.boundingBox(),
      ib = await option.locator('span').boundingBox()
    expect(
      Math.abs(defined(ob).x + defined(ob).width / 2 - defined(ib).x - defined(ib).width / 2)
    ).toBeLessThan(1)
    await combo.press('Escape')
  }
  await page.screenshot({ path: 'test-results/library-centered.png', animations: 'disabled' })
  const longDirectory = '长目录与素材归档'.repeat(12),
    longName = '很长的视频文件名称'.repeat(16) + '.mp4'
  await page.route('**/api/extractions?*', (route) =>
    route.fulfill({
      json: {
        success: {
          items: [
            {
              id: 9001,
              run: 22,
              entry: 1,
              path: longDirectory + '/' + longName,
              source: 'automatic',
              status: 'completed',
              started: '2026-09-28T13:58:03.000Z',
              finished: '2026-09-28T13:58:06.000Z',
              duration_ms: 3000,
              cached: false,
              frames: 12
            }
          ],
          total: 1,
          offset: 0,
          limit: 100
        },
        failure: { items: [], total: 0, offset: 0, limit: 100 },
        running: 0
      }
    })
  )
  await page.getByRole('button', { name: '抽帧记录', exact: true }).click()
  await expect(bodyRows(page.getByRole('region', { name: '抽帧成功', exact: true }))).toHaveCount(1)
  expect(
    await page
      .locator('.extraction-table th,.extraction-table td')
      .evaluateAll((es) => es.every((e) => getComputedStyle(e).textAlign === 'center'))
  ).toBe(true)
  for (const selector of ['.stacked-date-time', '.log-directory', '.history-filename']) {
    const element = page.locator('.extraction-table ' + selector).first()
    const deviation = await element.evaluate((el) => {
      const a = el.getBoundingClientRect(),
        b = el.closest('td')?.getBoundingClientRect()
      return b ? Math.abs(a.x + a.width / 2 - b.x - b.width / 2) : Infinity
    })
    expect(deviation).toBeLessThan(1)
  }
  const filename = page.getByTitle(longName, { exact: true })
  await expect(filename).toBeVisible()
  expect(await filename.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  expect(
    await page
      .locator('.extraction-table .stacked-date-time')
      .first()
      .evaluate((el) => getComputedStyle(el).textAlign)
  ).toBe('center')
  await page.screenshot({ path: 'test-results/extraction-centered.png', animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({
    path: 'test-results/extraction-centered-mobile.png',
    animations: 'disabled'
  })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  const date = page.getByRole('button', { name: '起始日期', exact: true })
  await date.click()
  const db = await date.boundingBox(),
    pb = await page.getByRole('dialog', { name: '起始日期日历' }).boundingBox()
  expect(
    Math.abs(defined(db).x + defined(db).width / 2 - defined(pb).x - defined(pb).width / 2)
  ).toBeLessThan(1)
  await page.screenshot({ path: 'test-results/calendar-axis.png', animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(async () => {
      const r = await page.getByRole('dialog', { name: '起始日期日历' }).boundingBox()
      return !!r && r.x >= 8 && r.x + r.width <= 382
    })
    .toBe(true)
})

test('默认全部类型、视频和图片筛选与弹窗预览', async ({ page }) => {
  await login(page)
  const filter = page.getByRole('group', { name: '类型筛选' })
  const all = filter.getByRole('button', { name: '全部', exact: true })
  const videos = filter.getByRole('button', { name: '视频', exact: true })
  const images = filter.getByRole('button', { name: '图片', exact: true })
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '2026 · 旅行记录', exact: true })).toBeVisible()
  await expect(page.getByText('photo.png', { exact: true })).toBeVisible()
  await videos.click()
  await expect(videos).toHaveAttribute('aria-pressed', 'true')
  await expect(all).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: '2026 · 旅行记录', exact: true })).toBeVisible()
  await expect(page.getByText('photo.png', { exact: true })).toHaveCount(0)
  await images.click()
  await expect(images).toHaveAttribute('aria-pressed', 'true')
  await expect(videos).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('photo.png', { exact: true })).toBeVisible()
  await expect(page.getByText('VID_20260920_001.mp4', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '查看图片 photo.png', exact: true }).click()
  const img = page.getByRole('dialog').getByRole('img', { name: 'photo.png', exact: true })
  await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1)
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(img).toHaveCount(0)
  await page.getByRole('button', { name: '预览图片 photo.png', exact: true }).click()
  // The point lies on the backdrop, outside the dialog.
  await page.mouse.click(5, 5)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('失败记录诊断展开、收起与复制', async ({ page }) => {
  await login(page)
  await page.route('**/api/logs?*', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: 999,
            has_request: true,
            has_response: true,
            category: 'failure',
            action: 'automatic',
            old_path: 'clip.mp4',
            message: 'model_output_truncated',
            created: new Date().toISOString()
          }
        ],
        total: 1,
        offset: 0,
        limit: 100
      }
    })
  )
  await page.route('**/api/logs/999/diagnostics', (r) =>
    r.fulfill({
      json: {
        request: '{"model":"test","max_tokens":1024}',
        response: '{"finish_reason":"length","reasoning_content":"test"}'
      }
    })
  )
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByRole('button', { name: '原始请求', exact: true }).click()
  await expect(page.getByRole('region', { name: '诊断内容' })).toContainText('max_tokens')
  await page.getByRole('button', { name: '原始响应', exact: true }).click()
  await expect(page.getByRole('region', { name: '诊断内容' })).toContainText('finish_reason')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: '复制', exact: true }).click()
  await expect(page.getByRole('button', { name: '已复制', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '原始响应', exact: true }).click()
  await expect(page.getByRole('region', { name: '诊断内容' })).toHaveCount(0)
})

test('思考模式参数选择、保存与预算校验', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '新增配置', exact: true }).click()
  const select = async (label: string, name: string) => {
    await page.getByRole('combobox', { name: label, exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await page.getByText('高级参数', { exact: true }).click()
  await page.getByLabel('并发任务数', { exact: true }).fill('4')
  await page.getByLabel('配置名称', { exact: true }).fill('思考控制测试')
  await page.getByLabel('服务 URL', { exact: true }).fill(modelURL())
  await page.getByLabel('模型名称', { exact: true }).fill('local-vision')
  await select('命名提示词', '测试提示词')
  await select('思考模式', '关闭思考')
  await select('思考参数类型', '本地模板 · enable_thinking')
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '编辑模型配置 思考控制测试', exact: true }).click()
  await page.getByText('高级参数', { exact: true }).click()
  await expect(page.getByLabel('并发任务数', { exact: true })).toHaveValue('4')
  await expect(page.getByRole('combobox', { name: '思考模式', exact: true })).toHaveText('关闭思考')
  await expect(page.getByRole('combobox', { name: '思考参数类型', exact: true })).toHaveText(
    '本地模板 · enable_thinking'
  )
  await select('服务类型', 'DeepSeek')
  await select('思考模式', '开启思考')
  await expect(page.getByRole('combobox', { name: '思考参数类型', exact: true })).toHaveCount(0)
  await expect(page.getByText('thinking', { exact: true })).toBeVisible()
  await select('思考模式', '跟随模型默认')
  await expect(page.getByText('thinking', { exact: true })).toHaveCount(0)
  await select('服务类型', 'Claude')
  await page.getByLabel('模型名称', { exact: true }).fill('claude-sonnet-4-5')
  await page.getByLabel('API 密钥', { exact: true }).fill('fake-key')
  await select('思考模式', '开启思考')
  await expect(page.locator('.thinking-adapter-auto span')).toHaveText('固定思考预算')
  await expect(page.getByLabel('固定思考预算', { exact: true })).toBeVisible()
  await expect(page.getByLabel('温度', { exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('小于最大输出')
  await page.getByLabel('最大输出 token', { exact: true }).fill('4096')
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('llama.cpp 预算保存与参数双列布局', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '新增配置', exact: true }).click()
  const select = async (label: string, name: string) => {
    await page.getByRole('combobox', { name: label, exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await page.getByText('高级参数', { exact: true }).click()
  await page.getByLabel('配置名称', { exact: true }).fill('llama预算测试')
  await page.getByLabel('服务 URL', { exact: true }).fill(modelURL())
  await page.getByLabel('模型名称', { exact: true }).fill('qwen-local')
  await select('命名提示词', '测试提示词')
  await select('思考模式', '开启思考')
  await select('思考参数类型', 'llama.cpp · 思考预算')
  const budget = page.getByLabel('思考预算', { exact: true }),
    max = page.getByLabel('最大输出 token', { exact: true })
  await expect(budget).toHaveValue('512')
  await expect(page.getByLabel('温度', { exact: true })).toBeDisabled()
  await max.fill('512')
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('小于最大输出')
  await max.fill('2048')
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '编辑模型配置 llama预算测试', exact: true }).click()
  await page.getByText('高级参数', { exact: true }).click()
  await expect(budget).toHaveValue('512')
  await expect(max).toHaveValue('2048')
  await expect(page.getByRole('combobox', { name: '思考参数类型', exact: true })).toHaveText(
    'llama.cpp · 思考预算'
  )
  await budget.scrollIntoViewIfNeeded()
  const a = await budget.boundingBox(),
    b = await max.boundingBox()
  expect(a && b).toBeTruthy()
  expect(Math.abs(defined(a).y - defined(b).y)).toBeLessThan(2)
  expect(defined(b).x).toBeGreaterThan(defined(a).x + defined(a).width)
  await page.screenshot({
    path: 'test-results/model-parameters-desktop.png',
    animations: 'disabled'
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await budget.scrollIntoViewIfNeeded()
  const mobileA = await budget.boundingBox(),
    mobileB = await max.boundingBox()
  expect(Math.abs(defined(mobileA).x - defined(mobileB).x)).toBeLessThan(2)
  expect(defined(mobileB).y).toBeGreaterThan(defined(mobileA).y + defined(mobileA).height)
  await page.screenshot({
    path: 'test-results/model-parameters-mobile.png',
    animations: 'disabled'
  })
  await select('思考模式', '关闭思考')
  await expect(budget).toHaveCount(0)
  await select('思考模式', '跟随模型默认')
  await expect(page.getByRole('combobox', { name: '思考参数类型', exact: true })).toHaveCount(0)
})

test('图片按钮和方向键循环仅遍历图片', async ({ page }) => {
  await login(page)
  await page
    .getByRole('group', { name: '类型筛选' })
    .getByRole('button', { name: '图片', exact: true })
    .click()
  await page.getByRole('button', { name: '查看图片 photo.png', exact: true }).click()
  // The viewer focuses itself, not the first tool button, so keys light no focus ring; the margins close it.
  const viewer = page.getByRole('dialog')
  await expect(viewer).toBeFocused()
  const frame = defined(await viewer.boundingBox())
  expect(frame.x).toBeGreaterThanOrEqual(40)
  expect(frame.y).toBeGreaterThanOrEqual(40)
  for (const [key, name] of [
    ['ArrowLeft', 'photo5.png'],
    ['ArrowRight', 'photo.png']
  ] as const) {
    await page.keyboard.press(key)
    await expect(viewer).toHaveAttribute('aria-label', name)
  }
  await expect(viewer).toBeFocused()
  for (const name of ['photo2.png', 'photo3.png', 'photo4.png', 'photo5.png', 'photo.png']) {
    await page.getByRole('button', { name: '下一张图片', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', name)
  }
  await page.getByRole('button', { name: '上一张图片', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', 'photo5.png')
  for (const [key, name] of [
    ['ArrowRight', 'photo.png'],
    ['ArrowDown', 'photo2.png'],
    ['ArrowLeft', 'photo.png'],
    ['ArrowUp', 'photo5.png']
  ] as const) {
    await page.keyboard.press(key)
    await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', name)
  }
  await page.screenshot({ path: 'test-results/image-gallery.png', animations: 'disabled' })
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('模型复制与删除确认', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '复制模型配置 默认视频命名', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByLabel('配置名称', { exact: true })).toHaveValue('默认视频命名 副本')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '删除模型配置 默认视频命名 副本', exact: true }).click()
  const deletion = page.getByRole('dialog', { name: '删除模型配置' })
  await expect(deletion.locator('.dialog-target strong')).toHaveText('默认视频命名 副本')
  await settleAnimations(page)
  await deletion.screenshot({ path: 'test-results/model-delete.png', animations: 'disabled' })
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(
    page.getByRole('button', { name: '删除模型配置 默认视频命名 副本', exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: '删除模型配置 默认视频命名 副本', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(
    page.getByRole('button', { name: '删除模型配置 默认视频命名 副本', exact: true })
  ).toHaveCount(0)
  // Earlier tests may have switched the global default; reset it before checking that the default cannot be deleted.
  await page.getByRole('radio', { name: '设为全局默认 默认视频命名', exact: true }).check()
  await page.getByRole('button', { name: '删除模型配置 默认视频命名', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('全局默认')
})

test('图片识别测试与智谱 Coding Plan 预设', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '新增配置', exact: true }).click()
  await page.getByRole('combobox', { name: '服务类型', exact: true }).click()
  await page.getByRole('option', { name: '智谱 Coding Plan', exact: true }).click()
  await expect(page.getByLabel('服务 URL', { exact: true })).toHaveValue(
    'https://open.bigmodel.cn/api/coding/paas/v4'
  )
  await page.getByLabel('模型名称', { exact: true }).fill('glm-4.6v')
  await page.getByLabel('API 密钥', { exact: true }).fill('fake-key')
  await page.setViewportSize({ width: 320, height: 650 })
  const editor = page.getByRole('dialog', { name: '新增模型配置' })
  await expect(editor).not.toContainText('模型列表检测的超时时间')
  await expect(editor.getByText('内置图片 · 可能计费')).toBeVisible()
  await expect(editor.getByText('测试超时', { exact: true })).toBeVisible()
  expect(
    await editor.locator('.modal-content').evaluate((el) => el.scrollWidth <= el.clientWidth)
  ).toBe(true)
  const timeout = page.getByRole('combobox', { name: '图片测试超时', exact: true })
  await expect(timeout).toHaveText('5s')
  expect(await timeout.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true)
  await timeout.click()
  await expect(page.getByRole('option')).toHaveText(['5s', '10s', '15s'])
  await page.getByRole('option', { name: '10s', exact: true }).click()
  await expect(timeout).toHaveText('10s')
  await expect(timeout).toHaveCSS('min-height', '44px')
  const timeoutLabel = editor.getByText('测试超时', { exact: true })
  expect(
    await timeoutLabel.evaluate(
      (el) => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1
    )
  ).toBe(true)
  await editor.screenshot({ path: 'test-results/model-narrow.png', animations: 'disabled' })
  let calls = 0
  await page.route('**/api/model-configs/test-vision', (r) => {
    calls++
    expect(r.request().postDataJSON().provider).toBe('zhipu-coding')
    expect(r.request().postDataJSON().probe_timeout_seconds).toBe(10)
    return r.fulfill({
      json: {
        status: 'passed',
        answer: 'red,green,blue,yellow',
        expected: 'red,green,blue,yellow',
        elapsed_ms: 123,
        http_status: 200
      }
    })
  })
  await page.getByRole('button', { name: '测试图片识别', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '测试图片识别正确' })).toBeVisible()
  expect(calls).toBe(1)
  await page.getByLabel('模型名称', { exact: true }).fill('other')
  await expect(page.getByRole('status').filter({ hasText: '测试图片识别正确' })).toHaveCount(0)
})

test('清除已选和全部历史不影响还原', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '双击或按 Enter 重命名 VID_20260920_001.mp4' }).dblclick()
  const clearEditor = page.getByRole('textbox', { name: '编辑 VID_20260920_001.mp4' })
  await clearEditor.fill('清除保留测试')
  await clearEditor.press('Enter')
  await expect(page.getByText('清除保留测试.mp4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '双击或按 Enter 重命名 清除保留测试.mp4' }).dblclick()
  const conflictEditor = page.getByRole('textbox', { name: '编辑 清除保留测试.mp4' })
  await conflictEditor.fill('已占用名称')
  await conflictEditor.press('Enter')
  await expect(bodyRows(page).getByRole('alert')).toBeVisible()
  await conflictEditor.press('Escape')
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '多选', exact: true }).click()
  const row = bodyRows(page).filter({ hasText: '清除保留测试.mp4' }).first()
  await row.getByRole('checkbox').check()
  await page.getByRole('button', { name: '清除记录', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(row).toBeVisible()
  await page.getByRole('button', { name: '清除记录', exact: true }).click()
  await page.getByRole('button', { name: '确认清除', exact: true }).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  const failed = bodyRows(page).filter({ hasText: '清除保留测试.mp4' }).first()
  await expect(failed).toBeVisible()
  await failed.getByRole('button', { name: '详情' }).click()
  await expect(page.getByRole('dialog')).not.toContainText('原始请求')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '清除记录', exact: true }).click()
  await expect(page.getByRole('button', { name: '确认清除', exact: true })).toBeDisabled()
  await page.getByRole('radio', { name: /^全部记录/ }).check()
  await expect(page.getByRole('dialog').getByText('失败记录', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /清除全部（\d+ 条）/ }).click()
  await expect(page.getByRole('heading', { name: '没有失败记录', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '清除记录', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await page.getByRole('button', { name: '还原 清除保留测试.mp4', exact: true }).click()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(bodyRows(page).getByText('VID_20260920_001.mp4', { exact: true })).toBeVisible()
})

test('后台标记查询断连后使用同一请求重试', async ({ page }) => {
  await login(page)
  const keys: string[] = []
  let polls = 0
  await page.route('**/api/entries/processed', async (route) => {
    keys.push(defined(route.request().headers()['idempotency-key']))
    await route.fulfill({
      status: 202,
      json: {
        key: route.request().headers()['idempotency-key'],
        status: 'running',
        changed: 1,
        unchanged: 0,
        failed: 0,
        failures: [],
        interrupted: false
      }
    })
  })
  await page.route('**/api/entries/processed/status/*', async (route) => {
    // The request wrapper retries a dropped read twice; the third drop reaches the page.
    if (++polls <= 3) {
      await route.abort('connectionreset')
      return
    }
    await route.fulfill({
      json: {
        key: keys[0],
        status: 'completed',
        changed: 230,
        unchanged: 0,
        failed: 0,
        failures: [],
        interrupted: false
      }
    })
  })
  await page.getByRole('button', { name: '标记已处理 分页测试', exact: true }).click()
  await page.getByRole('button', { name: '确认标记', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText(
    '已变更 1 · 未变更 0 · 失败 0'
  )
  await expect(page.getByRole('dialog').getByRole('button', { name: '正在处理…' })).toBeDisabled()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('后台任务可能仍在执行')
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('已确认变更 1 个文件')
  await page.getByRole('button', { name: '确认标记', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '已标记 230 个文件' })).toBeVisible()
  expect(keys).toHaveLength(1)
  expect(keys[0]).toBeTruthy()
  // Three automatic attempts, then the one the user's retry starts.
  expect(polls).toBe(4)
})

test('手动处理标记、目录递归与跨页批量取消', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '标记已处理 VID_20260920_001.mp4', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('跳过自动命名')
  await page.getByRole('button', { name: '确认标记', exact: true }).click()
  const row = bodyRows(page).filter({ hasText: 'VID_20260920_001.mp4' })
  await expect(row).toContainText('手动标记已处理')
  await expect(
    row.getByRole('button', { name: '自动命名 VID_20260920_001.mp4', exact: true })
  ).toBeDisabled()
  await expect(
    row.getByRole('button', { name: '还原 VID_20260920_001.mp4', exact: true })
  ).toHaveCount(0)
  await page
    .getByRole('button', { name: '取消已处理标记 VID_20260920_001.mp4', exact: true })
    .click()
  await expect(page.getByRole('dialog')).toContainText('可再次自动命名')
  await page.getByRole('button', { name: '确认取消标记', exact: true }).click()
  await expect(row).toContainText('未处理')
  await page.getByRole('button', { name: '标记已处理 分页测试', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('所有子目录')
  await page.getByRole('button', { name: '确认标记', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(
    page.getByRole('status').filter({ hasText: '已标记 230 个文件，未变更 0 个，失败 0 项' })
  ).toBeVisible()
  await expect(
    bodyRows(page).filter({ has: page.getByRole('button', { name: '分页测试', exact: true }) })
  ).toContainText('全部已处理')
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByLabel('选择 片段_0100.mp4', { exact: true }).check()
  const toolbar = page.getByRole('group', { name: '批量操作' })
  await toolbar.getByRole('button', { name: '取消标记', exact: true }).click()
  const unmark = page.getByRole('dialog', { name: '取消标记', exact: true })
  await expect(unmark).toContainText('2 个视频')
  await unmark.getByText('明细', { exact: true }).click()
  const targets = unmark.getByRole('list', { name: '所选明细' })
  await expect(targets).toContainText('片段_0000.mp4')
  await expect(targets).toContainText('片段_0100.mp4')
  await unmark.screenshot({ path: 'test-results/batch-unmark.png', animations: 'disabled' })
  await page.getByRole('button', { name: '确认取消标记', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '已取消标记 2 个文件' })).toBeVisible()
  await expect(page.getByRole('group', { name: '当前目录概况' })).toContainText('部分已处理')
  await expect(page.getByText('已选 2 项', { exact: true })).toBeVisible()
  await expect(bodyRows(page).filter({ hasText: '片段_0100.mp4' })).toContainText('未处理')
  await page.getByRole('button', { name: '整个目录操作', exact: true }).click()
  await page
    .getByRole('group', { name: '当前目录操作' })
    .getByRole('button', { name: '取消标记', exact: true })
    .click()
  await page.getByRole('button', { name: '确认取消标记', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(30)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('单视频自动命名合并模型信息，按需展开提示词，未知地址仍需确认', async ({ page }) => {
  await login(page)
  const trigger = page.getByRole('button', { name: '自动命名 VID_20260920_001.mp4', exact: true })
  const longModel = 'vision-'.repeat(12) + 'large'
  await page.route('**/api/system/settings', (route) =>
    route.fulfill({ json: { settings: { retry_enabled: true, fallback_model_id: 2 } } })
  )
  await page.route('**/api/model-configs', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 1,
            title: '旅行',
            model: 'vision',
            ready: true,
            body: '描述画面',
            base_url: 'https://main.invalid/v1?key=private'
          },
          {
            id: 2,
            title: '备用',
            model: longModel,
            ready: true,
            body: '概括主题',
            base_url: 'https://fallback.invalid/v1'
          },
          { id: 3, title: '待核对', model: 'vision', ready: true, base_url: '' }
        ]
      }
    })
  )
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '自动命名' })
  const picker = dialog.getByRole('combobox', { name: '模型', exact: true })
  const submit = dialog.getByRole('button', { name: '开始改名' })
  const prompt = dialog.getByText('提示词', { exact: true })
  await expect(picker).toHaveText('旅行 · vision')
  await expect(submit).toBeEnabled()
  await expect(dialog).not.toContainText(/截图和提示词|可能产生费用|批次记录|当前模型/)
  await expect(dialog.getByText(/main.invalid/)).toBeHidden()
  await dialog.screenshot({ path: 'test-results/file-naming.png', animations: 'disabled' })
  await prompt.click()
  for (const text of [
    'main.invalid',
    'fallback.invalid',
    '描述画面',
    '概括主题',
    '标题正文不少于25个中文字符'
  ]) {
    await expect(dialog.getByText(text, { exact: false }).first()).toBeVisible()
  }
  await expect(dialog).not.toContainText('private')
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(submit).toBeInViewport({ ratio: 1 })
  await prompt.press('Enter')
  await expect(dialog.getByText('描述画面')).toBeHidden()
  await dialog.screenshot({ path: 'test-results/file-naming-mobile.png', animations: 'disabled' })
  await picker.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(picker).toHaveText('备用 · ' + longModel)
  await expect(picker).toBeFocused()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await picker.click()
  await page.getByRole('option', { name: '待核对 · vision' }).click()
  await expect(dialog.getByRole('alert')).toContainText('无法核对模型服务地址')
  await expect(submit).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await expect(submit).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('单视频自动命名在模型加载、失败和空列表时禁止提交，重试可恢复', async ({ page }) => {
  await login(page)
  let release = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let attempts = 0
  await page.route('**/api/model-configs', async (route) => {
    attempts++
    if (attempts === 1) {
      await pending
      return route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
    }
    if (attempts === 2) return route.fulfill({ json: { items: [] } })
    return route.continue()
  })
  const trigger = page.getByRole('button', { name: '自动命名 VID_20260920_001.mp4', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '自动命名' })
  const submit = dialog.getByRole('button', { name: '开始改名' })
  try {
    await expect(dialog.getByRole('status')).toContainText('正在读取模型配置')
    await expect(submit).toBeDisabled()
  } finally {
    release()
  }
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(submit).toBeDisabled()
  await dialog.getByRole('button', { name: '重试' }).click()
  await expect(dialog).toContainText('暂无可用的模型配置')
  await expect(submit).toBeDisabled()
  await dialog.getByRole('button', { name: '重新读取配置' }).click()
  await expect(submit).toBeEnabled()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(trigger).toBeFocused()
})

test('自动命名原位更新且不重载目录列表', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await page.getByLabel('选择 片段_0000.mp4', { exact: true }).check()
  let entries: Record<string, unknown>[] = []
  // Obtain IDs without changing the visible directory or file names on disk.
  const dir = libraryDirectory(page.url())
  entries = await (
    await page.request.get(`/api/directories/${dir}/entries?limit=100&kind=video`)
  )
    .json()
    .then((p) => p.items)
  let polls = 0,
    lists = 0
  page.on('request', (r) => {
    if (/\/directories\/\d+\/entries/.test(r.url())) lists++
  })
  await page.route('**/api/runs', (r) => r.fulfill({ json: { id: 123456 } }))
  await page.route('**/api/runs/123456', (r) =>
    r.fulfill({ json: { id: 123456, status: polls ? 'completed' : 'running' } })
  )
  await page.route('**/api/entries/status?*', async (route) => {
    polls++
    await route.fulfill({
      json: {
        items: entries.map((e, i) =>
          i === 0
            ? {
                ...e,
                name: polls > 1 ? '最后排序的新名称.mp4' : e.name,
                processed: polls > 1 ? 'automatic' : '',
                task_status: polls > 1 ? '' : 'running'
              }
            : e
        )
      }
    })
  })
  await page.getByRole('button', { name: '自动命名 片段_0000.mp4', exact: true }).click()
  await page.getByRole('button', { name: '开始改名', exact: true }).click()
  await expect(bodyRows(page).first()).toContainText('最后排序的新名称.mp4', {
    timeout: 10000
  })
  await expect(bodyRows(page)).toHaveCount(100)
  await expect(bodyRows(page).getByRole('checkbox', { checked: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '下一页', exact: true })).toBeEnabled()
  // The refresh button is disabled while the directory reloads.
  await expect(page.getByRole('button', { name: '刷新', exact: true })).toBeEnabled()
  expect(lists).toBe(0)
  await page.screenshot({ path: 'test-results/library-local-update.png', fullPage: true })
})

test('计划与批次独立、来源筛选及目录选择处理状态', async ({ page }) => {
  await login(page)
  await mockRunPages(page, [
    {
      id: 801,
      source: 'schedule',
      plan: 7,
      status: 'completed',
      done: 2,
      discovered: 2,
      skipped: 0,
      failed: 0,
      created: ''
    },
    {
      id: 802,
      source: 'manual',
      plan: 7,
      status: 'completed',
      done: 1,
      discovered: 1,
      skipped: 0,
      failed: 0,
      created: ''
    },
    {
      id: 803,
      source: 'manual',
      plan: 0,
      status: 'completed',
      done: 1,
      discovered: 1,
      skipped: 0,
      failed: 0,
      created: ''
    }
  ])
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  const batches = page.getByRole('region', { name: '批次列表', exact: true })
  const source = page.getByRole('combobox', { name: '运行来源', exact: true })
  await expect(batches.getByRole('article')).toHaveCount(3)
  await expect(page.getByRole('button', { name: '新建自动计划', exact: true })).toHaveCount(0)
  await source.click()
  await page.getByRole('option', { name: '手动运行', exact: true }).click()
  await expect(batches.getByRole('article')).toHaveCount(1)
  await expect(batches).toContainText('#803')
  await expect(page.getByRole('button', { name: '新建手动计划', exact: true })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/runs-manual-tab.png', fullPage: true })
  await source.click()
  await page.getByRole('option', { name: '计划触发', exact: true }).click()
  await expect(batches.getByRole('article')).toHaveCount(2)
  await expect(batches).toContainText('#801')
  await expect(batches).toContainText('#802')
  await page.setViewportSize({ width: 390, height: 844 })
  const moreFilters = page.getByRole('button', { name: '更多筛选 （1）', exact: true })
  await expect(moreFilters).toHaveAttribute('aria-expanded', 'false')
  await moreFilters.click()
  await expect(source).toHaveText('计划触发')
  await source.click()
  await page.getByRole('option', { name: '手动运行', exact: true }).click()
  await expect(batches).toContainText('#803')
  await page.screenshot({ path: 'test-results/runs-tabs-mobile.png', fullPage: true })
  await page.getByRole('button', { name: '计划管理', exact: true }).click()
  await expect(batches).toHaveCount(0)
  await expect(page.getByRole('region', { name: '手动计划', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '自动计划', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '新建手动计划', exact: true }).click()
  const manual = page.getByRole('dialog', { name: '新建手动计划', exact: true })
  await expect(manual).toBeVisible()
  await expect(manual.getByLabel('选择当前目录')).toBeEnabled()
  await expect(manual.getByRole('button', { name: '立即运行' })).toBeDisabled()
  await expect(manual.getByRole('combobox', { name: '执行频率' })).toHaveCount(0)
  await settleAnimations(page)
  await manual.screenshot({ path: 'test-results/plan-manual.png', animations: 'disabled' })
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('button', { name: '新建命名任务', exact: true })).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.screenshot({ path: 'test-results/runs-sections.png', fullPage: true })
  await page.route('**/api/directories/*/entries?*', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.items = data.items.map((e: Record<string, unknown>, i: number) => ({
      ...e,
      progress: {
        total: 10,
        processed: [10, 4][i] ?? 0,
        unknown: i === 3 ? 1 : 0,
        active: 0
      }
    }))
    await route.fulfill({ json: data })
  })
  await page.getByRole('button', { name: '新建自动计划', exact: true }).click()
  const picker = page.getByRole('dialog')
  await expect(picker.getByText('全部已处理', { exact: true })).toBeVisible()
  await expect(picker.getByText('部分已处理', { exact: true })).toBeVisible()
  await page.getByLabel('选择 2026 · 旅行记录', { exact: true }).check()
  await expect(
    picker.getByRole('list', { name: '目标目录清单' }).getByRole('listitem')
  ).toHaveCount(1)
  await expect(picker.locator('.modal-footer')).toContainText('2026 · 旅行记录 · 含子目录')
  await page.screenshot({ path: 'test-results/plan-picker-status.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(picker.getByText('全部已处理', { exact: true })).toBeVisible()
  const overflow = await picker.evaluate((e) => e.scrollWidth > e.clientWidth)
  expect(overflow).toBe(false)
  await page.screenshot({ path: 'test-results/plan-picker-status-mobile.png', fullPage: true })
})

test('通知设置保存密钥、测试发送和批次结束通知', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '通知设置', exact: true }).click()
  await expect(page.getByRole('heading', { name: '系统设置.' })).toBeVisible()
  const webhook = page.getByRole('form', { name: '自定义', exact: true })
  await webhook.getByLabel('启用自定义', { exact: true }).check()
  await webhook
    .getByLabel('自定义推送地址', { exact: true })
    .fill(modelURL().replace('/v1', '/notify'))
  await webhook.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect(toasts(page).first()).toContainText('设置已保存')
  await expect(webhook.getByLabel('自定义推送地址', { exact: true })).toHaveValue('')
  await webhook.getByRole('button', { name: '发送测试', exact: true }).click()
  await expect(toasts(page).first()).toContainText('测试通知已发送')
  const entries = await (
    await page.request.get('/api/directories/1/entries?kind=video&limit=100')
  ).json()
  const entry = entries.items.find(
    (e: Record<string, unknown>) => e.name === 'VID_20260920_001.mp4'
  )
  expect(
    (
      await page.request.post('/api/entries/processed', {
        data: { targets: [entry.id], marked: true }
      })
    ).ok()
  ).toBeTruthy()
  const run = await (
    await page.request.post('/api/runs', {
      data: {
        targets: [entry.id],
        model_config_id: 1,
        recursive: false
      }
    })
  ).json()
  await expect
    .poll(
      async () => {
        const logs = (await (await page.request.get('/api/notifications/history')).json()).items
        return logs.find((x: Record<string, unknown>) => x.run === run.id)?.status
      },
      { timeout: 15000 }
    )
    .toBe('sent')
  const received = await (
    await page.request.get(modelURL().replace('/v1', '/notification-status'))
  ).json()
  expect(received.count).toBe(2)
  expect(received.last.body).toContain('跳过：1')
  expect(received.last.body).toContain('开始时间：')
  expect(received.last.body).toContain('完成时间：')
  await page.screenshot({ path: 'test-results/notifications-desktop.png', fullPage: true })
  await webhook.getByLabel('启用自定义', { exact: true }).uncheck()
  await webhook.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect(toasts(page).first()).toContainText('设置已保存')
  await page.request.post('/api/entries/processed', {
    data: { targets: [entry.id], marked: false }
  })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.screenshot({ path: 'test-results/notifications-mobile.png', fullPage: true })
})

test('运行详情显示目录文件清单与翻页、成功历史诊断', async ({ page }) => {
  await login(page)
  const run = {
    id: 9901,
    source: 'manual',
    plan: 0,
    status: 'completed',
    targets: [1],
    target_names: ['旅行记录 / 九月'],
    recursive: true,
    done: 101,
    discovered: 101,
    skipped: 0,
    failed: 0,
    created: '2026-09-21T01:00:00.000Z',
    prompt_body: '测试提示词',
    model_config_title: '默认视频命名',
    request_config: { model: 'test' }
  }
  await mockRunPages(page, [run])
  await page.route('**/api/runs/9901', (r) => r.fulfill({ json: run }))
  await page.route('**/api/runs/9901/items?*', (r) =>
    r.fulfill({
      json: recordPage(
        Array.from({ length: 101 }, (_, i) => ({
          id: i + 1,
          entry: i + 1,
          status: 'done',
          original_path: `旅行记录 / 九月 / 原视频${i}.mp4`,
          current_path: `旅行记录 / 九月 / 新标题${i}.mp4`,
          new_name: `新标题${i}.mp4`,
          operation_status: 'committed',
          message: ''
        })),
        new URL(r.request().url()).searchParams
      )
    })
  )
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('旅行记录 / 九月')
  await expect(dialog).not.toContainText('模型请求参数')
  await expect(fileRecords(dialog)).toHaveCount(100)
  await dialog.getByRole('button', { name: '下页文件', exact: true }).click()
  await expect(dialog).toContainText('原视频100.mp4')
  await expect(fileRecords(dialog)).toHaveCount(1)
  await page.screenshot({ path: 'test-results/run-detail-files.png', fullPage: true })
  await dialog.getByRole('button', { name: '关闭', exact: true }).first().click()
  await page.route('**/api/logs?*', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: 9902,
            has_request: true,
            has_response: true,
            category: 'success',
            action: 'automatic',
            run: 9901,
            created: '2026-09-21T01:00:00.000Z',
            old_path: '目录/a.mp4',
            new_path: '目录/新标题.mp4'
          }
        ],
        total: 1,
        offset: 0,
        limit: 100
      }
    })
  )
  await page.route('**/api/logs/9902/diagnostics', (r) =>
    r.fulfill({
      json: {
        request: '{"messages":["脱敏请求"]}',
        response: '{"choices":["新标题"],"usage":{"total_tokens":123}}'
      }
    })
  )
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByRole('button', { name: '原始请求', exact: true }).click()
  await expect(page.getByRole('region', { name: '诊断内容' })).toContainText('脱敏请求')
  await page.getByRole('button', { name: '原始响应', exact: true }).click()
  await expect(page.getByRole('region', { name: '诊断内容' })).toContainText('total_tokens')
  await page.screenshot({ path: 'test-results/success-diagnostics.png', fullPage: true })
})

test('目录大小和时间排序按钮、重命名时间展示', async ({ page }) => {
  await login(page)
  for (const [label, sort] of [
    ['大小', 'size'],
    ['文件修改时间', 'mtime'],
    ['重命名时间', 'renamed']
  ] as const) {
    for (const direction of ['asc', 'desc']) {
      const response = page.waitForResponse(
        (r) =>
          r.url().includes('/directories/1/entries?') &&
          new URL(r.url()).searchParams.get('sort') === `${sort}_${direction}`
      )
      await page.getByRole('button', { name: new RegExp(`切换${label}排序$`) }).click()
      expect((await response).ok()).toBeTruthy()
    }
  }
  // Use a file no earlier test touched to check that a never-renamed file shows —; VID was renamed and restored.
  const untouched = bodyRows(page).filter({
    has: page.getByText('已占用名称.mp4', { exact: true })
  })
  await expect(untouched.getByRole('cell').nth(4)).toHaveText('—')
  // The date and time stack on two lines; their spacing is a layout check.
  const modified = untouched.getByRole('cell').nth(3).locator('.stacked-date-time')
  await expect(modified.locator('span')).toHaveCount(2)
  await expect(modified).toHaveAttribute('datetime', /.+T.+Z/)
  const spacing = await modified.evaluate((el) => {
    const [date, clock] = Array.from(el.children).map((child) => child.getBoundingClientRect())
    if (!clock || !date) return { gap: NaN, aligned: false }
    return { gap: clock.top - date.bottom, aligned: date.left === clock.left }
  })
  expect(spacing.gap).toBeCloseTo(4, 0)
  expect(spacing.aligned).toBe(true)
  await page.getByRole('button', { name: '双击或按 Enter 重命名 VID_20260920_001.mp4' }).dblclick()
  const sortEditor = page.getByRole('textbox', { name: '编辑 VID_20260920_001.mp4' })
  await sortEditor.fill('排序时间验证')
  await sortEditor.press('Enter')
  const renamed = bodyRows(page).filter({
    has: page.getByText('排序时间验证.mp4', { exact: true })
  })
  await expect(renamed.getByRole('cell').nth(4)).not.toHaveText('—')
  await expect(renamed.getByRole('cell').nth(4).locator('.stacked-date-time span')).toHaveCount(2)
  await page.screenshot({ path: 'test-results/library-sorting.png', fullPage: true })
  await page.getByRole('button', { name: '还原 排序时间验证.mp4', exact: true }).click()
  await page.getByRole('button', { name: '确认还原' }).click()
  await expect(bodyRows(page).getByText('VID_20260920_001.mp4', { exact: true })).toBeVisible()
})

test('通知配置问号支持悬停和手机点击', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '通知设置', exact: true }).click()
  for (const name of ['企业微信', 'Telegram', '钉钉', 'Bark', '自定义']) {
    await page.getByRole('button', { name: `${name}配置说明`, exact: true }).hover()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await expect(page.getByRole('tooltip')).toContainText('保存设置')
    await page.getByRole('heading', { name: '系统设置.' }).hover()
    await expect(page.getByRole('tooltip')).toBeHidden()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Bark配置说明', exact: true }).click()
  await expect(page.getByRole('tooltip')).toContainText('https://api.day.app/你的设备Key/')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.screenshot({ path: 'test-results/notification-help-mobile.png', fullPage: true })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toBeHidden()
})

test('历史批次自绘筛选和失败批次列', async ({ page }) => {
  await login(page)
  await page.route('**/api/logs/batches', (route) => route.fulfill({ json: { items: [208, 7] } }))
  await page.route('**/api/logs?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    const category = params.get('category')
    const all = [208, 7].map((run) => ({
      id: run,
      category,
      action: 'automatic',
      run,
      old_path: `目录/片段${run}.mp4`,
      new_path: category === 'success' ? `目录/新名称${run}.mp4` : '',
      message: category === 'failure' ? '命名失败' : '',
      created: '2026-09-21T08:00:00.000Z'
    }))
    const items = all.filter((row) => !params.get('run') || String(row.run) === params.get('run'))
    return route.fulfill({ json: { items, total: items.length, offset: 0, limit: 100 } })
  })
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  const batch = page.getByRole('combobox', { name: '批次', exact: true })
  await expect(batch).toHaveText('全部批次')
  await batch.click()
  await expect(page.getByRole('listbox', { name: '批次' })).toBeVisible()
  await page.getByRole('option', { name: '批次 #7', exact: true }).click()
  await expect(bodyRows(page).getByRole('cell', { name: '片段7.mp4', exact: true })).toBeVisible()
  await expect(page.getByText('片段208.mp4', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await expect(page.getByRole('columnheader', { name: '新文件名', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '批次', exact: true })).toBeVisible()
  await expect(bodyRows(page).first().getByRole('cell').nth(3)).toHaveText('#7')
  await batch.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await expect(batch).toHaveText('全部批次')
  await expect(page.getByText('片段208.mp4', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  await batch.click()
  const bounds = await page.getByRole('listbox', { name: '批次' }).boundingBox()
  expect(defined(bounds).x).toBeGreaterThanOrEqual(0)
  expect(defined(bounds).x + defined(bounds).width).toBeLessThanOrEqual(390)
  await page.screenshot({ path: 'test-results/history-batches-mobile.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('历史统计分页和多选重试成功后刷新移除', async ({ page }) => {
  await login(page)
  let completed = false
  await page.route('**/api/logs/batches', (r) => r.fulfill({ json: { items: [7] } }))
  await page.route('**/api/logs?*', (r) => {
    const q = new URL(r.request().url()).searchParams
    const category = q.get('category'),
      limit = Number(q.get('limit')),
      pageNumber = Math.floor(Number(q.get('offset') || 0) / limit) + 1 || 1
    const all = Array.from({ length: 105 }, (_, i) => ({
      id: 105 - i,
      entry: 105 - i,
      category,
      action: 'automatic',
      run: 7,
      old_path: `目录/片段${105 - i}.mp4`,
      created: '2026-09-21T08:00:00.000Z'
    })).filter((row) => !completed || category !== 'failure' || row.id < 104)
    const rest = all.slice((pageNumber - 1) * limit),
      items = rest.slice(0, limit)
    return r.fulfill({
      json: {
        items,
        total: all.length,
        offset: (pageNumber - 1) * limit,
        limit
      }
    })
  })
  await page.route('**/api/logs/retry', async (r) => {
    expect(r.request().postDataJSON().ids).toEqual([105, 104])
    await r.fulfill({ json: { accepted: [105, 104], runs: [500], errors: [] } })
    completed = true
  })
  await page.route('**/api/runs/500', (r) => r.fulfill({ json: { id: 500, status: 'completed' } }))
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await expect(page.getByText('共 105 项 · 50 项 / 当前页')).toBeVisible()
  await page.getByRole('button', { name: '下一页运行记录' }).click()
  await expect(page.getByText('片段55.mp4', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: '每页条目数' }).click()
  await page.getByRole('option', { name: '200 项 / 页', exact: true }).click()
  await expect(page.getByText('共 105 项 · 105 项 / 当前页')).toBeVisible()
  await expect(page.getByRole('button', { name: '下一页运行记录' })).toBeDisabled()
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择记录 105', exact: true }).check()
  await page.getByRole('checkbox', { name: '选择记录 104', exact: true }).check()
  await page.getByRole('button', { name: '批量重试（2）', exact: true }).click()
  await page
    .getByRole('dialog', { name: '重试失败记录', exact: true })
    .getByRole('button', { name: '确认重试', exact: true })
    .click()
  await expect(page.getByText('共 103 项 · 103 项 / 当前页')).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('片段105.mp4', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/history-pagination-retry.png', fullPage: true })
})

test('通知同步浏览器时区和请求上下文统计', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const synced = page.waitForRequest(
    (r) => r.url().endsWith('/api/notifications/timezone') && r.method() === 'PUT'
  )
  await login(page)
  const request = await synced
  expect(request.postDataJSON().timezone).toBe(
    await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  )
  expect(defined(await request.response()).ok()).toBeTruthy()
  await page.route('**/api/logs?*', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: 999,
            has_request: true,
            has_response: true,
            category: 'failure',
            action: 'automatic',
            old_path: 'clip.mp4',
            message: 'Context size has been exceeded.',
            created: new Date().toISOString()
          }
        ],
        total: 1,
        offset: 0,
        limit: 100
      }
    })
  )
  await page.route('**/api/logs/999/diagnostics', (r) =>
    r.fulfill({
      json: {
        request: JSON.stringify({
          _local_context: {
            text_tokens_estimate: 1200,
            images: 8,
            request_bytes: 1048576,
            max_output_tokens: 4096
          },
          messages: []
        }),
        response: JSON.stringify({ usage: { prompt_tokens: 15200 } })
      }
    })
  )
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByRole('button', { name: '原始请求', exact: true }).click()
  await expect(page.getByText('实际输入上下文：15.20K Token')).toBeVisible()
  await expect(
    page.getByText('文字粗估：约 1.20K Token · 图片 8 张 · 输出上限 4.10K Token')
  ).toBeVisible()
  await expect(page.getByText('请求体：1024.0 KiB（含图片编码）')).toBeVisible()
  await page.screenshot({ path: 'test-results/context-estimate.png', fullPage: true })
})

test('返回目录恢复分页并居中定位，支持面包屑和浏览器后退', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  const target = page.getByRole('button', { name: '目录_135', exact: true })
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  const row = bodyRows(page).filter({ has: target })
  await expect(row).toHaveClass(/return-anchor/)
  await expect(bodyRows(page)).toHaveCount(60)
  await expect
    .poll(async () =>
      row.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - innerHeight / 2
        )
      )
    )
    .toBeLessThan(3)
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.route('**/api/directories/*/entries?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await route.continue()
  })
  await page.goBack()
  await expect(row).toHaveClass(/return-anchor/, { timeout: 1500 })
  // Measures that the anchor survives the 3 s delayed list response.
  await page.waitForTimeout(3500)
  await expect(row).toHaveClass(/return-anchor/)
  await expect
    .poll(async () =>
      row.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - innerHeight / 2
        )
      )
    )
    .toBeLessThan(3)
  await page.getByRole('heading', { level: 1 }).click()
  await expect(row).not.toHaveClass(/return-anchor/)
})
test('连续进入超过30个子目录后返回仍保留第二页和定位', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(60)
  for (let i = 100; i < 132; i++) {
    const target = page.getByRole('button', { name: `目录_${i}`, exact: true })
    await target.click()
    await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
    await expect(
      pageReadout(page.getByRole('navigation', { name: '分页导航', exact: true }).last())
    ).toHaveText(/^2\//)
    await expect(bodyRows(page).filter({ has: target })).toHaveClass(/return-anchor/)
  }
})
test('列表快照淘汰后返回仍能从接口恢复第二页和定位', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(60)
  const ids = await bodyRows(page).evaluateAll((rows) =>
    rows.map((row) => Number(row.getAttribute('data-entry-id')))
  )
  const target = page.getByRole('button', { name: '目录_135', exact: true })
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  // Visit other directories without touching the parent, evicting its list snapshot.
  for (const id of ids.slice(0, 32)) {
    await page.evaluate((id) => {
      const path = `/library/${id}`
      history.replaceState({ ...history.state, current: path }, '', path)
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    }, id)
    await expect(
      page.getByRole('navigation', { name: '目录路径' }).getByRole('button').last()
    ).toHaveText(`目录_${100 + ids.indexOf(id)}`)
    await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(
    pageReadout(page.getByRole('navigation', { name: '分页导航', exact: true }).last())
  ).toHaveText(/^2\//)
  const row = bodyRows(page).filter({ has: target })
  await expect(row).toHaveClass(/return-anchor/)
  await expect
    .poll(async () =>
      row.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - innerHeight / 2
        )
      )
    )
    .toBeLessThan(3)
})
test('切换页面后返回上级目录仍定位先前进入的文件夹', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  const target = page.getByRole('button', { name: '目录_135', exact: true })
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  const row = bodyRows(page).filter({ has: target })
  await expect(bodyRows(page)).toHaveCount(60)
  await expect(row).toHaveClass(/return-anchor/)
  await expect
    .poll(async () =>
      row.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - innerHeight / 2
        )
      )
    )
    .toBeLessThan(3)
  const scrollY = await page.evaluate(() => window.scrollY)
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(60)
  await expect.poll(() => page.evaluate(() => Math.abs(window.scrollY - scrollY))).toBeLessThan(3)
})
test('返回目录在页面进入动画结束后仍准确居中', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  const target = page.getByRole('button', { name: '目录_135', exact: true })
  const row = bodyRows(page).filter({ has: target })
  const id = defined(await row.getAttribute('data-entry-id'), 'return directory ID')
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '批次记录.' })).toBeVisible()
  // Hold the real entrance translation while restoring the cached parent list.
  // Its completion is controlled below, independently of runner frame timing.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--motion-enter', '10s')
  })
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await page.waitForFunction(() => {
    const animations = document.querySelector('.library-page')?.getAnimations() ?? []
    if (!animations.some((a) => a instanceof CSSTransition && a.transitionProperty === 'transform'))
      return false
    for (const animation of animations) {
      animation.pause()
      animation.currentTime = 0
    }
    return true
  })
  const refreshed = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      url.pathname === '/api/entries/status' &&
      !!url.searchParams.get('ids')?.split(',').includes(id)
    )
  })
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await refreshed
  await expect(bodyRows(page)).toHaveCount(60)
  await expect(row).toHaveClass(/return-anchor/)
  await page.locator('.library-page').evaluate(async (element) => {
    const animations = element.getAnimations()
    for (const animation of animations) animation.finish()
    await Promise.all(animations.map((animation) => animation.finished))
  })
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return Math.abs(rect.top + rect.height / 2 - innerHeight / 2)
      })
    )
    .toBeLessThan(3)
})
test('目录内容在进入索引后显示直接子项数量', async ({ page }) => {
  await login(page)
  // Use a directory no earlier test opened to check the initial lazy statistics; 2026 · 旅行记录 is already cached.
  const album = bodyRows(page).filter({
    has: page.getByRole('button', { name: '家庭影像', exact: true })
  })
  await expect(album.getByRole('cell').nth(1)).toHaveText('本层未索引')
  await page.getByRole('button', { name: '家庭影像', exact: true }).click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '媒体库', exact: true }).click()
  await expect(album.getByRole('list', { name: /^目录内容/ }).getByRole('listitem')).toHaveText([
    '0',
    '0',
    '0',
    '0'
  ])
  await page.getByRole('button', { name: '图片编号测试', exact: true }).click()
  // video.MP4 sorts last of 207 entries, off the first page; the first entry confirms the directory loaded.
  await expect(page.getByText('photo-000.PNG', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '媒体库', exact: true }).click()
  const images = bodyRows(page).filter({
    has: page.getByRole('button', { name: '图片编号测试', exact: true })
  })
  await expect(images.getByRole('list', { name: /^目录内容/ }).getByRole('listitem')).toHaveText([
    '1',
    '1',
    '205',
    '0'
  ])
  await page.getByRole('button', { name: '音频编号测试', exact: true }).click()
  await expect(page.getByRole('list', { name: /^当前目录内容/ }).getByRole('listitem')).toHaveText([
    '子目录0',
    '本层视频1',
    '图片1',
    '音频3'
  ])
  const summaryTops = await page
    .getByRole('list', { name: /^当前目录内容/ })
    .getByRole('listitem')
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().top))
  expect(new Set(summaryTops).size).toBe(1)
  await page.getByLabel('搜索当前目录').fill('song')
  await expect(bodyRows(page)).toHaveCount(1)
  await expect(page.getByRole('list', { name: /^当前目录内容/ }).getByRole('listitem')).toHaveText([
    '子目录0',
    '本层视频1',
    '图片1',
    '音频3'
  ])
  await page.getByRole('button', { name: '媒体库', exact: true }).click()
  const audio = bodyRows(page).filter({
    has: page.getByRole('button', { name: '音频编号测试', exact: true })
  })
  await expect(audio.getByRole('list', { name: /^目录内容/ }).getByRole('listitem')).toHaveText([
    '0',
    '1',
    '1',
    '3'
  ])
  await expect(audio.getByRole('listitem', { name: '音频：3' })).toHaveAttribute('title', '音频：3')
  const tops = await audio
    .getByRole('list', { name: /^目录内容/ })
    .getByRole('listitem')
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().top))
  expect(tops[0]).toBe(tops[1])
  expect(tops[2]).toBe(tops[3])
  expect(defined(tops[2])).toBeGreaterThan(defined(tops[0]))
  expect(
    defined(await audio.getByRole('list', { name: /^目录内容/ }).boundingBox()).width
  ).toBeLessThan(80)
  await expect(page.getByRole('group', { name: '当前目录操作' }).getByRole('button')).toHaveText([
    '抽帧当前目录',
    '自动命名整个目录',
    '编号',
    '标记',
    '取消标记'
  ])
  await page.screenshot({ path: 'test-results/library-contents.png', animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '目录操作', exact: true }).click()
  const heading = await page.getByRole('group', { name: '当前目录操作' }).boundingBox()
  expect(defined(heading).x + defined(heading).width).toBeLessThanOrEqual(390)
  await page.screenshot({
    path: 'test-results/library-contents-mobile.png',
    animations: 'disabled'
  })
})
test('批次记录按实际开始计算耗时，排除排队时间', async ({ page }) => {
  await login(page)
  await mockRunPages(page, [
    {
      id: 987,
      source: 'schedule',
      plan: 1,
      request_config: { model: 'fixture-model' },
      model_config_title: 'fixture profile',
      status: 'completed',
      created: '2026-09-22T01:00:00.000Z',
      started: '2026-09-22T01:00:10.000Z',
      finished: '2026-09-22T02:02:03.000Z',
      done: 1,
      discovered: 1,
      skipped: 0,
      failed: 0,
      targets: []
    }
  ])
  await page.getByRole('button', { name: '批次记录', exact: true }).click()
  const section = page.getByRole('region', { name: '批次列表', exact: true })
  await expect(
    section.getByRole('article').getByText('fixture profile', { exact: true })
  ).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('批次记录')
  await expect(section.getByRole('heading', { level: 2 })).toHaveText(/2026年9月2[12]日/)
  await expect(section.getByRole('article').getByTitle(/^从实际开始到结束/)).toHaveText('1h1m53s')
  await expect(section.getByRole('article').getByTitle('暂无模型请求记录')).toHaveText('—')
  await mockRunPages(page, [
    {
      id: 988,
      source: 'schedule',
      plan: 1,
      status: 'queued',
      created: '2026-09-22T01:00:00.000Z',
      started: '',
      finished: '',
      done: 0,
      discovered: 0,
      skipped: 0,
      failed: 0,
      targets: []
    }
  ])
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(section.getByRole('article').getByTitle(/^从实际开始到结束/)).toHaveText('等待开始')
})

test('桌面和窄屏悬停播放进度条时视频画面尺寸稳定', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
  const media = page.getByLabel('视频画面', { exact: true })
  const seek = page.getByRole('slider', { name: '播放进度' })
  await expect(seek).toBeEnabled()

  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 }
  ]) {
    await page.setViewportSize(viewport)
    await page.getByRole('button', { name: '全屏播放' }).hover()
    const frame = defined(await media.boundingBox())
    await seek.hover()
    await seek.evaluate(async (slider) => {
      await Promise.all(slider.getAnimations().map((animation) => animation.finished))
    })
    expect(await media.boundingBox()).toEqual(frame)
  }
})

test('大播放器、方向键十秒跳转与跨页切集', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
  const media = page.getByLabel('视频画面', { exact: true })
  await expect
    .poll(() => media.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2)
  expect(defined(await page.getByRole('dialog').boundingBox()).width).toBeGreaterThan(1000)
  await media.evaluate((v: HTMLVideoElement) => {
    v.pause()
    v.currentTime = 15
  })
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: '暂停视频', exact: true })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: '播放视频', exact: true })).toBeVisible()
  await media.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 15
  })
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => media.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(5, 0)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => media.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(15, 0)
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await page.getByRole('button', { name: '播放视频 片段_0099.mp4', exact: true }).click()
  await page.getByRole('button', { name: '下一集', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '片段_0100.mp4')
  await page.getByRole('button', { name: '上一集', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '片段_0099.mp4')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(
    await page.getByRole('dialog').evaluate((el) => el.getBoundingClientRect().right <= innerWidth)
  ).toBeTruthy()
  await expect(page.getByRole('button', { name: '下一集', exact: true })).toBeVisible()
})

test('切换视频与重新打开保留播放速度和音量', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
  const media = page.getByLabel('视频画面', { exact: true })
  await expect
    .poll(() => media.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2)
  const previewSrc = await media.evaluate((v: HTMLVideoElement) => v.currentSrc)
  const previewBody = await (await page.request.get(previewSrc)).body()

  await page.getByRole('button', { name: '播放速度 1×', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '1.5×', exact: true }).click()
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.4')
  await expect
    .poll(() =>
      media.evaluate((v: HTMLVideoElement) => ({
        rate: v.playbackRate,
        defaultRate: v.defaultPlaybackRate,
        volume: v.volume,
        muted: v.muted
      }))
    )
    .toEqual({ rate: 1.5, defaultRate: 1.5, volume: 0.4, muted: false })

  // Serve real playable video bytes for placeholder pagination fixtures so Chromium loads metadata on each switch.
  await page.route('**/api/entries/*/video', (route) =>
    route.fulfill({ status: 200, contentType: 'video/webm', body: previewBody })
  )
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(media).toHaveCount(0)

  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await page.getByRole('button', { name: '播放视频 片段_0099.mp4', exact: true }).click()
  await expect
    .poll(() => media.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2)
  const firstSrc = await media.evaluate((v: HTMLVideoElement) => v.currentSrc)
  await expect(page.getByRole('button', { name: '播放速度 1.5×', exact: true })).toBeVisible()
  await expect(page.getByRole('slider', { name: '音量', exact: true })).toHaveValue('0.4')
  expect(
    await media.evaluate((v: HTMLVideoElement) => ({
      rate: v.playbackRate,
      defaultRate: v.defaultPlaybackRate,
      volume: v.volume,
      muted: v.muted
    }))
  ).toEqual({ rate: 1.5, defaultRate: 1.5, volume: 0.4, muted: false })

  await page.getByRole('button', { name: '下一集', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '片段_0100.mp4')
  await expect
    .poll(() =>
      media.evaluate((v: HTMLVideoElement) => ({ src: v.currentSrc, ready: v.readyState }))
    )
    .toEqual({ src: expect.not.stringMatching(firstSrc), ready: expect.any(Number) })
  await expect
    .poll(() => media.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('button', { name: '播放速度 1.5×', exact: true })).toBeVisible()
  await expect(page.getByRole('slider', { name: '音量', exact: true })).toHaveValue('0.4')
  expect(
    await media.evaluate((v: HTMLVideoElement) => ({
      rate: v.playbackRate,
      defaultRate: v.defaultPlaybackRate,
      volume: v.volume,
      muted: v.muted
    }))
  ).toEqual({ rate: 1.5, defaultRate: 1.5, volume: 0.4, muted: false })

  await page.getByRole('button', { name: '静音', exact: true }).click()
  await page.getByRole('button', { name: '上一集', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '片段_0099.mp4')
  await expect.poll(() => media.evaluate((v: HTMLVideoElement) => v.currentSrc)).toBe(firstSrc)
  await expect
    .poll(() => media.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('button', { name: '播放速度 1.5×', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '取消静音', exact: true })).toBeVisible()
  expect(
    await media.evaluate((v: HTMLVideoElement) => ({
      rate: v.playbackRate,
      volume: v.volume,
      muted: v.muted
    }))
  ).toEqual({ rate: 1.5, volume: 0.4, muted: true })
  await page.getByRole('button', { name: '取消静音', exact: true }).click()
  await expect(page.getByRole('slider', { name: '音量', exact: true })).toHaveValue('0.4')
})

test('首次进入目录后后台刷新不把阅读位置拉回顶部', async ({ page }) => {
  await login(page)
  let requests = 0
  await page.route('**/api/directories/*/entries?*', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    if (data.directory.name === '分页测试' && data.items.length) {
      requests++
      data.refreshing = requests === 1
    }
    await route.fulfill({ response, json: data })
  })
  await page.getByRole('button', { name: '分页测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await page.evaluate(() => {
    window.scrollTo(0, 1200)
  })
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000)
  await expect.poll(() => requests).toBeGreaterThanOrEqual(2)
  // Measures that the scroll position is kept after the refresh renders.
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000)
})

test('图片识别测试在所选时限结束等待并允许重试', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: '系统设置', exact: true }).click()
  await page.getByRole('button', { name: '模型配置', exact: true }).click()
  await page.getByRole('button', { name: '新增配置', exact: true }).click()
  await page.getByLabel('服务 URL', { exact: true }).fill(modelURL())
  await page.getByLabel('模型名称', { exact: true }).fill('test-model')
  await page.route('**/api/model-configs/test-vision', () => {})
  await page.getByRole('button', { name: '测试图片识别', exact: true }).click()
  await expect(page.getByRole('button', { name: '测试中…', exact: true })).toBeDisabled()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    '图片识别测试超时（5s）',
    { timeout: 7000 }
  )
  await expect(page.getByRole('button', { name: '测试图片识别', exact: true })).toBeEnabled()
  await page.unroute('**/api/model-configs/test-vision')
  await page.route('**/api/model-configs/test-vision', (r) =>
    r.fulfill({
      json: {
        status: 'passed',
        answer: 'red,blue,green,yellow',
        expected: 'red,blue,green,yellow',
        elapsed_ms: 100,
        http_status: 200
      }
    })
  )
  await page.getByRole('button', { name: '测试图片识别', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '测试图片识别正确' })).toBeVisible()
})

for (const task of ['rename', 'extract'])
  test(`跨页选择230个目标只提交一个${task}批次`, async ({ page }) => {
    await login(page)
    await page.getByRole('button', { name: '分页测试', exact: true }).click()
    await expect(bodyRows(page)).toHaveCount(100)
    await page.getByRole('combobox', { name: '每页条目数' }).click()
    await page.getByRole('option', { name: '200 项 / 页', exact: true }).click()
    await expect(bodyRows(page)).toHaveCount(200)
    await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
    const toolbar = page.getByRole('group', { name: '批量操作' })
    await page.getByRole('button', { name: '全选本页', exact: true }).click()
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(bodyRows(page)).toHaveCount(30)
    await page.getByRole('button', { name: '全选本页', exact: true }).click()
    await expect(toolbar).toContainText('已选 230 项')
    const requests: { task: string; targets: number[] }[] = []
    await page.route('**/api/runs', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      requests.push(route.request().postDataJSON())
      await route.fulfill({ json: { id: 987654 } })
    })
    await toolbar
      .getByRole('button', {
        name: task === 'rename' ? '自动命名所选项' : '抽帧所选项',
        exact: true
      })
      .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('230 个视频')
    await dialog.getByText('明细', { exact: true }).click()
    const targets = dialog.getByRole('list', { name: '所选明细' })
    await expect(targets.getByRole('listitem')).toHaveCount(230)
    await page.keyboard.press('Tab')
    await expect(targets).toBeFocused()
    await page.keyboard.press('PageDown')
    await expect.poll(() => targets.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await dialog
      .getByRole('button', { name: task === 'rename' ? '开始改名' : '开始抽帧', exact: true })
      .click()
    await expect(dialog).toHaveCount(0)
    expect(requests).toHaveLength(1)
    expect(defined(requests[0]).task).toBe(task)
    expect(new Set(defined(requests[0]).targets).size).toBe(230)
  })
