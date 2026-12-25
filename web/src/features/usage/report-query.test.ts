import { expect, it } from 'vitest'
import { customRange, relativeRange } from './report-query'

it('includes the whole final day unless an exclusive end time is provided', () => {
  const start = new Date(2026, 11, 21),
    end = new Date(2026, 11, 22)
  expect(customRange('2026-12-21', '', '2026-12-21', '')).toEqual({
    from: start.toISOString(),
    to: end.toISOString()
  })
  expect(customRange('2026-12-21', '00:00', '2026-12-21', '18:45')).toEqual({
    from: start.toISOString(),
    to: new Date(2026, 11, 21, 18, 45).toISOString()
  })
  expect(customRange('2026-12-21', '', '2026-12-21', '00:00')).toBe('结束时间需晚于起始时间')
  expect(customRange('', '', '', '')).toBe('请选择自定义区间的起止日期')
  expect(customRange('2026-02-29', '', '2026-04-01', '')).toContain('无效')
  expect(customRange('2026-03-01', '24:00', '2026-04-01', '')).toContain('无效')
})

it('counts today once in each calendar preset and preserves rolling hours', () => {
  const now = new Date(2026, 0, 2, 15, 30)
  expect(relativeRange('7d', now)).toEqual({
    from: new Date(2025, 11, 27).toISOString(),
    to: now.toISOString()
  })
  expect(relativeRange('30d', now).from).toBe(new Date(2025, 11, 4).toISOString())
  expect(relativeRange('today', now).from).toBe(new Date(2026, 0, 2).toISOString())
  expect(relativeRange('24h', now).from).toBe(new Date(now.getTime() - 86_400_000).toISOString())
})
