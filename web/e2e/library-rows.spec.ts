import { expect, test, type Locator, type Page, type Route } from '@playwright/test'
import type { Page as DirectoryPage } from '../src/app/contracts'
import { bodyRows, defined, settleAnimations } from './support'

async function openLibrary(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const login = await page.request.post('/api/auth/login', {
    data: { username: 'admin', password: 'test-password-123' }
  })
  expect(login.ok()).toBe(true)
  await page.goto('/library')
}

async function openDirectory(page: Page) {
  await openLibrary(page)
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(bodyRows(page)).toHaveCount(100)
  await settleAnimations(page)
}

// Sample the painted padding across every column. A shadow on each cell leaves
// different pixels at the joins, even when the computed backgrounds all match.
async function paintSamples(surface: Locator) {
  const png = await surface.screenshot({ scale: 'css' })
  return surface.page().evaluate(async (base64) => {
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
    const pixel = (x: number, y: number) =>
      Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3))
    return {
      colors: [...colors],
      corners: [pixel(0, 0), pixel(canvas.width - 1, 0)],
      // Stay clear of the 3px return marker and the bottom rule.
      rowCorners: [
        pixel(4, 2),
        pixel(canvas.width - 5, 2),
        pixel(4, canvas.height - 4),
        pixel(canvas.width - 5, canvas.height - 4)
      ],
      leftEdge: pixel(2, Math.floor(canvas.height / 2))
    }
  }, png.toString('base64'))
}

async function rowFill(row: Locator) {
  await row.evaluate((el) => {
    el.scrollIntoView({ block: 'center' })
  })
  const sample = await paintSamples(row)
  expect(sample.colors, 'continuous fill across all cell boundaries').toHaveLength(1)
  for (const corner of sample.rowCorners)
    expect(sample.colors, 'row fill reaches each square corner').toContain(corner.join(','))
  return { fill: defined(sample.colors[0]), leftEdge: sample.leftEdge }
}

test('多选图文按钮距更新时间 32px，浮条只显示数量和批量操作', async ({ page }) => {
  await openDirectory(page)
  const mode = page.getByRole('button', { name: '多选模式', exact: true })
  const all = page.getByRole('button', { name: '全选本页', exact: true })
  const invert = page.getByRole('button', { name: '反选本页', exact: true })
  const clear = page.getByRole('button', { name: '清空全部选择', exact: true })
  await expect(all).toHaveCount(0)
  await mode.click()
  const toolbar = page.getByRole('group', { name: '批量操作' })
  const checkbox = bodyRows(page).first().getByRole('checkbox')
  await expect(toolbar).toHaveCount(0)
  await expect(page.getByRole('button', { name: '选择', exact: true })).toHaveCount(0)
  await expect(page.locator('.library-table-header .selection-cell')).toBeEmpty()
  await expect(clear).toBeDisabled()
  const stamp = defined(await page.getByTitle(/^更新于 /).boundingBox())
  expect(defined(await all.boundingBox()).x - stamp.x - stamp.width).toBeCloseTo(32, 0)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: 'test-results/library-multiselect.png' })
  await mode.press('Tab')
  await expect(all).toBeFocused()
  await all.press('Enter')
  await expect(checkbox).toBeChecked()
  await expect(toolbar.getByRole('button', { name: '查看已选' })).toHaveCount(0)
  await expect(toolbar).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  for (const width of [1440, 1280, 1241, 1024, 801, 768, 671, 670, 600, 480, 460, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await settleAnimations(page)
    const count = defined(await toolbar.getByText('已选 100 项').boundingBox())
    const bar = defined(await toolbar.boundingBox())
    const toggle = defined(await mode.boundingBox())
    let edge = toggle.x + toggle.width
    for (const command of [all, invert, clear]) {
      await expect(command.locator('svg')).toBeVisible()
      const box = defined(await command.boundingBox())
      expect(box.y + box.height / 2).toBeCloseTo(toggle.y + toggle.height / 2, 0)
      expect(box.x).toBeGreaterThan(edge)
      edge = box.x + box.width
      expect(edge).toBeLessThanOrEqual(width)
      if (width <= 600) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(count.x - bar.x).toBeLessThanOrEqual(24)
    expect(900 - bar.y - bar.height).toBeCloseTo(16, 0)
    expect(bar.x + bar.width).toBeLessThanOrEqual(width)
    const actions = toolbar.getByRole('button')
    await expect(actions).toHaveCount(width > 670 ? 6 : 1)
    let actionEdge = count.x + count.width
    for (const button of await actions.all()) {
      const box = defined(await button.boundingBox())
      expect(box.y + box.height / 2).toBeCloseTo(bar.y + bar.height / 2, 0)
      expect(box.x).toBeGreaterThan(actionEdge)
      actionEdge = box.x + box.width
      expect(actionEdge).toBeLessThanOrEqual(bar.x + bar.width)
      if (width <= 1240) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
    }
    if ([1440, 671, 390, 320].includes(width))
      await page.screenshot({ path: `test-results/library-selected-${width}.png` })
  }
  await all.press('Tab')
  await expect(invert).toBeFocused()
  await invert.press('Tab')
  await expect(clear).toBeFocused()
  await clear.press('Enter')
  await expect(all).toBeFocused()
  await expect(clear).toBeDisabled()
  await expect(toolbar).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await all.press('Enter')
  await expect(checkbox).toBeChecked()
  await invert.press('Enter')
  await expect(checkbox).not.toBeChecked()
  await expect(toolbar).toHaveCount(0)
  await expect(invert).toBeFocused()
  await mode.click()
  await expect(all).toHaveCount(0)
  await expect(checkbox).toHaveCount(0)
})

test('多选浮条和窄屏菜单沿用目录操作色，仅交互时显示底色', async ({ page }) => {
  await page.route('**/api/system', (route) =>
    route.fulfill({ json: { ready: true, model: 'fixture' } })
  )
  await openLibrary(page)
  const directory = page.getByRole('group', { name: '当前目录操作' })
  const colors = new Map<string, { ink: string; background: string }>()
  for (const [label, action] of [
    ['抽帧当前目录', '抽帧所选项'],
    ['自动命名整个目录', '自动命名所选项'],
    ['标记', '标记已处理'],
    ['取消标记', '取消标记']
  ] as const) {
    const button = directory.getByRole('button', { name: label, exact: true })
    colors.set(
      action,
      await button.evaluate((el) => {
        const style = getComputedStyle(el)
        return { ink: style.color, background: style.backgroundColor }
      })
    )
  }
  await page.getByRole('button', { name: '多选模式', exact: true }).click()
  await page.getByLabel('选择 VID_20260920_001.mp4', { exact: true }).check()
  const bar = page.getByRole('group', { name: '批量操作' })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 390) await bar.getByRole('button', { name: '批量操作' }).click()
    await page.mouse.move(0, 0)
    await settleAnimations(page)
    if (width === 1440) await bar.screenshot({ path: 'test-results/batch-actions.png' })
    else await page.screenshot({ path: 'test-results/batch-actions-mobile.png' })
    for (const [name, { ink, background }] of colors) {
      const button = bar.getByRole('button', { name, exact: true })
      await expect(button).toBeEnabled()
      await expect(button).toHaveCSS('color', ink)
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await button.hover()
      await expect(button).toHaveCSS('background-color', background)
      await expect(button).toHaveCSS('color', ink)
    }
    await page.mouse.move(0, 0)
    await bar.getByRole('button', { name: '标记已处理' }).press('Tab')
    const unmark = bar.getByRole('button', { name: '取消标记' })
    await expect(unmark).toBeFocused()
    await expect(unmark).toHaveCSS('background-color', defined(colors.get('取消标记')).background)
  }
})

test('多选框与行居中，目录悬停留白不改变名称起点', async ({ page }) => {
  await openLibrary(page)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  const folder = page.getByRole('button', { name: '返回定位测试', exact: true })
  const row = bodyRows(page).filter({ has: folder })
  const checkbox = row.getByRole('checkbox')
  await checkbox.check()
  await folder.hover()
  const box = defined(await folder.boundingBox())
  const label = defined(await folder.locator('.name-text').boundingBox())
  const arrow = defined(await folder.locator('svg').boundingBox())
  const icon = defined(await row.locator('.file-symbol').boundingBox())
  expect.soft(box.height).toBe(icon.height)
  expect.soft(label.x - box.x).toBe(8)
  expect.soft(box.x + box.width - arrow.x - arrow.width).toBe(8)
  expect.soft(label.x - icon.x - icon.width).toBe(12)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    const bounds = defined(await row.boundingBox())
    const check = defined(await checkbox.boundingBox())
    const target = defined(await row.locator('label').boundingBox())
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44)
    expect
      .soft(Math.abs(check.y + check.height / 2 - (bounds.y + bounds.height / 2)))
      .toBeLessThanOrEqual(1)
    await expect(checkbox).toBeChecked()
  }
})

const activeNameColor = 'rgb(23, 107, 80)'

async function expectActiveName(button: Locator) {
  await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(button).toHaveCSS('color', activeNameColor)
  await expect(button).toHaveCSS('border-width', '0px')
  await expect(button).toHaveCSS('border-radius', '7px')
  await expect(button).toHaveCSS('box-shadow', 'none')
}

test('文件名和目录名悬停时只变字色，键盘聚焦时保留外轮廓', async ({ page }) => {
  await openLibrary(page)
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  for (const name of ['双击或按 Enter 重命名 VID_20260920_001.mp4', '返回定位测试']) {
    const button = page.getByRole('button', { name, exact: true })
    const row = bodyRows(page).filter({ has: button })
    const checkbox = row.getByRole('checkbox')
    for (const selected of [false, true]) {
      if (selected) await checkbox.check()
      await button.hover()
      await expect(button).toHaveCSS('height', '34px')
      await expect(button).toHaveCSS('padding-inline', '8px')
      await expectActiveName(button)
      await expect(button).toHaveCSS('outline-style', 'none')
      await expect(row.getByRole('rowheader')).toHaveCSS(
        'background-color',
        selected ? 'rgb(232, 246, 239)' : 'rgb(246, 250, 248)'
      )
      if (name === '返回定位测试')
        await expect(button.locator('svg')).toHaveCSS('color', activeNameColor)
      const icon = defined(await row.locator('.file-symbol').boundingBox())
      const text = defined(await button.locator('.name-text').boundingBox())
      expect(text.x - icon.x - icon.width).toBe(12)
      await page.mouse.move(0, 0)
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(button).toHaveCSS('color', 'rgb(27, 27, 27)')
      await expect(button).toHaveCSS('box-shadow', 'none')
      if (name === '返回定位测试')
        await expect(button.locator('svg')).toHaveCSS('color', 'rgb(98, 120, 109)')
    }
    await button.focus()
    await button.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(button).toBeFocused()
    await expectActiveName(button)
    await expect(button).toHaveCSS('outline-style', 'solid')
    await expect(checkbox).toBeChecked()
  }
})

test('连续白底表格以细线分行，悬停、多选和返回定位时整行无接缝', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await openDirectory(page)
  await page.mouse.move(0, 0)
  const first = bodyRows(page).first()
  expect((await rowFill(first)).fill).toBe('255,255,255')
  await expect(first).toHaveCSS('box-shadow', 'none')
  await expect(first.getByRole('rowheader')).toHaveCSS(
    'border-bottom',
    '1px solid rgb(232, 235, 233)'
  )
  await expect(bodyRows(page).last().getByRole('rowheader')).toHaveCSS('border-bottom-width', '0px')
  const bounds = defined(await first.boundingBox())
  const next = defined(await bodyRows(page).nth(1).boundingBox())
  expect(next.y).toBeCloseTo(bounds.y + bounds.height, 1)
  const name = '目录_035'
  const target = page.getByRole('button', { name, exact: true })
  const row = bodyRows(page).filter({ has: target })
  expect((await rowFill(row)).fill).toBe('255,255,255')
  await row.hover()
  const hover = (await rowFill(row)).fill
  expect(hover).toBe('246,250,248')
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await row.getByRole('checkbox').check()
  await page.mouse.move(0, 0)
  const selected = await rowFill(row)
  expect(selected.fill).toBe('232,246,239')
  expect(selected.leftEdge).toEqual([25, 137, 109])
  await target.click()
  await expect(page.getByText('这里还没有内容', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回定位测试', exact: true }).click()
  await expect(row).toHaveClass(/return-anchor/)
  const anchor = await rowFill(row)
  expect(anchor.leftEdge).toEqual([57, 131, 102])
  expect(new Set([selected.fill, hover, anchor.fill]).size).toBe(3)
})

// The hidden thead drives the visible one even when the directory has no rows.
async function expectAligned(page: Page, columns: number, atTop = false) {
  const header = page.locator('.library-table-header th')
  await expect(header).toHaveCount(columns)
  await expect
    .poll(() =>
      header.evaluateAll((heads, checkTop) => {
        const table = document.querySelector<HTMLTableElement>('.library-file-rows table')
        const sizing = table?.tHead?.rows[0]?.cells
        const cells = table?.tBodies[0]?.rows[0]?.cells
        if (sizing?.length !== heads.length || (cells && cells.length !== heads.length))
          return Infinity
        return Math.max(
          ...heads.map((head, i) => {
            const visible = head.getBoundingClientRect()
            const placeholder = sizing[i]?.getBoundingClientRect()
            if (!placeholder) return Infinity
            const body = cells?.[i]?.getBoundingClientRect() ?? placeholder
            // Measure only the glyphs. Centering a button that includes its arrow shifts the text.
            const range = document.createRange()
            range.selectNodeContents(head.querySelector('.sort-label span') ?? head)
            // The checkbox column has no painted title. Its edges and center must still align.
            const title = head.classList.contains('selection-cell')
              ? visible
              : range.getBoundingClientRect()
            let offset = title.left + title.width / 2 - (body.left + body.width / 2)
            if (head.classList.contains('filename-cell')) {
              const name = cells?.[i]?.querySelector('.file-name')?.getBoundingClientRect()
              offset = name ? title.left - name.left : 0
            }
            return Math.max(
              Math.abs(offset),
              Math.abs(visible.left - placeholder.left),
              Math.abs(visible.right - placeholder.right),
              Math.abs(visible.left - body.left),
              Math.abs(visible.right - body.right),
              Math.abs(visible.height - placeholder.height),
              checkTop ? Math.abs(visible.top - placeholder.top) : 0
            )
          })
        )
      }, atTop)
    )
    .toBeLessThan(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

async function expectSortIndicator(page: Page) {
  const band = page.locator('.library-table-header')
  const active = band.getByRole('button', { name: / · (升序|降序)，切换/ })
  // Entering a directory can leave the pointer over the full-width name button.
  await page.mouse.move(0, 0)
  await expect(active).toHaveCount(1)
  await expect(active).toHaveClass(/is-active/)
  await expect(active).not.toHaveText(/升序|降序/)
  await expect(active).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(active).toHaveCSS('color', 'rgb(23, 107, 80)')
  await expect(active).toHaveCSS('font-weight', '600')
  await expect(active).toHaveCSS('font-size', '12.5px')
  await expect(active).toHaveCSS('box-shadow', 'none')
  const descending = (await active.getAttribute('aria-label'))?.includes('降序')
  await expect(active.locator('svg')).toHaveClass(
    descending ? /lucide-arrow-down/ : /lucide-arrow-up/
  )
  await expect(band.locator('.lucide-chevrons-up-down')).toHaveCount(4)
  const underline = await active.locator('.sort-label').evaluate((label) => {
    const line = getComputedStyle(label, '::after')
    return {
      color: line.backgroundColor,
      height: line.height,
      width: parseFloat(line.width),
      labelWidth: label.querySelector('span')?.getBoundingClientRect().width
    }
  })
  expect(underline.color).toBe('rgb(25, 137, 109)')
  expect(underline.height).toBe('2px')
  expect(underline.width).toBeCloseTo(defined(underline.labelWidth), 1)
  await active.hover()
  await expect(active).toHaveCSS('background-color', 'rgb(246, 250, 248)')
  await page.mouse.move(0, 0)
  const outside = await band.getByRole('button').evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const box = button.getBoundingClientRect()
        const cell = button.closest('th')?.getBoundingClientRect()
        const label = button.querySelector('span:not(.sort-label)')?.getBoundingClientRect()
        const icon = button.querySelector('svg')?.getBoundingClientRect()
        if (!cell || !label || !icon) return true
        return (
          box.left < cell.left ||
          box.right > cell.right ||
          label.left < box.left ||
          icon.left < label.right ||
          icon.right > box.right ||
          icon.top < box.top ||
          icon.bottom > box.bottom ||
          icon.top >= label.bottom ||
          icon.bottom <= label.top
        )
      })
      .map((button) => button.textContent)
  )
  expect(outside, 'sort labels and icons fit on one line inside their buttons and cells').toEqual(
    []
  )
}

for (const width of [1920, 1440, 1280, 1150, 960, 800, 600, 390]) {
  test(`吸顶遮挡、排序短线和双表头对齐（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await openDirectory(page)
    const controls = page.locator('.library-fixed-controls')
    const backing = page.locator('.library-header-backdrop')
    const band = page.locator('.library-table-header')
    const scroller = page.locator('.library-file-rows .table-scroll')
    const canvas = 'rgb(247, 248, 248)'
    await expect(controls).toHaveCSS('background-color', canvas)
    await expect(backing).toHaveCSS('background-color', canvas)
    for (const surface of [band, page.locator('.library-file-rows')]) {
      await expect(surface).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      await expect(surface).toHaveCSS('border-top-left-radius', '12px')
      await expect(surface).toHaveCSS('border-top', '1px solid rgb(223, 229, 227)')
    }
    await expect(band.locator('th').first()).toHaveCSS(
      'border-bottom',
      '1px solid rgb(221, 227, 225)'
    )
    for (const multi of [false, true]) {
      if (multi)
        await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
      await page.evaluate(() => {
        window.scrollTo(0, 0)
      })
      await expectAligned(page, multi ? 8 : 7, true)
      await expectSortIndicator(page)
      const headerBox = defined(await band.boundingBox())
      const first = defined(await bodyRows(page).first().boundingBox())
      expect(first.y).toBeCloseTo(headerBox.y + headerBox.height, 1)
      if (width >= 1150) {
        expect(await scroller.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      }
      await scroller.evaluate((el) => {
        el.scrollLeft = el.scrollWidth
      })
      if (width <= 960) expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
      await expectAligned(page, multi ? 8 : 7)
      await band.evaluate((el) => {
        el.scrollLeft = 0
      })
      await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBe(0)
    }

    await page.mouse.move(0, 0)
    await page.evaluate(() => {
      window.scrollTo(0, 1200)
    })
    await expect.poll(() => controls.evaluate((el) => el.getBoundingClientRect().top)).toBe(0)
    const corners = (await paintSamples(backing)).corners
    expect(corners, 'both rounded corners have an opaque canvas backing').toEqual([
      [247, 248, 248],
      [247, 248, 248]
    ])
    // Moving the rows by a fraction of a row height must leave every sticky pixel unchanged.
    const controlPixels = await controls.screenshot()
    const headerPixels = await backing.screenshot()
    await page.evaluate(() => {
      window.scrollBy(0, 29)
    })
    expect((await controls.screenshot()).equals(controlPixels)).toBe(true)
    expect((await backing.screenshot()).equals(headerPixels)).toBe(true)
    if (width <= 600) {
      const small = await controls.locator('button, input').evaluateAll((elements) =>
        elements
          .filter((el) => {
            const box = el.getBoundingClientRect()
            return box.width > 0 && box.height > 0 && Math.min(box.width, box.height) < 44
          })
          .map((el) => el.getAttribute('aria-label') || el.textContent)
      )
      expect(small).toEqual([])
    }
  })
}

test('文件名省略号紧贴尾部，编辑时保留原有空格', async ({ page }) => {
  const stem = '旅行 记录' + '旅行记录'.repeat(12) + '　日落景'
  const name = stem + '.mp4'
  await page.route('**/api/directories/1/entries?*', async (route) => {
    const response = await route.fetch()
    const data = (await response.json()) as DirectoryPage
    const entry = data.items.find((item) => item.name === 'VID_20260920_001.mp4')
    if (entry) entry.name = name
    await route.fulfill({ response, json: data })
  })
  await openLibrary(page)
  const file = page.getByRole('button', { name: `双击或按 Enter 重命名 ${name}`, exact: true })
  await expect(file).toHaveAttribute('title', `双击重命名 ${name}`)
  for (const width of [1440, 1920, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const label = file.getByText(/^旅行 记录.*\S…日落景\.mp4$/)
    await expect(label).toBeVisible()
    await expect
      .poll(() =>
        label.evaluate((el) => {
          const slot = el.parentElement
          return slot && el.getBoundingClientRect().right <= slot.getBoundingClientRect().right
        })
      )
      .toBe(true)
  }
  await file.press('Enter')
  const editor = page.getByRole('textbox', { name: `编辑 ${name}`, exact: true })
  await expect(editor).toHaveValue(stem)
  await editor.press('Escape')
  await expect(file).toBeFocused()
})

test('目录内容计数不加千位分隔符，同列数字左对齐', async ({ page }) => {
  await page.route('**/api/directories/1/entries?*', async (route) => {
    const response = await route.fetch()
    const data = (await response.json()) as DirectoryPage
    const directory = data.items.find((item) => item.kind === 'directory')
    if (directory) directory.contents = { directories: 1955, videos: 2, images: 0, audio: 12345 }
    await route.fulfill({ response, json: data })
  })
  await openLibrary(page)
  const contents = page.getByRole('list', { name: /^目录内容/ }).first()
  await expect(contents.getByRole('listitem')).toHaveText(['1955', '2', '0', '12345'])
  await contents.screenshot({ path: 'test-results/directory-counts.png' })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    const [folders, videos, images, audio] = await contents
      .locator('strong')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().left))
    expect(images).toBe(folders)
    expect(audio).toBe(videos)
    expect(defined(videos)).toBeGreaterThan(defined(folders))
  }
})

test('目录进度待统计时，已发现和已处理各占一行且数字不拆分', async ({ page }) => {
  await page.route('**/api/directories/1/entries?*', async (route) => {
    const response = await route.fetch()
    const data = (await response.json()) as DirectoryPage
    const directory = data.items.find((item) => item.kind === 'directory')
    if (directory) directory.progress = { total: 60528, processed: 60528, unknown: 1, active: 0 }
    await route.fulfill({ response, json: data })
  })
  await openLibrary(page)
  const cell = page.getByRole('cell', { name: /进度待统计.*60528/ })
  for (const width of [1712, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(cell).toContainText('已发现 60528')
    expect(await cell.innerText()).toContain('已发现 60528\n已处理 60528')
    for (const text of ['已发现 60528', '已处理 60528']) {
      const line = cell.getByText(text, { exact: true })
      const height = await line.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
      expect(defined(await line.boundingBox()).height).toBeCloseTo(height, 0)
    }
    await cell.screenshot({ path: `test-results/directory-progress-${width}.png` })
  }
})

test('长文件名省略，键盘排序与内联编辑后仍按各列对齐', async ({ page }) => {
  const name = '长文件名'.repeat(18) + '.mp4'
  const directoryName = '旅行素材归档'.repeat(10)
  const statusRoute = '**/api/entries/status?*'
  async function serveLongNames(route: Route) {
    const response = await route.fetch()
    const data = (await response.json()) as Pick<DirectoryPage, 'items'>
    const entry = data.items.find((item) => item.name === 'VID_20260920_001.mp4')
    if (entry) entry.name = name
    const directory = data.items.find((item) => item.name === '返回定位测试')
    if (directory) {
      directory.name = directoryName
      directory.restore_id = 1
      directory.progress = { total: 1_200_000, processed: 820_000, unknown: 1, active: 3 }
      directory.contents = { directories: 2500, videos: 1_200_000, images: 21_000, audio: 1100 }
    }
    await route.fulfill({ response, json: data })
  }
  await page.route('**/api/directories/1/entries?*', serveLongNames)
  await page.route(statusRoute, serveLongNames)
  await openLibrary(page)
  const file = page.getByRole('button', { name: `双击或按 Enter 重命名 ${name}`, exact: true })
  await expect(file).toBeVisible()
  const sort = page.getByRole('button', { name: '切换文件修改时间排序' })
  await sort.focus()
  await sort.press('Enter')
  await expect(sort).toBeFocused()
  await expect(sort).toHaveClass(/is-active/)
  await expectSortIndicator(page)
  await sort.press('Enter')
  await expect(sort).toHaveAccessibleName('文件修改时间 · 降序，切换文件修改时间排序')
  await expectSortIndicator(page)
  const scroller = page.locator('.library-file-rows .table-scroll')
  for (const multi of [false, true]) {
    if (multi)
      await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
    await expectAligned(page, multi ? 8 : 7)
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const directory = bodyRows(page).filter({
      has: page.getByRole('button', { name: directoryName, exact: true })
    })
    await expect(directory.getByRole('button', { name: /^更多操作 / })).toHaveCount(0)
    const actions = directory.getByRole('button', { name: /^删除 / })
    await expect(actions).toBeDisabled()
    const rowButtons = directory.locator('.row-actions button')
    await expect(rowButtons).toHaveCount(7)
    expect(
      await rowButtons.evaluateAll(
        (buttons) => new Set(buttons.map((b) => b.getBoundingClientRect().top)).size
      )
    ).toBe(1)
    const box = defined(await actions.boundingBox())
    const tray = defined(await scroller.boundingBox())
    expect(box.x + box.width).toBeLessThan(tray.x + tray.width)
    if (multi) await page.screenshot({ path: 'test-results/library-desktop-actions.png' })
  }
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: true }).click()
  // Exercise a status refresh even when the layout checks finish before the first poll.
  await page.waitForResponse(statusRoute)
  await expect(file).toBeVisible()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    const prefix = file.locator('.split-name > span:first-child')
    await expect(prefix).toHaveCSS('text-overflow', 'ellipsis')
    expect(await prefix.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await expect(file.locator('.split-name > span:last-child')).toContainText('.mp4')
    await file.press('Enter')
    const editor = page.getByRole('textbox', { name: `编辑 ${name}`, exact: true })
    await expect(editor).toBeFocused()
    await expectAligned(page, 7)
    await editor.press('Escape')
    await expect(file).toBeVisible()
    await expectAligned(page, 7)
  }
})

test('窄屏目录读取失败后可重试，空状态紧接表头且保持可见', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openDirectory(page)
  const failRead = (route: Route) => route.fulfill({ status: 403, json: {} })
  await page.route('**/api/directories/*/entries?*', failRead)
  await page.getByRole('button', { name: '目录_000', exact: true }).click()
  const error = page.getByRole('alert')
  await expect(error).toContainText('没有权限执行此操作')
  await expect(page.getByText('这里还没有内容')).toHaveCount(0)
  await expectAligned(page, 7)
  await page.unroute('**/api/directories/*/entries?*', failRead)
  await error.getByRole('button', { name: '重试' }).click()
  const empty = page
    .getByRole('status')
    .filter({ has: page.getByRole('heading', { name: '这里还没有内容' }) })
  await expect(empty).toBeVisible()
  await page.locator('.library-file-rows .table-scroll').evaluate((el) => {
    el.scrollLeft = el.scrollWidth
  })
  await expectAligned(page, 7)
  const content = defined(await empty.boundingBox())
  const table = defined(await page.locator('.library-file-rows').boundingBox())
  const header = defined(await page.locator('.library-table-header').boundingBox())
  expect(content.x).toBeGreaterThan(table.x)
  expect(content.x + content.width).toBeLessThan(table.x + table.width)
  expect(content.y).toBeCloseTo(header.y + header.height, 1)
  expect(content.y + content.height).toBeLessThan(table.y + table.height)
})

test.describe('手机目录滚动', () => {
  test.use({ hasTouch: true, isMobile: true })

  for (const width of [600, 844]) {
    test(`横屏多选仍能在吸顶表头下点选记录（${width}px）`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 600 ? 360 : 390 })
      await openDirectory(page)
      await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).tap()
      const target = page.getByRole('checkbox', { name: '选择 目录_035', exact: true })
      await target.evaluate((el) => {
        el.scrollIntoView({ block: 'center' })
      })
      await expect
        .poll(() =>
          page
            .locator('.library-table-header')
            .evaluate((el) => Math.abs(el.getBoundingClientRect().top))
        )
        .toBeLessThan(1)
      await expectAligned(page, 8)
      const sort = page.getByRole('button', { name: /切换名称排序$/ })
      const button = defined(await sort.boundingBox())
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44)
      expect(
        await sort.evaluate((el) => {
          const rect = el.getBoundingClientRect()
          return el.contains(
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          )
        })
      ).toBe(true)
      const box = defined(await target.boundingBox())
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
      await expect(target).toBeChecked()
      await page.screenshot({ path: `test-results/library-landscape-${width}.png` })
      const exit = page.getByRole('button', { name: '多选模式', exact: true, pressed: true })
      await exit.scrollIntoViewIfNeeded()
      await expect(exit).toBeInViewport()
      await expect(target).toBeChecked()
      await exit.tap()
      await expect(target).toHaveCount(0)
    })
  }

  test('竖屏返回父目录后定位名称可直接点按', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await openDirectory(page)
    const target = page.getByRole('button', { name: '目录_035', exact: true })
    await target.evaluate((el) => {
      window.scrollBy(0, el.getBoundingClientRect().top - 540)
    })
    await target.tap()
    await expect(page.getByRole('heading', { name: '这里还没有内容' })).toBeVisible()
    await page.getByRole('button', { name: '返回定位测试', exact: true }).tap()
    await expect(bodyRows(page).filter({ has: target })).toHaveClass(/return-anchor/)
    await expect
      .poll(() =>
        target.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return el.contains(
            document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          )
        })
      )
      .toBe(true)
    await page.screenshot({ path: 'test-results/library-portrait-anchor.png' })
    const box = defined(await target.boundingBox())
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByRole('heading', { name: '这里还没有内容' })).toBeVisible()
  })
})
