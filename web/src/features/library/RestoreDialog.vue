<script setup lang="ts">
  import { computed, useId } from 'vue';
  import { Undo2 } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  import ModalDialog from '../../components/ModalDialog.vue';
  import LibraryTargets from './LibraryTargets.vue';

  const {
    entries,
    batch,
    excluded = [],
    restoreName = '',
    loading,
    saving,
    error,
    progress = ''
  } = defineProps<{
    entries: Entry[];
    batch?: boolean;
    excluded?: { id: number; name: string; reason: string }[];
    restoreName?: string;
    loading?: boolean;
    saving: boolean;
    error: string;
    progress?: string;
  }>();
  const emit = defineEmits<{ close: []; submit: []; retry: [] }>();
  const formId = useId();
  const title = computed(() => (batch ? '批量还原' : '还原名称'));
  const hint = computed(() =>
    batch && entries.some((e) => e.kind === 'directory') ? '目录仅还原自身名称' : ''
  );
  const blocked = computed(() => saving || loading || !entries.length || (!batch && !restoreName));
  const retry = computed(() => !batch && !loading && !restoreName && !!error);
</script>

<template>
  <ModalDialog
    class="compact-dialog"
    :title="title"
    :submit-error="error"
    @close="!saving && emit('close')"
  >
    <form :id="formId" :aria-label="title" @submit.prevent="!blocked && emit('submit')">
      <LibraryTargets :entries="entries" :batch="batch" :excluded="excluded" :hint="hint">
        <template #single="{ entry }">
          <dl class="names">
            <dt>当前</dt>
            <dd>{{ entry.name }}</dd>
            <dt>还原为</dt>
            <dd v-if="loading" role="status">读取中…</dd>
            <dd v-else-if="restoreName" class="original">{{
              restoreName === entry.name ? '名称不变' : restoreName
            }}</dd>
            <dd v-else>—</dd>
          </dl>
        </template>
      </LibraryTargets>
    </form>
    <template #footer>
      <div class="modal-actions">
        <button type="button" :disabled="saving" @click="emit('close')">取消</button>
        <button v-if="retry" type="button" class="primary" @click="emit('retry')">重新读取</button>
        <button
          v-else
          type="submit"
          class="primary"
          :disabled="blocked"
          :form="formId"
          aria-live="polite"
        >
          <Undo2 :size="16" />{{ saving ? progress || '正在还原…' : '确认还原' }}
        </button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
  .names {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--space-6) var(--space-12);
    align-items: baseline;
    margin: 0;
    min-width: 0;
  }
  dt {
    color: var(--steel);
    font-size: var(--font-size-13);
  }
  dd {
    margin: 0;
    font-size: var(--font-size-14);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .original {
    color: var(--tone-green-ink);
    font-weight: var(--font-weight-600);
  }
</style>
