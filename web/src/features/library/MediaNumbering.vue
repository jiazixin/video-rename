<script setup lang="ts">
  import { errorText } from '../../app/errors';
  import { computed, onDeactivated, ref } from 'vue';
  import {
    useNumberingTask,
    type NumberingItem as Item,
    type NumberingBatch as Batch
  } from './numbering-task';
  import { Hash, History } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import { ApiError } from '../../app/api';
  import ModalTransition from '../../components/ModalTransition.vue';
  import NumberingDialog from './NumberingDialog.vue';
  const { api, apiItems } = useApi();
  const {
    directory,
    query,
    status = '',
    sort,
    disabled,
    media
  } = defineProps<{
    directory: number;
    query: string;
    status?: string;
    sort: string;
    disabled: boolean;
    media: 'image' | 'audio';
  }>();
  const noun = computed(() => (media === 'audio' ? '音频' : '图片'));
  const unit = computed(() => (media === 'audio' ? '个' : '张'));
  const emit = defineEmits<{ changed: []; notice: [message: string] }>();
  const task = useNumberingTask();
  const busy = ref(false),
    show = ref(false),
    history = ref(false),
    diagnostics = ref(''),
    error = ref(''),
    preview = ref<Batch>(),
    visible = ref<Item[]>([]),
    records = ref<Batch[]>([]),
    page = ref(0);
  function close() {
    show.value = false;
    task.cancel();
  }
  onDeactivated(close);
  let parent = 0;
  function report(e: unknown) {
    if (!show.value) return;
    diagnostics.value = e instanceof ApiError ? e.processingLog : '';
    error.value = errorText(e);
  }
  async function open(restore?: Batch) {
    parent = directory;
    show.value = true;
    history.value = false;
    error.value = '';
    diagnostics.value = '';
    preview.value = undefined;
    visible.value = [];
    page.value = 0;
    busy.value = true;
    try {
      const batch = restore
        ? await api<Batch>(`/numberings/${restore.id}/restore-preview`, {
            method: 'POST',
            feedback: 'inline',
            body: {}
          })
        : await api<Batch>(`/directories/${parent}/numberings/preview`, {
            method: 'POST',
            feedback: 'inline',
            body: {
              media: media,
              query: query,
              status: status || '',
              sort: sort
            }
          });
      // The response carries the first page; loadPage reads the others.
      preview.value = batch;
      visible.value = batch.items ?? [];
    } catch (e) {
      report(e);
    } finally {
      busy.value = false;
    }
  }
  async function loadPage(next: number) {
    if (!preview.value || busy.value) return;
    busy.value = true;
    error.value = '';
    diagnostics.value = '';
    try {
      const data = await api<{ items: Item[] }>(
        `/numberings/${preview.value.id}/items?offset=${next * 100}`
      );
      visible.value = data.items;
      page.value = next;
    } catch (e) {
      report(e);
    } finally {
      busy.value = false;
    }
  }
  async function loadHistory() {
    records.value = await apiItems<Batch>(`/directories/${parent}/numberings?media=${media}`);
  }
  async function openHistory() {
    parent = directory;
    show.value = true;
    history.value = true;
    records.value = [];
    preview.value = undefined;
    error.value = '';
    diagnostics.value = '';
    busy.value = true;
    try {
      await loadHistory();
    } catch (e) {
      report(e);
    } finally {
      busy.value = false;
    }
  }
  async function apply() {
    const batch = preview.value;
    if (!batch?.changed || !visible.value.length || busy.value) return;
    busy.value = true;
    error.value = '';
    diagnostics.value = '';
    try {
      const state = await task.run({ parent, action: 'apply', batches: [batch.id] });
      emit(
        'notice',
        `${batch.undo_of ? '已还原' : '已编号'} ${state.files} ${unit.value}${noun.value}`
      );
    } catch (e) {
      report(e);
    } finally {
      preview.value = undefined;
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
      report(e);
    } finally {
      busy.value = false;
      emit('changed');
    }
  }
</script>
<template>
  <button :disabled="disabled || busy" @click="open()"><Hash :size="16" />一键编号</button>
  <button :disabled="!directory || busy" @click="openHistory"
    ><History :size="16" />编号记录</button
  >
  <ModalTransition>
    <NumberingDialog
      v-if="show"
      :media="media"
      :filtered="!!(query || status)"
      :batches="preview ? [preview] : []"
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
      @preview="open()"
      @restore="open"
      @recover="recover"
    />
  </ModalTransition>
</template>
