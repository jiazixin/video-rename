<script setup lang="ts">
  import {
    durationScale,
    measuredSegments,
    niceCeil,
    stepActive,
    spacedLabels,
    timeAxisLabel
  } from './chart-scale';
  import { formatClock, formatTime } from '../../lib/format/date';
  import { formatCompact } from '../../lib/format/number';
  import { computed, onMounted, onUnmounted, ref } from 'vue';
  type LineSeries = {
    name: string;
    tone: string; // data-series value; analysis.css maps it to a theme color
    values: (number | null)[];
  };
  const { series, buckets, interval, format, durationAxis } = defineProps<{
    series: LineSeries[];
    buckets: { from: string; to: string }[];
    interval: string;
    format: (v: number) => string;
    label: string;
    durationAxis?: boolean;
    emptyText: string;
  }>();
  const box = ref<HTMLElement>(),
    width = ref(860),
    height = 250,
    active = ref(-1);
  const pad = { top: 18, right: 28, bottom: 34, left: 62 };
  const inner = () => ({
    w: Math.max(1, width.value - pad.left - pad.right),
    h: height - pad.top - pad.bottom
  });
  const yScale = computed(() => {
    let top = 0;
    for (const s of series) for (const v of s.values) if (v !== null && v > top) top = v;
    return durationAxis ? durationScale(top) : { limit: niceCeil(top), label: formatCompact };
  });
  const maxY = computed(() => yScale.value.limit);
  const ticks = computed(() => {
    const out: number[] = [];
    for (let i = 0; i <= 4; i++) out.push((maxY.value * i) / 4);
    return out.reverse();
  });
  const points = computed(() => {
    const { w, h } = inner(),
      n = buckets.length;
    return buckets.map((b, i) => ({
      x: pad.left + (n === 1 ? w / 2 : (w * i) / (n - 1)),
      ys: series.map((s) => {
        const v = s.values[i];
        return v === null || v === undefined ? null : pad.top + h - (v / maxY.value) * h;
      }),
      b
    }));
  });
  const hovered = computed(() => (active.value >= 0 ? points.value[active.value] : undefined));
  const linePaths = computed(() =>
    series.flatMap((s, si) =>
      measuredSegments(points.value, si).map((segment) => ({
        tone: s.tone,
        single: segment.length === 1 ? segment[0] : undefined,
        coords: segment.map((p) => `${p.x},${p.y}`).join(' ')
      }))
    )
  );
  function tooltipValue(s: LineSeries) {
    const v = s.values[active.value];
    return v === null || v === undefined ? '无样本' : format(v);
  }
  const labels = computed(() =>
    spacedLabels(points.value.map(({ x, b }) => ({ x, text: timeAxisLabel(b.from, interval) })))
  );
  function bucketTitle(b: { from: string; to: string }) {
    return `${formatTime(b.from)} – ${formatClock(b.to)}`;
  }
  function pick(event: PointerEvent) {
    const n = buckets.length;
    if (!n) return;
    const svg = (event.currentTarget as SVGRectElement).ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * width.value) / rect.width;
    const ratio = (x - pad.left) / inner().w;
    active.value = Math.max(0, Math.min(n - 1, Math.round(ratio * (n - 1))));
  }
  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      active.value = -1;
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const n = buckets.length;
    if (!n) return;
    active.value = stepActive(active.value, n, event.key === 'ArrowRight' ? 1 : -1);
  }
  const tooltipStyle = computed(() => {
    const p = points.value[active.value];
    if (!p) return {};
    return { left: `${Math.max(0, Math.min(width.value - 200, p.x - 100))}px` };
  });
  const isEmpty = computed(() =>
    series.every((s) => s.values.every((v) => (durationAxis ? v === null : !v)))
  );
  function resize() {
    const el = box.value;
    if (el) width.value = Math.max(1, el.clientWidth);
  }
  let observer: ResizeObserver | undefined;
  onMounted(() => {
    resize();
    observer = new ResizeObserver(resize);
    if (box.value) observer.observe(box.value);
  });
  onUnmounted(() => observer?.disconnect());
</script>
<template>
  <div ref="box" class="usage-trend analysis-line">
    <div v-if="series.length > 1" class="analysis-legend" role="list" aria-label="图例">
      <span v-for="s in series" :key="s.name" class="analysis-legend-item" role="listitem"
        ><i :data-series="s.tone" />{{ s.name }}</span
      >
    </div>
    <svg
      :width="width"
      :height="height"
      role="img"
      :aria-label="`${label}，精确数值见下方数据表`"
      tabindex="0"
      @keydown="keys"
      @blur="active = -1"
      @pointerleave="active = -1"
    >
      <line
        v-for="t in ticks"
        :key="t"
        :x1="pad.left"
        :x2="width - pad.right"
        :y1="pad.top + inner().h - (t / maxY) * inner().h"
        :y2="pad.top + inner().h - (t / maxY) * inner().h"
        class="gridline"
      />
      <text
        v-for="t in ticks"
        :key="t"
        :x="pad.left - 10"
        :y="pad.top + inner().h - (t / maxY) * inner().h + 4"
        class="axis-text"
        text-anchor="end"
      >
        {{ yScale.label(t) }}
      </text>
      <template v-for="(path, index) in linePaths" :key="index">
        <circle
          v-if="path.single"
          :cx="path.single.x"
          :cy="path.single.y"
          r="3"
          class="trend-dot"
          :data-series="path.tone"
        />
        <polyline v-else :points="path.coords" class="series-line" :data-series="path.tone" />
      </template>
      <template v-if="hovered">
        <line
          :x1="hovered.x"
          :x2="hovered.x"
          :y1="pad.top"
          :y2="pad.top + inner().h"
          class="crosshair"
        />
        <template v-for="(s, si) in series" :key="si">
          <circle
            v-if="hovered.ys[si] != null"
            :cx="hovered.x"
            :cy="hovered.ys[si] ?? undefined"
            r="4.5"
            class="trend-dot"
            :data-series="s.tone"
          />
        </template>
      </template>
      <text
        v-for="p in labels"
        :key="p.x"
        :x="p.x"
        :y="height - 10"
        class="axis-text"
        text-anchor="middle"
      >
        {{ p.text }}
      </text>
      <rect
        v-for="(p, i) in points"
        :key="`h${i}`"
        :x="points.length === 1 ? p.x - inner().w / 2 : p.x - inner().w / (points.length - 1) / 2"
        :y="pad.top"
        :width="points.length === 1 ? inner().w : inner().w / (points.length - 1)"
        :height="inner().h"
        class="hit-zone"
        @pointermove="pick"
      />
    </svg>
    <div
      v-if="hovered"
      class="trend-tooltip"
      :style="tooltipStyle"
      role="status"
      aria-label="数据点详情"
    >
      <strong>{{ bucketTitle(hovered.b) }}</strong>
      <span v-for="s in series" :key="s.name" class="tooltip-row"
        ><i class="tooltip-key" :data-series="s.tone" /><b>{{ tooltipValue(s) }}</b
        >{{ s.name }}</span
      >
    </div>
    <p v-if="isEmpty" class="trend-empty">{{ emptyText }}</p>
    <p class="trend-hint">方向键查看每个时间点，精确数值见数据表</p>
  </div>
</template>
