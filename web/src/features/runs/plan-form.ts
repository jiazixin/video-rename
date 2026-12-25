import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useApi } from '../../app/use-api'
import { formErrorSummary } from '../../app/form-errors'
import type { Plan } from '../../app/contracts'

export type PlanMode = 'manual' | 'plan'

type PlanFormOptions = {
  editor: Readonly<Ref<HTMLFormElement | null>>
  /** manual submits one run now; plan creates or edits a schedule. */
  mode: PlanMode
  /** The schedule being edited; null for a new one. */
  source: Plan | null
  notify: (message: string) => void
  /** Called once the run is queued or the schedule is saved. */
  onSaved: () => void
}

// The form of a manual run or a schedule, filled from source when editing.
export function usePlanForm({ editor, mode, source, notify, onSaved }: PlanFormOptions) {
  const { api, apiItems, formError, invalidFields } = useApi()
  const parts = source?.expression.split(' ')
  const taskType = ref(source?.task || 'rename'),
    modelConfigID = ref(source?.model_config_id || 0),
    name = ref(source?.name || ''),
    targets = ref<number[]>(source ? [...source.targets] : []),
    recursive = ref(source?.recursive ?? true),
    kind = ref(source?.kind || 'daily'),
    timezone = ref(source?.timezone || 'Asia/Shanghai'),
    enabled = ref(source?.enabled ?? true),
    cron = ref(source?.expression || '0 */6 * * *'),
    minute = ref(parts ? Number(parts[0]) || 0 : 30),
    hour = ref(parts ? Number(parts[1]) || 0 : 2),
    days = ref(parts?.[4] && source?.kind === 'weekly' ? parts[4].split(',').map(Number) : [1]),
    preview = ref<string[]>([]),
    previewing = ref(false),
    previewError = ref(''),
    busy = ref(false),
    error = ref('')
  const expression = computed(() => {
    if (kind.value === 'hourly') return `${minute.value} * * * *`
    if (kind.value === 'daily') return `${minute.value} ${hour.value} * * *`
    if (kind.value === 'weekly') return `${minute.value} ${hour.value} * * ${days.value.join(',')}`
    return cron.value
  })
  const title = computed(() => {
    if (mode === 'manual') return '新建手动计划'
    return source ? '编辑自动计划' : '新建自动计划'
  })
  const submitLabel = computed(() => {
    if (busy.value) return '正在提交…'
    return mode === 'manual' ? '立即运行' : '保存计划'
  })
  // The initial model comes from the picker after it has loaded the profiles.
  const initialModel = ref(modelConfigID.value)
  const snapshot = () =>
    JSON.stringify([
      taskType.value,
      name.value,
      targets.value,
      recursive.value,
      kind.value,
      timezone.value,
      enabled.value,
      expression.value
    ])
  const original = snapshot()
  const isDirty = computed(
    () => snapshot() !== original || initialModel.value !== modelConfigID.value
  )
  let previewController: AbortController | undefined
  function invalidatePreview() {
    previewController?.abort()
    previewController = undefined
    preview.value = []
    previewing.value = false
    if (formError.value) formError.value = undefined
    previewError.value = ''
  }
  watch([expression, timezone, kind], invalidatePreview, { flush: 'sync' })
  onScopeDispose(invalidatePreview)
  function validDays() {
    if (mode !== 'plan' || kind.value !== 'weekly' || days.value.length) return true
    invalidFields([{ path: 'weekdays', reason: 'required' }])
    return false
  }
  async function showPreview() {
    if (busy.value || previewing.value) return
    invalidatePreview()
    error.value = ''
    if (!validDays()) return
    previewing.value = true
    const controller = new AbortController()
    previewController = controller
    try {
      const result = await apiItems<string>('/schedules/preview', {
        method: 'POST',
        feedback: 'inline',
        signal: controller.signal,
        body: { expression: expression.value, timezone: timezone.value }
      })
      if (!controller.signal.aborted) preview.value = result
    } catch (e) {
      if (!controller.signal.aborted) previewError.value = formErrorSummary(editor.value, e)
    } finally {
      if (previewController === controller) {
        previewController = undefined
        previewing.value = false
      }
    }
  }
  async function submit() {
    if (busy.value) return
    invalidatePreview()
    error.value = ''
    if (!validDays()) return
    busy.value = true
    try {
      const extracting = taskType.value === 'extract'
      if (mode === 'manual') {
        const r = await api<{ id: number }>('/runs', {
          method: 'POST',
          feedback: 'inline',
          body: {
            task: taskType.value,
            model_config_id: extracting ? 0 : modelConfigID.value,
            targets: targets.value,
            recursive: recursive.value
          }
        })
        notify(`${extracting ? '抽帧' : '重命名'}批次 #${r.id} 已加入队列，可在批次记录查看进度。`)
      } else {
        await api<unknown>(source ? `/schedules/${source.id}` : '/schedules', {
          method: source ? 'PATCH' : 'POST',
          feedback: 'inline',
          headers: source ? { 'If-Match': source.etag } : {},
          body: {
            task: taskType.value,
            name: name.value,
            model_config_id: extracting ? 0 : modelConfigID.value,
            targets: targets.value,
            recursive: recursive.value,
            kind: kind.value,
            expression: expression.value,
            timezone: timezone.value,
            enabled: enabled.value
          }
        })
        notify('运行计划已保存')
      }
      onSaved()
    } catch (e) {
      error.value = formErrorSummary(editor.value, e)
    } finally {
      busy.value = false
    }
  }
  return {
    formError,
    taskType,
    modelConfigID,
    name,
    targets,
    recursive,
    kind,
    timezone,
    enabled,
    cron,
    minute,
    hour,
    days,
    preview,
    previewing,
    previewError,
    initialModel,
    isDirty,
    busy,
    error,
    expression,
    title,
    submitLabel,
    showPreview,
    submit
  }
}
