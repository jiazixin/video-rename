import { execFileSync } from 'node:child_process'
import { expect, test, type Locator } from '@playwright/test'
import { defined } from './support'

// A decoded video frame may be covered. Sample the composited page above the controls.
async function pictureColor(video: Locator) {
  const box = defined(await video.boundingBox())
  const png = await video.page().screenshot({
    clip: { x: box.x + box.width / 2, y: box.y + box.height / 3, width: 1, height: 1 }
  })
  return video.page().evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const pixel = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) throw new Error('Missing canvas context')
    ctx.drawImage(pixel, 0, 0)
    pixel.close()
    const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data
    if (g > Math.max(r, b) + 60) return 'green'
    if (b > Math.max(r, g) + 60) return 'blue'
    return 'other'
  }, png.toString('base64'))
}

test('切换视频期间保留原画面，下一集起播后显示新画面', async ({ page }, info) => {
  const next = info.outputPath('next.webm')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=320x240:r=25:d=5',
    '-c:v',
    'libvpx',
    next
  ])
  const login = await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  expect(login.ok()).toBe(true)
  await page.goto('/library')
  await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
  const video = page.getByLabel('视频画面', { exact: true })
  await expect.poll(() => pictureColor(video)).toBe('green')

  let release: () => void = () => {
    throw new Error('Video response gate not ready')
  }
  const response = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/entries/*/video', async (route) => {
    await response
    await route.fulfill({ path: next, contentType: 'video/webm' })
  })
  try {
    const request = page.waitForRequest('**/api/entries/*/video')
    const switchButton = page.getByRole('button', { name: '下一个视频', exact: true })
    await switchButton.press('Enter')
    await request
    await expect(switchButton).toBeFocused()
    await expect(page.getByText('正在加载视频…')).toHaveCSS('opacity', '1')
    expect(await pictureColor(video)).toBe('green')
  } finally {
    release()
  }
  await expect.poll(() => pictureColor(video)).toBe('blue')
  await expect(page.getByText('正在加载视频…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '暂停视频', exact: true })).toBeVisible()
})
