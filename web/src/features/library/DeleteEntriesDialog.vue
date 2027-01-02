<script setup lang="ts">
  import { computed, useId } from 'vue';
  import { Trash2 } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  import ModalDialog from '../../components/ModalDialog.vue';
  import { formatCount } from '../../lib/format/number';
  import LibraryTargets from './LibraryTargets.vue';

  const {
    entries,
    isBatch,
    path,
    hiddenCount = 0,
    progress = '',
    error = '',
    saving
  } = defineProps<{
    entries: Entry[];
    isBatch?: boolean;
    path: string;
    hiddenCount?: number;
    progress?: string;
    error?: string;
    saving: boolean;
  }>();
  const emit = defineEmits<{ close: []; confirm: [] }>();
  const warningId = useId();
  const hasDirectory = computed(() => entries.some((entry) => entry.kind === 'directory'));
  const title = computed(() => {
    if (isBatch) return '批量删除';
    return hasDirectory.value ? '删除目录' : '删除文件';
  });
  const hint = computed(() =>
    hiddenCount ? `${formatCount(hiddenCount)} 项不在本页 · ${path}` : path
  );
  const blocked = computed(() => saving || !entries.length);
</script>

<template>
  <ModalDialog
    class="compact-dialog"
    :title="title"
    :submit-error="error"
    :aria-describedby="warningId"
    @close="!saving && emit('close')"
  >
    <div class="delete-target">
      <LibraryTargets :entries="entries" :batch="entries.length > 1" :hint="hint" />
    </div>
    <template #footer>
      <div class="delete-footer">
        <span :id="warningId" class="warning">{{
          hasDirectory ? '含目录内全部内容，无法恢复' : '不进回收站，无法恢复'
        }}</span>
        <div class="modal-actions">
          <button type="button" :disabled="saving" @click="emit('close')">取消</button>
          <button
            type="button"
            class="delete-confirm"
            :disabled="blocked"
            aria-live="polite"
            @click="emit('confirm')"
          >
            <Trash2 :size="16" />{{ saving ? progress || '正在删除…' : '确认永久删除' }}
          </button>
        </div>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
  .delete-target {
    --target-background: var(--tone-red-bg);
    --target-ink: var(--tone-red-ink);
  }
  .delete-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-10);
  }
  .warning {
    color: var(--tone-red-ink);
    font-size: var(--font-size-13);
  }
  .delete-footer .modal-actions {
    margin-left: auto;
  }
</style>
