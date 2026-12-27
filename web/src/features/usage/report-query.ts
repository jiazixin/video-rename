import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch, type Ref } from 'vue'
import { api } from '../../app/api'
import { errorText } from '../../app/errors'
import {
  queryChoice,
  queryInteger,
  queryText,
  useRouteState,
  type RouteBinding
} from '../../app/use-route-state'
import { formatTime, localTimeZone } from '../../lib/format/date'
import type { UsageReport, AnalysisReport } from '../../app/contracts'

type Preset = '1h' | '3h' | '6h' | '12h' | '24h' | 'today' | '7d' | '30d' | 'all' | 'custom'
type ReportRange = { from?: string; to: string }
export const presets: { value: Preset; label: string }[] = [
  { value: '1h', label: '最近 1 小时' },
  { value: '3h', label: '最近 3 小时' },
  { value: '6h', label: '最近 6 小时' },
  { value: '12h', label: '最近 12 小时' },
  { value: '24h', label: '最近 24 小时' },
  { value: 'today', label: '今天' },
  { value: '7d', label: '最近 7 天' },
  { value: '30d', label: '最近 30 天' },
  { value: 'all', label: '全部' },
  { value: 'custom', label: '自定义' }
]
export const intervalNames: Record<string, string> = {
  '15m': '15 分钟',
  hour: '1 小时',
  day: '1 天',
  month: '1 个月',
  year: '1 年'
}

// Date normalizes invalid days and skipped local times. Never run a different
// interval silently if a shared URL or a spring DST transition supplied one.
function localMoment(day: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (time && !/^\d{2}:\d{2}(:\d{2})?$/.test(time))) return
  const date = new Date(`${day}T${time || '00:00'}`)
  const [year, month, value] = day.split('-').map(Number)
  if (date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== value)
    return
  if (time) {
    const [hour, minute] = time.split(':').map(Number)
    if (date.getHours() !== hour || date.getMinutes() !== minute) return
  }
  return date
}

/** Analytics uses [from, to). Calendar arithmetic respects local DST transitions. */
export function customRange(
  fromDate: string,
  fromTime: string,
  toDate: string,
  toTime: string
): ReportRange | string {
  if (!fromDate || !toDate) return '请选择自定义区间的起止日期'
  const from = localMoment(fromDate, fromTime)
  const to = localMoment(toDate, toTime)
  if (!from || !to) return '日期或时刻在本地时区无效，请重新选择'
  if (!toTime) {
    to.setDate(to.getDate() + 1)
    to.setHours(0, 0, 0, 0)
  }
  if (from >= to) return '结束时间需晚于起始时间'
  return { from: from.toISOString(), to: to.toISOString() }
}
export function relativeRange(value: Exclude<Preset, 'custom'>, now = new Date()): ReportRange {
  const to = now.toISOString()
  if (value === 'all') return { to }
  const from = new Date(now)
  if (value === 'today' || value === '7d' || value === '30d') {
    const days = { today: 1, '7d': 7, '30d': 30 }[value]
    from.setDate(from.getDate() - days + 1)
    from.setHours(0, 0, 0, 0)
  } else from.setTime(now.getTime() - Number.parseInt(value, 10) * 3600_000)
  return { from: from.toISOString(), to }
}

// A response and its active filters form one snapshot. Options remain available
// when a different filter fails, but its numbers and charts must never leak across.
export function useReportQuery<T extends UsageReport | AnalysisReport>(
  endpoint: string,
  bindings: Record<string, RouteBinding>,
  filters: () => Record<string, string | number | undefined>
) {
  const preset = ref<Preset>('24h'),
    fromDate = ref(''),
    fromTime = ref(''),
    toDate = ref(''),
    toTime = ref('')
  const page = ref(1),
    loading = ref(false),
    error = ref(''),
    validation = ref(''),
    reload = ref(0)
  const last = shallowRef<{ data: T; key: string; at: string }>()
  const timezone = localTimeZone()
  let controller: AbortController | undefined
  let frozenRange: ReportRange | undefined
  const routeState = useRouteState(
    {
      period: queryChoice(
        preset,
        presets.map((item) => item.value)
      ),
      from_date: queryText(fromDate),
      from_time: queryText(fromTime),
      to_date: queryText(toDate),
      to_time: queryText(toTime),
      page: queryInteger(page, { min: 1 }),
      ...bindings
    },
    {
      exactPath: true,
      onRestore: () => {
        frozenRange = undefined
        void load()
      }
    }
  )
  const paramsKey = computed(() => JSON.stringify([preset.value, filters()]))
  const dates = computed(
    () => [fromDate.value, fromTime.value, toDate.value, toTime.value] as const
  )
  const key = computed(() =>
    JSON.stringify([paramsKey.value, page.value, preset.value === 'custom' ? dates.value : null])
  )
  // Local page changes use the same range and overview. Commit the page
  // with its rows so a failed request leaves the current page usable.
  const paging = ref(false)
  const pageError = ref('')
  const sortTarget = ref<string>()
  const sortButton = useTemplateRef<HTMLButtonElement>('sortButton')
  const sorting = computed(() => sortTarget.value === key.value)
  const report = computed(() =>
    last.value?.key === key.value || sorting.value ? last.value?.data : undefined
  )
  const latest = computed(() => last.value?.data)
  const lastRead = computed(() => (report.value ? last.value?.at : undefined))
  const rangeText = computed(() =>
    latest.value
      ? `${formatTime(latest.value.range.from)} 至 ${formatTime(latest.value.range.to)}（不含结束时刻）`
      : ''
  )
  function invalidate() {
    controller?.abort()
    paging.value = false
    pageError.value = ''
    if (sortTarget.value !== key.value) sortTarget.value = undefined
    error.value = ''
    validation.value = ''
    loading.value = false
  }
  async function load(validate = false, requestedPage?: number) {
    invalidate()
    const range =
      frozenRange ??
      (preset.value === 'custom' ? customRange(...dates.value) : relativeRange(preset.value))
    if (typeof range === 'string') {
      if (validate) validation.value = range
      return
    }
    frozenRange = range
    const params = new URLSearchParams({ to: range.to, timezone })
    if (range.from) params.set('from', range.from)
    for (const [name, value] of Object.entries(filters())) {
      if (value !== undefined && value !== '') params.set(name, String(value))
    }
    paging.value = requestedPage !== undefined
    params.set('offset', String(((requestedPage ?? page.value) - 1) * 20))
    const request = new AbortController()
    controller = request
    loading.value = true
    try {
      const data = await api<T>(`${endpoint}?${params}`, { signal: request.signal })
      if (request.signal.aborted) return
      page.value = Math.floor(data.batches.offset / data.batches.limit) + 1
      last.value = { data, key: key.value, at: formatTime(new Date()) }
      sortTarget.value = undefined
    } catch (e) {
      if (request.signal.aborted) return
      if (paging.value) pageError.value = errorText(e)
      else error.value = errorText(e)
    } finally {
      if (controller === request) {
        loading.value = false
        paging.value = false
      }
    }
  }
  function sortBatches<S extends string>(order: Ref<S>, next: NoInfer<S>) {
    order.value = next
    page.value = 1
    sortTarget.value = key.value
  }
  function retrySort() {
    // Retry disappears immediately. Never move focus when the response arrives.
    sortButton.value?.focus({ preventScroll: true })
    void load()
  }
  function refresh() {
    page.value = 1
    reload.value++
  }
  function resetPeriod() {
    preset.value = '24h'
    fromDate.value = fromTime.value = toDate.value = toTime.value = ''
    refresh()
  }
  watch(
    dates,
    () => {
      if (routeState.isRestoring.value || preset.value !== 'custom') return
      frozenRange = undefined
      invalidate()
    },
    { flush: 'sync' }
  )
  watch([paramsKey, page, reload], ([filter, , stamp], [before, , oldStamp]) => {
    if (routeState.isRestoring.value) return
    if (filter !== before || stamp !== oldStamp) {
      frozenRange = undefined
      if (page.value !== 1) {
        page.value = 1
        return
      }
    } else if (report.value) return // The server clamped an out-of-range page.
    void load(stamp !== oldStamp)
  })
  onScopeDispose(() => {
    controller?.abort()
  })
  void load()
  return {
    preset,
    fromDate,
    fromTime,
    toDate,
    toTime,
    page,
    report,
    sorting,
    paging,
    pageError,
    sortBatches,
    retrySort,
    latest,
    rangeText,
    loading,
    lastRead,
    error,
    validation,
    refresh,
    resetPeriod,
    load
  }
}
