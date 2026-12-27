import AxeBuilder from '@axe-core/playwright'
import { test, expect, type Page } from '@playwright/test'
import { settleAnimations } from './support'

async function expectNoSeriousViolations(page: Page, where: string) {
  const audit = await new AxeBuilder({ page }).analyze()
  expect(
    audit.violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .map((violation) => ({
        id: violation.id,
        nodes: violation.nodes.map(
          (node) => `${node.target.join(' ')}: ${node.failureSummary ?? ''}`
        )
      })),
    where
  ).toEqual([])
}

/** Waits until no region is busy and every finite CSS animation has finished. */
async function settle(page: Page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
  await settleAnimations(page)
}

const pages = {
  library: '文件目录',
  history: '运行记录',
  extractions: '抽帧记录',
  plans: '计划管理',
  runs: '批次记录',
  'usage/tokens': '模型用量',
  'usage/analysis': '运行分析',
  'settings/processing': '处理与缓存',
  'settings/scan': '后台目录扫描',
  'settings/numbering': '编号规则',
  'settings/prompts': 'Prompt配置',
  'settings/models': '模型配置',
  'settings/sampling': '抽帧设置',
  'settings/notifications': '通知设置'
}

async function openWorkspace(page: Page, path: string, title: string) {
  await page.goto('/' + path)
  const settings = path.startsWith('settings/')
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: (settings ? '系统设置' : title) + '.',
      exact: true
    })
  ).toBeVisible()
  if (settings && (page.viewportSize()?.width ?? 0) <= 960) {
    await expect(page.getByRole('combobox', { name: '系统设置分类' })).toHaveText(title)
  } else if (settings) {
    const group = page.getByRole('group', { name: '系统设置分类' })
    await expect(
      group.getByRole('button', { name: title, exact: true, pressed: true })
    ).toBeVisible()
  }
  await expect(page.getByRole('button', { name: '登录', exact: true })).toHaveCount(0)
  await page.waitForLoadState('networkidle')
  await settle(page)
}

// WCAG 2.5.8: pointer targets measure at least 24×24 CSS px. Checkboxes and switch inputs are
// left out: their caption text belongs to the same target (see DESIGN.md, 点击范围).
const smallTargets = (minimum: number) =>
  [...document.querySelectorAll('button, a[href], summary, [role="tab"], [role="option"]')]
    .map((element) => ({ element, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && box.height > 0)
    .filter(({ box }) => box.width < minimum - 0.5 || box.height < minimum - 0.5)
    .map(({ element, box }) => {
      const name = (element.getAttribute('aria-label') ?? element.textContent).trim()
      return `${Math.round(box.width)}×${Math.round(box.height)} ${element.tagName} ${name.slice(0, 24)}`
    })

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 }
])
  test(`登录页和 14 个工作台页面无严重无障碍问题，点击目标不小于 24×24（${viewport.width}px）`, async ({
    page
  }) => {
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '登录工作台', level: 1 })).toBeVisible()
    await expectNoSeriousViolations(page, 'login')
    expect(await page.evaluate(smallTargets, 24), 'login').toEqual([])
    await page.getByLabel('用户名', { exact: true }).fill('admin')
    await page.getByLabel('密码', { exact: true }).fill('test-password-123')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByRole('heading', { name: '文件目录.' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: '多选模式', exact: true, pressed: false })
    ).toBeVisible()
    for (const [path, title] of Object.entries(pages)) {
      await openWorkspace(page, path, title)
      await expectNoSeriousViolations(page, path)
      expect(await page.evaluate(smallTargets, 24), path).toEqual([])
    }
  })

test('文件目录的行与列标题同表，排序按钮只出现一次', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  const directory = page.getByRole('button', { name: '分页测试', exact: true })
  await expect(directory).toBeVisible()
  const table = page.getByRole('table').filter({ has: directory })
  await expect(table.getByRole('columnheader')).toHaveCount(7)
  const header = table.getByRole('columnheader', { name: '名称', exact: true })
  await expect(header).toHaveAttribute('aria-sort', 'ascending')
  await page.getByRole('button', { name: /名称 · 升序/ }).click()
  await expect(header).toHaveAttribute('aria-sort', 'descending')
  await page.getByRole('button', { name: '多选模式', exact: true, pressed: false }).click()
  await expect(table.getByRole('columnheader')).toHaveCount(8)
  await expect(table.getByRole('columnheader', { name: '选择', exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: '全选本页', exact: true }).click()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await settle(page)
    await expectNoSeriousViolations(page, `library multi-select at ${width}px`)
  }
})
