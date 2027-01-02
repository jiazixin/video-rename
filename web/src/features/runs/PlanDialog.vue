<script setup lang="ts">
  import { computed, ref, useTemplateRef } from 'vue';
  import { scheduleTimes } from '../../lib/format/date';
  import { useDialogDraft } from '../../lib/forms/use-dialog-draft';
  import DiscardDialog from '../../components/DiscardDialog.vue';
  import { vFormErrors } from '../../app/form-errors';
  import { Check, Clock3, FilePenLine, Play } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import SelectField from '../../components/SelectField.vue';
  import PlanTargets from './PlanTargets.vue';
  import { DirectoryPicker } from '../library';
  import { ModelPicker } from '../models';
  import { useToast } from '../../app/use-toast';
  import type { Plan } from '../../app/contracts';
  import { usePlanForm, type PlanMode } from './plan-form';
  import './runs.css';
  // Submits a manual run now, or creates or edits a schedule.
  const { mode, plan, ready } = defineProps<{
    mode: PlanMode;
    /** The schedule being edited; null for a new one. */
    plan: Plan | null;
    /** Whether a naming model is available for an immediate run. */
    ready: boolean;
  }>();
  const emit = defineEmits<{ close: []; saved: []; recheck: [] }>();
  const paths = ref<Record<number, string>>(
    Object.fromEntries(
      (plan?.targets || []).map((id, index) => [id, plan?.target_names?.[index] || ''])
    )
  );
  const {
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
    title,
    submitLabel,
    showPreview,
    submit
  } = usePlanForm({
    editor: useTemplateRef<HTMLFormElement>('editor'),
    mode,
    source: plan,
    notify: useToast().show,
    onSaved: () => {
      emit('saved');
    }
  });
  const times = computed(() =>
    preview.value.length ? scheduleTimes(preview.value, timezone.value) : undefined
  );
  const { pending, decide, close } = useDialogDraft({
    isDirty: () => isDirty.value,
    isBusy: () => busy.value,
    discard: () => {
      emit('close');
    }
  });
  const scopeSummary = computed(() => {
    const first = targets.value[0];
    if (!first) return '';
    if (recursive.value && targets.value.some((id) => paths.value[id] === '/'))
      return '整个媒体库 · 含全部子目录';
    const path = paths.value[first];
    const name = path === '/' ? '媒体库根目录' : path?.split(' / ').at(-1);
    const scope =
      targets.value.length === 1 && name && path !== '/?' ? name : `${targets.value.length} 个目录`;
    return `${scope} · ${recursive.value ? '含子目录' : '仅当前层'}`;
  });
  const confirmed = ref(false);
  const blocked = computed(
    () =>
      busy.value ||
      !targets.value.length ||
      (taskType.value !== 'extract' &&
        (!modelConfigID.value || !confirmed.value || (mode === 'manual' && !ready)))
  );
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
</script>

<template>
  <ModalDialog
    class="compact-dialog plan-dialog"
    :title="title"
    wide
    :submit-error="error || previewError"
    @close="close"
  >
    <DiscardDialog :open="!!pending" compact title="放弃计划修改？" @decide="decide">
      <div class="dialog-target danger">
        <span class="target-icon"><FilePenLine :size="22" /></span>
        <div class="target-text">
          <strong>{{ name.trim() || title }}</strong>
          <small v-if="scopeSummary">{{ scopeSummary }}</small>
        </div>
      </div>
    </DiscardDialog>
    <form
      id="plan-editor"
      ref="editor"
      v-form-errors.announce="formError"
      class="plan-editor"
      @submit.prevent="!blocked && submit()"
    >
      <div v-if="mode === 'plan'" class="plan-name">
        <label class="plan-field"
          >计划名称<input
            v-model="name"
            name="name"
            required
            maxlength="80"
            placeholder="输入计划名称"
        /></label>
        <label class="plan-switch"
          ><span>保存后启用</span
          ><input v-model="enabled" name="enabled" type="checkbox" role="switch"
        /></label>
      </div>
      <div class="plan-config-row">
        <label class="plan-field"
          >任务类型<SelectField
            v-model="taskType"
            data-field="task"
            label="计划任务类型"
            align-start
            :options="[
              { value: 'rename', label: '命名' },
              { value: 'extract', label: '抽帧' }
            ]"
        /></label>
        <ModelPicker
          v-if="taskType !== 'extract'"
          v-model="modelConfigID"
          data-field="model_config_id"
          show-hosts
          @verified="confirmed = $event"
          @recheck="emit('recheck')"
          @default-model="initialModel = $event"
        />
      </div>
      <section v-if="mode === 'plan'" class="plan-schedule" aria-label="执行时间">
        <div class="schedule-fields" :class="kind">
          <label class="plan-field"
            >执行频率<SelectField
              v-model="kind"
              data-field="kind"
              label="执行频率"
              align-start
              :options="[
                { value: 'hourly', label: '按小时' },
                { value: 'daily', label: '按日' },
                { value: 'weekly', label: '按周' },
                { value: 'cron', label: 'Cron 表达式' }
              ]"
          /></label>
          <label class="plan-field"
            >时区<input v-model="timezone" name="timezone" required placeholder="Asia/Shanghai"
          /></label>
          <label v-if="kind === 'cron'" class="plan-field cron-field"
            >Cron 表达式<input
              v-model="cron"
              name="expression"
              aria-label="Cron 表达式"
              required
              placeholder="0 */6 * * *"
              class="mono"
          /></label>
          <template v-else>
            <label v-if="kind !== 'hourly'" class="plan-field"
              >小时<input v-model="hour" name="expression" type="number" min="0" max="23" required
            /></label>
            <label class="plan-field"
              >分钟<input
                v-model="minute"
                name="expression"
                type="number"
                min="0"
                max="59"
                required
            /></label>
          </template>
          <button
            class="preview-rule"
            type="button"
            :disabled="busy"
            :aria-disabled="previewing || undefined"
            :aria-label="previewing ? '正在预览…' : '预览执行时间'"
            @click="showPreview"
          >
            <Clock3 :size="15" />{{ previewing ? '预览中' : '预览' }}
          </button>
        </div>
        <div
          v-if="kind === 'weekly'"
          class="weekday-picker"
          data-field="weekdays"
          role="group"
          aria-label="选择星期"
        >
          <label v-for="(d, i) in weekdays" :key="i">
            <input v-model="days" name="expression" type="checkbox" :value="i" /><span
              >周{{ d }}</span
            >
          </label>
        </div>
        <div v-if="times" class="schedule-preview" role="status">
          <strong>接下来 {{ times.times.length }} 次执行 · {{ times.timeZone }}</strong>
          <span v-if="times.timeZone !== timezone">（当前时区不可用）</span>
          <ol aria-label="执行时间预览">
            <li v-for="(value, index) in times.times" :key="preview[index]">
              <time :datetime="preview[index]">{{ value }}</time>
            </li>
          </ol>
        </div>
      </section>
      <section aria-label="目标目录">
        <div class="plan-directory-heading">
          <h3>目标目录</h3>
          <label class="plan-switch"
            ><span>包含子目录</span
            ><input v-model="recursive" name="recursive" type="checkbox" role="switch"
          /></label>
        </div>
        <DirectoryPicker
          v-model="targets"
          show-progress
          data-field="targets"
          @paths="Object.assign(paths, $event)"
        />
        <PlanTargets
          v-if="targets.length"
          :targets="targets"
          :paths="paths"
          :recursive="recursive"
          editable
          @remove="targets = targets.filter((id) => id !== $event)"
        />
      </section>
    </form>
    <template #footer>
      <div class="modal-actions">
        <span v-if="scopeSummary" :title="scopeSummary" class="scope-summary" aria-live="polite">{{
          scopeSummary
        }}</span>
        <button type="button" :disabled="busy" @click="close">取消</button>
        <button type="submit" form="plan-editor" class="primary" :disabled="blocked">
          <Play v-if="mode === 'manual'" :size="16" /><Check v-else :size="16" />{{ submitLabel }}
        </button>
      </div>
    </template>
  </ModalDialog>
</template>
<style scoped>
  .scope-summary {
    margin-right: auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-12);
    color: var(--steel);
  }
  .modal-actions {
    flex-wrap: wrap;
    align-items: center;
  }
  @media (max-width: 540px) {
    .scope-summary {
      flex-basis: 100%;
    }
  }
</style>
