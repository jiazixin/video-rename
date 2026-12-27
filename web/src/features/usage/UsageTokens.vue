<script setup lang="ts">
  import { vHoldHeight, vKeepPageVisible } from '../../lib/motion/pagination';
  import { profileLabeler } from '../../lib/format/model';
  import RunLink from '../../components/RunLink.vue';
  import { queryText, queryChoice, queryInteger } from '../../app/use-route-state';

  import { formatCompact, formatCount, formatPercent } from '../../lib/format/number';
  import { useReportQuery, intervalNames, presets } from './report-query';
  import UsageEmpty from './UsageEmpty.vue';
  import PageNavigation from '../../components/PageNavigation.vue';
  import { computed, ref, useTemplateRef, watch } from 'vue';
  import { RefreshCw, RotateCcw, ChevronRight } from '@lucide/vue';
  import { statusNames } from '../../app/labels';
  import { type UsageReport } from '../../app/contracts';
  import SelectField from '../../components/SelectField.vue';
  import DateField from '../../components/DateField.vue';
  import StatusBadge from '../../components/StatusBadge.vue';
  import DateTime from '../../components/DateTime.vue';
  import UsageTrend from './UsageTrend.vue';
  import './usage.css';
  const model = ref(''),
    profile = ref(0),
    source = ref(''),
    run = ref(0),
    sort = ref<'tokens' | 'recent'>('tokens');
  const {
    preset,
    fromDate,
    fromTime,
    toDate,
    toTime,
    page,
    report: result,
    sorting,
    paging,
    pageError,
    sortBatches,
    retrySort,
    latest,
    rangeText,
    loading,
    lastRead,
    error,
    validation,
    refresh,
    resetPeriod,
    load
  } = useReportQuery<UsageReport>(
    '/usage/analytics',
    {
      profile: queryInteger(profile, { min: -1 }),
      source: queryChoice(source, ['', 'manual', 'scheduled']),
      sort: queryChoice(sort, ['tokens', 'recent']),
      model: queryText(model),
      run: queryInteger(run)
    },
    () => ({
      model: model.value,
      profile: profile.value || undefined,
      source: source.value,
      run: run.value || undefined,
      sort: sort.value
    })
  );
  function reset() {
    resetPeriod();
    model.value = '';
    profile.value = 0;
    source.value = '';
    run.value = 0;
    sort.value = 'tokens';
  }
  function cycleSort() {
    sortBatches(sort, sort.value === 'tokens' ? 'recent' : 'tokens');
  }
  const clearRunButton = useTemplateRef<HTMLButtonElement>('clearRunButton');
  const resetButton = useTemplateRef<HTMLButtonElement>('resetButton');
  const selecting = ref(0);
  // Keep the keyed trigger and its layout, but hide the previous filter's figures.
  const switchingRun = computed(
    () => selecting.value === run.value && !!run.value && loading.value && !result.value
  );
  const report = computed(() => (switchingRun.value ? latest.value : result.value));
  function focusBatch(id: number) {
    if (switchingRun.value) return;
    if (run.value === id) {
      if (page.value !== 1) void load(false, 1);
      return;
    }
    selecting.value = id;
    run.value = id;
    page.value = 1;
  }
  function clearRun() {
    resetButton.value?.focus({ preventScroll: true });
    run.value = 0;
  }
  watch(loading, (busy) => {
    if (busy || !selecting.value) return;
    if (
      document.activeElement?.matches('[data-selected-run]') &&
      !result.value?.top_batches.some((batch) => batch.id === selecting.value)
    ) {
      clearRunButton.value?.focus({ preventScroll: true });
    }
    selecting.value = 0;
  });
  function selectModel(value: string | number) {
    model.value = String(value);
    const selected = latest.value?.options.profiles.find((p) => p.id === profile.value);
    if (model.value && selected && !selected.model_keys.includes(model.value)) profile.value = 0;
  }
  const totals = computed(() => report.value?.totals);
  const average = computed(() =>
    totals.value && totals.value.records ? totals.value.tokens / totals.value.records : 0
  );
  const modelOptions = computed(() => [
    { value: '', label: '全部模型' },
    ...(latest.value?.options.models.map((m) => ({
      value: m.key,
      label: m.model || '未记录模型'
    })) || [])
  ]);
  const profileOptions = computed(() => {
    const profiles = latest.value?.options.profiles || [];
    const profileLabel = profileLabeler(profiles);
    return [
      { value: 0, label: '全部配置' },
      ...profiles
        .filter((p) => !model.value || p.model_keys.includes(model.value))
        .map((p) => ({
          value: p.id,
          label: profileLabel(p)
        }))
    ];
  });
  const visibleModels = computed(() => (report.value ? report.value.models.slice(0, 8) : []));
  const restModels = computed(() => (report.value ? report.value.models.slice(8) : []));
  const totalPages = computed(() =>
    report.value
      ? Math.max(1, Math.ceil(report.value.batches.total / report.value.batches.limit))
      : 1
  );
  const noSamples = computed(() => {
    const data = report.value;
    if (!data) return false;
    return (
      !Object.values(data.totals).some(Boolean) &&
      !data.batches.total &&
      !data.batches.items.length &&
      !data.trend.some((b) => b.tokens || b.records || b.estimated_records) &&
      !data.models.length &&
      !data.profiles.length &&
      !data.sources.length &&
      !data.top_batches.length
    );
  });
  const hasData = computed(() => !!totals.value && totals.value.records > 0);
</script>
<template>
  <div
    v-hold-height.viewport="!!run && !!report && !noSamples"
    v-keep-page-visible="switchingRun"
    :class="{ 'usage-switching-run': switchingRun }"
  >
    <div v-if="error && !sorting" role="alert" class="notice error"
      >{{ error }}<span v-if="lastRead">刷新失败，仍显示 {{ lastRead }} 的结果。</span
      ><button @click="load()">重试</button></div
    >
    <div class="usage-filters">
      <div class="filterbar log-filters">
        <SelectField v-model="preset" label="时间范围" :options="presets" />
        <SelectField
          :model-value="model"
          label="模型"
          :options="modelOptions"
          @update:model-value="selectModel"
        />
        <SelectField v-model="profile" label="模型配置" :options="profileOptions" />
        <SelectField
          v-model="source"
          label="运行来源"
          :options="[
            { value: '', label: '全部来源' },
            { value: 'manual', label: '手动运行' },
            { value: 'scheduled', label: '自动计划' }
          ]"
        />
        <template v-if="preset === 'custom'">
          <DateField v-model="fromDate" label="起始日期" />
          <input v-model="fromTime" type="time" aria-label="起始时刻" />
          <DateField v-model="toDate" label="结束日期" />
          <input v-model="toTime" type="time" aria-label="结束时刻" />
          <button class="primary" @click="refresh"><ChevronRight :size="14" />查询</button>
        </template>
        <span v-if="run" class="usage-run-chip"
          >批次 #{{ run
          }}<button ref="clearRunButton" aria-label="清除批次筛选" @click="clearRun"
            >×</button
          ></span
        >
        <span class="filter-spacer" />
        <button v-if="preset !== 'custom'" @click="refresh"
          ><RefreshCw :size="14" :class="{ spin: loading }" />刷新</button
        >
        <button ref="resetButton" class="text-button" @click="reset"
          ><RotateCcw :size="14" />重置</button
        >
      </div>
    </div>
    <p v-if="preset === 'custom'" class="help report-period-help"
      >只选日期时包含整个结束日。填写结束时刻时不含该时刻。<span
        v-if="!report && !validation && !error && !loading"
        >请选择起止日期后点击查询。</span
      ></p
    >
    <p v-if="validation" role="alert" class="notice error">{{ validation }}</p>
    <UsageEmpty v-if="noSamples && !loading && !error" :range="rangeText" tokens />
    <template v-else-if="report && !noSamples">
      <div class="usage-kpis" role="list" aria-label="用量概览">
        <div class="usage-kpi" role="listitem"
          ><span>累计 token</span><strong>{{ formatCompact(totals?.tokens || 0) }}</strong
          ><small>{{ formatCount(totals?.tokens || 0) }}</small></div
        >
        <div class="usage-kpi" role="listitem"
          ><span>已记录请求</span><strong>{{ formatCount(totals?.records || 0) }}</strong
          ><small v-if="totals?.estimated_records"
            >含粗估 {{ formatCount(totals.estimated_records) }} 条</small
          ><small v-else>全部来自模型 usage</small></div
        >
        <div class="usage-kpi" role="listitem"
          ><span>涉及批次</span><strong>{{ formatCount(totals?.batches || 0) }}</strong
          ><small>区间内有记录的批次</small></div
        >
        <div class="usage-kpi" role="listitem"
          ><span>平均每请求</span><strong>{{ formatCompact(Math.round(average)) }}</strong
          ><small>{{ formatCount(Math.round(average)) }} token / 条</small></div
        >
      </div>
      <p class="help usage-notes">
        {{ rangeText }} · 按{{
          intervalNames[report.range.interval] || report.range.interval
        }}分桶（{{ report.range.timezone }}）。 文字粗估不含图片
        token；未记录的内部重试和模型测试不计入。
      </p>
      <div class="usage-stack">
        <div class="panel" role="region" aria-label="消耗趋势">
          <div class="panel-toolbar"
            ><h2>消耗趋势</h2><span class="subtle">{{ hasData ? '' : '暂无数据' }}</span></div
          >
          <div class="usage-trend-wrap" :class="{ refreshing: loading }"
            ><UsageTrend :buckets="report.trend" :interval="report.range.interval"
          /></div>
          <details class="usage-table-toggle">
            <summary>数据表</summary>
            <div class="table-scroll" tabindex="0"
              ><table class="usage-trend-table">
                <thead
                  ><tr><th>时间段</th><th>token</th><th>请求</th><th>粗估</th></tr></thead
                >
                <tbody
                  ><tr v-for="b in report.trend" :key="b.from"
                    ><td class="date-cell"
                      ><span class="date-time-range"
                        ><DateTime :value="b.from" /><span>至</span
                        ><DateTime :value="b.to" /></span></td
                    ><td>{{ formatCount(b.tokens) }}</td
                    ><td>{{ formatCount(b.records) }}</td
                    ><td>{{ b.estimated_records || '—' }}</td></tr
                  ></tbody
                >
              </table></div
            >
          </details>
        </div>
        <div class="panel" role="region" aria-label="模型用量对比">
          <div class="panel-toolbar"
            ><h2>模型用量对比</h2
            ><span v-if="report.sources.length" class="subtle">{{
              report.sources
                .map(
                  (s) =>
                    `${s.key === 'manual' ? '手动' : '自动计划'} ${formatCompact(s.tokens)} token（${s.batches} 批）`
                )
                .join(' · ')
            }}</span></div
          >
          <div v-if="visibleModels.length" class="usage-models" role="list" aria-label="模型用量">
            <div v-for="m in visibleModels" :key="m.key" class="usage-model" role="listitem">
              <div class="usage-model-head"
                ><strong :title="[m.provider, m.protocol].filter(Boolean).join(' · ')">{{
                  m.model || '未记录模型'
                }}</strong
                ><span
                  >{{ formatCompact(m.tokens) }} token · {{ formatCount(m.records) }} 条 · 平均
                  {{ formatCompact(Math.round(m.tokens / Math.max(m.records, 1))) }}</span
                ></div
              >
              <div class="usage-bar-track"
                ><div
                  class="usage-bar"
                  :style="{
                    width: `${totals?.tokens ? Math.max(1.5, (m.tokens / totals.tokens) * 100) : 0}%`
                  }"
              /></div>
              <small class="subtle"
                >占区间总量 {{ formatPercent(m.tokens, totals?.tokens || 0, '0.0%')
                }}<template v-if="m.provider">
                  · {{ m.provider }} / {{ m.protocol }}</template
                ></small
              >
            </div>
            <p v-if="restModels.length" class="help"
              >其余 {{ restModels.length }} 个模型合计
              {{ formatCompact(restModels.reduce((sum, m) => sum + m.tokens, 0)) }} token。</p
            >
          </div>
          <div v-else class="empty compact">区间内没有模型用量记录</div>
        </div>
        <div class="panel" role="region" aria-label="高消耗批次">
          <div class="panel-toolbar"
            ><h2>高消耗批次</h2><span class="subtle">按区间内 token 排序</span></div
          >
          <div v-if="report.top_batches.length" class="table-scroll usage-ledger" tabindex="0"
            ><table class="batch-report top-usage">
              <thead
                ><tr
                  ><th>批次</th><th>模型</th><th>配置</th><th>来源</th><th>区间 token</th
                  ><th>占比</th><th>累计 token</th><th>操作</th></tr
                ></thead
              >
              <tbody
                ><tr v-for="b in report.top_batches" :key="b.id">
                  <td><RunLink :run="b.id" /></td>
                  <td data-caption="模型" data-wide
                    ><span
                      class="table-model"
                      :title="[b.provider, b.protocol, b.model].filter(Boolean).join(' · ')"
                      >{{ b.model || '未记录模型' }}</span
                    ></td
                  >
                  <td data-caption="配置" data-wide class="subtle">{{
                    b.profile_title || `配置 #${b.profile_id}`
                  }}</td>
                  <td data-caption="来源" class="subtle">{{
                    b.source === 'manual' ? '手动' : '自动计划'
                  }}</td>
                  <td data-caption="区间 token" data-emphasis="lead" class="run-tokens">{{
                    formatCompact(b.tokens)
                  }}</td>
                  <td data-caption="占比" class="subtle">{{
                    formatPercent(b.tokens, totals?.tokens || 0, '0.0%')
                  }}</td>
                  <td
                    data-caption="累计 token"
                    class="subtle run-tokens"
                    :title="`批次累计 ${formatCount(b.lifetime_tokens)} token / ${b.lifetime_records} 条`"
                    >{{ formatCompact(b.lifetime_tokens) }}</td
                  >
                  <td
                    ><button
                      class="text-button"
                      :data-selected-run="switchingRun && b.id === selecting ? '' : undefined"
                      :aria-disabled="switchingRun || undefined"
                      @click="focusBatch(b.id)"
                      >{{ switchingRun && b.id === selecting ? '正在筛选…' : '仅看此批次' }}</button
                    ></td
                  >
                </tr></tbody
              >
            </table></div
          >
          <div v-else class="empty compact">区间内没有批次用量记录</div>
        </div>
        <div class="panel" role="region" aria-label="批次明细">
          <div class="panel-toolbar usage-detail-toolbar">
            <h2>批次明细</h2>
            <div class="usage-detail-tools">
              <button
                ref="sortButton"
                class="table-sort"
                :class="{ active: sort !== 'tokens' }"
                @click="cycleSort"
                >{{ sort === 'tokens' ? '按用量排序' : '按时间排序' }}</button
              >
              <span v-if="sorting && !error" role="status" class="subtle">正在排序…</span>
              <span v-else-if="!sorting" class="subtle"
                >共 {{ report.batches.total }} 个批次 · 第 {{ page }} / {{ totalPages }} 页</span
              >
              <PageNavigation
                :page="page"
                :total-pages="totalPages"
                :disabled="loading || sorting"
                :request-error="pageError"
                @change="load(false, $event)"
              />
            </div>
          </div>
          <div v-if="sorting && error" role="alert" class="notice error"
            >{{ error }}<button @click="retrySort">重试</button></div
          >
          <div
            v-else-if="report.batches.items.length"
            class="table-scroll usage-ledger"
            tabindex="0"
            :inert="sorting || paging"
            ><table class="batch-report token-detail">
              <thead
                ><tr
                  ><th>批次</th><th>模型</th><th>来源</th><th>状态</th><th>请求</th
                  ><th>区间 token</th><th>累计 token</th><th>最近记录</th></tr
                ></thead
              >
              <tbody
                ><tr v-for="b in report.batches.items" :key="b.id">
                  <td
                    ><RunLink :run="b.id" /><small class="run-source">{{
                      b.profile_title || `配置 #${b.profile_id}`
                    }}</small></td
                  >
                  <td data-caption="模型" data-wide
                    ><span
                      class="table-model"
                      :title="[b.provider, b.protocol, b.model].filter(Boolean).join(' · ')"
                      >{{ b.model || '未记录模型' }}</span
                    ></td
                  >
                  <td data-caption="来源" class="subtle">{{
                    b.source === 'manual' ? '手动' : '自动计划'
                  }}</td>
                  <td
                    ><StatusBadge :status="b.status">{{
                      statusNames[b.status] || b.status
                    }}</StatusBadge></td
                  >
                  <td data-caption="请求">{{ formatCount(b.records) }}</td>
                  <td
                    data-caption="区间 token"
                    data-emphasis="lead"
                    class="run-tokens"
                    :title="formatCount(b.tokens)"
                    >{{ formatCompact(b.tokens) }}</td
                  >
                  <td
                    data-caption="累计 token"
                    class="subtle run-tokens"
                    :title="`批次累计 ${formatCount(b.lifetime_tokens)} token / ${b.lifetime_records} 条`"
                    >{{ formatCompact(b.lifetime_tokens) }}</td
                  >
                  <td data-caption="最近记录" class="subtle date-cell"
                    ><DateTime :value="b.last_recorded_at"
                  /></td> </tr
              ></tbody> </table
          ></div>
          <div v-else class="empty compact">当前筛选没有批次用量记录</div>
        </div>
      </div>
    </template>
    <div v-else-if="loading" class="panel empty"
      ><RefreshCw :size="22" class="spin" /><h2>正在统计用量…</h2></div
    >
  </div>
</template>
