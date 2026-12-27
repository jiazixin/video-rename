<script setup lang="ts">
  import { onMounted, onUnmounted, ref } from 'vue';
  import { Clock3, Search, X } from '@lucide/vue';
  import type { Page } from '../../app/contracts';
  import { formatHourMinute, formatTime } from '../../lib/format/date';
  import PageNavigation from '../../components/PageNavigation.vue';
  import PageSelectionButtons from '../../components/PageSelectionButtons.vue';
  import SelectField from '../../components/SelectField.vue';
  import { selectable } from './entry-types';

  const { page, pageNumber, pageCount, busy, failed, updating, multi, canClear } = defineProps<{
    page: Page | undefined;
    pageNumber: number;
    pageCount: number;
    busy: boolean;
    failed: boolean;
    updating: boolean;
    multi: boolean;
    canClear: boolean;
  }>();
  const query = defineModel<string>('query', { required: true });
  const kind = defineModel<string>('kind', { required: true });
  const status = defineModel<string>('status', { required: true });
  const limit = defineModel<number>('limit', { required: true });
  const emit = defineEmits<{
    search: [];
    change: [page: number];
    toggleMulti: [];
    select: [invert: boolean];
    clear: [];
  }>();
  const kinds = [
    { value: '', label: '全部' },
    { value: 'directory', label: '目录' },
    { value: 'video', label: '视频' },
    { value: 'image', label: '图片' },
    { value: 'audio', label: '音频' },
    { value: 'other', label: '其他' }
  ] as const;
  const statuses = [
    { value: '', label: '全部状态' },
    { value: 'unprocessed', label: '未处理' },
    { value: 'active', label: '处理中' },
    { value: 'processed', label: '已处理' },
    { value: 'marked', label: '已标记' },
    { value: 'manual', label: '手动命名' },
    { value: 'automatic', label: '自动命名' }
  ];
  const limits = [50, 100, 200].map((value) => ({ value, label: `${value} 项 / 页` }));
  const searchInput = ref<HTMLInputElement>();
  const types = ref<HTMLElement>();

  function filter(value: string, clearStatus = false) {
    if (kind.value === value && !clearStatus) return;
    kind.value = value;
    if (clearStatus) {
      status.value = '';
      types.value?.querySelector('button')?.focus({ preventScroll: true });
    }
    emit('change', 1);
  }
  function clearSearch() {
    query.value = '';
    emit('search');
    searchInput.value?.focus();
  }
  function focusSearch(event: KeyboardEvent) {
    if (
      event.key !== '/' ||
      event.defaultPrevented ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      !searchInput.value?.isConnected ||
      (event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable]')) ||
      document.querySelector('[role="dialog"], [role="listbox"], dialog[open]')
    )
      return;
    event.preventDefault();
    searchInput.value.focus();
  }
  onMounted(() => {
    window.addEventListener('keydown', focusSearch);
  });
  onUnmounted(() => {
    window.removeEventListener('keydown', focusSearch);
  });
</script>

<template>
  <div class="directory-tools">
    <div class="type-filters">
      <div ref="types" class="types" role="group" aria-label="类型筛选">
        <button
          v-for="item in kinds"
          :key="item.value"
          type="button"
          :aria-pressed="kind === item.value"
          :aria-description="
            page?.kind_counts ? `${page.kind_counts[item.value || 'all']} 项` : undefined
          "
          :title="
            ['video', 'image', 'audio'].includes(item.value)
              ? `${item.label}文件数，筛选结果保留匹配的子目录`
              : undefined
          "
          @click="filter(item.value)"
        >
          {{ item.label }}
          <small aria-hidden="true">{{ page?.kind_counts?.[item.value || 'all'] ?? '–' }}</small>
        </button>
      </div>
      <div class="search-status">
        <div class="search-input"
          ><Search :size="17" />
          <input
            ref="searchInput"
            v-model="query"
            placeholder="搜索文件或目录"
            aria-label="搜索当前目录"
            aria-keyshortcuts="/"
            @input="emit('search')"
          />
        </div>
        <button v-if="query" class="clear" aria-label="清除搜索" type="button" @click="clearSearch"
          ><X :size="15"
        /></button>
        <kbd v-else aria-hidden="true">/</kbd>
        <span class="divider" />
        <SelectField
          v-model="status"
          label="处理状态筛选"
          :options="statuses"
          @change="emit('change', 1)"
        />
      </div>
    </div>
    <div class="list-tools" :class="{ selecting: multi }">
      <div class="summary">
        <button
          type="button"
          class="mode"
          aria-label="多选模式"
          :aria-pressed="multi"
          :title="multi ? '退出多选并取消所有勾选' : '进入多选模式'"
          @click="emit('toggleMulti')"
        >
          <span class="mode-label">多选<span>模式</span></span
          ><span class="track" aria-hidden="true" />
        </button>
        <template v-if="page">
          <span class="divider" />
          <span class="amount" :title="`共 ${page.total} 项 · ${page.items.length} 项 / 当前页`"
            >共 {{ page.total }} 项</span
          >
        </template>
        <span v-else-if="updating" role="status">正在更新列表…</span>
        <button
          v-if="kind || status"
          type="button"
          class="reset"
          title="清除类型和状态筛选"
          @click="filter('', true)"
          >清除筛选</button
        >
        <span
          v-else-if="page?.refreshed"
          class="stamp"
          :title="`更新于 ${formatTime(page.refreshed)}`"
        >
          <Clock3 :size="13" />{{ formatHourMinute(page.refreshed) }} 更新
        </span>
        <span v-else-if="!updating" class="stamp">{{ failed ? '未能加载' : '等待首次同步' }}</span>
        <PageSelectionButtons
          v-if="multi"
          show-icons
          :can-select="!busy && !!page?.items.some(selectable)"
          :can-clear="canClear"
          @select="emit('select', $event)"
          @clear="emit('clear')"
        />
      </div>
      <slot />
      <div class="paging" :class="{ 'single-page': pageCount === 1 }">
        <SelectField
          v-model="limit"
          label="每页条目数"
          :options="limits"
          @change="emit('change', 1)"
        />
        <span v-if="pageCount" class="divider" />
        <PageNavigation
          v-if="pageCount"
          numbered
          :page="pageNumber"
          :total-pages="pageCount"
          :disabled="busy || !page"
          @change="emit('change', $event)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
  .directory-tools {
    container-type: inline-size;
    color: var(--library-header-ink);
    font-size: var(--font-size-12);
    font-variant-numeric: tabular-nums;
  }
  .type-filters,
  .types,
  .search-status,
  .list-tools,
  .summary,
  .stamp,
  .paging {
    display: flex;
    align-items: center;
  }
  .type-filters {
    justify-content: space-between;
    gap: var(--space-16);
    border-bottom: 1px solid var(--library-header-divider);
  }
  .types {
    gap: clamp(var(--space-14), 2.4cqi, var(--space-32));
    flex-wrap: wrap;
    min-width: 0;
  }
  .types button,
  .mode,
  .clear,
  .reset {
    padding: 0;
    border: none;
    background: transparent;
    color: var(--library-header-ink);
  }
  .types button {
    position: relative;
    height: var(--space-52);
    border-radius: 0;
    font-size: var(--font-size-14);
  }
  .types small {
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-400);
  }
  .types button[aria-pressed='true'],
  .types button[aria-pressed='true'] small {
    font-weight: var(--font-weight-600);
    color: var(--library-name-arrow-active);
  }
  .types button[aria-pressed='true']::after {
    content: '';
    position: absolute;
    inset: auto 0 -1px;
    height: var(--space-2);
    background: var(--tone-green-ink);
    border-radius: var(--radius-4) var(--radius-4) 0 0;
  }
  .types button:hover:enabled,
  .mode:hover:enabled,
  .reset:hover:enabled,
  .clear:hover:enabled {
    color: var(--tone-green-ink);
    background: transparent;
  }
  .search-status {
    flex: 0 1 380px;
    min-width: 260px;
    gap: var(--space-9);
    padding-right: var(--space-4);
    border: 1px solid var(--library-header-divider);
    border-radius: var(--radius-9);
    background: var(--palette-ffffff);
    color: var(--steel);
    box-shadow: var(--shadow-4);
  }
  .search-status:focus-within {
    border-color: var(--palette-619982);
    box-shadow: var(--shadow-14);
  }
  .search-status .search-input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--steel);
    outline: none;
  }
  .search-status input {
    min-width: 0;
    min-height: 36px;
    padding: 0 0 0 var(--space-36);
    border: 0;
    box-shadow: none;
    background: transparent;
    font-size: var(--font-size-13);
  }
  .search-status input:focus-visible {
    outline: none;
  }
  kbd {
    padding: var(--space-2) var(--space-5);
    border-radius: var(--radius-4);
    border: 1px solid var(--library-header-divider);
    background: var(--workspace-canvas);
    font: inherit;
  }
  .divider {
    width: 1px;
    height: var(--space-16);
    flex: none;
    background: var(--library-header-divider);
  }
  .directory-tools .select-field {
    min-width: 0;
    flex: none;
  }
  .directory-tools :deep(.select-field .select-trigger) {
    padding: 0 var(--space-20);
    min-height: 30px;
    border: none;
    background: transparent;
    box-shadow: none;
    font-weight: var(--font-weight-500);
    color: var(--library-header-ink);
  }
  .directory-tools :deep(.select-field .select-trigger > svg) {
    right: var(--space-4);
  }
  .directory-tools :deep(.select-trigger:hover:enabled),
  .directory-tools :deep(.select-trigger[aria-expanded='true']) {
    background: var(--palette-f1f5f3);
    color: var(--tone-green-ink);
  }
  .directory-tools :deep(button:focus-visible) {
    outline: var(--space-2) solid var(--tone-green-ink);
    outline-offset: var(--space-1);
  }
  .list-tools {
    padding-block: var(--space-10) var(--space-16);
    min-height: 62px;
    gap: var(--space-6) var(--space-14);
    flex-wrap: wrap;
  }
  .summary {
    --summary-gap: var(--space-14);
    gap: var(--summary-gap);
  }
  .summary,
  .paging {
    flex-wrap: wrap;
    white-space: nowrap;
  }
  .paging {
    margin-left: auto;
    gap: var(--space-10);
    justify-content: flex-end;
  }
  .stamp {
    gap: var(--space-6);
    color: var(--steel);
  }
  .summary .page-selection {
    flex: none;
    margin-inline: calc(var(--space-32) - var(--summary-gap)) 0;
  }
  .page-selection :deep(button) {
    min-height: var(--space-30);
    padding: 0 var(--space-9);
    gap: var(--space-5);
    border-radius: var(--radius-7);
    border-color: var(--tone-green-line);
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
    font-size: var(--font-size-12-5);
  }
  .page-selection :deep(.selection-clear) {
    border-color: var(--library-header-divider);
    background: var(--palette-ffffff);
    color: var(--library-header-ink);
  }
  .page-selection :deep(button:enabled:hover) {
    color: var(--library-name-arrow-active);
    border-color: var(--palette-89bca7);
    background: var(--palette-d8ede6);
  }
  .page-selection :deep(svg) {
    stroke-width: 1.95;
  }
  .reset {
    color: var(--tone-green-ink);
    font-size: inherit;
  }
  .mode {
    min-height: 32px;
    gap: var(--space-10);
  }
  .mode .track {
    width: 32px;
    height: 18px;
    border-radius: var(--radius-12);
    background: var(--palette-8a9290);
    padding: var(--space-2);
  }
  .mode .track::before {
    content: '';
    display: block;
    width: 14px;
    height: 14px;
    border-radius: var(--radius-round);
    background: var(--palette-ffffff);
  }
  .mode[aria-pressed='true'] .track {
    background: var(--tone-green-ink);
  }
  .mode[aria-pressed='true'] .track::before {
    transform: translateX(14px);
  }
  @container (max-width: 820px) {
    .type-filters {
      flex-direction: column-reverse;
      align-items: stretch;
      gap: 0;
      padding-top: var(--space-6);
    }
    .search-status {
      flex: auto;
      min-width: 0;
    }
    .types {
      justify-content: space-between;
      gap: var(--space-4);
    }
    .types button {
      min-height: var(--control-touch-area);
      height: auto;
      font-size: var(--font-size-13);
    }
    .summary {
      --summary-gap: var(--space-6);
    }
    .list-tools,
    .paging {
      gap: var(--space-6);
    }
    .list-tools {
      padding-block: var(--space-4) var(--space-8);
      min-height: 0;
    }
    .list-tools:not(.selecting) .stamp,
    .paging .divider,
    kbd {
      display: none;
    }
  }
  @container (max-width: 530px) {
    .selecting .summary {
      flex-basis: 100%;
    }
    .selecting .mode-label span {
      display: none;
    }
    .page-selection :deep(button) {
      min-height: var(--control-touch-area);
      padding-inline: var(--space-7);
      gap: var(--space-4);
    }
    .summary .page-selection {
      gap: var(--space-5);
    }
    .types {
      gap: 0;
    }
    .types button {
      min-width: var(--control-touch-area);
    }
    .summary [role='status'] {
      position: absolute;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
      overflow: hidden;
    }
    .types button:not([aria-pressed='true']) small,
    .summary .divider,
    .amount {
      display: none;
    }
    .mode {
      gap: var(--space-5);
      font-size: var(--font-size-12);
    }
    .directory-tools :deep(.select-field .select-trigger),
    .search-status input,
    .mode,
    .clear,
    .reset {
      min-height: var(--control-touch-area);
    }
    .clear {
      min-width: var(--control-touch-area);
    }
    .search-status {
      gap: var(--space-4);
    }
    .paging {
      display: contents;
    }
    .paging .select-field,
    .paging :deep(.page-navigation) {
      margin-left: auto;
    }
  }
  @container (max-width: 390px) {
    .stamp svg {
      display: none;
    }
  }
  @container (max-width: 350px) {
    .stamp {
      display: none;
    }
    .summary .page-selection {
      gap: var(--space-3);
    }
    .page-selection :deep(button) {
      padding-inline: var(--space-5);
      gap: var(--space-3);
    }
    /* Keep the pager on its own line when the reset or jump action appears. */
    .paging :deep(.page-navigation) {
      flex-basis: 100%;
    }
    .selecting .paging :deep(.page-navigation) {
      flex-basis: auto;
    }
    .mode-label span {
      display: none;
    }
    .mode .track {
      width: 26px;
      height: 16px;
    }
    .mode .track::before {
      width: 12px;
      height: 12px;
    }
    .mode[aria-pressed='true'] .track::before {
      transform: translateX(10px);
    }
    .list-tools {
      gap: var(--space-3);
    }
    .paging :deep(.select-field .select-trigger) {
      padding-inline: 0 var(--space-20);
      font-size: var(--font-size-11);
    }
  }
  @container (max-width: 320px) {
    .types button {
      font-size: var(--font-size-12);
      gap: var(--space-3);
    }
    .types small {
      max-width: 36px;
      text-overflow: ellipsis;
      overflow: hidden;
    }
    .list-tools {
      row-gap: 0;
    }
    .list-tools:not(.selecting) .summary {
      flex: 0 1 auto;
    }
    .selecting .reset {
      order: 1;
    }
  }
  @container (max-width: 283px) {
    .types button {
      min-width: 15cqi;
    }
  }
  @container (max-width: 270px) {
    .summary .page-selection {
      margin-inline-start: 0;
    }
    .page-selection :deep(button) {
      gap: var(--space-2);
      padding-inline: var(--space-2);
      font-size: var(--font-size-12);
    }
    .page-selection :deep(svg) {
      width: var(--space-12);
    }
    .selecting .paging :deep(.page-steps) {
      gap: 0;
    }
    .selecting .paging :deep(.page-total svg) {
      display: none;
    }
    .paging.single-page :deep(.page-navigation) {
      display: none;
    }
    .search-status .search-input > svg {
      left: var(--space-6);
    }
    .search-status input {
      padding-left: var(--space-26);
      font-size: var(--font-size-12);
    }
    .search-status :deep(.select-field .select-trigger) {
      padding-inline: var(--space-4) var(--space-20);
    }

    .paging :deep(.page-navigation) {
      margin-inline: auto;
    }
  }
  @media (max-width: 600px) and (max-height: 700px) {
    .selecting .summary {
      order: 2;
      padding-block-start: var(--space-4);
    }
  }
</style>
