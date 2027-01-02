<script setup lang="ts">
  import { useRouteState, queryText, queryChoice, queryInteger } from '../../app/use-route-state';

  import './history.css';
  import ClearRecordsDialog from './ClearRecordsDialog.vue';
  import { formatTime } from '../../lib/format/date';

  import { errorText } from '../../app/errors';
  import { vKeepPageVisible } from '../../lib/motion/pagination';
  import PageNavigation from '../../components/PageNavigation.vue';
  import { useToast } from '../../app/use-toast';
  import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
  import {
    AlertCircle,
    CheckCircle2,
    ChevronDown,
    Copy,
    Search,
    RefreshCw,
    Trash2
  } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import type { ServerRecord } from '../../app/contracts';
  import { displayPath } from '../../lib/format/path';
  import { copyText } from '../../lib/clipboard/clipboard';
  import { vTabIndicator } from '../../lib/motion/tab-indicator';
  import RunLink from '../../components/RunLink.vue';
  import DateTime from '../../components/DateTime.vue';
  import DateField from '../../components/DateField.vue';
  import SelectField from '../../components/SelectField.vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import ModalTransition from '../../components/ModalTransition.vue';
  const { api, apiItems } = useApi();

  type RecordItem = {
    id: number;
    run: number;
    entry: number;
    path: string;
    source: string;
    status: string;
    started: string;
    finished: string;
    duration_ms: number;
    cached: boolean;
    frames: number;
    error?: ServerRecord;
  };
  type Group = { items: RecordItem[]; total: number; offset: number; limit: number };
  type Report = { success: Group; failure: Group; running: number };
  type Category = 'success' | 'failure';
  const toast = useToast();
  const groups = [
    { id: 'success' as Category, label: '抽帧成功' },
    { id: 'failure' as Category, label: '抽帧失败' }
  ];
  const category = ref<Category>('success');
  const report = ref<Report>({
    success: { items: [], total: 0, offset: 0, limit: 50 },
    failure: { items: [], total: 0, offset: 0, limit: 50 },
    running: 0
  });
  const busy = ref(false),
    error = ref(''),
    q = ref(''),
    run = ref(''),
    from = ref(''),
    to = ref(''),
    limit = ref(50),
    batches = ref<number[]>([]);
  const pages = ref({ success: 1, failure: 1 });
  const successPage = computed({
    get: () => pages.value.success,
    set: (value) => {
      pages.value.success = value;
    }
  });
  const failurePage = computed({
    get: () => pages.value.failure,
    set: (value) => {
      pages.value.failure = value;
    }
  });
  const selectedID = ref(0);
  const routeState = useRouteState(
    {
      detail: queryInteger(selectedID),
      category: queryChoice(category, ['success', 'failure']),
      q: queryText(q),
      run: queryText(run, (value) => /^\d*$/.test(value)),
      from: queryText(from, (value) => !Number.isNaN(Date.parse(value))),
      to: queryText(to, (value) => !Number.isNaN(Date.parse(value))),
      limit: queryInteger(limit, { choices: [50, 100, 200] }),
      success_page: queryInteger(successPage, { min: 1 }),
      failure_page: queryInteger(failurePage, { min: 1 })
    },
    {
      onRestore: () => {
        void load();
      }
    }
  );
  const batchOptions = computed(() => [
    { value: '', label: '全部批次' },
    ...batches.value.map((id) => ({ value: String(id), label: `批次 #${id}` }))
  ]);
  const selected = ref<RecordItem>(),
    diagnostics = ref(''),
    detailError = ref(''),
    detailBusy = ref(false),
    copying = ref(false),
    copyError = ref('');
  watch(selected, (value) => {
    selectedID.value = value?.id ?? 0;
  });
  const clearOpen = ref(false);
  const lastRead = ref('');
  const lastQuery = ref('');
  const pageError = ref('');
  const searchInput = ref<HTMLInputElement>();

  let seq = 0,
    detailSeq = 0,
    controller: AbortController | undefined,
    debounce: ReturnType<typeof setTimeout> | undefined;
  function duration(ms: number) {
    if (ms < 1000) return `${ms}ms`;
    const s = Math.floor(ms / 1000);
    return [
      s >= 86400 ? `${Math.floor(s / 86400)}d` : '',
      s >= 3600 ? `${Math.floor((s % 86400) / 3600)}h` : '',
      s >= 60 ? `${Math.floor((s % 3600) / 60)}m` : '',
      `${s % 60}s`
    ].join('');
  }
  function pathParts(path: string) {
    if (path !== displayPath(path)) return { directory: '媒体库', name: displayPath(path) };
    const i = path.lastIndexOf('/');
    return {
      directory: i < 0 ? '媒体库' : path.slice(0, i) || '媒体库',
      name: path.slice(i + 1) || '—'
    };
  }
  async function load(request?: { pages: typeof pages.value; size: number }) {
    pageError.value = '';
    const size = request?.size ?? limit.value;
    const requested = request?.pages ?? pages.value;
    const n = ++seq;
    controller?.abort();
    controller = new AbortController();
    busy.value = true;
    try {
      const params = new URLSearchParams({
        limit: String(size),
        q: q.value,
        success_offset: String((requested.success - 1) * size),
        failure_offset: String((requested.failure - 1) * size),
        from: from.value ? new Date(from.value + 'T00:00:00').toISOString() : '',
        to: to.value ? new Date(to.value + 'T23:59:59.999').toISOString() : ''
      });
      if (run.value) params.set('run', run.value);
      if (!request && lastQuery.value !== params.toString()) lastRead.value = '';
      const [data, ids] = await Promise.all([
        api<Report>(`/extractions?${params}`, { signal: controller.signal }),
        apiItems<number>('/logs/batches?category=extraction', { signal: controller.signal })
      ]);
      if (n === seq) {
        lastRead.value = formatTime(new Date());
        lastQuery.value = params.toString();

        error.value = '';
        limit.value = data.success.limit;
        report.value = data;
        const selectedRow = data[category.value].items.find((row) => row.id === selectedID.value);
        if (selectedRow && selected.value?.id !== selectedRow.id) void inspect(selectedRow);
        else if (!selectedID.value) selected.value = undefined;
        pages.value = {
          success: Math.floor(data.success.offset / data.success.limit) + 1,
          failure: Math.floor(data.failure.offset / data.failure.limit) + 1
        };
        batches.value = ids;
        if (run.value && !ids.includes(Number(run.value)))
          batches.value = [...ids, Number(run.value)].sort((a, b) => b - a);
      }
    } catch (e) {
      if (n !== seq) return;
      if (request) pageError.value = errorText(e);
      else error.value = errorText(e);
    } finally {
      if (n === seq) busy.value = false;
    }
  }
  function reset() {
    if (routeState.isRestoring.value) return;
    clearTimeout(debounce);
    pages.value = { success: 1, failure: 1 };
    void load();
  }
  const showFilters = ref(false);
  const filterCount = computed(() => [run.value, from.value, to.value].filter(Boolean).length);
  const filtered = computed(() => !!(q.value || run.value || from.value || to.value));
  function resetFilters() {
    searchInput.value?.focus({ preventScroll: true });
    q.value = run.value = from.value = to.value = '';
    reset();
  }
  function search() {
    controller?.abort();
    seq++;
    busy.value = true;
    clearTimeout(debounce);
    debounce = setTimeout(reset, 250);
  }
  function changePage(group: Category, value: number) {
    void load({ pages: { ...pages.value, [group]: value }, size: limit.value });
  }
  async function inspect(row: RecordItem) {
    selected.value = row;
    diagnostics.value = '';
    detailError.value = '';
    copyError.value = '';
    detailBusy.value = true;
    const n = ++detailSeq;
    try {
      const result = await api<{ processing_log: string }>(`/extractions/${row.id}`);
      if (n === detailSeq) diagnostics.value = result.processing_log;
    } catch (e) {
      if (n === detailSeq) detailError.value = errorText(e);
    } finally {
      if (n === detailSeq) detailBusy.value = false;
    }
  }
  async function copy() {
    const row = selected.value;
    if (!row || copying.value) return;
    copying.value = true;
    copyError.value = '';
    try {
      await copyText(JSON.stringify({ ...row, processing_log: diagnostics.value }, null, 2));
      if (selected.value === row) toast.show('已复制抽帧详情');
    } catch (e) {
      if (selected.value === row) copyError.value = errorText(e);
    } finally {
      copying.value = false;
    }
  }
  function cleared(count: number) {
    clearOpen.value = false;
    lastRead.value = '';
    toast.show(`已清除 ${count} 条抽帧记录`);
    reset();
  }
  const timer = setInterval(() => {
    if (!clearOpen.value && !busy.value && document.visibilityState === 'visible') void load();
  }, 3000);
  onMounted(load);
  onUnmounted(() => {
    seq++;
    detailSeq++;
    controller?.abort();
    clearInterval(timer);
    clearTimeout(debounce);
  });
</script>

<template>
  <section class="history-page">
    <div class="page-heading"
      ><div
        ><h1>抽帧记录<span class="title-dot">.</span></h1
        ><p>查看视频抽帧结果、缓存复用情况与失败原因。</p></div
      ><div class="history-heading-actions"
        ><button @click="clearOpen = true"><Trash2 :size="16" />清除全部抽帧记录</button
        ><button :disabled="busy" @click="load()"
          ><RefreshCw :size="16" :class="{ spin: busy }" />刷新</button
        ></div
      ></div
    >
    <div v-tab-indicator class="log-tabs" role="group" aria-label="抽帧记录状态"
      ><button
        :class="{ active: category === 'success' }"
        :aria-pressed="category === 'success'"
        @click="category = 'success'"
        ><CheckCircle2 :size="18" />成功记录</button
      ><button
        :class="{ active: category === 'failure' }"
        :aria-pressed="category === 'failure'"
        @click="category = 'failure'"
        ><AlertCircle :size="18" />失败记录</button
      ></div
    >
    <div class="extraction-history">
      <div v-if="error" role="alert" class="notice error"
        >{{ error }}<span v-if="lastRead">上次更新于 {{ lastRead }}</span
        ><button @click="load()">重试</button></div
      >
      <div
        class="panel filterbar extraction-filters log-filters"
        :class="{ expanded: showFilters }"
      >
        <div class="search-input"
          ><Search :size="16" /><input
            ref="searchInput"
            v-model="q"
            aria-label="搜索抽帧记录"
            placeholder="搜索视频名称或失败原因…"
            @input="search"
        /></div>
        <button
          class="record-filter-toggle"
          :aria-expanded="showFilters"
          @click="showFilters = !showFilters"
          >{{ filterCount ? `筛选（${filterCount}）` : '筛选' }}</button
        >
        <SelectField v-model="run" label="抽帧批次" :options="batchOptions" @change="reset" />
        <div class="record-dates">
          <DateField v-model="from" label="起始日期" :max="to" @change="reset" />
          <span class="subtle">至</span>
          <DateField v-model="to" label="结束日期" :min="from" @change="reset" />
        </div>
        <button v-if="filtered" @click="resetFilters">重置筛选</button>
        <div class="filter-spacer" /><span v-if="lastRead" class="subtle"
          >共 {{ report[category].total }} 项 · {{ report[category].items.length }} 项 /
          当前页</span
        >
      </div>
      <p class="help extraction-hint"
        >包含手动和自动抽帧，已标注缓存复用。<span v-if="report.running && lastRead" role="status"
          >当前 {{ report.running }} 项正在抽帧，完成后自动更新。</span
        ></p
      >
      <section
        v-for="group in groups.filter((g) => g.id === category && (lastRead || !error))"
        :key="group.id"
        class="panel extraction-group"
        :aria-label="group.label"
      >
        <div class="table-scroll extraction-scroll"
          ><table class="extraction-table">
            <thead
              ><tr
                ><th class="extraction-time">开始时间</th><th class="extraction-time">结束时间</th
                ><th class="extraction-duration">总耗时</th><th class="extraction-run">批次</th
                ><th class="extraction-action">来源</th><th class="extraction-folder">目录</th
                ><th>文件名</th
                ><th class="extraction-outcome">{{
                  group.id === 'success' ? '抽帧结果' : '失败原因'
                }}</th></tr
              ></thead
            >
            <tbody
              ><tr v-for="row in lastRead ? report[group.id].items : []" :key="row.id">
                <td
                  v-for="(stamp, index) in [row.started, row.finished]"
                  :key="index"
                  class="subtle date-cell"
                  :class="index === 0 ? 'extraction-start' : 'extraction-end'"
                  ><span class="record-caption">{{ index === 0 ? '开始' : '结束' }}</span
                  ><DateTime :value="stamp"
                /></td>
                <td class="mono extraction-duration">{{ duration(row.duration_ms) }}</td
                ><td class="extraction-run">{{ row.run ? `#${row.run}` : '—' }}</td
                ><td class="extraction-action"
                  ><span class="action-badge" :data-action="row.source">{{
                    row.source === 'manual' ? '手动抽帧' : '自动抽帧'
                  }}</span></td
                >
                <td class="extraction-folder"
                  ><span class="log-directory" :title="pathParts(row.path).directory">{{
                    pathParts(row.path).directory
                  }}</span></td
                ><td class="extraction-file"
                  ><span class="history-filename" :title="pathParts(row.path).name">{{
                    pathParts(row.path).name
                  }}</span></td
                >
                <td v-if="group.id === 'success'" class="extraction-result"
                  ><span>{{ row.cached ? '复用缓存' : '抽帧完成' }} · {{ row.frames }} 帧</span></td
                ><td v-else class="extraction-reason"
                  ><p>{{ errorText(row.error) || '抽帧失败' }}</p
                  ><button class="text-button" @click="inspect(row)">详细原因</button></td
                >
              </tr></tbody
            > </table
          ><div
            v-if="!error && (!lastRead || !report[group.id].items.length)"
            class="empty compact"
            role="status"
          >
            <span v-if="busy && !lastRead">正在读取抽帧记录…</span>
            <template v-else-if="filtered"
              ><strong>没有符合条件的抽帧记录</strong><p>请更改搜索内容或重置筛选。</p></template
            >
            <span v-else>暂无{{ group.label }}记录</span></div
          ></div
        >
        <div v-if="lastRead" v-keep-page-visible="busy" class="pagination"
          ><span class="subtle">按时间从新到旧</span
          ><SelectField
            :model-value="limit"
            label="抽帧每页条目数"
            :options="[
              { value: 50, label: '50 项 / 页' },
              { value: 100, label: '100 项 / 页' },
              { value: 200, label: '200 项 / 页' }
            ]"
            @update:model-value="
              load({ pages: { success: 1, failure: 1 }, size: Number($event) })
            " /><PageNavigation
            v-if="report[group.id].total > 0"
            :page="pages[group.id]"
            :total-pages="Math.ceil(report[group.id].total / limit)"
            :disabled="busy"
            :request-error="pageError"
            :previous-label="`上一页${group.label}`"
            :next-label="`下一页${group.label}`"
            @change="changePage(group.id, $event)"
        /></div>
      </section>
    </div>
    <ModalTransition
      ><ModalDialog
        v-if="selected"
        title="抽帧失败详情"
        class="compact-dialog"
        @close="
          selected = undefined;
          detailSeq++;
        "
      >
        <template #tools>
          <button
            class="icon-btn copy-detail"
            aria-label="复制详情"
            title="复制详情"
            :disabled="detailBusy || copying"
            @click="copy"
            ><Copy :size="17"
          /></button>
        </template>
        <div class="record-body">
          <div class="dialog-target danger">
            <span class="target-icon"><AlertCircle :size="23" /></span>
            <div class="target-text">
              <strong>{{ pathParts(selected.path).name }}</strong>
              <small>{{ pathParts(selected.path).directory }}</small>
            </div>
          </div>
          <dl class="record-fields">
            <dt>失败原因</dt>
            <dd class="extraction-failure">{{ errorText(selected.error) || '抽帧失败' }}</dd>
            <template v-if="selected.run">
              <dt>批次</dt><dd><RunLink :run="selected.run" /></dd>
            </template>
            <dt>开始时间</dt><dd>{{ formatTime(selected.started) }}</dd> <dt>结束时间</dt
            ><dd>{{ formatTime(selected.finished) }}</dd> <dt>耗时</dt
            ><dd>{{ duration(selected.duration_ms) }}</dd>
          </dl>
          <div v-if="detailError" class="notice error" role="alert">
            {{ detailError }}<button @click="inspect(selected)">重试</button>
          </div>
          <span v-else-if="detailBusy" class="subtle" role="status">正在读取日志…</span>
          <details v-else-if="diagnostics" class="extraction-log">
            <summary>诊断日志<ChevronDown :size="16" /></summary>
            <pre class="extraction-diagnostics" tabindex="0">{{ diagnostics }}</pre>
          </details>
          <div v-if="copyError" class="notice error" role="alert">{{ copyError }}</div>
        </div>
      </ModalDialog></ModalTransition
    >
    <ModalTransition
      ><ClearRecordsDialog
        v-if="clearOpen"
        category="extraction"
        @close="clearOpen = false"
        @cleared="cleared"
    /></ModalTransition>
  </section>
</template>

<style scoped>
  .extraction-history {
    display: grid;
    gap: var(--space-18);
    min-width: 0;
  }
  .extraction-filters {
    flex-wrap: wrap;
    gap: var(--space-12);
  }
  .extraction-hint {
    margin: 0;
  }
  .extraction-hint span {
    margin-left: var(--space-8);
    color: var(--ink);
  }
  .extraction-group[aria-label='抽帧成功'] h2 {
    color: var(--palette-0e8a5c);
  }
  .extraction-group[aria-label='抽帧失败'] h2 {
    color: var(--tone-red-ink);
  }
  .extraction-table {
    table-layout: fixed;
    min-width: 1080px;
    width: 100%;
    font-size: var(--font-size-12);
    overflow-wrap: anywhere;
  }
  @container (width >= 1080px) {
    .extraction-table :is(th, td) {
      padding-inline: var(--space-14);
    }
    th.extraction-time {
      width: 104px;
    }
    th.extraction-duration,
    th.extraction-run,
    th.extraction-action {
      width: 92px;
    }
    th.extraction-folder {
      width: 16%;
    }
    th.extraction-outcome {
      width: 21%;
    }
  }
  .extraction-table .log-directory {
    min-width: 0;
    max-width: 100%;
  }
  .extraction-reason p {
    margin: 0 0 var(--space-6);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .extraction-failure {
    color: var(--tone-red-ink);
  }
  .extraction-log {
    border-top: 1px solid var(--line);
    padding-top: var(--space-10);
  }
  .extraction-log summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--tone-green-ink);
    font-size: var(--font-size-13);
    font-weight: var(--font-weight-500);
    min-height: var(--space-28);
    cursor: pointer;
  }
  .extraction-log summary::-webkit-details-marker {
    display: none;
  }
  .extraction-log[open] summary svg {
    transform: rotate(180deg);
  }
  @media (max-width: 600px) {
    .extraction-log summary {
      min-height: var(--control-touch-area);
    }
  }
  .extraction-diagnostics {
    margin: var(--space-8) 0 0;
    max-height: min(40dvh, 420px);
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface);
    padding: var(--space-16);
    border: 1px solid var(--line);
    border-radius: var(--radius-8);
    font-size: var(--font-size-12);
  }
  @media (max-width: 700px) {
    .extraction-filters > * {
      min-width: 0;
    }
    .extraction-filters .search-input {
      flex-basis: 100%;
    }
  }
</style>
