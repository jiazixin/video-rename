<script setup lang="ts">
  import { profileLabeler } from '../../lib/format/model';
  import RunLink from '../../components/RunLink.vue';
  import { queryChoice, queryInteger } from '../../app/use-route-state';

  import './usage.css';
  import { formatCount, formatPercent } from '../../lib/format/number';
  import { errorText } from '../../app/errors';
  import { useReportQuery, intervalNames, presets } from './report-query';
  import UsageEmpty from './UsageEmpty.vue';
  import PageNavigation from '../../components/PageNavigation.vue';
  import { computed, ref } from 'vue';
  import { RefreshCw, RotateCcw, ChevronRight } from '@lucide/vue';
  import { formatTime } from '../../lib/format/date';
  import { statusNames } from '../../app/labels';

  function statusName(status: string): string {
    return statusNames[status] || status;
  }
  import { type AnalysisBatch, type AnalysisReport } from '../../app/contracts';
  import SelectField from '../../components/SelectField.vue';
  import DateField from '../../components/DateField.vue';
  import StatusBadge from '../../components/StatusBadge.vue';
  import DateTime from '../../components/DateTime.vue';
  import AnalysisLine from './AnalysisLine.vue';
  import AnalysisHistogram from './AnalysisHistogram.vue';
  import AnalysisScatter from './AnalysisScatter.vue';
  import './analysis.css';
  const profile = ref(-1),
    source = ref(''),
    sort = ref<'recent' | 'duration' | 'size'>('recent');
  const {
    preset,
    fromDate,
    fromTime,
    toDate,
    toTime,
    page,
    report,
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
  } = useReportQuery<AnalysisReport>(
    '/runs/analytics',
    {
      profile: queryInteger(profile, { min: -1 }),
      source: queryChoice(source, ['', 'manual', 'scheduled']),
      sort: queryChoice(sort, ['recent', 'duration', 'size'])
    },
    () => ({
      profile: profile.value >= 0 ? profile.value : undefined,
      source: source.value,
      sort: sort.value
    })
  );
  const expandMetrics = window.innerWidth > 800;
  const durationRampSteps = 8;
  function batchProfile(b: AnalysisBatch) {
    if (b.task === 'extract') return '抽帧';
    if (b.profile_id === 0) return '仅改名';
    return b.profile_title || `配置 #${b.profile_id}`;
  }
  function duration(ms: number) {
    if (!ms) return '—';
    const s = ms / 1000;
    if (s < 60) return `${s < 10 ? Math.round(s * 10) / 10 : Math.round(s)}s`;
    const total = Math.floor(s),
      d = Math.floor(total / 86400),
      h = Math.floor((total % 86400) / 3600),
      m = Math.floor((total % 3600) / 60);
    if (d) return `${d}d${h}h`;
    if (h) return `${h}h${String(m).padStart(2, '0')}m`;
    return `${m}m${String(total % 60).padStart(2, '0')}s`;
  }
  function rate(n: number) {
    return n >= 100 ? formatCount(Math.round(n)) : `${Math.round(n * 10) / 10}`;
  }
  function reset() {
    resetPeriod();
    profile.value = -1;
    source.value = '';
    sort.value = 'recent';
  }
  const totals = computed(() => report.value?.totals);
  const terminal = computed(() => {
    const t = totals.value;
    return t ? t.completed + t.partial_failure + t.failed_batches + t.cancelled + t.interrupted : 0;
  });
  const attempted = computed(() => {
    const t = totals.value;
    return t ? t.done + t.failed : 0;
  });
  const outcomes = computed(() => {
    const t = totals.value;
    return t ? t.done + t.skipped + t.failed : 0;
  });
  const finishedBatches = computed(() =>
    report.value ? report.value.trend.reduce((sum, b) => sum + b.finished_batches, 0) : 0
  );
  const profileLabel = computed(() => profileLabeler(latest.value?.options.profiles || []));
  const profileOptions = computed(() => [
    { value: -1, label: '全部配置' },
    ...(latest.value?.options.profiles.map((p) => ({
      value: p.id,
      label: p.id === 0 ? '无模型配置（抽帧或仅改名）' : profileLabel.value(p)
    })) || [])
  ]);
  const totalPages = computed(() =>
    report.value
      ? Math.max(1, Math.ceil(report.value.batches.total / report.value.batches.limit))
      : 1
  );
  // Duration band codes sent by the server.
  const bandLabels: Record<string, string> = {
    under_5s: '5 秒内',
    '5s_15s': '5–15 秒',
    '15s_30s': '15–30 秒',
    '30s_60s': '30–60 秒',
    '1m_2m': '1–2 分钟',
    '2m_5m': '2–5 分钟',
    '5m_10m': '5–10 分钟',
    over_10m: '10 分钟以上'
  };
  const durationBands = computed(() =>
    (report.value?.distribution || []).map((band, i) => ({
      ...band,
      label: bandLabels[band.label] ?? band.label,
      tone: `duration-${(i % durationRampSteps) + 1}`
    }))
  );
  function bucketHours(bucket: { from: string; to: string }) {
    return Math.max((Date.parse(bucket.to) - Date.parse(bucket.from)) / 3600_000, 1 / 3600);
  }
  const batchDurationSeries = computed(() => [
    {
      name: '平均批次耗时',
      tone: 'line',
      values: (report.value?.trend || []).map((b) => (b.finished_batches ? b.avg_batch_ms : null))
    }
  ]);
  const outcomeSeries = computed(() => [
    {
      name: '成功',
      tone: 'done',
      values: (report.value?.trend || []).map((b) => b.done)
    },
    {
      name: '跳过',
      tone: 'skipped',
      values: (report.value?.trend || []).map((b) => b.skipped)
    },
    {
      name: '失败',
      tone: 'failed',
      values: (report.value?.trend || []).map((b) => b.failed)
    }
  ]);
  const throughputSeries = computed(() => [
    {
      name: '吞吐',
      tone: 'line',
      values: (report.value?.trend || []).map(
        (b) => (b.done + b.skipped + b.failed) / bucketHours(b)
      )
    }
  ]);
  const totalFailures = computed(() =>
    report.value ? report.value.failures.reduce((sum, f) => sum + f.count, 0) : 0
  );
  const hasBatches = computed(() => !!totals.value && totals.value.batches > 0);
  const noSamples = computed(() => {
    const data = report.value;
    if (!data) return false;
    return (
      !Object.values(data.totals).some(Boolean) &&
      !data.batches.total &&
      !data.batches.items.length &&
      !data.trend.some((b) => b.done || b.skipped || b.failed || b.finished_batches) &&
      !data.distribution.some((b) => b.count) &&
      !data.failures.length &&
      !data.batch_failures.length &&
      !data.scatter.length &&
      !data.profiles.length
    );
  });
  const nextSorts = { recent: 'duration', duration: 'size', size: 'recent' } as const;
  const sortNames = { recent: '按时间排序', duration: '按耗时排序', size: '按规模排序' } as const;
  function cycleSort() {
    sortBatches(sort, nextSorts[sort.value]);
  }
</script>
<template>
  <div class="analysis">
    <div v-if="error && !sorting" role="alert" class="notice error"
      >{{ error }}<span v-if="lastRead">刷新失败，仍显示 {{ lastRead }} 的结果。</span
      ><button @click="load()">重试</button></div
    >
    <div class="usage-filters">
      <div class="filterbar log-filters">
        <SelectField v-model="preset" label="时间范围" :options="presets" />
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
        <span class="filter-spacer" />
        <button v-if="preset !== 'custom'" @click="refresh"
          ><RefreshCw :size="14" :class="{ spin: loading }" />刷新</button
        >
        <button class="text-button" @click="reset"><RotateCcw :size="14" />重置</button>
      </div>
    </div>
    <p v-if="preset === 'custom'" class="help report-period-help"
      >只选日期时包含整个结束日。填写结束时刻时不含该时刻。<span
        v-if="!report && !validation && !error && !loading"
        >请选择起止日期后点击查询。</span
      ></p
    >
    <p v-if="validation" role="alert" class="notice error">{{ validation }}</p>
    <UsageEmpty v-if="noSamples && !loading && !error" :range="rangeText" />
    <template v-else-if="report && !noSamples">
      <p class="help usage-notes analysis-period">
        {{ rangeText }} · 每{{ intervalNames[report.range.interval] || report.range.interval }}汇总
        · {{ report.range.timezone }}
      </p>
      <div class="analysis-kpis" role="list" aria-label="运行指标">
        <div class="usage-kpi" role="listitem"
          ><span>批次成功率</span
          ><strong>{{ formatPercent(totals?.completed || 0, terminal) }}</strong
          ><small>{{ totals?.completed || 0 }} / {{ terminal }} 个终态批次</small></div
        >
        <div class="usage-kpi" role="listitem"
          ><span>项目成功率</span><strong>{{ formatPercent(totals?.done || 0, attempted) }}</strong
          ><small>{{ totals?.done || 0 }} / {{ attempted }} 个已处理项</small></div
        >
        <div class="usage-kpi" role="listitem"
          ><span>平均批次耗时</span><strong>{{ duration(totals?.avg_batch_ms || 0) }}</strong
          ><small>{{ finishedBatches }} 个已结束批次</small></div
        >
        <div class="usage-kpi" role="listitem"
          ><span>失败率</span><strong>{{ formatPercent(totals?.failed || 0, attempted) }}</strong
          ><small>{{ totals?.failed || 0 }} 项失败</small></div
        >
      </div>
      <details class="analysis-more" :open="expandMetrics">
        <summary>处理效率、跳过与取消</summary>
        <div class="analysis-secondary" role="list" aria-label="补充指标">
          <div class="usage-kpi" role="listitem"
            ><span>吞吐</span><strong>{{ rate(totals?.throughput_per_hour || 0) }}</strong
            ><small>个 / 小时 · 区间内 {{ outcomes }} 项</small></div
          >
          <div class="usage-kpi" role="listitem"
            ><span>平均处理耗时</span><strong>{{ duration(totals?.avg_item_ms || 0) }}</strong
            ><small
              >{{ totals?.timed_items || 0 }} 个计时样本<template
                v-if="totals && !totals.timed_items && totals.done + totals.failed > 0"
              >
                · 升级前的批次无逐项耗时</template
              ></small
            ></div
          >
          <div class="usage-kpi" role="listitem"
            ><span>P50 处理耗时</span><strong>{{ duration(totals?.p50_item_ms || 0) }}</strong
            ><small>逐项耗时中位数</small></div
          >
          <div class="usage-kpi" role="listitem"
            ><span>P95 处理耗时</span><strong>{{ duration(totals?.p95_item_ms || 0) }}</strong
            ><small>逐项耗时 95 分位</small></div
          >
          <div class="usage-kpi" role="listitem"
            ><span>跳过率</span><strong>{{ formatPercent(totals?.skipped || 0, outcomes) }}</strong
            ><small>{{ totals?.skipped || 0 }} 项跳过</small></div
          >
          <div class="usage-kpi" role="listitem"
            ><span>取消批次</span><strong>{{ totals?.cancelled || 0 }}</strong
            ><small
              ><template v-if="totals?.interrupted">另有中断 {{ totals.interrupted }} 个</template
              ><template v-else>区间内已取消批次</template></small
            ></div
          >
        </div>
        <p class="help">批次耗时从实际开始算到结束。逐项耗时只统计有计时数据的项目。</p>
      </details>
      <div class="usage-stack">
        <div class="panel" role="region" aria-label="失败分析">
          <div class="panel-toolbar"
            ><h2>失败分析</h2
            ><span class="subtle"
              >{{ totals?.failed || 0 }} 项失败 ·
              {{ report.batch_failures.length }} 类批次错误</span
            ></div
          >
          <div
            v-if="report.failures.length || report.batch_failures.length"
            class="analysis-failures"
          >
            <div
              v-for="f in report.failures"
              :key="JSON.stringify(f.error)"
              class="analysis-failure"
            >
              <div class="usage-model-head"
                ><strong :title="errorText(f.error)">{{
                  errorText(f.error) || '未提供失败原因'
                }}</strong
                ><span
                  >{{ formatCount(f.count) }} 次 · {{ formatPercent(f.count, totalFailures) }}</span
                ></div
              >
              <div class="usage-bar-track"
                ><div
                  class="usage-bar"
                  :style="{
                    width: `${totalFailures ? Math.max(1.5, (f.count / totalFailures) * 100) : 0}%`
                  }"
              /></div>
              <small class="subtle">最近发生 {{ formatTime(f.last_at) }}</small>
            </div>
            <template v-if="report.batch_failures.length">
              <h3 class="analysis-subhead">批次级失败原因</h3>
              <div
                v-for="f in report.batch_failures"
                :key="JSON.stringify(f.error)"
                class="analysis-failure"
              >
                <div class="usage-model-head"
                  ><strong :title="errorText(f.error)">{{
                    errorText(f.error) || '未提供失败原因'
                  }}</strong
                  ><span
                    >{{ formatCount(f.count) }} 个批次 · 最近 {{ formatTime(f.last_at) }}</span
                  ></div
                >
              </div>
            </template>
          </div>
          <div v-else class="empty compact">区间内没有失败记录</div>
        </div>
        <div class="panel" role="region" aria-label="批次耗时趋势">
          <div class="panel-toolbar"
            ><h2>批次耗时趋势</h2
            ><span class="subtle">{{ finishedBatches ? '' : '暂无数据' }}</span></div
          >
          <div class="usage-trend-wrap" :class="{ refreshing: loading }"
            ><AnalysisLine
              :series="batchDurationSeries"
              :buckets="report.trend"
              :interval="report.range.interval"
              duration-axis
              :format="duration"
              label="批次耗时趋势"
              empty-text="区间内没有已结束的批次"
          /></div>
          <details class="usage-table-toggle">
            <summary>数据表</summary>
            <div class="table-scroll" tabindex="0"
              ><table class="usage-trend-table">
                <thead
                  ><tr><th>时间段</th><th>结束批次</th><th>平均耗时</th></tr></thead
                >
                <tbody
                  ><tr v-for="b in report.trend" :key="b.from"
                    ><td class="date-cell"
                      ><span class="date-time-range"
                        ><DateTime :value="b.from" /><span>至</span
                        ><DateTime :value="b.to" /></span></td
                    ><td>{{ b.finished_batches || '—' }}</td
                    ><td>{{ b.avg_batch_ms ? duration(b.avg_batch_ms) : '—' }}</td></tr
                  ></tbody
                >
              </table></div
            >
          </details>
        </div>
        <div class="panel" role="region" aria-label="处理结果趋势">
          <div class="panel-toolbar"
            ><h2>处理结果趋势</h2><span class="subtle">{{ outcomes ? '' : '暂无数据' }}</span></div
          >
          <div class="usage-trend-wrap" :class="{ refreshing: loading }"
            ><AnalysisLine
              :series="outcomeSeries"
              :buckets="report.trend"
              :interval="report.range.interval"
              :format="(v: number) => `${formatCount(v)} 项`"
              label="处理结果趋势"
              empty-text="区间内没有处理记录"
          /></div>
          <details class="usage-table-toggle">
            <summary>数据表</summary>
            <div class="table-scroll" tabindex="0"
              ><table class="usage-trend-table">
                <thead
                  ><tr><th>时间段</th><th>成功</th><th>跳过</th><th>失败</th></tr></thead
                >
                <tbody
                  ><tr v-for="b in report.trend" :key="b.from"
                    ><td class="date-cell"
                      ><span class="date-time-range"
                        ><DateTime :value="b.from" /><span>至</span
                        ><DateTime :value="b.to" /></span></td
                    ><td>{{ formatCount(b.done) }}</td
                    ><td>{{ formatCount(b.skipped) }}</td
                    ><td>{{ formatCount(b.failed) }}</td></tr
                  ></tbody
                >
              </table></div
            >
          </details>
        </div>
        <div class="analysis-duo">
          <div class="panel" role="region" aria-label="吞吐趋势">
            <div class="panel-toolbar"
              ><h2>吞吐趋势</h2><span class="subtle">{{ outcomes ? '' : '暂无数据' }}</span></div
            >
            <div class="usage-trend-wrap" :class="{ refreshing: loading }"
              ><AnalysisLine
                :series="throughputSeries"
                :buckets="report.trend"
                :interval="report.range.interval"
                :format="(v: number) => `${rate(v)} 个/小时`"
                label="吞吐趋势"
                empty-text="区间内没有处理记录"
            /></div>
            <details class="usage-table-toggle">
              <summary>数据表</summary>
              <div class="table-scroll" tabindex="0"
                ><table class="usage-trend-table">
                  <thead
                    ><tr><th>时间段</th><th>处理项</th><th>吞吐</th></tr></thead
                  >
                  <tbody
                    ><tr v-for="b in report.trend" :key="b.from"
                      ><td class="date-cell"
                        ><span class="date-time-range"
                          ><DateTime :value="b.from" /><span>至</span
                          ><DateTime :value="b.to" /></span></td
                      ><td>{{ formatCount(b.done + b.skipped + b.failed) }}</td
                      ><td
                        >{{ rate((b.done + b.skipped + b.failed) / bucketHours(b)) }} 个/小时</td
                      ></tr
                    ></tbody
                  >
                </table></div
              >
            </details>
          </div>
          <div class="panel" role="region" aria-label="耗时分布">
            <div class="panel-toolbar"
              ><h2>耗时分布</h2
              ><span class="subtle">{{ totals?.timed_items ? '' : '暂无数据' }}</span></div
            >
            <div class="usage-trend-wrap" :class="{ refreshing: loading }"
              ><AnalysisHistogram :bands="durationBands"
            /></div>
          </div>
        </div>
        <div class="panel" role="region" aria-label="模型配置性能比较">
          <div class="panel-toolbar"
            ><h2>模型配置性能比较</h2><span class="subtle">仅命名批次 · 按批次数量排序</span></div
          >
          <div v-if="report.profiles.length" class="table-scroll usage-ledger" tabindex="0"
            ><table class="batch-report profile-comparison">
              <thead
                ><tr
                  ><th>配置</th><th>模型</th><th>批次</th><th>项目成功率</th><th>平均处理耗时</th
                  ><th>P50</th><th>P95</th><th>吞吐</th></tr
                ></thead
              >
              <tbody
                ><tr v-for="p in report.profiles" :key="p.id">
                  <td data-caption="配置"
                    ><strong :title="[p.provider, p.protocol].filter(Boolean).join(' · ')">{{
                      p.title || `配置 #${p.id}`
                    }}</strong></td
                  >
                  <td data-caption="模型" data-wide
                    ><span
                      class="table-model"
                      :title="[p.provider, p.protocol, p.model].filter(Boolean).join(' · ')"
                      >{{ p.model || '未记录模型' }}</span
                    ></td
                  >
                  <td data-caption="批次">{{ formatCount(p.batches) }}</td>
                  <td data-caption="项目成功率" data-emphasis="lead"
                    >{{ formatPercent(p.done, p.done + p.failed)
                    }}<small class="subtle"> · {{ p.done + p.skipped + p.failed }} 项</small></td
                  >
                  <td data-caption="平均处理耗时">{{ duration(p.avg_item_ms) }}</td>
                  <td data-caption="P50">{{ duration(p.p50_item_ms) }}</td>
                  <td data-caption="P95">{{ duration(p.p95_item_ms) }}</td>
                  <td data-caption="吞吐">{{ rate(p.throughput_per_hour) }} 个/小时</td>
                </tr></tbody
              >
            </table></div
          >
          <div v-else class="empty compact">区间内没有可比较的命名批次</div>
        </div>
        <div class="panel" role="region" aria-label="批次大小 vs 耗时">
          <div class="panel-toolbar"
            ><h2>批次大小 vs 耗时</h2
            ><span class="subtle">最多展示最近 {{ report.scatter.length }} 个批次</span></div
          >
          <div class="usage-trend-wrap" :class="{ refreshing: loading }"
            ><AnalysisScatter
              :points="report.scatter"
              :format-ms="duration"
              :status-name="statusName"
          /></div>
        </div>
        <div class="panel" role="region" aria-label="批次明细">
          <div class="panel-toolbar usage-detail-toolbar">
            <h2>批次明细</h2>
            <div class="usage-detail-tools">
              <button
                ref="sortButton"
                class="table-sort"
                :class="{ active: sort !== 'recent' }"
                @click="cycleSort"
                >{{ sortNames[sort] }}</button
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
            ><table class="batch-report analysis-detail">
              <thead
                ><tr
                  ><th>批次</th><th>状态</th><th>来源</th><th>模型</th><th>目标</th><th>成功</th
                  ><th>跳过</th><th>失败</th><th>开始时间</th><th>耗时</th><th>平均单项</th></tr
                ></thead
              >
              <tbody
                ><tr v-for="b in report.batches.items" :key="b.id">
                  <td
                    ><RunLink :run="b.id" /><small class="run-source">{{
                      batchProfile(b)
                    }}</small></td
                  >
                  <td
                    ><StatusBadge :status="b.status">{{
                      statusNames[b.status] || b.status
                    }}</StatusBadge></td
                  >
                  <td data-caption="来源" class="subtle">{{
                    b.source === 'manual' ? '手动' : '自动计划'
                  }}</td>
                  <td data-caption="模型" data-wide
                    ><span
                      class="table-model"
                      :title="
                        b.task === 'extract' || b.profile_id === 0
                          ? '此批次不调用模型'
                          : [b.provider, b.protocol, b.model].filter(Boolean).join(' · ')
                      "
                      >{{
                        b.task === 'extract' || b.profile_id === 0
                          ? '不使用模型'
                          : b.model || '未记录模型'
                      }}</span
                    ></td
                  >
                  <td data-caption="目标">{{ formatCount(b.discovered) }}</td>
                  <td data-caption="成功">{{ formatCount(b.done) }}</td>
                  <td data-caption="跳过" class="subtle">{{ formatCount(b.skipped) }}</td>
                  <td
                    data-caption="失败"
                    data-emphasis="lead"
                    :class="{ 'error-text': b.failed > 0 }"
                    >{{ formatCount(b.failed) }}</td
                  >
                  <td data-caption="开始时间" class="subtle date-cell"
                    ><DateTime :value="b.started || b.created"
                  /></td>
                  <td data-caption="耗时" data-emphasis="second">{{ duration(b.duration_ms) }}</td>
                  <td data-caption="平均单项" class="subtle">{{ duration(b.avg_item_ms) }}</td>
                </tr></tbody
              >
            </table></div
          >
          <div v-else class="empty compact">{{
            hasBatches ? '当前页没有批次' : '区间内没有批次记录'
          }}</div>
        </div>
      </div>
    </template>
    <div v-else-if="loading" class="panel empty"
      ><RefreshCw :size="22" class="spin" /><h2>正在统计批次性能…</h2></div
    >
  </div>
</template>
