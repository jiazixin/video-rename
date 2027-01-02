import { test, expect, type Page } from '@playwright/test'
import { toasts } from './support'

// The fixture still listens on loopback; this hostname is an actual insecure HTTP origin.
test.use({
  launchOptions: {
    args: ['--host-resolver-rules=MAP clipboard-http.test 127.0.0.1', '--proxy-server=direct://']
  }
})

const responseText = JSON.stringify({
  choices: [{ message: { content: '测试响应：可复制的中文诊断' } }]
})
const extractionText = '抽帧现场：ffmpeg 退出码 7，采样点 1.25s'
const numberingMessage = '没有需要编号的文件'
const numberingText = '编号现场：原文件 photo.jpg，目标 1.jpg，类型 directory'
const historyItem = {
  id: 9301,
  category: 'success',
  action: 'automatic',
  has_request: true,
  has_response: true,
  has_processing_log: false,
  old_path: '复制测试/原名.mp4',
  new_path: '复制测试/新名.mp4',
  created: '2026-10-02T00:00:00.000Z'
}
const extractionItem = {
  id: 9302,
  run: 0,
  entry: 1,
  path: '复制测试/broken.mp4',
  source: 'manual',
  status: 'failure',
  started: '2026-10-02T00:00:00.000Z',
  finished: '2026-10-02T00:00:01.000Z',
  duration_ms: 1000,
  cached: false,
  frames: 0,
  error: { code: 'extract_failed' }
}

async function mockPages(page: Page) {
  await page.route('**/api/logs?*', (route) =>
    route.fulfill({ json: { items: [historyItem], total: 1, offset: 0, limit: 100 } })
  )
  await page.route('**/api/logs/batches*', (route) => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/logs/9301/diagnostics', (route) =>
    route.fulfill({
      json: { request: '{"model":"clipboard-fixture"}', response: responseText, processing: '' }
    })
  )
  await page.route('**/api/extractions?*', (route) =>
    route.fulfill({
      json: {
        success: { items: [], total: 0, offset: 0, limit: 100 },
        failure: { items: [extractionItem], total: 1, offset: 0, limit: 100 },
        running: 0
      }
    })
  )
  await page.route('**/api/extractions/9302', (route) =>
    route.fulfill({ json: { ...extractionItem, processing_log: extractionText } })
  )
  await page.route('**/api/numbering/jobs', (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'nothing_to_number',
          message: 'no files need numbering',
          details: { processing_log: numberingText }
        }
      }
    })
  )
  await page.route('**/api/numbering/jobs/*/cancel', (route) => route.fulfill({ json: {} }))
}

async function login(page: Page, url = '/') {
  await page.goto(url)
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
}

async function installClipboard(page: Page, mode: 'modern' | 'reject' | 'http' | 'deferred') {
  await page.addInitScript((mode) => {
    const state = {
      modern: [] as string[],
      reject: undefined as (() => void) | undefined
    }
    window.clipboardTest = state
    if (mode !== 'http') {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            state.modern.push(text)
            if (mode === 'reject') throw new DOMException('Permission denied', 'NotAllowedError')
            if (mode === 'deferred')
              await new Promise<void>((_, reject) => {
                state.reject = () => {
                  reject(new DOMException('Permission denied', 'NotAllowedError'))
                }
              })
          }
        }
      })
    }
  }, mode)
}

async function openResponse(page: Page) {
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  const diagnostic = page.getByRole('group', { name: '模型请求详情' })
  await diagnostic.getByRole('button', { name: '原始响应', exact: true }).click()
  await expect(diagnostic.getByText(responseText, { exact: true })).toBeVisible()
  return diagnostic
}

async function copyAllEntrances(page: Page) {
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  const history = page.getByRole('dialog', { name: '运行记录详情', exact: true })
  await history.getByRole('button', { name: '复制详情', exact: true }).click()
  await expect(toasts(page)).toContainText(['已复制运行记录详情'])
  await history.getByRole('button', { name: '关闭', exact: true }).click()

  const diagnostic = await openResponse(page)
  await diagnostic.getByRole('button', { name: '复制', exact: true }).click()
  await expect(diagnostic.getByRole('button', { name: '已复制', exact: true })).toBeVisible()

  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '抽帧记录', exact: true }).click()
  await page.getByRole('button', { name: '失败记录', exact: true }).click()
  await page.getByRole('button', { name: '详细原因', exact: true }).click()
  const extraction = page.getByRole('dialog', { name: '抽帧失败详情', exact: true })
  const log = extraction.getByText(extractionText, { exact: true })
  await expect(log).toBeAttached()
  await expect(log).toBeHidden()
  await extraction.getByText('诊断日志', { exact: true }).click()
  await expect(log).toBeVisible()
  await extraction.getByRole('button', { name: '复制详情', exact: true }).click()
  await expect(toasts(page)).toContainText(['已复制抽帧详情'])
  await extraction.getByRole('button', { name: '关闭', exact: true }).click()

  await page.getByRole('button', { name: '文件目录', exact: true }).click()
  await page
    .getByRole('group', { name: '当前目录操作' })
    .getByRole('button', { name: '编号', exact: true })
    .click()
  const numbering = page.getByRole('dialog')
  await numbering.getByText('查看诊断详情', { exact: true }).click()
  await numbering.getByRole('button', { name: '复制诊断', exact: true }).click()
  await expect(
    numbering.getByRole('group').filter({ hasText: '查看诊断详情' }).getByRole('status')
  ).toHaveText('已复制诊断')
}

const expectedCopies = [
  JSON.stringify(historyItem, null, 2),
  responseText,
  JSON.stringify({ ...extractionItem, processing_log: extractionText }, null, 2),
  `${numberingMessage}\n${numberingText}`
]

test('现代剪贴板复制全部四种入口', async ({ page }) => {
  await mockPages(page)
  await installClipboard(page, 'modern')
  await login(page)
  await copyAllEntrances(page)
  expect(await page.evaluate(() => window.clipboardTest.modern)).toEqual(expectedCopies)
})

for (const mode of ['http', 'reject'] as const) {
  test(`${mode === 'http' ? '不安全 HTTP' : '权限拒绝'}保留诊断原文并提示手动复制`, async ({
    page
  }) => {
    await mockPages(page)
    await installClipboard(page, mode)
    if (mode === 'http')
      await page.addInitScript(() => {
        Object.defineProperty(document, 'execCommand', { value: () => false })
      })
    await login(page, mode === 'http' ? 'http://clipboard-http.test:18790/' : '/')
    const diagnostic = await openResponse(page)
    await diagnostic.getByRole('button', { name: '复制', exact: true }).click()
    await expect(diagnostic.getByRole('alert')).toHaveText('复制失败，请手动选取文本')
    await expect(diagnostic.getByText(responseText, { exact: true })).toBeVisible()
    await expect(diagnostic.getByRole('button', { name: '已复制', exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => window.clipboardTest.modern)).toEqual(
      mode === 'http' ? [] : [responseText]
    )
    if (mode === 'reject') {
      await page.evaluate(() => {
        navigator.clipboard.writeText = () => Promise.resolve()
      })
      await diagnostic.getByRole('button', { name: '复制', exact: true }).click()
      await expect(diagnostic.getByRole('button', { name: '已复制', exact: true })).toBeVisible()
      await expect(diagnostic.getByRole('alert')).toHaveCount(0)
    }
  })
}

test('手动复制提示保留焦点、输入选区、文本选区与滚动位置', async ({ page }) => {
  await mockPages(page)
  await installClipboard(page, 'http')
  await login(page, 'http://clipboard-http.test:18790/')
  const diagnostic = await openResponse(page)
  // The success label changes on the same button.
  const button = diagnostic.getByRole('button', { name: /^(已)?复制$/ })
  await button.focus()
  const selectedText = await diagnostic
    .getByText(responseText, { exact: true })
    .evaluate((element) => {
      const range = document.createRange()
      const text = element.firstChild
      const selection = window.getSelection()
      if (!text || !selection) throw new Error('missing text or selection')
      range.setStart(text, 3)
      range.setEnd(text, 13)
      selection.removeAllRanges()
      selection.addRange(range)
      return selection.toString()
    })
  await button.evaluate((element) => {
    ;(element as HTMLButtonElement).click()
  })
  await expect(button).toBeFocused()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(selectedText)

  await page.evaluate(() => {
    const input = document.createElement('input')
    input.setAttribute('aria-label', '焦点保持夹具')
    input.value = '需要保持的输入选区'.repeat(50)
    input.style.cssText = 'position:fixed;top:0;left:0;width:100px'
    const space = document.createElement('div')
    space.style.height = '2000px'
    document.body.append(input, space)
    input.focus({ preventScroll: true })
    input.setSelectionRange(2, 8, 'backward')
    input.scrollLeft = 40
    window.scrollTo(0, 100)
  })
  const before = await page
    .getByLabel('焦点保持夹具', { exact: true })
    .evaluate((element) => ({ left: element.scrollLeft, scrollY: window.scrollY }))
  await button.evaluate((element) => {
    ;(element as HTMLButtonElement).click()
  })
  await expect(page.getByLabel('焦点保持夹具', { exact: true })).toBeFocused()
  expect(
    await page.getByLabel('焦点保持夹具', { exact: true }).evaluate((element) => {
      const input = element as HTMLInputElement
      return {
        start: input.selectionStart,
        end: input.selectionEnd,
        direction: input.selectionDirection,
        left: input.scrollLeft,
        scrollY: window.scrollY
      }
    })
  ).toEqual({ start: 2, end: 8, direction: 'backward', ...before })
})

test('等待复制时阻止重复，迟到拒绝保留当前焦点并显示失败', async ({ page }) => {
  await mockPages(page)
  await installClipboard(page, 'deferred')
  await login(page)
  const diagnostic = await openResponse(page)
  // The success label changes on the same button.
  const button = diagnostic.getByRole('button', { name: /^(已)?复制$/ })
  await button.click()
  await expect(button).toBeDisabled()
  await page.getByRole('button', { name: '复制详情', exact: true }).focus()
  await page.evaluate(() => {
    window.clipboardTest.reject?.()
  })
  await expect(diagnostic.getByRole('alert')).toHaveText('复制失败，请手动选取文本')
  await expect(page.getByRole('button', { name: '复制详情', exact: true })).toBeFocused()
  expect(await page.evaluate(() => window.clipboardTest.modern)).toEqual([responseText])
})

test('不同入口同时复制时阻止重复，前次失败后可以重试', async ({ page }) => {
  await mockPages(page)
  await installClipboard(page, 'deferred')
  await login(page)
  const diagnostic = await openResponse(page)
  await diagnostic.getByRole('button', { name: '复制', exact: true }).click()
  await expect(diagnostic.getByRole('button', { name: '复制', exact: true })).toBeDisabled()
  const modal = page.getByRole('dialog', { name: '运行记录详情', exact: true })
  await modal.getByRole('button', { name: '复制详情', exact: true }).click()
  await expect(modal.getByRole('alert')).toHaveText('正在复制，请稍后重试')
  expect(await page.evaluate(() => window.clipboardTest.modern)).toEqual([responseText])
  await page.evaluate(() => {
    window.clipboardTest.reject?.()
  })
  await expect(diagnostic.getByRole('alert')).toHaveText('复制失败，请手动选取文本')
  await page.evaluate(() => {
    navigator.clipboard.writeText = (text) => {
      window.clipboardTest.modern.push(text)
      return Promise.resolve()
    }
  })
  await modal.getByRole('button', { name: '复制详情', exact: true }).click()
  await expect(modal.getByText('正在复制，请稍后重试')).toHaveCount(0)
  await expect(diagnostic.getByRole('alert')).toHaveText('复制失败，请手动选取文本')
  await expect(toasts(page)).toContainText(['已复制运行记录详情'])
  expect(await page.evaluate(() => window.clipboardTest.modern)).toEqual([
    responseText,
    JSON.stringify(historyItem, null, 2)
  ])
})

test('HTTP 复制详情使用浏览器复制事件，禁用复制时可选取完整 JSON', async ({ page }) => {
  await mockPages(page)
  await installClipboard(page, 'http')
  await login(page, 'http://clipboard-http.test:18790/')
  await page.getByRole('button', { name: '运行记录', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '运行记录详情' })
  const button = dialog.getByRole('button', { name: '复制详情' })
  await page.evaluate(() => {
    document.addEventListener('copy', (event) => {
      document.body.dataset.copied = event.clipboardData?.getData('text/plain')
    })
  })
  await button.click()
  await expect(toasts(page)).toContainText(['已复制运行记录详情'])
  expect(await page.evaluate(() => document.body.dataset.copied)).toBe(
    JSON.stringify(historyItem, null, 2)
  )
  await page.evaluate(() => {
    Object.defineProperty(document, 'execCommand', { value: () => false })
  })
  await button.click()
  const manual = dialog.getByLabel('手动复制运行记录详情')
  await expect(manual).toBeFocused()
  expect(
    await manual.evaluate((el) => {
      const field = el as HTMLTextAreaElement
      return field.value.slice(field.selectionStart, field.selectionEnd)
    })
  ).toBe(JSON.stringify(historyItem, null, 2))
})

test('抽帧失败详情在窄屏显示长文件名，日志读取失败可重试，空日志隐藏入口', async ({ page }) => {
  const name = 'broken-video'.repeat(15) + '.mp4'
  await mockPages(page)
  await page.route('**/api/extractions?*', (route) =>
    route.fulfill({
      json: {
        success: { items: [], total: 0, offset: 0, limit: 50 },
        failure: {
          items: [{ ...extractionItem, path: '旅行/' + name }],
          total: 1,
          offset: 0,
          limit: 50
        },
        running: 0
      }
    })
  )
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  await page.route('**/api/extractions/9302', async (route) => {
    if (++requests === 1) {
      await wait
      return route.fulfill({ status: 500, json: { error: { code: 'internal' } } })
    }
    return route.fulfill({ json: { processing_log: '' } })
  })
  await login(page)
  await page.goto('/extractions?category=failure')
  await page.setViewportSize({ width: 320, height: 568 })
  const trigger = page.getByRole('button', { name: '详细原因' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '抽帧失败详情' })
  await expect(dialog.locator('.dialog-target strong')).toHaveText(name)
  await expect(dialog.getByRole('status')).toHaveText('正在读取日志…')
  const copy = dialog.getByRole('button', { name: '复制详情' })
  await expect(copy).toBeDisabled()
  release()
  await expect(dialog.getByRole('alert')).toContainText('服务暂时无法完成请求')
  expect(
    await dialog.locator('.modal-content').evaluate((el) => el.scrollWidth <= el.clientWidth)
  ).toBe(true)
  await dialog.getByRole('button', { name: '重试' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(copy).toBeEnabled()
  await expect(dialog.getByText('诊断日志')).toHaveCount(0)
  await expect(dialog.getByText('批次')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})
