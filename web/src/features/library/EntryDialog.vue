<script setup lang="ts">
  import { errorText } from '../../app/errors';
  import { vFormErrors } from '../../app/form-errors';
  import './library.css';
  import { renameFeedback, renameTarget } from './rename-validation';
  import { computed, ref } from 'vue';
  import { ArrowRight, FileVideo, Folder, Undo2 } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import DateTime from '../../components/DateTime.vue';
  import { ModelPicker } from '../models';
  import type { Entry, Operation } from '../../app/contracts';
  import type { EntryDialogMode } from './entry-dialog';
  // One entry's rename, restore, run submission or naming history.
  const {
    mode,
    entry,
    history,
    extension,
    error,
    saving,
    formError,
    hasMoreHistory,
    loadingHistory
  } = defineProps<{
    formError: unknown;
    hasMoreHistory: boolean;
    loadingHistory: boolean;
    mode: EntryDialogMode;
    entry: Entry;
    history: Operation[];
    extension: string;
    error: string;
    saving: boolean;
  }>();
  const newName = defineModel<string>('newName', { required: true });
  const modelConfigID = defineModel<number>('modelConfigId', { required: true });
  const recursive = defineModel<boolean>('recursive', { required: true });
  const emit = defineEmits<{ close: []; submit: []; loadMore: [] }>();
  function historyStatus(h: Operation) {
    if (h.status === 'committed') return h.undone ? '已还原' : '已生效';
    return h.status === 'failed' ? '失败' : '待核对';
  }
  const titles: Record<string, string> = {
    extract: '目录抽帧',
    rename: '手动改名',
    restore: '还原名称',
    history: '命名历史'
  };
  const title = computed(() => titles[mode] ?? '自动命名');
  const historySources: Record<string, string> = { restore: '还原', manual: '手动命名' };
  const historySource = (source: string) => historySources[source] ?? '自动命名';
  const submitLabels: Record<string, string> = {
    rename: '保存名称',
    restore: '确认还原',
    extract: '抽帧'
  };
  const submitLabel = computed(() => {
    if (saving) return '正在提交…';
    return submitLabels[mode] ?? '开始自动命名';
  });
  const restoreName = computed(
    () => history.find((x) => x.id === entry.restore_id)?.old_name || '正在读取…'
  );
  const confirmed = ref(false);
  const feedback = computed(() => renameFeedback(newName.value, extension));
  const blocked = computed(
    () =>
      saving ||
      (mode === 'rename' &&
        (!!feedback.value.error || renameTarget(newName.value, extension) === entry.name)) ||
      (mode === 'restore' && !history.length) ||
      (mode === 'auto' && (!modelConfigID.value || !confirmed.value))
  );
</script>

<template>
  <ModalDialog :title="title" @close="!saving && emit('close')"
    ><form v-form-errors="formError" @submit.prevent="!blocked && emit('submit')">
      <div class="selection-summary"
        ><Folder v-if="entry.kind === 'directory'" :size="23" /><FileVideo
          v-else
          :size="23"
        /><strong>{{ entry.name || '整个媒体库' }}</strong></div
      >
      <template v-if="mode === 'rename'"
        ><label
          >新名称<div class="extension-input"
            ><input
              v-model="newName"
              name="name"
              aria-label="新名称"
              required
              :aria-invalid="feedback.error ? true : undefined"
              :aria-describedby="feedback.error || feedback.hint ? 'rename-feedback' : undefined"
            /><span>{{ extension }}</span></div
          ></label
        ><p
          v-if="feedback.error || feedback.hint"
          id="rename-feedback"
          :class="feedback.error ? 'error' : 'help'"
          :role="feedback.error ? 'alert' : 'status'"
          >{{ feedback.error || feedback.hint }}</p
        ><p class="help">只修改名称，文件保留在原目录。成功后可以还原。</p></template
      >
      <template v-else-if="mode === 'restore'"
        ><p>将恢复到最近一次改名前的名称：</p
        ><div class="restore-target"><Undo2 :size="18" />{{ restoreName }}</div
        ><p class="help"
          >还原后可再次自动命名，也会被后续计划重新处理。不会覆盖同名文件。</p
        ></template
      >
      <template v-else-if="mode === 'auto' || mode === 'extract'"
        ><ModelPicker
          v-if="mode === 'auto'"
          v-model="modelConfigID"
          data-field="model_config_id"
          @verified="confirmed = $event"
        /><p>{{
          mode === 'extract'
            ? '为当前目录内的视频预先生成截图，之后重命名可直接复用缓存。'
            : '将按所选模型自动命名视频。'
        }}</p
        ><p v-if="entry.kind === 'directory'"
          >处理整个目录中的视频，覆盖全部分页，不受搜索、筛选或勾选限制。</p
        >
        <label v-if="entry.kind === 'directory'" class="check-label"
          ><input v-model="recursive" name="recursive" type="checkbox" role="switch" /><span
            >包含子目录</span
          ></label
        ><p class="help">{{
          mode === 'extract'
            ? '包括已处理视频；已有有效截图直接复用。进度见“批次记录”，结果见“抽帧记录”。'
            : '已命名的视频自动跳过。进度见“批次记录”，命名结果见“运行记录”。'
        }}</p></template
      >
      <template v-else
        ><div v-for="h in history" :key="h.id" class="history-item"
          ><span class="badge">{{ historySource(h.source) }} · {{ historyStatus(h) }}</span
          ><p v-if="h.status === 'committed'"
            >{{ h.old_name }} <ArrowRight :size="14" /> {{ h.new_name }}</p
          >
          <p v-else
            >{{ h.old_name }} · 尝试改为 {{ h.new_name
            }}{{ h.status === 'failed' ? '，未生效' : '，请核对目录' }}</p
          >
          <p v-if="h.error" class="help">{{ errorText(h.error) }}</p
          ><DateTime :value="h.created" /></div
        ><p v-if="loadingHistory" role="status">正在加载命名历史…</p>
        <p v-else-if="!history.length" class="empty compact">暂无命名历史</p>
        <button
          v-if="hasMoreHistory"
          type="button"
          :disabled="loadingHistory"
          @click="emit('loadMore')"
          >加载更早记录</button
        ></template
      >
      <div v-if="error" class="notice error" role="alert">{{ error }}</div
      ><div class="modal-actions"
        ><button type="button" :disabled="saving" @click="emit('close')">{{
          mode === 'history' ? '关闭' : '取消'
        }}</button
        ><button v-if="mode !== 'history'" class="primary" :disabled="blocked">{{
          submitLabel
        }}</button></div
      ></form
    ></ModalDialog
  >
</template>

<style scoped>
  .selection-summary {
    padding: var(--space-15);
    background: var(--control-hover);
    border-radius: var(--radius-8);
    display: flex;
    gap: var(--space-12);
    align-items: center;
    margin-bottom: var(--space-22);
    overflow-wrap: anywhere;
  }
  .selection-summary svg {
    color: var(--palette-7a9284);
  }
  .selection-summary strong {
    font-size: var(--font-size-13);
  }
</style>
