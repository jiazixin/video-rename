import { test, expect } from '@playwright/test'
import { bodyRows, defined, settleAnimations } from './support'

test('行内改名不加高文件行，也不显示保存或取消按钮', async ({ page }) => {
  const login = await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  expect(login.ok()).toBe(true)
  await page.goto('/library')
  const name = 'VID_20260920_001.mp4'
  const file = page.getByRole('button', { name: '双击或按 Enter 重命名 ' + name })
  const editor = page.getByRole('textbox', { name: '编辑 ' + name })
  const row = bodyRows(page).filter({ has: page.getByRole('button', { name: '播放视频 ' + name }) })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(file).toBeVisible()
    const height = defined(await row.boundingBox()).height
    await file.press('F2')
    await expect(editor).toBeFocused()
    expect(defined(await row.boundingBox()).height).toBeLessThanOrEqual(height)
    await expect(row.getByRole('button', { name: /^(保存|取消)$/ })).toHaveCount(0)
    await editor.press('Escape')
    await expect(file).toBeFocused()
  }
})

test('目录改名保留编辑中的空格，保存时只去掉首尾空格', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  const rename = page.getByRole('button', { name: '手动改名 家庭影像', exact: true })
  await rename.click()
  const dialog = page.getByRole('dialog', { name: '手动改名' })
  const input = dialog.getByLabel('新名称')
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await expect(input).toBeFocused()
  await expect(save).toBeDisabled()
  await expect(dialog.getByText('家庭影像', { exact: true })).toBeVisible()
  await expect(dialog).not.toContainText('文件保留在原目录')
  await page.keyboard.type('2026')
  await expect(input).toHaveValue('2026')
  await input.fill('家庭旅行')
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/manual-rename.png', animations: 'disabled' })
  await input.fill('  家庭  记录 - 夏')
  await input.press('Backspace')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('  家庭  记录 - ')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(save).toBeEnabled()
  await input.fill('  家庭影像  ')
  await expect(save).toBeDisabled()
  await input.fill('   ')
  await expect(save).toBeDisabled()
  await input.fill('目录. ')
  await expect(input).toHaveAccessibleDescription(/句点/)
  await page.setViewportSize({ width: 390, height: 844 })
  await input.fill(' ' + '旅'.repeat(80) + ' ')
  await expect(input).toHaveAccessibleDescription('还可输入 0 字节')
  await input.fill('  家庭  记录  ')
  const request = page.waitForRequest('**/entries/*/rename')
  await save.click()
  expect((await request).postDataJSON()).toEqual({ name: '家庭  记录' })
  await expect(dialog).toBeHidden()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: '还原 家庭 记录', exact: true }).click()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(rename).toBeVisible()
})

test('文件名双击进入行内编辑，保存与取消保留扩展名', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()

  const filename = page.getByRole('button', { name: '双击或按 Enter 重命名 VID_20260920_001.mp4' })
  await filename.click()
  await expect(page.getByRole('textbox', { name: '编辑 VID_20260920_001.mp4' })).toHaveCount(0)
  await filename.dblclick()
  const editor = page.getByRole('textbox', { name: '编辑 VID_20260920_001.mp4' })
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('VID_20260920_001')
  await expect(page.getByRole('button', { name: '修改后缀名', exact: true })).toHaveText('.mp4')
  await page.screenshot({ path: 'test-results/inline-rename.png' })
  await editor.fill('  快速重命名测试 夏')
  await editor.press('Backspace')
  await expect(editor).toHaveValue('  快速重命名测试 ')
  await expect(bodyRows(page).getByRole('alert')).toHaveCount(0)
  const request = page.waitForRequest('**/entries/*/rename')
  await editor.press('Enter')
  expect((await request).postDataJSON()).toEqual({ name: '快速重命名测试.mp4' })
  const renamed = page.getByRole('button', { name: '双击或按 Enter 重命名 快速重命名测试.mp4' })
  await expect(renamed).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await renamed.focus()
  await renamed.press('Enter')
  const again = page.getByRole('textbox', { name: '编辑 快速重命名测试.mp4' })
  await again.fill('不会保存')
  await again.press('Escape')
  await expect(renamed).toBeVisible()
  await expect(
    page.getByRole('button', { name: '双击或按 Enter 重命名 不会保存.mp4' })
  ).toHaveCount(0)

  await renamed.dblclick()
  let conflictRequests = 0
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/rename')) conflictRequests++
  })
  await again.fill(' 已占用名称 ')
  await again.press('Enter')
  await expect(bodyRows(page).getByRole('alert')).toContainText('目标已存在')
  await again.fill('已占用名称  ')
  await again.press('Enter')
  await expect(again).toHaveAccessibleDescription(/目标已存在/)
  await again.press('Escape')
  await expect(renamed).toBeVisible()
  expect(conflictRequests).toBe(1)

  // Restore the shared fixture name: renaming again would leave new rename history,
  // while restoring returns to the original state for later VID_20260920_001.mp4 assertions.
  await page.getByRole('button', { name: '还原 快速重命名测试.mp4', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('VID_20260920_001.mp4')
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(filename).toBeVisible()
})

test('点击后缀进入编辑，支持取消、冲突、保存及还原', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  const filename = page.getByRole('button', { name: '双击或按 Enter 重命名 VID_20260920_001.mp4' })
  await filename.dblclick()
  const editor = page.getByRole('textbox', { name: '编辑 VID_20260920_001.mp4' })
  await page.getByRole('button', { name: '修改后缀名', exact: true }).click()
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('VID_20260920_001.mp4')
  expect(
    await editor.evaluate((e) =>
      (e as HTMLInputElement).value.slice(
        (e as HTMLInputElement).selectionStart ?? -1,
        (e as HTMLInputElement).selectionEnd ?? -1
      )
    )
  ).toBe('mp4')
  await editor.fill('VID_20260920_001.mkv')
  await editor.press('Escape')
  await expect(filename).toBeVisible()
  await filename.dblclick()
  await editor.press('Tab')
  await expect(page.getByRole('button', { name: '修改后缀名', exact: true })).toBeFocused()
  await page.getByRole('button', { name: '修改后缀名', exact: true }).press('Enter')
  await editor.fill('已占用名称.mp4')
  await editor.press('Enter')
  await expect(bodyRows(page).getByRole('alert')).toBeVisible()
  await editor.fill('  VID_20260920_001.MKV  ')
  await page.screenshot({ path: 'test-results/edit-extension.png' })
  await editor.press('Enter')
  await expect(
    page.getByRole('button', { name: '双击或按 Enter 重命名 VID_20260920_001.mkv' })
  ).toBeVisible()
  await page.getByRole('button', { name: '还原 VID_20260920_001.mkv', exact: true }).click()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(filename).toBeVisible()
})

test('手动改名时 JPEG 统一为 jpg，并可还原原始后缀', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await page.getByRole('button', { name: '后缀编辑测试', exact: true }).click()
  const filename = page.getByRole('button', { name: '双击或按 Enter 重命名 photo.JPEG' })
  await filename.dblclick()
  await expect(page.getByRole('button', { name: '修改后缀名', exact: true })).toHaveText('.jpg')
  await page.getByRole('textbox', { name: '编辑 photo.JPEG' }).press('Enter')
  await expect(page.getByRole('button', { name: '双击或按 Enter 重命名 photo.jpg' })).toBeVisible()
  await page.getByRole('button', { name: '还原 photo.jpg', exact: true }).click()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(filename).toBeVisible()
})

test('点击外部或按 Esc 放弃行内改名，非法字符和 UTF-8 超长不提交', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  const name = 'VID_20260920_001.mp4'
  const file = page.getByRole('button', { name: '双击或按 Enter 重命名 ' + name, exact: true })
  const editor = page.getByRole('textbox', { name: '编辑 ' + name, exact: true })
  let writes = 0
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/rename')) writes++
  })
  await file.dblclick()
  await editor.fill('  VID_20260920_001  ')
  await editor.press('Enter')
  await expect(file).toBeFocused()
  await file.press('Enter')
  await editor.fill('   ')
  await expect(editor).toHaveAccessibleDescription('请输入名称')
  await editor.fill('南方/海')
  await expect(editor).toHaveAccessibleDescription(/「\/」.*短横线/)
  await editor.press('Enter')
  await expect(editor).toBeFocused()
  await editor.fill('旅'.repeat(78))
  await expect(editor).toHaveAccessibleDescription(/还可输入 2 字节/)
  await editor.fill('旅'.repeat(79))
  await editor.press('Enter')
  await expect(editor).toHaveAccessibleDescription(/超出 1 字节/)
  const search = page.getByLabel('搜索当前目录')
  const extension = page.getByRole('button', { name: '修改后缀名' })
  for (const editExtension of [false, true]) {
    if (editExtension) await extension.click()
    await editor.fill(editExtension ? '南方的海.mkv' : '南方的海')
    await search.click()
    await expect(editor).toHaveCount(0)
    await expect(search).toBeFocused()
    await expect(file).not.toContainText('草稿')
    await file.dblclick()
    await expect(editor).toHaveValue('VID_20260920_001')
    await expect(extension).toHaveText('.mp4')
  }
  await editor.fill('放弃改名')
  await editor.press('Escape')
  await expect(file).toBeFocused()
  await expect(file).not.toContainText('草稿')
  await file.press('Enter')
  await expect(editor).toHaveValue('VID_20260920_001')
  await editor.press('Escape')
  await page.getByRole('button', { name: '手动改名 分页测试' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('新名称').fill('录制/目录')
  await expect(modal.getByLabel('新名称')).toHaveAccessibleDescription(/「\/」/)
  await expect(modal.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(writes).toBe(0)
})

test('目录手动改名只显示一次字段错误，修正后可用键盘重试', async ({ page }) => {
  await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  await page.goto('/library')
  let attempts = 0
  await page.route('**/api/entries/*/rename', (route) => {
    attempts++
    return route.fulfill(
      attempts === 1
        ? {
            status: 400,
            json: {
              error: {
                code: 'invalid_argument',
                details: { fields: [{ path: 'name', reason: 'invalid_character' }] }
              }
            }
          }
        : { status: 409, json: { error: { code: 'rename_conflict' } } }
    )
  })
  const trigger = page.getByRole('button', { name: '手动改名 家庭影像', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '手动改名' })
  const input = dialog.getByLabel('新名称')
  await input.fill('测试目录')
  await input.press('Enter')
  await expect(dialog.getByRole('alert')).toHaveCount(1)
  await expect(input).toHaveAccessibleDescription(/不允许的字符/)
  await expect(input).toBeFocused()
  await input.fill('家庭旅行')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await input.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('目标已存在')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(input).toHaveValue('家庭旅行')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(attempts).toBe(2)
})
