import { formatHourMinute, formatMonthDay } from '../../lib/format/date'

/** Rounds value up to 1, 2, 5 or 10 times a power of ten, for chart axes. */
export function niceCeil(value: number): number {
  if (value <= 0) return 1
  const pow = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 5].find((s) => value / pow <= s) ?? 10
  return step * pow
}

/**
 * Moves the keyboard-selected point of count points by step (1 or -1). With no
 * selection, the left arrow starts at the last point and the right at the first.
 */
export function stepActive(active: number, count: number, step: 1 | -1): number {
  if (active < 0) return step < 0 ? count - 1 : 0
  return Math.max(0, Math.min(count - 1, active + step))
}

type AxisLabel = { x: number; text: string }

/** Fit at most seven evenly distributed ticks, budgeting 8px per tabular digit and a 10px gap. */
export function spacedLabels(points: AxisLabel[]) {
  for (let count = Math.min(7, points.length); count >= 2; count--) {
    const stride = (points.length - 1) / (count - 1)
    const labels: AxisLabel[] = []
    let right = -Infinity
    for (let i = 0; i < count; i++) {
      const point = points[Math.round(i * stride)]
      if (!point) break
      const half = point.text.length * 4
      if (point.x - half < right + 10) break
      labels.push(point)
      right = point.x + half
    }
    if (labels.length === count) return labels
  }
  return points.slice(0, 1)
}

export function timeAxisLabel(value: string, interval: string) {
  const d = new Date(value)
  switch (interval) {
    case '15m':
    case 'hour':
      return formatHourMinute(d)
    case 'day':
      return formatMonthDay(d)
    case 'month':
      return `${d.getFullYear()}-${d.getMonth() + 1}`
    default:
      return String(d.getFullYear())
  }
}

/** One unit per axis keeps adjacent ticks comparable, including sub-second samples. */
export function durationScale(maxMs: number) {
  const scales = [
    { min: 172_800_000, unit: 86_400_000, suffix: '天' },
    { min: 7_200_000, unit: 3_600_000, suffix: '时' },
    { min: 120_000, unit: 60_000, suffix: '分' },
    { min: 1_000, unit: 1_000, suffix: '秒' }
  ]
  const { unit, suffix } = scales.find(({ min }) => maxMs >= min) ?? { unit: 1, suffix: 'ms' }
  return {
    limit: niceCeil(maxMs / unit) * unit,
    label: (ms: number) => `${Number((ms / unit).toFixed(2))}${suffix}`
  }
}

type Dot = { x: number; y: number }
/** Missing measurements break the path. A measured zero is still a point. */
export function measuredSegments(points: { x: number; ys: (number | null)[] }[], series: number) {
  const segments: Dot[][] = []
  let segment: Dot[] = []
  for (const point of points) {
    const y = point.ys[series]
    if (y === null || y === undefined) {
      segment = []
      continue
    }
    if (!segment.length) segments.push(segment)
    segment.push({ x: point.x, y })
  }
  return segments
}
