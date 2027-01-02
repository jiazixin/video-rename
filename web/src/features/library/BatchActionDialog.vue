<script setup lang="ts">
  import type { Entry } from '../../app/contracts';
  import { isVideo } from './entry-types';
  import { computed } from 'vue';
  import RestoreDialog from './RestoreDialog.vue';
  import LibraryRunDialog from './LibraryRunDialog.vue';
  // Confirms a batch over the selection: extract frames, auto-rename or restore names.
  const { action, entries, selection, saving, progress, error } = defineProps<{
    action: 'extract' | 'auto' | 'restore';
    entries: Entry[];
    selection: Entry[];
    saving: boolean;
    progress: string;
    error: string;
  }>();
  const exclusions = computed(() => {
    const eligible = new Set(entries.map((e) => e.id));
    return selection
      .filter((e) => !eligible.has(e.id))
      .map((e) => ({ id: e.id, name: e.name, reason: reason(e) }));
  });
  function reason(e: Entry) {
    if (e.task_status) return '有活动任务';
    if (action === 'restore') return '无可还原记录';
    if (e.kind !== 'directory' && !isVideo(e)) return '不是视频或目录';
    return '已处理';
  }
  const modelConfigID = defineModel<number>('modelConfigId', { required: true });
  const recursive = defineModel<boolean>('recursive', { required: true });
  const emit = defineEmits<{ close: []; submit: [] }>();
</script>

<template>
  <LibraryRunDialog
    v-if="action === 'auto' || action === 'extract'"
    v-model:model-config-id="modelConfigID"
    v-model:recursive="recursive"
    :action="action"
    batch
    :entries="entries"
    :excluded="exclusions"
    :saving="saving"
    :error="error"
    @close="emit('close')"
    @submit="emit('submit')"
  />
  <RestoreDialog
    v-else
    batch
    :entries="entries"
    :excluded="exclusions"
    :saving="saving"
    :progress="progress"
    :error="error"
    @close="emit('close')"
    @submit="emit('submit')"
  />
</template>
