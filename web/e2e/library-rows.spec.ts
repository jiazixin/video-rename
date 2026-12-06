import { expect, test, type Locator, type Page } from '@playwright/test'
import { bodyRows, settleAnimations } from './support'

async function openDirectory(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const login = await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  expect(login.ok()).toBe(true)
  await page.goto('/library')
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await settleAnimations(page)
}

// Sample the painted padding across every column. A shadow on each cell leaves
// different pixels at the joins, even when the computed backgrounds all match.
async function rowFill(row: Locator) {
  await row.evaluate((el) => {
    el.scrollIntoView({ block: 'center' })
  })
  const png = await row.screenshot({ scale: 'css' })
  const sample = await row.page().evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Missing canvas context for row screenshot')
    context.drawImage(image, 0, 0)
    image.close()
    const pixels = context.getImageData(0, 6, canvas.width, 1).data
    const colors = new Set<string>()
    for (let x = 14; x < canvas.width - 14; x++) {
      colors.add(Array.from(pixels.subarray(x * 4, x * 4 + 3)).join(','))
    }
    return {
      colors: [...colors],
      corner: Array.from(context.getImageData(0, 0, 1, 1).data.subarray(0, 3)).join(',')
    }
  }, png.toString('base64'))
  expect(sample.colors, 'continuous fill across all cell boundaries').toHaveLength(1)
  expect(sample.colors, 'rounded corner exposes the canvas').not.toContain(sample.corner)
  return sample.colors[0]
}

test('行卡在静止、悬停、多选和返回定位时各列无接缝', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await openDirectory(page)
  const name = '目录_035'
  const target = page.getByRole('button', { name, exact: true })
  const row = bodyRows(page).filter({ has: target })
  await page.mouse.move(0, 0)
  expect(await rowFill(row)).toBe('255,255,255')
  await row.hover()
  const hover = await rowFill(row)
  expect(hover).not.toBe('255,255,255')
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await row.getByRole('checkbox').check()
  const selected = await rowFill(row)
  expect(selected).not.toBe(hover)
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(row).toHaveClass(/return-anchor/)
  const anchor = await rowFill(row)
  expect(new Set(['255,255,255', hover, selected, anchor]).size).toBe(4)
})

test('各断点的吸顶区域遮住滚动行，横向滚动后列边界对齐', async ({ page }) => {
  await openDirectory(page)
  await page.getByRole('button', { name: '多选', exact: true }).click()
  for (const width of [1150, 800, 600]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => {
      window.scrollTo(0, 1200)
    })
    const controls = page.locator('.library-fixed-controls')
    const header = page.locator('.library-table-header')
    const canvas = 'rgb(247, 248, 248)'
    await expect(controls).toHaveCSS('background-color', canvas)
    await expect(header).toHaveCSS('background-color', canvas)
    await expect.poll(() => controls.evaluate((el) => el.getBoundingClientRect().top)).toBe(0)
    await page.locator('.library-file-rows .table-scroll').evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const columns = document.querySelectorAll('.library-table-header th')
          const cells = document.querySelectorAll('.library-file-rows tbody tr:first-child td')
          return Math.max(
            ...Array.from(columns, (column, index) => {
              const header = column.getBoundingClientRect()
              const cell = cells[index]?.getBoundingClientRect()
              if (!cell) return Infinity
              return Math.max(
                Math.abs(header.left - cell.left),
                Math.abs(header.right - cell.right)
              )
            })
          )
        })
      )
      .toBeLessThan(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 600) {
      const undersized = await controls.locator('button, input').evaluateAll((elements) =>
        elements
          .filter((el) => {
            const { width, height } = el.getBoundingClientRect()
            return width > 0 && height > 0 && Math.min(width, height) < 44
          })
          .map((el) => el.getAttribute('aria-label') || el.textContent)
      )
      expect(undersized).toEqual([])
    }
  }
})
