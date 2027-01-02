<script setup lang="ts">
  import { computed, useId } from 'vue';
  import { CircleCheck, CircleMinus } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import type { Entry } from '../../app/contracts';
  import { isVideo } from './entry-types';
  import LibraryTargets from './LibraryTargets.vue';

  const { entries, value, saving, progress, error, isRetryUnavailable, wholeDirectory } =
    defineProps<{
      entries: Entry[];
      wholeDirectory: boolean;
      value: boolean;
      saving: boolean;
      progress: string;
      error: string;
      isRetryUnavailable: boolean;
    }>();
  const emit = defineEmits<{ close: []; submit: [] }>();
  const formId = useId();
  const title = computed(() => (value ? '标记已处理' : '取消标记'));
  const blocked = computed(() => saving || isRetryUnavailable || !entries.length);
  const hint = computed(() => {
    if (wholeDirectory) return '含所有子目录的现有媒体 · 忽略搜索、筛选和勾选';
    if (entries.some((entry) => entry.kind === 'directory')) return '含所有子目录的现有媒体';
    const effects = [];
    if (entries.some(isVideo)) effects.push('自动命名');
    if (entries.some((entry) => !isVideo(entry))) effects.push('编号');
    return (value ? '跳过' : '可再次') + effects.join('和');
  });
  const submitLabel = computed(() => {
    if (saving) return '正在处理…';
    return value ? '确认标记' : '确认取消标记';
  });
  const dismissLabel = computed(() => {
    if (isRetryUnavailable) return '关闭';
    return value ? '取消' : '返回';
  });
</script>

<template>
  <ModalDialog
    class="compact-dialog"
    :title="title"
    :submit-error="error"
    @close="!saving && emit('close')"
  >
    <form :id="formId" :aria-label="title" @submit.prevent="!blocked && emit('submit')">
      <LibraryTargets :entries="entries" :batch="entries.length > 1" :hint="hint" />
    </form>
    <template #footer>
      <p v-if="progress" role="status">{{ progress }}</p>
      <div class="modal-actions">
        <button type="button" :disabled="saving" @click="emit('close')">{{ dismissLabel }}</button>
        <button
          type="submit"
          :form="formId"
          :class="value ? 'primary' : 'library-action action-unmark'"
          :disabled="blocked"
        >
          <CircleCheck v-if="value" :size="16" /><CircleMinus v-else :size="16" />{{ submitLabel }}
        </button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
  p[role='status'] {
    margin-bottom: var(--space-10);
    font-size: var(--font-size-13);
  }
</style>
