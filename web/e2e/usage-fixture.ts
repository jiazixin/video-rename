import { expect, type Page } from '@playwright/test'

export function usageFixture() {
  const hour = 3600_000,
    now = Date.now()
  const bucket = ({
    i,
    tokens,
    records,
    estimated
  }: {
    i: number
    tokens: number
    records: number
    estimated: number
  }) => ({
    from: new Date(now - (5 - i) * hour).toISOString(),
    to: new Date(now - (4 - i) * hour).toISOString(),
    tokens,
    records,
    estimated_records: estimated
  })
  const batch = ({
    id,
    tokens,
    records,
    model,
    source
  }: {
    id: number
    tokens: number
    records: number
    model: string
    source: string
  }) => ({
    id,
    model,
    provider: 'custom',
    protocol: 'openai',
    profile_id: 1,
    profile_title: '默认视频命名',
    source,
    status: 'completed',
    created: new Date(now - 5 * hour).toISOString(),
    started: new Date(now - 5 * hour).toISOString(),
    finished: new Date(now - 2 * hour).toISOString(),
    tokens,
    records,
    estimated_records: 0,
    lifetime_tokens: tokens,
    lifetime_records: records,
    last_recorded_at: new Date(now - 2 * hour).toISOString()
  })
  return {
    range: {
      from: new Date(now - 24 * hour).toISOString(),
      to: new Date(now).toISOString(),
      timezone: 'Asia/Shanghai',
      interval: 'hour'
    },
    totals: { tokens: 4700, records: 5, estimated_records: 1, batches: 2 },
    trend: [
      bucket({ i: 0, tokens: 0, records: 0, estimated: 0 }),
      bucket({ i: 1, tokens: 1200, records: 1, estimated: 0 }),
      bucket({ i: 2, tokens: 0, records: 0, estimated: 0 }),
      bucket({ i: 3, tokens: 3500, records: 4, estimated: 1 })
    ],
    models: [
      {
        key: 'custom|openai|vision-a',
        model: 'vision-a',
        provider: 'custom',
        protocol: 'openai',
        tokens: 3500,
        records: 4,
        estimated_records: 1,
        batches: 1
      },
      {
        key: 'custom|openai|vision-b',
        model: 'vision-b',
        provider: 'custom',
        protocol: 'openai',
        tokens: 1200,
        records: 1,
        estimated_records: 0,
        batches: 1
      }
    ],
    profiles: [
      { id: 1, title: '默认视频命名', tokens: 4700, records: 5, estimated_records: 1, batches: 2 }
    ],
    sources: [
      { key: 'manual', tokens: 3500, records: 4, estimated_records: 1, batches: 1 },
      { key: 'scheduled', tokens: 1200, records: 1, estimated_records: 0, batches: 1 }
    ],
    top_batches: [
      batch({ id: 31, tokens: 3500, records: 4, model: 'vision-a', source: 'manual' }),
      batch({ id: 12, tokens: 1200, records: 1, model: 'vision-b', source: 'scheduled' })
    ],
    batches: {
      items: [
        batch({ id: 31, tokens: 3500, records: 4, model: 'vision-a', source: 'manual' }),
        batch({ id: 12, tokens: 1200, records: 1, model: 'vision-b', source: 'scheduled' })
      ],
      total: 2,
      offset: 0,
      limit: 20
    },
    options: {
      models: [
        {
          key: 'custom|openai|vision-a',
          model: 'vision-a',
          provider: 'custom',
          protocol: 'openai'
        },
        { key: 'custom|openai|vision-b', model: 'vision-b', provider: 'custom', protocol: 'openai' }
      ],
      profiles: [
        {
          id: 1,
          title: '默认视频命名',
          model_keys: ['custom|openai|vision-a', 'custom|openai|vision-b'],
          deleted: false
        }
      ]
    }
  }
}

export async function checkTrendLabels(page: Page, count: number) {
  const plots = page.getByRole('img', { name: /，精确数值见下方数据表$/ })
  await expect(plots).toHaveCount(count)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    await expect
      .poll(() =>
        plots.evaluateAll(
          (nodes) =>
            nodes.length > 0 &&
            nodes.every((el) => {
              const panel = el.parentElement
              const svg = el.getBoundingClientRect()
              const labels = Array.from(el.querySelectorAll('text[text-anchor="middle"]'), (t) =>
                t.getBoundingClientRect()
              )
              return (
                panel &&
                Math.abs(panel.clientWidth - svg.width) < 1 &&
                labels.length >= 2 &&
                labels.every(
                  (r, i) =>
                    r.left >= svg.left &&
                    r.right <= svg.right &&
                    (!i || r.left - (labels[i - 1]?.right ?? Infinity) >= 6)
                )
              )
            })
        )
      )
      .toBe(true)
  }
}
