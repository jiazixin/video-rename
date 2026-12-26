import { execFileSync } from 'node:child_process'
import { expect, test, type Locator } from '@playwright/test'
import { settleAnimations } from './support'

// Read the rendered arrow and its adjacent fill. Computed foreground alone
// misses group opacity, alpha compositing and the video visible behind it.
async function switchContrast(button: Locator) {
  const screenshot = await button.screenshot({ scale: 'css' })
  return button.page().evaluate(async (png) => {
    const image = await createImageBitmap(
      new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' })
    )
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Missing canvas context')
    ctx.drawImage(image, 0, 0)
    image.close()
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    function luminance(x: number, y: number) {
      const start = (y * canvas.width + x) * 4
      const linear = (n: number) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
      const [r = 0, g = 0, b = 0] = data.subarray(start, start + 3)
      return 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255)
    }
    const cx = Math.floor(canvas.width / 2),
      cy = Math.floor(canvas.height / 2)
    const fill = luminance(5, cy)
    // The light viewer uses a dark, opaque chevron on a translucent white disc.
    let arrow = 1
    for (let y = cy - 8; y <= cy + 8; y++)
      for (let x = cx - 6; x <= cx + 6; x++) arrow = Math.min(arrow, luminance(x, y))
    return { frame: luminance(0, 0), contrast: (fill + 0.05) / (arrow + 0.05) }
  }, screenshot.toString('base64'))
}

for (const touch of [false, true]) {
  test.describe(touch ? '触屏切集' : '桌面切集', () => {
    test.use({ hasTouch: touch, isMobile: touch })
    test('白色视频画面上的两个切集箭头保持可辨', async ({ page }, info) => {
      await page.setViewportSize(touch ? { width: 844, height: 390 } : { width: 1440, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const white = info.outputPath('bright.webm')
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=white:s=640x120:r=5',
        '-t',
        '2',
        '-c:v',
        'libvpx',
        white
      ])
      await page.route('**/api/entries/*/video', (route) =>
        route.fulfill({ path: white, contentType: 'video/webm' })
      )
      const login = await page.request.post('/api/auth/login', {
        data: { username: 'admin', password: 'test-password-123' }
      })
      expect(login.ok()).toBe(true)
      await page.goto('/library')
      await page.getByRole('button', { name: '播放视频 preview.webm', exact: true }).click()
      const video = page.getByLabel('视频画面', { exact: true })
      await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState))
        .toBeGreaterThanOrEqual(2)
      await video.evaluate((el: HTMLVideoElement) => {
        el.pause()
      })
      await page.mouse.move(0, 0)
      const orientations = touch ? ['landscape', 'portrait'] : ['desktop']
      for (const orientation of orientations) {
        if (orientation === 'portrait') await page.setViewportSize({ width: 375, height: 667 })
        await settleAnimations(page)
        for (const name of ['上一集', '下一集']) {
          const button = page.getByRole('button', { name, exact: true })
          if (touch) {
            const box = await button.boundingBox()
            expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44)
          }
          const sample = await switchContrast(button)
          expect(sample.frame, 'button is over the bright frame').toBeGreaterThan(0.95)
          expect(sample.contrast, name).toBeGreaterThanOrEqual(3)
        }
        await page.screenshot({ path: `test-results/video-contrast-${orientation}.png` })
      }
    })
  })
}
