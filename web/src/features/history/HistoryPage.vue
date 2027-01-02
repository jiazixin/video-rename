<script setup lang="ts">
  import {
    useRouteState,
    queryText,
    queryChoice,
    queryInteger,
    queryIDs,
    queryBoolean
  } from '../../app/use-route-state';

  import './history.css';
  import ClearRecordsDialog from './ClearRecordsDialog.vue';
  import { formatTime } from '../../lib/format/date';

  import { formatCompact } from '../../lib/format/number';
  import { errorText } from '../../app/errors';
  import { vKeepPageVisible } from '../../lib/motion/pagination';
  import PageNavigation from '../../components/PageNavigation.vue';
  import PageSelectionButtons from '../../components/PageSelectionButtons.vue';
  import { useToast } from '../../app/use-toast';
  import { computed, ref, onMounted, onUnmounted, watch } from 'vue';
  import {
    FileVideo,
    Files,
    CheckCircle2,
    AlertCircle,
    Search,
    Info,
    RefreshCw,
    RotateCcw,
    Sparkles,
    ScrollText,
    Copy,
    Undo2,
    Trash2
  } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import { newRequestKey } from '../../app/api';
  import { displayPath } from '../../lib/format/path';
  import {
    isActiveRunStatus,
    type LogPage,
    type LogRecord,
    type LogRetryResult,
    type Run
  } from '../../app/contracts';
  import { actionNames } from '../../app/labels';
  import { ClipboardError, copyText } from '../../lib/clipboard/clipboard';
  import { vTabIndicator } from '../../lib/motion/tab-indicator';
  import RunLink from '../../components/RunLink.vue';
  import DateTime from '../../components/DateTime.vue';
  import DateField from '../../components/DateField.vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import ModalTransition from '../../components/ModalTransition.vue';
  import SelectField from '../../components/SelectField.vue';
  import FailureDiagnostics from './FailureDiagnostics.vue';
  import { ModelPicker } from '../models';
  const { api, apiItems } = useApi();
  const toast = useToast();
  const category = ref('success'),
    rows = ref<LogRecord[]>([]),
    busy = ref(false),
    error = ref(''),
    q = ref(''),
    action = ref(''),
    source = ref(''),
    from = ref(''),
    to = ref(''),
    pageNumber = ref(1),
    selected = ref<LogRecord>(),
    detailError = ref(''),
    copying = ref(false),
    copyError = ref('');
  const manualCopy = ref('');
  const copyField = ref<HTMLTextAreaElement>();
  watch(
    copyField,
    (field) => {
      if (field) {
        field.focus();
        field.select();
      }
    },
    { flush: 'post' }
  );
  watch(
    () => selected.value?.id,
    () => {
      manualCopy.value = '';
      copyError.value = '';
    }
  );
  const systemDetail = computed(() => {
    const error = selected.value?.error;
    const detail = error?.details?.detail;
    if (!error?.code?.startsWith('rename_') || typeof detail !== 'string') return '';
    // A target stat failure can include an absolute server path.
    return error.details?.to ? detail.split(': ').at(-1) : detail;
  });
  const limit = ref(50),
    total = ref(0),
    multi = ref(false),
    retrying = ref(false),
    retryRuns = ref<number[]>([]);
  const retryTotal = ref(0);
  const retryScope = ref<{
      all: boolean;
      total: number;
      ids: number[];
      name: string;
      category: string;
      renameOnly?: boolean;
      attemptedName?: string;
    }>(),
    retryModel = ref(0),
    retryConfirmed = ref(false),
    retryError = ref('');
  const retryReady = computed(() => {
    const scope = retryScope.value;
    return (
      scope?.renameOnly === true ||
      (scope?.renameOnly === false && retryConfirmed.value && retryModel.value > 0)
    );
  });
  const retryConfirmation = computed(() => {
    if (retryScope.value?.renameOnly) return '确认仅重试改名';
    if (retryScope.value?.all) return '确认重试全部失败项';
    return retryScope.value?.category === 'success' ? '确认重新命名' : '确认重试';
  });
  const repeatAction = computed(() => (category.value === 'success' ? '重新命名' : '重试'));
  let retryKey = '';
  let selectionAnchor: number | undefined;
  const retryable = computed(() => rows.value.filter((r) => chosen.value.has(r.id) && canRetry(r)));
  const run = ref(''),
    batches = ref<number[]>([]);
  const batchOptions = computed(() => [
    { value: '', label: '全部批次' },
    ...batches.value.map((id) => ({ value: String(id), label: `批次 #${id}` }))
  ]);
  const chosen = ref(new Set<number>()),
    clearScope = ref<{ category: string; ids: number[] }>();
  const lastRead = ref('');
  const lastQuery = ref('');
  const pageError = ref('');
  const searchInput = ref<HTMLInputElement>();

  const selectedID = ref(0);
  const routeState = useRouteState(
    {
      category: queryChoice(category, ['success', 'failure']),
      q: queryText(q),
      action: queryChoice(action, [
        '',
        'automatic',
        'manual',
        'restore',
        'numbering',
        'numbering_restore'
      ]),
      model_source: queryChoice(source, ['', 'primary', 'fallback', 'unknown']),
      from: queryText(from, (value) => !Number.isNaN(Date.parse(value))),
      to: queryText(to, (value) => !Number.isNaN(Date.parse(value))),
      run: queryText(run, (value) => /^\d*$/.test(value)),
      page: queryInteger(pageNumber, { min: 1 }),
      limit: queryInteger(limit, { choices: [50, 100, 200] }),
      selected: queryIDs(chosen),
      multi: queryBoolean(multi),
      detail: queryInteger(selectedID)
    },
    {
      onRestore: () => {
        clearScope.value = undefined;
        void load(true);
      }
    }
  );
  watch(selected, (value) => {
    selectedID.value = value?.id ?? 0;
  });
  function clearSelection() {
    chosen.value.clear();
    selectionAnchor = undefined;
  }
  function toggleRow(id: number) {
    if (chosen.value.has(id)) chosen.value.delete(id);
    else chosen.value.add(id);
  }
  function selectRow(id: number, event: MouseEvent) {
    const start = rows.value.findIndex((row) => row.id === selectionAnchor),
      end = rows.value.findIndex((row) => row.id === id);
    if (event.shiftKey && start >= 0 && end >= 0) {
      for (const row of rows.value.slice(Math.min(start, end), Math.max(start, end) + 1))
        chosen.value.add(row.id);
    } else {
      toggleRow(id);
      selectionAnchor = id;
    }
    (event.target as HTMLInputElement).checked = chosen.value.has(id);
  }
  function selectPage(invert = false) {
    selectionAnchor = undefined;
    for (const row of rows.value) {
      if (invert) toggleRow(row.id);
      else chosen.value.add(row.id);
    }
  }
  function togglePage() {
    selectionAnchor = undefined;
    if (rows.value.every((r) => chosen.value.has(r.id))) clearSelection();
    else selectPage();
  }
  function toggleMulti() {
    multi.value = !multi.value;
    clearSelection();
  }
  function cleared(count: number) {
    clearScope.value = undefined;
    lastRead.value = '';
    rows.value = [];
    toast.show(`已清除 ${count} 条记录`);
    reset();
  }
  let seq = 0,
    debounce: ReturnType<typeof setTimeout> | undefined;
  let loadController: AbortController | undefined;
  async function load(preserve = false, request?: { page: number; size: number }) {
    pageError.value = '';
    const size = request?.size ?? limit.value;
    const page = request?.page ?? pageNumber.value;
    loadController?.abort();
    if (category.value === 'extraction') return;
    const controller = new AbortController();
    loadController = controller;
    if (!preserve && !request) clearSelection();
    const n = ++seq;
    busy.value = true;

    try {
      const params = new URLSearchParams({
        limit: String(size),
        category: category.value,
        q: q.value,
        action: action.value,
        model_source: source.value,
        offset: String((page - 1) * size),
        from: from.value ? new Date(from.value + 'T00:00:00').toISOString() : '',
        to: to.value ? new Date(to.value + 'T23:59:59.999').toISOString() : ''
      });
      if (run.value) params.set('run', run.value);
      if (!request && lastQuery.value !== params.toString()) {
        lastRead.value = '';
        rows.value = [];
      }
      const [data, available] = await Promise.all([
        api<LogPage>(`/logs?${params}`, { signal: controller.signal }),
        apiItems<number>('/logs/batches', { signal: controller.signal })
      ]);
      if (n === seq) {
        lastRead.value = formatTime(new Date());
        lastQuery.value = params.toString();

        error.value = '';
        if (request) clearSelection();
        limit.value = data.limit;
        rows.value = data.items;
        selected.value = rows.value.find((row) => row.id === selectedID.value);
        if (chosen.value.size) multi.value = true;
        total.value = data.total;
        retryTotal.value = data.retryable_total;
        pageNumber.value = Math.floor(data.offset / data.limit) + 1;
        chosen.value = new Set(
          [...chosen.value].filter((id) => rows.value.some((r) => r.id === id))
        );
        batches.value = available;
        if (run.value && !available.includes(Number(run.value)))
          batches.value = [...available, Number(run.value)].sort((a, b) => b - a);
      }
    } catch (e) {
      if (n !== seq) return;
      if (request) pageError.value = errorText(e);
      else error.value = errorText(e);
    } finally {
      if (n === seq) busy.value = false;
    }
  }
  function tab(value: string) {
    seq++;
    busy.value = false;
    error.value = '';
    toast.clear();
    category.value = value;
    reset();
  }
  function pathParts(path: string) {
    if (!path) return { directory: '—', name: '—' };
    if (path !== displayPath(path)) return { directory: '媒体库', name: displayPath(path) };
    const index = path.lastIndexOf('/');
    return {
      directory: index < 0 ? '媒体库' : path.slice(0, index) || '媒体库',
      name: path.slice(index + 1) || '媒体库'
    };
  }
  function retryProblemText(problem: LogRetryResult['errors'][number]) {
    if (problem.record) return `记录 #${problem.record}：${errorText(problem.error)}`;
    if (problem.files) return `${problem.files} 个文件未提交：${errorText(problem.error)}`;
    return errorText(problem.error);
  }
  function modelName(row: LogRecord) {
    if (row.reused_name) return '仅改名';
    return row.model_config_title || row.model || '—';
  }
  function modelHint(row: LogRecord) {
    return (
      [row.model_config_title, row.model, row.action === 'automatic' ? modelSourceHint(row) : '']
        .filter(Boolean)
        .join(' · ') || '未记录模型'
    );
  }
  function modelSource(row: LogRecord) {
    if (row.reused_name) return '未调用模型';
    if (row.model_source === 'primary') return '主模型';
    if (row.model_source === 'fallback') return '兜底模型';
    return '未记录';
  }
  function modelSourceHint(row: LogRecord) {
    if (row.reused_name) return '使用此前生成的文件名，未调用模型';
    if (row.model_source !== 'primary' && row.model_source !== 'fallback')
      return '没有对应的模型请求记录，显示批次选定的配置，无法确认实际模型来源';
    return row.category === 'success'
      ? `本次标题由${modelSource(row)}生成`
      : `最后一次模型请求使用${modelSource(row)}`;
  }
  function reset() {
    if (routeState.isRestoring.value) return;
    pageNumber.value = 1;
    void load();
  }
  function search() {
    loadController?.abort();
    busy.value = true;
    seq++;
    clearTimeout(debounce);
    debounce = setTimeout(reset, 250);
  }
  function changePage(page: number, size = limit.value) {
    void load(false, { page, size });
  }
  async function copy() {
    const row = selected.value;
    if (!row || copying.value) return;
    copying.value = true;
    copyError.value = '';
    manualCopy.value = '';
    const text = JSON.stringify(row, null, 2);
    try {
      await copyText(text);
      if (selected.value?.id === row.id) toast.show('已复制运行记录详情');
    } catch (e) {
      if (selected.value?.id === row.id) {
        copyError.value = errorText(e);
        if (e instanceof ClipboardError && e.code === 'copy_manual') manualCopy.value = text;
      }
    } finally {
      copying.value = false;
    }
  }
  async function restore() {
    if (!selected.value?.can_restore || busy.value) return;
    busy.value = true;
    detailError.value = '';
    try {
      await api<unknown>(`/operations/${selected.value.operation}/restore`, {
        method: 'POST',
        feedback: 'inline',
        body: {}
      });
      toast.show('名称已还原');
      selected.value = undefined;
      reset();
    } catch (e) {
      detailError.value = errorText(e);
    } finally {
      busy.value = false;
    }
  }
  function canRetry(row: LogRecord) {
    return (
      row.action === 'automatic' &&
      row.entry > 0 &&
      row.retry_mode !== 'blocked' &&
      (row.category === 'failure' ||
        (row.category === 'success' && row.can_restore && row.operation > 0))
    );
  }
  const canRetryAll = computed(
    () =>
      category.value === 'failure' &&
      !!lastRead.value &&
      !error.value &&
      retryTotal.value > 0 &&
      !busy.value &&
      !retrying.value &&
      !clearScope.value
  );
  const retryAllLabel = computed(() => {
    if (retrying.value) return '正在提交…';
    if (!lastRead.value) return '重试全部失败项';
    return `重试全部失败项（${retryTotal.value}）`;
  });
  function openRetry(all = false, row?: LogRecord) {
    if (all && !canRetryAll.value) return;
    if (retrying.value) return;
    let ids: number[] = [];
    if (!all) ids = row ? [row.id] : retryable.value.map((r) => r.id);
    if (!all && !ids.length) return;
    const records = row ? [row] : retryable.value;
    const savedEntries = new Set(
      records.filter((r) => r.retry_mode === 'rename').map((r) => r.entry)
    );
    retryScope.value = {
      renameOnly: all ? undefined : records.every((r) => savedEntries.has(r.entry)),
      attemptedName: row?.attempted_name,
      all,
      total: all ? retryTotal.value : ids.length,
      ids,
      name: row ? pathParts(row.category === 'success' ? row.new_path : row.old_path).name : '',
      category: category.value
    };
    retryModel.value = 0;
    retryConfirmed.value = false;
    retryError.value = '';
    retryKey = newRequestKey();
    if (row) selected.value = undefined;
    if (all) void checkRetryScope();
  }
  async function checkRetryScope() {
    const scope = retryScope.value;
    if (!scope) return;
    retryError.value = '';
    try {
      const result = await api<{ rename_only: boolean }>('/logs/retry-scope');
      if (retryScope.value === scope) scope.renameOnly = result.rename_only;
    } catch (e) {
      if (retryScope.value === scope) retryError.value = errorText(e);
    }
  }
  async function retry() {
    const scope = retryScope.value;
    if (retrying.value || !scope || !retryReady.value) return;
    retrying.value = true;
    retryError.value = '';
    try {
      const result = await api<LogRetryResult>('/logs/retry', {
        method: 'POST',
        feedback: 'inline',
        headers: { 'Idempotency-Key': retryKey },
        body: {
          category: scope.category,
          ...(scope.all ? { all: true } : { ids: scope.ids }),
          ...(scope.renameOnly ? { rename_only: true } : { model_config_id: retryModel.value })
        }
      });
      if (!result.accepted.length) {
        retryError.value =
          result.errors.map(retryProblemText).join('；') ||
          `没有可重试的自动命名${scope.category === 'success' ? '成功' : '失败'}记录。${result.skipped ? ` ${result.skipped} 条记录不支持自动重试，已保留。` : ''}`;
        return;
      }
      retryRuns.value.push(...result.runs);
      toast.show(
        `已提交 ${result.accepted.length} 条${scope.category === 'success' ? '成功' : '失败'}记录重试，${scope.category === 'success' ? '原记录保留，完成后新增命名记录' : '成功后会自动移除'}。${result.skipped ? ` ${result.skipped} 条记录不支持自动重试，已保留。` : ''}`
      );
      error.value = result.errors.map(retryProblemText).join('；');
      result.accepted.forEach((id) => chosen.value.delete(id));
      retryScope.value = undefined;
    } catch (e) {
      retryError.value = errorText(e);
    } finally {
      retrying.value = false;
    }
  }

  let polling = false;
  const timer = setInterval(() => void pollOnce(), 3000);
  async function pollOnce() {
    if (polling || busy.value || !!clearScope.value || retryScope.value) return;
    polling = true;
    try {
      const hadRetries = retryRuns.value.length > 0;
      if (retryRuns.value.length) {
        const results = await Promise.all(retryRuns.value.map((id) => api<Run>(`/runs/${id}`)));
        retryRuns.value = results.filter((r) => isActiveRunStatus(r.status)).map((r) => r.id);
      }
      if (category.value === 'failure' || hadRetries) {
        await load(true);
        if (!rows.value.length && pageNumber.value > 1) {
          pageNumber.value--;
          await load(true);
        }
      }
    } catch (e) {
      error.value = errorText(e);
    } finally {
      polling = false;
    }
  }
  onMounted(() => load(true));
  onUnmounted(() => {
    seq++;
    clearTimeout(debounce);
    clearInterval(timer);
  });
  const retryHint = computed(() => {
    if (category.value === 'success')
      return '仅重新命名选中的有效自动命名结果，保留已处理标记和原记录';
    return retryRuns.value.length
      ? '重试运行中，成功后自动移除失败记录'
      : '已生成文件名的记录只重试改名，不再调用模型';
  });
  function runLabel(row: LogRecord) {
    if (row.run) return `#${row.run}`;
    return category.value === 'success' ? '手动操作' : '—';
  }
  function tokenHint(row: LogRecord) {
    if (!row.tokens) return '没有关联的模型请求';
    return row.token_estimated ? '按文字粗估的 token' : '来自模型 usage 的 token';
  }
  function tokenValue(row: LogRecord) {
    if (!row.tokens) return '—';
    return (row.token_estimated ? '≈' : '') + formatCompact(row.tokens);
  }
  const showFilters = ref(false);
  const filterCount = computed(
    () => [action.value, source.value, run.value, from.value, to.value].filter(Boolean).length
  );
  const filtered = computed(
    () => q.value || action.value || source.value || run.value || from.value || to.value
  );
  // A filtered page with no matches may still have records in the category.
  const emptyCategory = computed(
    () => !!lastRead.value && !filtered.value && total.value === 0 && chosen.value.size === 0
  );
  const emptyTitle = computed(() => {
    if (filtered.value) return '没有符合条件的记录';
    return category.value === 'success' ? '还没有成功记录' : '没有失败记录';
  });
  function resetFilters() {
    searchInput.value?.focus({ preventScroll: true });
    clearTimeout(debounce);
    q.value = action.value = source.value = run.value = from.value = to.value = '';
    reset();
  }
  const emptyHint = computed(() => {
    if (filtered.value) return '可以调整筛选条件后再试。';
    return category.value === 'success'
      ? '完成一次命名后，就能在这里查看。'
      : '后续运行中的问题会单独记录在这里。';
  });
</script>
<template>
  <section class="history-page">
    <div class="page-heading"
      ><div
        ><h1>运行记录<span class="title-dot">.</span></h1
        ><p>查看文件命名、还原等操作的成功与失败结果。</p></div
      ><div class="history-heading-actions" role="group" aria-label="记录操作"
        ><button
          v-if="category === 'success'"
          :disabled="busy || retrying || !!clearScope || !retryable.length"
          title="使用所选模型重新命名选中的自动命名成功记录"
          @click="openRetry()"
          ><Sparkles :size="16" />{{ retrying ? '正在提交…' : '重新命名所选' }}</button
        ><button
          v-if="category === 'failure'"
          :disabled="!canRetryAll"
          title="重试所有失败记录中的自动命名失败，不受分页、筛选或勾选限制"
          @click="openRetry(true)"
          ><RotateCcw :size="16" :class="{ spin: retrying }" />{{ retryAllLabel }}</button
        ><button :disabled="emptyCategory" @click="clearScope = { category, ids: [...chosen] }"
          ><Trash2 :size="16" />清除记录</button
        ><button :disabled="busy" @click="load(true)"
          ><RefreshCw :size="16" :class="{ spin: busy }" />刷新</button
        ></div
      ></div
    >
    <div v-tab-indicator class="log-tabs" role="group" aria-label="运行记录状态"
      ><button
        :class="{ active: category === 'success' }"
        :aria-pressed="category === 'success'"
        @click="tab('success')"
        ><CheckCircle2 :size="18" />成功记录</button
      ><button
        :class="{ active: category === 'failure' }"
        :aria-pressed="category === 'failure'"
        @click="tab('failure')"
        ><AlertCircle :size="18" />失败记录</button
      ></div
    >
    <div v-if="error" role="alert" class="notice error"
      >{{ error }}<span v-if="lastRead">上次更新于 {{ lastRead }}</span
      ><button @click="load(true)">重新加载记录</button></div
    ><div class="panel"
      ><div class="filterbar log-filters" :class="{ expanded: showFilters }"
        ><button :aria-pressed="multi" @click="toggleMulti">{{
          multi ? '退出多选' : '多选'
        }}</button
        ><div class="search-input"
          ><Search :size="16" /><input
            ref="searchInput"
            v-model="q"
            placeholder="搜索文件名或记录内容…"
            aria-label="搜索运行记录"
            @input="search" /></div
        ><button
          class="record-filter-toggle"
          :aria-expanded="showFilters"
          @click="showFilters = !showFilters"
        >
          {{ filterCount ? `筛选（${filterCount}）` : '筛选' }}</button
        >
        <SelectField
          v-model="action"
          label="操作类型"
          :options="[
            { value: '', label: '全部操作' },
            ...Object.entries(actionNames).map(([value, label]) => ({ value, label }))
          ]"
          @change="reset"
        /><SelectField
          v-model="source"
          label="模型来源"
          :options="[
            { value: '', label: '全部模型来源' },
            { value: 'primary', label: '主模型' },
            { value: 'fallback', label: '兜底模型' },
            { value: 'unknown', label: '来源未记录' }
          ]"
          @change="reset"
        /><SelectField v-model="run" label="批次" :options="batchOptions" @change="reset" /><div
          class="record-dates"
        >
          <DateField v-model="from" label="起始日期" :max="to" @change="reset" />
          <span class="subtle">至</span>
          <DateField v-model="to" label="结束日期" :min="from" @change="reset" /> </div
        ><button v-if="filtered" class="reset-records" @click="resetFilters">重置筛选</button
        ><div class="filter-spacer" /><span v-if="lastRead" class="subtle"
          >共 {{ total }} 项 · {{ rows.length }} 项 / 当前页</span
        ></div
      >
      <div v-if="multi" class="batch-toolbar" role="group" aria-label="批量操作"
        ><strong>已选 {{ chosen.size }} 项</strong
        ><PageSelectionButtons
          :can-select="!busy"
          :can-clear="chosen.size > 0"
          @select="selectPage"
          @clear="clearSelection"
        /><button :disabled="busy || retrying || !retryable.length" @click="openRetry()"
          ><Sparkles v-if="category === 'success'" :size="15" /><RotateCcw v-else :size="15" />{{
            retrying ? '正在提交…' : `批量${repeatAction}（${retryable.length}）`
          }}</button
        ><span class="subtle">{{ retryHint }}</span></div
      >
      <div v-if="lastRead || !error" class="table-scroll history-table-scroll"
        ><table aria-label="运行记录" class="history-table" :class="[category, { multi }]"
          ><thead
            ><tr
              ><th v-if="multi" class="history-select"
                ><input
                  type="checkbox"
                  aria-label="选择本页记录"
                  :checked="rows.length > 0 && rows.every((row) => chosen.has(row.id))"
                  :indeterminate="
                    rows.some((row) => chosen.has(row.id)) &&
                    !rows.every((row) => chosen.has(row.id))
                  "
                  @change="togglePage" /></th
              ><th class="history-time">时间</th><th class="history-action">操作</th
              ><th class="history-model">模型配置</th><th class="history-run">批次</th
              ><th class="history-tokens">token数</th><th class="history-directory">目录</th
              ><th class="history-old-name">旧文件名</th
              ><th v-if="category === 'success'" class="history-result">新文件名</th
              ><th v-else class="history-reason">失败原因</th><th>记录操作</th></tr
            ></thead
          >
          <tbody
            ><tr
              v-for="row in rows"
              :key="row.id"
              :class="{ 'is-selected': multi && chosen.has(row.id) }"
              ><td v-if="multi" class="history-select"
                ><input
                  type="checkbox"
                  :aria-label="`选择记录 ${row.id}`"
                  :checked="chosen.has(row.id)"
                  title="按住 Shift 点击可连续选择当前页记录"
                  @click="selectRow(row.id, $event)" /></td
              ><td class="subtle date-cell"><DateTime :value="row.created" /></td
              ><td class="record-kind"
                ><span class="action-badge" :data-action="row.action">{{
                  actionNames[row.action] || row.action
                }}</span></td
              ><td class="record-model" :class="{ automatic: row.action === 'automatic' }"
                ><div class="history-model-content"
                  ><span class="table-model" :title="modelHint(row)">{{ modelName(row) }}</span
                  ><span
                    v-if="row.action === 'automatic'"
                    class="history-model-source"
                    role="note"
                    :data-source="row.model_source"
                    :title="modelSourceHint(row)"
                    >{{ modelSource(row) }}</span
                  ></div
                ></td
              ><td class="subtle history-run-value"
                ><span :title="row.run ? `批次 #${row.run}` : '没有关联的批次'">{{
                  runLabel(row)
                }}</span></td
              ><td class="subtle run-tokens history-token-value" :title="tokenHint(row)">{{
                tokenValue(row)
              }}</td
              ><td class="record-folder"
                ><span
                  class="log-directory"
                  :title="pathParts(row.old_path || row.new_path).directory"
                  >{{ pathParts(row.old_path || row.new_path).directory }}</span
                ></td
              ><td class="record-name"
                ><span class="record-caption" aria-hidden="true">原名</span
                ><span class="history-filename" :title="pathParts(row.old_path).name">{{
                  pathParts(row.old_path).name
                }}</span></td
              ><td v-if="category === 'success'" class="record-name new-name"
                ><span class="record-caption" aria-hidden="true">新名</span
                ><span class="history-filename" :title="pathParts(row.new_path).name">{{
                  pathParts(row.new_path).name
                }}</span></td
              ><td v-else class="record-name record-failure"
                ><span class="record-caption" aria-hidden="true">失败</span
                ><span class="error-summary" :title="errorText(row.error)">{{
                  errorText(row.error)
                }}</span></td
              ><td class="history-row-actions"
                ><button
                  v-if="canRetry(row)"
                  :disabled="retrying"
                  class="detail-button repeat-action"
                  :aria-label="`${repeatAction}记录 ${row.id}`"
                  @click="openRetry(false, row)"
                  >{{ repeatAction }}</button
                ><button
                  class="detail-button icon-only-action"
                  aria-label="详情"
                  title="详情"
                  @click="
                    selected = row;
                    detailError = '';
                    copyError = '';
                  "
                  ><Info :size="16" /></button></td></tr></tbody
        ></table>
        <div v-if="busy && !rows.length" class="empty" role="status"
          ><ScrollText :size="35" /><h2>正在读取运行记录…</h2></div
        ><div v-else-if="!rows.length && !error" class="empty"
          ><ScrollText :size="35" /><h2>{{ emptyTitle }}</h2
          ><p>{{ emptyHint }}</p></div
        ></div
      >
      <div v-if="lastRead" v-keep-page-visible="busy" class="pagination"
        ><span class="subtle">按时间从新到旧</span
        ><SelectField
          :model-value="limit"
          label="每页条目数"
          :options="[
            { value: 50, label: '50 项 / 页' },
            { value: 100, label: '100 项 / 页' },
            { value: 200, label: '200 项 / 页' }
          ]"
          @update:model-value="changePage(1, Number($event))" /><PageNavigation
          v-if="total > 0"
          :page="pageNumber"
          :total-pages="Math.ceil(total / limit)"
          :disabled="busy"
          :request-error="pageError"
          previous-label="上一页运行记录"
          next-label="下一页运行记录"
          @change="changePage" /></div
    ></div>
    <ModalTransition>
      <ModalDialog
        v-if="selected"
        class="compact-dialog record-detail"
        title="运行记录详情"
        :submit-error="detailError"
        @close="selected = undefined"
      >
        <template #tools>
          <button
            class="icon-btn copy-detail"
            aria-label="复制详情"
            title="复制详情"
            :disabled="copying"
            @click="copy"
            ><Copy :size="17"
          /></button>
        </template>
        <div class="record-body">
          <div class="dialog-target" :class="{ danger: selected.category === 'failure' }">
            <span class="target-icon"
              ><AlertCircle v-if="selected.category === 'failure'" :size="23" /><CheckCircle2
                v-else
                :size="23"
            /></span>
            <div class="target-text">
              <strong
                >{{ actionNames[selected.action] || selected.action }} ·
                {{ selected.category === 'failure' ? '失败' : '成功' }}</strong
              >
              <small
                >{{ formatTime(selected.created)
                }}<template v-if="selected.run"> · 批次 <RunLink :run="selected.run" /></template
              ></small>
            </div>
          </div>
          <dl class="record-fields">
            <dt>原路径</dt><dd>{{ displayPath(selected.old_path) || '—' }}</dd>
            <template v-if="selected.category === 'success'">
              <dt>新路径</dt
              ><dd class="result-name">{{ displayPath(selected.new_path) || '—' }}</dd>
            </template>
            <template v-else>
              <template v-if="selected.attempted_name">
                <dt>{{ selected.action === 'automatic' ? '拟用名称' : '尝试名称' }}</dt>
                <dd
                  >{{ selected.attempted_name
                  }}{{ selected.retry_mode === 'blocked' ? '（待核对）' : '（未生效）' }}</dd
                >
              </template>
              <dt>失败原因</dt
              ><dd class="failure">{{ errorText(selected.error) || '操作失败' }}</dd>
              <template v-if="systemDetail">
                <dt>系统诊断</dt><dd>{{ systemDetail }}</dd>
              </template>
              <template v-if="selected.retry_mode === 'blocked'">
                <dt>重试受限</dt><dd>{{ errorText({ code: 'retry_name_unavailable' }) }}</dd>
              </template>
            </template>
          </dl>
          <div v-if="selected.undone" class="record-state"
            >本次改名已还原<template v-if="selected.restored_at">
              · {{ formatTime(selected.restored_at) }}</template
            ><template v-if="selected.restore_operation">
              · 还原操作 #{{ selected.restore_operation }}</template
            ></div
          >
          <div
            v-else-if="
              selected.category === 'success' &&
              selected.operation &&
              !selected.can_restore &&
              selected.action !== 'restore'
            "
            class="record-state"
            >不可还原</div
          >
          <dl
            v-if="selected.action === 'automatic' || selected.tokens"
            class="record-fields record-model"
          >
            <template v-if="selected.action === 'automatic'">
              <template v-if="!selected.reused_name">
                <dt>模型配置</dt><dd :title="modelHint(selected)">{{ modelName(selected) }}</dd>
                <template v-if="selected.model && selected.model !== modelName(selected)">
                  <dt>模型 ID</dt><dd>{{ selected.model }}</dd>
                </template>
              </template>
              <dt>{{ selected.category === 'success' ? '模型来源' : '最后请求来源' }}</dt>
              <dd
                ><span
                  class="history-model-source"
                  role="note"
                  :data-source="selected.model_source"
                  :title="modelSourceHint(selected)"
                  >{{ modelSource(selected) }}</span
                ></dd
              >
            </template>
            <template v-if="selected.tokens">
              <dt>Token 用量</dt
              ><dd
                >{{ tokenValue(selected) }} ·
                {{ selected.token_estimated ? '文字估算' : '模型返回' }}</dd
              >
            </template>
          </dl>
          <FailureDiagnostics
            v-if="selected.has_request || selected.has_response || selected.has_processing_log"
            :key="selected.id"
            :record="selected"
          />
          <div v-if="copyError" role="alert" class="notice error">{{ copyError }}</div>
          <textarea
            v-if="manualCopy"
            ref="copyField"
            class="manual-copy"
            aria-label="手动复制运行记录详情"
            readonly
            rows="5"
            :value="manualCopy"
            @focus="copyField?.select()"
          ></textarea>
        </div>
        <template v-if="canRetry(selected) || selected.can_restore" #footer>
          <div class="modal-actions">
            <button
              v-if="canRetry(selected)"
              :disabled="retrying"
              :class="{ primary: !selected.can_restore }"
              @click="openRetry(false, selected)"
            >
              <Sparkles v-if="selected.category === 'success'" :size="16" /><RotateCcw
                v-else
                :size="16"
              />{{ selected.retry_mode === 'rename' ? '仅重试改名' : repeatAction }}
            </button>
            <button v-if="selected.can_restore" :disabled="busy" class="primary" @click="restore"
              ><Undo2 :size="16" />还原此次命名</button
            >
          </div>
        </template>
      </ModalDialog>
    </ModalTransition>
    <ModalTransition>
      <ModalDialog
        v-if="retryScope"
        class="compact-dialog"
        :title="retryScope.category === 'success' ? '重新命名' : '重试失败记录'"
        :submit-error="retryError"
        @close="!retrying && (retryScope = undefined)"
      >
        <div class="record-body">
          <div class="dialog-target">
            <span class="target-icon"
              ><FileVideo v-if="retryScope.name" :size="23" /><Files v-else :size="23"
            /></span>
            <div class="target-text">
              <strong>{{
                retryScope.name ||
                (retryScope.all ? '全部' : '已选') + ' ' + retryScope.total + ' 条'
              }}</strong>
              <small v-if="retryScope.all">跨页 · 不受筛选和勾选限制</small>
              <small v-if="retryScope.renameOnly">沿用已生成的名称，不调用模型</small>
              <small v-else-if="retryScope.category === 'success'"
                >保留已处理标记和原成功记录</small
              >
            </div>
          </div>
          <template v-if="retryScope.renameOnly === undefined">
            <span v-if="!retryError" role="status">核对中…</span>
          </template>
          <dl v-else-if="retryScope.renameOnly && retryScope.attemptedName" class="record-fields">
            <dt>改为</dt><dd class="result-name">{{ retryScope.attemptedName }}</dd>
          </dl>
          <div v-else-if="!retryScope.renameOnly" :inert="retrying">
            <ModelPicker v-model="retryModel" show-hosts @verified="retryConfirmed = $event" />
          </div>
        </div>
        <template #footer>
          <div class="modal-actions">
            <button :disabled="retrying" @click="retryScope = undefined">取消</button>
            <button
              v-if="retryScope.renameOnly === undefined && retryError"
              class="primary"
              @click="checkRetryScope"
              >重新核对</button
            >
            <button v-else class="primary" :disabled="retrying || !retryReady" @click="retry">
              <RefreshCw :size="16" :class="{ spin: retrying }" />{{
                retrying ? '正在提交…' : retryConfirmation
              }}
            </button>
          </div>
        </template>
      </ModalDialog>
    </ModalTransition>
    <ModalTransition
      ><ClearRecordsDialog
        v-if="clearScope"
        v-bind="clearScope"
        @close="clearScope = undefined"
        @cleared="cleared"
    /></ModalTransition>
  </section>
</template>
<style scoped>
  .manual-copy {
    width: 100%;
    resize: vertical;
  }
  .copy-detail {
    margin-left: auto;
  }
  .record-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-16);
  }
  .record-fields {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    gap: var(--space-6) var(--space-16);
    margin: 0;
    font-size: var(--font-size-13);
  }
  .record-fields dt,
  .record-state {
    color: var(--steel);
  }
  .record-state {
    font-size: var(--font-size-12);
  }
  .record-fields dd {
    margin: 0;
    white-space: pre-wrap;
  }
  .result-name {
    color: var(--tone-green-ink);
    font-weight: var(--font-weight-600);
  }
  .failure {
    color: var(--tone-red-ink);
  }
  .record-model {
    border-top: 1px solid var(--line);
    padding-top: var(--space-14);
  }
  .record-detail .modal-actions {
    flex-wrap: wrap;
  }
  .history-table.success {
    --history-actions-width: 124px;
  }
  .history-model-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-5);
    min-width: 0;
  }
  .history-model-source {
    display: inline-flex;
    align-items: center;
    border-radius: var(--radius-4);
    padding: var(--space-2) var(--space-6);
    font-size: var(--font-size-10);
    line-height: var(--line-height-1-5);
    white-space: nowrap;
    color: var(--palette-656d77);
    background: var(--palette-f0f1f4);
  }
  .history-model-source[data-source='primary'] {
    color: var(--palette-2468af);
    background: var(--palette-edf4fc);
  }
  .history-model-source[data-source='fallback'] {
    color: var(--tone-amber-ink);
    background: var(--palette-fff4df);
  }
</style>
