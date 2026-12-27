<script setup lang="ts">
  import { errorText } from '../../app/errors';
  import PageNavigation from '../../components/PageNavigation.vue';
  import { computed, ref, onDeactivated, watch, nextTick } from 'vue';
  import { useNumberingTask } from './numbering-task';
  import { Hash, History, Undo2 } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import { ApiError } from '../../app/api';
  import type { ServerRecord } from '../../app/contracts';
  import { displayPath } from '../../lib/format/path';
  import DateTime from '../../components/DateTime.vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import ModalTransition from '../../components/ModalTransition.vue';
  import NumberingDiagnostics from './NumberingDiagnostics.vue';
  import './media-numbering.css';
  const { api, apiItems } = useApi();

  type Batch = {
    id: string;
    parent: number;
    path: string;
    status: string;
    created: string;
    undo_of: string;
    error?: ServerRecord;
    processing_log?: string;
    total: number;
    changed: number;
    items?: Item[];
  };
  const showRules = ref(false);
  const confirmingClose = ref(false),
    continueButton = ref<HTMLButtonElement>();
  const task = useNumberingTask();
  const progress = task.progress;
  type Item = { entry: number; old_name: string; new_name: string };
  // A tree preview is read from its job (previewKey); a restore preview from its
  // batch (restoreSource). Either way only the visible page is held.
  const previewKey = ref(''),
    restoreSource = ref<{ id: string; path: string }>(),
    visible = ref<(Item & { path: string })[]>([]);
  const { directory, disabled } = defineProps<{ directory: number; disabled: boolean }>();
  const emit = defineEmits<{ changed: []; notice: [message: string] }>();
  const show = ref(false),
    busy = ref(false),
    paging = ref(false),
    history = ref(false),
    diagnostics = ref(''),
    error = ref(''),
    batches = ref<Batch[]>([]),
    records = ref<Batch[]>([]),
    page = ref(0);
  const total = computed(() => batches.value.reduce((sum, b) => sum + b.total, 0));
  const changed = computed(() => batches.value.reduce((sum, b) => sum + b.changed, 0));
  const restoring = computed(() => !!batches.value[0]?.undo_of);
  const states: Record<string, string> = {
    committed: '已完成',
    restored: '已还原',
    rolled_back: '已恢复原名',
    review: '待核对',
    running: '执行中',
    rollback: '正在恢复'
  };
  let parent = 0;
  function close() {
    show.value = false;
    confirmingClose.value = false;
    task.cancel();
  }
  async function requestClose() {
    if (confirmingClose.value) {
      confirmingClose.value = false;
      return;
    }
    if (!busy.value) {
      close();
      return;
    }
    confirmingClose.value = true;
    await nextTick();
    continueButton.value?.focus();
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
    paging.value = visible.value.length > 0;
    busy.value = true;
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
      paging.value = false;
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
    showRules.value = false;
    parent = directory;
    show.value = true;
    void preview();
  }
  async function loadHistory() {
    records.value = await apiItems<Batch>(`/directories/${parent}/numberings/tree`);
  }
  async function openHistory() {
    history.value = true;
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
      restoreSource.value = { id: undo.id, path: batch.path };
      visible.value = (undo.items ?? []).map((item) => ({ ...item, path: batch.path }));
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
  const dialogTitle = computed(() => {
    if (confirmingClose.value) return '停止当前处理？';
    if (history.value) return '目录编号记录';
    return restoring.value ? '还原目录编号' : '目录编号预览';
  });
</script>
<template>
  <button class="library-action action-number" :disabled="disabled || busy" @click="open"
    ><Hash :size="16" />编号</button
  >
  <ModalTransition
    ><ModalDialog v-if="show" :title="dialogTitle" wide contained @close="requestClose">
      <div v-if="confirmingClose" class="cancel-confirmation">
        <p>确定停止并关闭编号窗口吗？</p>
        <p class="help"
          >索引或预览将停止，重新打开需要重新预览。正在编号时，当前未完成目录会恢复原名，已完成目录保留。</p
        >
      </div>
      <div v-else class="numbering-body">
        <div class="numbering-tools">
          <button :disabled="busy" @click="preview">重新预览</button>
          <button :disabled="busy" @click="openHistory"><History :size="15" />编号记录</button>
          <button :aria-expanded="showRules" @click="showRules = !showRules">编号规则</button>
        </div>
        <p v-if="!history && !restoring" class="help"
          >当前目录及所有子目录的图片和音频，不受筛选影响。</p
        >
        <p v-if="showRules" class="help"
          >按文件夹独立编号，跳过已标记的图片和音频，保留已有号码。按名称自然升序排列，默认图片、音频分别编号。启用共用序号时先图片后音频。</p
        >
        <p v-if="busy && !paging" class="help"
          >关闭前会再次确认；正在改名的目录会安全恢复，已完成的目录保留。</p
        >
        <p v-if="busy && !paging" role="status">{{ progress || '正在处理，请稍候…' }}</p>
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <NumberingDiagnostics v-if="diagnostics" :message="error" :diagnostics="diagnostics" />
        <template v-if="!history && batches.length">
          <p
            >共 {{ batches.length }} 个目录、{{ total }} 个文件，{{ changed }} 个需要{{
              restoring ? '还原' : '修改'
            }}，{{ total - changed }} 个保持不变。</p
          >
          <div
            class="table-scroll numbering-preview"
            tabindex="0"
            role="region"
            aria-label="核对目录、原名和新名"
            ><table
              ><thead
                ><tr
                  ><th>所在目录</th><th>原名</th><th>{{ restoring ? '还原为' : '新名' }}</th></tr
                ></thead
              ><tbody
                ><tr v-for="item in visible" :key="item.entry"
                  ><td>{{ item.path }}</td
                  ><td>{{ item.old_name }}</td
                  ><td
                    >{{ item.new_name
                    }}<small v-if="item.old_name === item.new_name">（不变）</small></td
                  ></tr
                ></tbody
              ></table
            ></div
          >
          <div v-if="total > 100" class="pagination"
            ><PageNavigation
              :page="page + 1"
              :total-pages="Math.ceil(total / 100)"
              :disabled="busy"
              previous-label="上页"
              next-label="下页"
              @change="loadPage($event - 1)"
          /></div>
        </template>
        <p v-else-if="!history && !busy && !error" class="empty compact"
          >当前目录及子目录中没有可编号的图片或音频</p
        >
        <div v-if="history" class="numbering-history">
          <p class="help">当前目录及子目录最近 100 次编号操作，按文件夹记录；支持刷新后还原。</p>
          <article v-for="batch in records" :key="batch.id" class="numbering-record"
            ><div
              ><strong
                >{{ displayPath(batch.path) }} · {{ batch.undo_of ? '还原' : '编号' }} ·
                {{ states[batch.status] || batch.status }}</strong
              ><p class="numbering-record-meta"
                ><DateTime :value="batch.created" /><span
                  >{{ batch.changed }} 个修改 / {{ batch.total }} 个文件</span
                ></p
              ><p v-if="batch.error">{{ errorText(batch.error) }}</p
              ><NumberingDiagnostics
                v-if="batch.processing_log"
                :message="errorText(batch.error)"
                :diagnostics="batch.processing_log" /></div
            ><button
              v-if="batch.status === 'committed' && !batch.undo_of && batch.changed"
              :disabled="busy"
              @click="restore(batch)"
              ><Undo2 :size="15" />还原本次编号</button
            ><button
              v-if="['review', 'running', 'rollback'].includes(batch.status)"
              :disabled="busy"
              @click="recover(batch)"
              >重试恢复原名</button
            ></article
          >
          <p v-if="!records.length && !busy" class="empty compact">暂无编号记录</p>
        </div>
      </div>
      <template #footer>
        <div v-if="confirmingClose" class="modal-actions"
          ><button ref="continueButton" class="primary" @click="confirmingClose = false"
            >继续处理</button
          ><button @click="close">确定停止并关闭</button></div
        >
        <div v-else class="modal-actions"
          ><button @click="requestClose">{{ busy ? '停止并关闭' : '关闭' }}</button
          ><button
            v-if="!history && batches.length"
            class="primary"
            :disabled="busy || !changed || !visible.length"
            @click="apply"
            >{{ restoring ? '确认整批还原' : '确认编号' }}</button
          ></div
        >
      </template>
    </ModalDialog></ModalTransition
  >
</template>
<style scoped>
  .numbering-body {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: auto;
  }
  .numbering-body > p,
  .numbering-tools,
  .numbering-body > .pagination {
    flex-shrink: 0;
  }
  .numbering-body > p {
    margin: 0 0 var(--space-8);
  }
  .numbering-body .numbering-preview {
    min-height: 144px;
    flex: 1 1 auto;
    max-height: 45dvh;
    overflow: auto;
  }
  .numbering-preview th {
    position: sticky;
    top: 0;
    background: var(--palette-f4f8f5);
    z-index: 1;
  }
  .numbering-history {
    min-height: 120px;
    overflow: auto;
  }
  .numbering-body > .pagination {
    padding: var(--space-10) 0;
  }
  .cancel-confirmation {
    padding: var(--space-8) 0;
  }
  .numbering-tools {
    display: flex;
    gap: var(--space-8);
    margin-bottom: var(--space-10);
    flex-wrap: wrap;
  }
  @media (max-width: 600px), (max-height: 500px) {
    .numbering-tools {
      gap: var(--space-6);
      margin-bottom: var(--space-6);
    }
    .numbering-tools button {
      padding: var(--space-6) var(--space-8);
      font-size: var(--font-size-12);
    }
    .numbering-preview :is(th, td) {
      padding: var(--space-8) var(--space-6);
    }
    .numbering-body > p {
      margin-bottom: var(--space-4);
      line-height: 1.5;
    }
  }
  .numbering-preview th:first-child {
    width: 30%;
  }
</style>
