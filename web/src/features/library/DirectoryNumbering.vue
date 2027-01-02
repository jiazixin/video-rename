<script setup lang="ts">
  import { errorText } from '../../app/errors';
  import { computed, ref, onDeactivated, watch } from 'vue';
  import {
    useNumberingTask,
    type NumberingItem as Item,
    type NumberingBatch as Batch
  } from './numbering-task';
  import { Hash } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import { ApiError } from '../../app/api';
  import ModalTransition from '../../components/ModalTransition.vue';
  import NumberingDialog from './NumberingDialog.vue';
  const { api, apiItems } = useApi();
  const task = useNumberingTask();
  // A tree preview is read from its job (previewKey); a restore preview from its
  // batch (restoreSource). Either way only the visible page is held.
  const previewKey = ref(''),
    restoreSource = ref<{ id: string; path: string }>(),
    visible = ref<Item[]>([]);
  const { directory, disabled } = defineProps<{ directory: number; disabled: boolean }>();
  const emit = defineEmits<{ changed: []; notice: [message: string] }>();
  const show = ref(false),
    busy = ref(false),
    history = ref(false),
    diagnostics = ref(''),
    error = ref(''),
    batches = ref<Batch[]>([]),
    records = ref<Batch[]>([]),
    page = ref(0);
  const changed = computed(() => batches.value.reduce((sum, b) => sum + b.changed, 0));
  const restoring = computed(() => !!batches.value[0]?.undo_of);
  let parent = 0;
  function close() {
    show.value = false;
    task.cancel();
  }
  onDeactivated(close);
  watch(
    () => directory,
    () => {
      if (show.value) close();
    }
  );
  function report(e: unknown) {
    if (!show.value) return;
    diagnostics.value = e instanceof ApiError ? e.processingLog : '';
    error.value = errorText(e);
  }
  async function loadPage(next: number) {
    busy.value = true;
    diagnostics.value = '';
    error.value = '';
    try {
      if (previewKey.value) {
        const data = await api<{ batches: Batch[]; items: typeof visible.value }>(
          `/numbering/jobs/${previewKey.value}/result?offset=${next * 100}`
        );
        if (!show.value) return;
        batches.value = data.batches;
        visible.value = data.items;
      } else if (restoreSource.value) {
        const { id, path } = restoreSource.value;
        const data = await api<{ items: Item[] }>(`/numberings/${id}/items?offset=${next * 100}`);
        if (!show.value) return;
        visible.value = data.items.map((item) => ({ ...item, path }));
      }
      page.value = next;
    } catch (e) {
      report(e);
    } finally {
      busy.value = false;
    }
  }
  async function preview() {
    history.value = false;
    error.value = '';
    diagnostics.value = '';
    batches.value = [];
    visible.value = [];
    previewKey.value = '';
    restoreSource.value = undefined;
    page.value = 0;
    busy.value = true;
    try {
      const state = await task.run({ parent, action: 'preview' });
      if (!show.value) return;
      previewKey.value = state.key;
      await loadPage(0);
    } catch (e) {
      report(e);
    } finally {
      busy.value = false;
    }
  }
  function open() {
    parent = directory;
    show.value = true;
    void preview();
  }
  async function loadHistory() {
    records.value = await apiItems<Batch>(`/directories/${parent}/numberings/tree`);
  }
  async function openHistory() {
    history.value = true;
    records.value = [];
    error.value = '';
    diagnostics.value = '';
    busy.value = true;
    try {
      await loadHistory();
    } catch (e) {
      diagnostics.value = e instanceof ApiError ? e.processingLog : '';
      error.value = errorText(e);
    } finally {
      busy.value = false;
    }
  }
  async function restore(batch: Batch) {
    busy.value = true;
    error.value = '';
    diagnostics.value = '';
    page.value = 0;
    previewKey.value = '';
    try {
      const undo = await api<Batch>(`/numberings/${batch.id}/restore-preview`, {
        method: 'POST',
        feedback: 'inline',
        body: {}
      });
      // The response carries the first page; loadPage reads the others.
      restoreSource.value = { id: undo.id, path: batch.path ?? '' };
      visible.value = (undo.items ?? []).map((item) => ({ ...item, path: batch.path ?? '' }));
      batches.value = [{ ...undo, path: batch.path }];
      history.value = false;
    } catch (e) {
      diagnostics.value = e instanceof ApiError ? e.processingLog : '';
      error.value = errorText(e);
    } finally {
      busy.value = false;
    }
  }
  async function apply() {
    if (busy.value || !changed.value) return;
    busy.value = true;
    error.value = '';
    diagnostics.value = '';
    const pending = batches.value.filter((b) => b.changed),
      undo = restoring.value;
    try {
      const state = await task.run({
        parent,
        action: 'apply',
        batches: previewKey.value ? undefined : pending.map((b) => b.id),
        preview: previewKey.value || undefined
      });
      if (show.value)
        emit(
          'notice',
          `已${undo ? '还原' : '编号'} ${state.files} 个文件，完成 ${state.done} 个目录。`
        );
    } catch (e) {
      report(e);
    } finally {
      batches.value = [];
      visible.value = [];
      previewKey.value = '';
      restoreSource.value = undefined;
      history.value = true;
      records.value = [];
      emit('changed');
      if (show.value) {
        try {
          await loadHistory();
        } catch (e) {
          report(e);
        }
      }
      busy.value = false;
    }
  }
  async function recover(batch: Batch) {
    busy.value = true;
    error.value = '';
    diagnostics.value = '';
    try {
      const updated = await api<Batch>(`/numberings/${batch.id}/recover`, {
        method: 'POST',
        feedback: 'inline',
        body: {}
      });
      if (updated.status === 'review') error.value = errorText(updated.error);
      else emit('notice', errorText(updated.error) || '已恢复原名');
      await loadHistory();
    } catch (e) {
      diagnostics.value = e instanceof ApiError ? e.processingLog : '';
      error.value = errorText(e);
    } finally {
      busy.value = false;
      emit('changed');
    }
  }
</script>
<template>
  <button class="library-action action-number" :disabled="disabled || busy" @click="open"
    ><Hash :size="16" />编号</button
  >
  <ModalTransition>
    <NumberingDialog
      v-if="show"
      media="directory"
      :batches="batches"
      :items="visible"
      :page="page"
      :busy="busy"
      :progress="task.progress.value"
      :history="history"
      :records="records"
      :error="error"
      :diagnostics="diagnostics"
      @close="close"
      @page="loadPage"
      @apply="apply"
      @show-history="openHistory"
      @preview="preview"
      @restore="restore"
      @recover="recover"
    />
  </ModalTransition>
</template>
