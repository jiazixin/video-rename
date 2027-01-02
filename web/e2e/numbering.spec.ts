import { test, expect, type Page } from '@playwright/test'
import { bodyRows, defined, settleAnimations, toasts } from './support'

async function selectType(page: Page, name: string) {
  const choice = page
    .getByRole('group', { name: '类型筛选' })
    .getByRole('button', { name, exact: true })
  await choice.click()
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
}

test('图片默认连续编号、跨页预览、小写后缀与刷新后整批还原', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '图片编号测试', exact: true }).click()
  await expect(page.getByRole('button', { name: '一键编号', exact: true })).toHaveCount(0)
  await selectType(page, '图片')
  await expect(page.getByText('1.JPG', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '一键编号', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '一键编号', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '图片编号预览', exact: true })
  await expect(dialog).toContainText('205 张图片')
  await expect(dialog).toContainText('修改 205')
  await expect(dialog).toContainText('当前目录 · 所有页')
  await expect(dialog).not.toContainText('按系统设置')
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/image-numbering.png', animations: 'disabled' })
  await expect(bodyRows(dialog).nth(0)).toHaveText('1.JPG1.jpg')
  await expect(bodyRows(dialog).nth(1)).toHaveText('1.PNG2.png')
  await expect(bodyRows(dialog).nth(2)).toHaveText('3.WEBP3.webp')
  await expect(bodyRows(dialog).nth(3)).toHaveText('photo-000.PNG4.png')
  await dialog.getByRole('button', { name: '下页', exact: true }).click()
  await dialog.getByRole('button', { name: '下页', exact: true }).click()
  await expect(bodyRows(dialog)).toHaveCount(5)
  await expect(bodyRows(dialog).last()).toHaveText('photo-201.PNG205.png')
  await page.screenshot({ path: 'test-results/image-numbering-preview.png', fullPage: false })
  await dialog.getByRole('button', { name: '确认编号', exact: true }).click()
  await expect(toasts(page).first()).toContainText('已编号 205 张图片', {
    timeout: 30000
  })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(page.getByText('1.jpg', { exact: true })).toBeVisible()
  await expect(page.getByText('4.png', { exact: true })).toBeVisible()
  await page.reload()
  await selectType(page, '图片')
  await page.getByRole('button', { name: '一键编号', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('修改 0 · 不变 205')
  await expect(page.getByRole('button', { name: '确认编号', exact: true })).toBeDisabled()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '编号记录', exact: true }).click()
  await page.getByRole('button', { name: '还原本次编号', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '还原图片编号', exact: true })).toContainText(
    '还原 205'
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/image-numbering-mobile.png', fullPage: false })
  await page.getByRole('button', { name: '确认整批还原', exact: true }).click()
  await expect(toasts(page).first()).toContainText('已还原 205 张图片', {
    timeout: 30000
  })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(page.getByText('1.JPG', { exact: true })).toBeVisible()
  await expect(page.getByText('1.PNG', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByLabel('搜索当前目录', { exact: true }).fill('photo-00')
  await expect(page.getByTitle('共 10 项 · 10 项 / 当前页', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /切换名称排序$/ }).click()
  await page.getByRole('button', { name: '一键编号', exact: true }).click()
  await expect(bodyRows(page.getByRole('dialog')).first()).toHaveText('photo-009.PNG2.png')
  await expect(bodyRows(page.getByRole('dialog'))).toHaveCount(10)
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await page.getByLabel('搜索当前目录', { exact: true }).fill('')
  await selectType(page, '视频')
  await expect(page.getByText('video.MP4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '子目录', exact: true }).click()
  await selectType(page, '图片')
  await expect(page.getByText('nested.JPG', { exact: true })).toBeVisible()
})

test('音频默认连续编号只处理音频并支持整批还原', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '音频编号测试', exact: true }).click()
  await selectType(page, '音频')
  await page.getByRole('button', { name: '一键编号', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '音频编号预览', exact: true })
  await expect(dialog).toContainText('3 个音频')
  await expect(dialog).toContainText('修改 3')
  await expect(bodyRows(dialog).nth(0)).toHaveText('2.MP31.mp3')
  await expect(bodyRows(dialog).nth(1)).toHaveText('song.flac2.flac')
  await expect(bodyRows(dialog).nth(2)).toHaveText('track.M4A3.m4a')
  await expect(dialog.getByRole('navigation')).toHaveCount(0)
  await settleAnimations(page)
  await dialog.screenshot({ path: 'test-results/audio-numbering.png', animations: 'disabled' })
  await dialog.getByRole('button', { name: '编号规则' }).click()
  await expect(dialog).toContainText('跳过已标记')
  await dialog.getByRole('button', { name: '确认编号', exact: true }).click()
  await expect(toasts(page).first()).toContainText('已编号 3 个音频', {
    timeout: 30000
  })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click()
  await selectType(page, '全部')
  await expect(page.getByText('2.flac', { exact: true })).toBeVisible()
  await expect(page.getByText('cover.png', { exact: true })).toBeVisible()
  await expect(page.getByText('clip.mp4', { exact: true })).toBeVisible()
  await page.reload()
  await selectType(page, '音频')
  await page.getByRole('button', { name: '编号记录', exact: true }).click()
  await page.getByRole('button', { name: '还原本次编号', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '还原音频编号', exact: true })).toContainText(
    '还原 3'
  )
  await page.getByRole('button', { name: '确认整批还原', exact: true }).click()
  await expect(toasts(page).first()).toContainText('已还原 3 个音频', {
    timeout: 30000
  })
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click()
  await selectType(page, '全部')
  await expect(page.getByText('song.flac', { exact: true })).toBeVisible()
  await expect(page.getByText('2.MP3', { exact: true })).toBeVisible()
})

test('编号规则设置位数后预览使用新规则', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
  try {
    await page.goto('/settings/numbering')
    await expect(page.getByRole('heading', { name: '图片编号规则' })).toBeVisible()
    await page.getByLabel('图片编号最小位数', { exact: true }).fill('3')
    await page.getByRole('button', { name: '保存编号规则', exact: true }).click()
    await expect(page.getByText('编号规则已保存', { exact: false })).toBeVisible()
    await page.goto('/library')
    await page.getByRole('button', { name: '编号规则测试', exact: true }).click()
    await selectType(page, '图片')
    await page.getByRole('button', { name: '一键编号', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '图片编号预览', exact: true })
    await expect(bodyRows(dialog).nth(0)).toHaveText('x.jpg001.jpg')
    await expect(bodyRows(dialog).nth(1)).toHaveText('y.png002.png')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
  } finally {
    await page.goto('/settings/numbering')
    await page.getByLabel('图片编号最小位数', { exact: true }).fill('1')
    await page.getByRole('button', { name: '保存编号规则', exact: true }).click()
    await expect(page.getByRole('button', { name: '保存编号规则', exact: true })).toBeDisabled()
  }
})

test('大目录预览按页读取，提交显示进度并在确认后停止', async ({ page }) => {
  const total = 8003
  const offsets: number[] = [],
    submissions: { action: string; batches: string[] }[] = [],
    cancelled: string[] = []
  const item = (i: number) => ({
    entry: i + 1,
    old_name: `IMG_${String(i).padStart(5, '0')}.JPG`,
    new_name: `${i + 1}.jpg`
  })
  // The preview response carries the counts and the first page only.
  await page.route('**/api/directories/*/numberings/preview', (route) =>
    route.fulfill({
      status: 201,
      json: {
        id: 'large-preview',
        parent: 1,
        status: 'preview',
        created: '2026-11-10T00:00:00.000Z',
        undo_of: '',
        total,
        changed: total,
        items: Array.from({ length: 100 }, (_, i) => item(i))
      }
    })
  )
  await page.route('**/api/numberings/large-preview/items?*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'))
    offsets.push(offset)
    return route.fulfill({
      json: {
        items: Array.from({ length: Math.min(100, total - offset) }, (_, i) => item(offset + i)),
        total,
        offset,
        limit: 100
      }
    })
  })
  let key = ''
  const running = () => ({
    key,
    status: 'running',
    phase: 'apply',
    directory_done: 40,
    directory_total: total,
    directories: 0,
    files: 0,
    done: 0,
    total: 1,
    processing_log: ''
  })
  await page.route('**/api/numbering/jobs', (route) => {
    key = defined(route.request().headers()['idempotency-key'])
    submissions.push(route.request().postDataJSON())
    return route.fulfill({ status: 202, json: running() })
  })
  await page.route('**/api/numbering/jobs/*', (route) => route.fulfill({ json: running() }))
  await page.route('**/api/numbering/jobs/*/cancel', (route) => {
    cancelled.push(route.request().url())
    return route.fulfill({ json: { status: 'cancelling' } })
  })
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '图片编号测试', exact: true }).click()
  await selectType(page, '图片')
  await page.getByRole('button', { name: '一键编号', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '图片编号预览', exact: true })
  await expect(dialog).toContainText('8,003 张图片')
  await expect(dialog).toContainText('修改 8,003')
  await expect(bodyRows(dialog)).toHaveCount(100)
  await expect(bodyRows(dialog).first()).toHaveText('IMG_00000.JPG1.jpg')
  expect(offsets).toEqual([])
  await dialog.getByRole('button', { name: '下页', exact: true }).click()
  await expect(bodyRows(dialog).first()).toHaveText('IMG_00100.JPG101.jpg')
  await dialog.getByRole('button', { name: '末页', exact: true }).click()
  await expect(bodyRows(dialog)).toHaveCount(3)
  await expect(bodyRows(dialog).last()).toHaveText('IMG_08002.JPG8003.jpg')
  expect(offsets).toEqual([100, 8000])
  await dialog.getByRole('button', { name: '确认编号', exact: true }).click()
  const applying = page.getByRole('dialog')
  await expect(applying.getByRole('status')).toContainText('当前目录 40 / 8003 个文件')
  expect(submissions).toMatchObject([{ action: 'apply', batches: ['large-preview'] }])
  // Closing while files are being renamed asks first; Escape keeps the job running.
  await page.keyboard.press('Escape')
  await expect(applying).toHaveAccessibleName('停止编号？')
  await expect(page.getByRole('button', { name: '继续处理', exact: true })).toBeFocused()
  expect(cancelled).toHaveLength(0)
  await page.getByRole('button', { name: '继续处理', exact: true }).click()
  await expect(applying.getByRole('status')).toContainText('当前目录 40 / 8003 个文件')
  await applying.getByRole('button', { name: '停止并关闭', exact: true }).click()
  await page.getByRole('button', { name: '确认停止', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => cancelled.length).toBe(1)
})

test('一键编号空预览不可提交，窄屏长文件名不撑宽表格', async ({ page }) => {
  const name = 'vacation'.repeat(24) + '.JPG'
  let empty = true
  await page.route('**/api/directories/*/numberings/preview', (route) =>
    route.fulfill({
      status: 201,
      json: {
        id: 'narrow-preview',
        status: 'preview',
        total: empty ? 0 : 2,
        changed: empty ? 0 : 1,
        items: empty
          ? []
          : [
              { entry: 1, old_name: name, new_name: '1.jpg' },
              { entry: 2, old_name: '2.jpg', new_name: '2.jpg' }
            ]
      }
    })
  )
  await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  await page.goto('/library')
  await page.getByRole('button', { name: '图片编号测试', exact: true }).click()
  await selectType(page, '图片')
  const trigger = page.getByRole('button', { name: '一键编号', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '图片编号预览' })
  const confirm = dialog.getByRole('button', { name: '确认编号' })
  await expect(dialog).toContainText('没有可编号的图片')
  await expect(confirm).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  empty = false
  await trigger.click()
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(dialog).toContainText('修改 1 · 不变 1')
  const region = dialog.getByRole('region', { name: '核对原名和新名' })
  await expect(region).toContainText(name)
  await expect(region.getByRole('cell', { name: '不变', exact: true })).toBeVisible()
  expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await expect(confirm).toBeEnabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(trigger).toBeFocused()
})
