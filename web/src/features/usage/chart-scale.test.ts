import { describe, expect, it } from 'vitest'
import { durationScale, measuredSegments, niceCeil, stepActive, spacedLabels } from './chart-scale'

describe('niceCeil', () => {
  it('rounds up to 1, 2, 5 or 10 times a power of ten', () => {
    expect([0, 0.3, 1, 1.5, 2, 3, 7, 10, 11, 4800].map(niceCeil)).toEqual([
      1, 0.5, 1, 2, 2, 5, 10, 10, 20, 5000
    ])
  })
})

describe('stepActive', () => {
  it('starts from the end the arrow points to and stays in range', () => {
    expect(stepActive(-1, 5, -1)).toBe(4)
    expect(stepActive(-1, 5, 1)).toBe(0)
    expect(stepActive(4, 5, 1)).toBe(4)
    expect(stepActive(0, 5, -1)).toBe(0)
    expect(stepActive(2, 5, 1)).toBe(3)
  })
})

describe('spacedLabels', () => {
  it('keeps both ends when they fit and does not append a colliding final tick', () => {
    const points = Array.from({ length: 8 }, (_, i) => ({ x: i * 28, text: '10-01' }))
    const shown = spacedLabels(points)
    expect(shown[0]).toBe(points[0])
    expect(shown.at(-1)).toBe(points.at(-1))
    for (const [i, tick] of shown.entries()) {
      if (i) expect(tick.x - (shown[i - 1]?.x ?? 0)).toBeGreaterThanOrEqual(48)
    }
    expect(spacedLabels([])).toEqual([])
    expect(spacedLabels(points.slice(0, 1))).toEqual(points.slice(0, 1))
    expect(spacedLabels(points.slice(0, 2))).toHaveLength(1)
    expect(spacedLabels(points.map((t) => ({ ...t, x: t.x * 4 })))).toHaveLength(7)
  })
})

it('formats duration ticks with a consistent unit and splits missing samples from measured zeroes', () => {
  const minutes = durationScale(3600000)
  expect(minutes.limit).toBeGreaterThanOrEqual(3600000)
  expect(minutes.label(900000)).toBe('15分')
  expect(durationScale(800).label(250)).toBe('250ms')
  expect(durationScale(5000).label(1250)).toBe('1.25秒')
  expect(durationScale(10800000).label(5400000)).toBe('1.5时')
  const points = [0, null, 13, 24, null].map((y, x) => ({ x, ys: [y] }))
  expect(measuredSegments(points, 0)).toEqual([
    [{ x: 0, y: 0 }],
    [
      { x: 2, y: 13 },
      { x: 3, y: 24 }
    ]
  ])
})
