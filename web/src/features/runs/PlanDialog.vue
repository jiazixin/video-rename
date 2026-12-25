<script setup lang="ts">
  import { computed, ref, useTemplateRef } from 'vue';
  import { scheduleTimes } from '../../lib/format/date';
  import { useDialogDraft } from '../../lib/forms/use-dialog-draft';
  import DiscardDialog from '../../components/DiscardDialog.vue';
  import { vFormErrors } from '../../app/form-errors';
  import { ChevronRight } from '@lucide/vue';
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
    expression,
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
  <ModalDialog :title="title" wide :submit-error="error || previewError" @close="close"
    ><DiscardDialog :open="!!pending" title="放弃计划修改？" @decide="decide"
      >关闭后，本次修改的设置和目录选择将丢失。</DiscardDialog
    >
    <form
      id="plan-editor"
      ref="editor"
      v-form-errors.announce="formError"
      @submit.prevent="!blocked && submit()"
    >
      <div class="plan-config-row"
        ><label
          >任务类型<SelectField
            v-model="taskType"
            data-field="task"
            label="计划任务类型"
            :options="[
              { value: 'rename', label: '命名' },
              { value: 'extract', label: '抽帧' }
            ]" /></label
        ><ModelPicker
          v-if="taskType !== 'extract'"
          v-model="modelConfigID"
          data-field="model_config_id"
          @verified="confirmed = $event"
          @recheck="emit('recheck')"
          @default-model="initialModel = $event"
      /></div>
      <p v-if="!ready && taskType !== 'extract'" class="help"
        >只需要预先生成截图时，可改选“抽帧”，无需配置模型。</p
      >
      <template v-if="mode === 'plan'"
        ><label
          >计划名称<input
            v-model="name"
            name="name"
            required
            maxlength="80"
            placeholder="例如：每天整理旅行视频" /></label
        ><div class="form-grid"
          ><label
            >执行频率<SelectField
              v-model="kind"
              data-field="kind"
              label="执行频率"
              :options="[
                { value: 'hourly', label: '按小时' },
                { value: 'daily', label: '按日' },
                { value: 'weekly', label: '按周' },
                { value: 'cron', label: 'Cron 表达式' }
              ]" /></label
          ><label
            >时区<input
              v-model="timezone"
              name="timezone"
              required
              placeholder="Asia/Shanghai" /></label></div
        ><div v-if="kind !== 'cron'" class="form-grid"
          ><label v-if="kind !== 'hourly'"
            >小时<input
              v-model="hour"
              name="expression"
              type="number"
              min="0"
              max="23"
              required /></label
          ><label
            >分钟<input
              v-model="minute"
              name="expression"
              type="number"
              min="0"
              max="59"
              required /></label></div
        ><div
          v-if="kind === 'weekly'"
          class="weekday-picker"
          data-field="weekdays"
          role="group"
          aria-label="选择星期"
          ><label v-for="(d, i) in weekdays" :key="i"
            ><input v-model="days" name="expression" type="checkbox" :value="i" /><span
              >周{{ d }}</span
            ></label
          ></div
        ><label v-if="kind === 'cron'"
          >Cron 表达式<input
            v-model="cron"
            name="expression"
            aria-label="Cron 表达式"
            required
            placeholder="0 */6 * * *"
            class="mono"
          /><small class="help"
            >五段：分 时 日 月 周。日与周同时限制时，任一匹配即触发。</small
          ></label
        ><div class="preview-rule"
          ><code>{{ expression }}</code
          ><button
            type="button"
            :disabled="busy"
            :aria-disabled="previewing || undefined"
            @click="showPreview"
            >{{ previewing ? '正在预览…' : '预览执行时间' }}<ChevronRight :size="14" /></button
        ></div>
        <div v-if="times" class="schedule-preview" role="status">
          <p v-if="times.timeZone !== timezone">浏览器无法显示此时区，以下时间按 UTC 展示。</p>
          <strong>接下来 {{ times.times.length }} 次执行 · {{ times.timeZone }}</strong>
          <ol aria-label="执行时间预览"
            ><li v-for="(value, index) in times.times" :key="preview[index]"
              ><time :datetime="preview[index]">{{ value }}</time></li
            ></ol
          >
        </div></template
      >
      <label class="field-heading">选择目标目录</label
      ><DirectoryPicker
        v-model="targets"
        data-field="targets"
        @paths="Object.assign(paths, $event)"
      /><label class="check-label"
        ><input v-model="recursive" name="recursive" type="checkbox" role="switch" /><span
          >包含所选目录的子目录</span
        ></label
      ><label v-if="mode === 'plan'" class="check-label"
        ><input v-model="enabled" name="enabled" type="checkbox" role="switch" /><span
          >保存后启用计划</span
        ></label
      >
      <PlanTargets
        :targets="targets"
        :paths="paths"
        :recursive="recursive"
        editable
        @remove="targets = targets.filter((id) => id !== $event)"
      />
      <p class="help">{{
        taskType === 'extract'
          ? '为所选目录中的视频预先生成截图，包括已处理视频；有效缓存直接复用，供之后重命名使用。结果见“抽帧记录”。'
          : '已命名或手动标记已处理的视频会跳过；还原后的视频可再次处理。新文件会先进行稳定性检查。'
      }}</p></form
    >
    <template #footer
      ><div class="modal-actions">
        <span v-if="scopeSummary" :title="scopeSummary" class="scope-summary">{{
          scopeSummary
        }}</span>
        <button type="button" :disabled="busy" @click="close">取消</button>
        <button type="submit" form="plan-editor" class="primary" :disabled="blocked">{{
          submitLabel
        }}</button></div
      ></template
    >
  </ModalDialog>
</template>

<style scoped>
  .scope-summary {
    margin-right: auto;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-12);
    color: var(--steel);
  }
  .modal-actions {
    flex-wrap: wrap;
  }
  .field-heading {
    margin-bottom: var(--space-8) !important;
  }
</style>
