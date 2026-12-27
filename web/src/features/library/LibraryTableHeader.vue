<script setup lang="ts">
  import { computed } from 'vue';
  import { ArrowDown, ArrowUp, ChevronsUpDown } from '@lucide/vue';
  const { multi, sort, sizing } = defineProps<{ multi: boolean; sort: string; sizing?: boolean }>();
  const emit = defineEmits<{ sort: [field: string] }>();
  const columns = [
    { field: 'name', label: '名称', class: 'filename-cell' },
    { field: 'size', label: '大小' },
    {
      field: 'contents',
      label: '目录内容',
      class: 'contents-cell',
      title: '仅统计该目录的直接子项；进入目录完成索引后显示'
    },
    { field: 'status', label: '处理状态' },
    { field: 'mtime', label: '文件修改时间' },
    { field: 'renamed', label: '重命名时间' },
    { field: 'actions', label: '操作' }
  ];
  const sortable = (field: string) =>
    ['name', 'size', 'status', 'mtime', 'renamed'].includes(field);
  const isActive = (field: string) => sort.startsWith(field + '_');
  const descending = computed(() => sort.endsWith('_desc'));
  function sortLabel(field: string, label: string) {
    if (!isActive(field)) return `切换${label}排序`;
    const direction = descending.value ? '降序' : '升序';
    return `${label} · ${direction}，切换${label}排序`;
  }
  function ariaSort(field: string) {
    if (!sortable(field)) return undefined;
    if (!isActive(field)) return 'none';
    return descending.value ? 'descending' : 'ascending';
  }
</script>

<template>
  <thead
    ><tr>
      <th
        v-if="multi"
        class="selection-cell"
        :scope="sizing ? 'col' : undefined"
        :role="sizing ? undefined : 'presentation'"
        :aria-label="sizing ? '选择' : undefined"
      />
      <th
        v-for="column in columns"
        :key="column.field"
        :class="column.class"
        :title="column.title"
        :scope="sizing ? 'col' : undefined"
        :role="sizing ? undefined : 'presentation'"
        :aria-label="sizing && sortable(column.field) ? column.label : undefined"
        :aria-sort="sizing ? ariaSort(column.field) : undefined"
      >
        <button
          v-if="sortable(column.field)"
          class="table-sort"
          :class="{ 'is-active': isActive(column.field) }"
          :aria-label="sortLabel(column.field, column.label)"
          :title="`按${column.label}${isActive(column.field) && !descending ? '降序' : '升序'}排列`"
          :inert="sizing || undefined"
          :aria-hidden="sizing || undefined"
          :tabindex="sizing ? -1 : undefined"
          @click="emit('sort', column.field)"
        >
          <span class="sort-label">
            <span>{{ column.label }}</span>
            <ChevronsUpDown v-if="!isActive(column.field)" aria-hidden="true" />
            <ArrowDown v-else-if="descending" aria-hidden="true" />
            <ArrowUp v-else aria-hidden="true" />
          </span>
        </button>
        <template v-else>{{ column.label }}</template>
      </th>
    </tr></thead
  >
</template>

<style scoped>
  th {
    padding: 0;
    background: transparent;
    border-bottom: var(--space-1) solid var(--library-table-divider);
    color: var(--library-table-heading);
    font-size: var(--font-size-12-5);
    font-weight: var(--font-weight-600);
  }
  th.contents-cell {
    padding-inline: var(--space-8);
  }
  .table-sort {
    --sort-icon-size: var(--space-16);

    width: 100%;
    min-height: var(--control-touch-area);
    /* Balance the arrow and its two 2px gaps without shifting the text. */
    padding-inline: calc(var(--sort-icon-size) + var(--space-4));
    border-radius: 0;
    color: inherit;
    font: inherit;
  }
  .filename-cell .table-sort {
    justify-content: flex-start;
    padding-inline-start: var(--space-8);
  }
  .filename-cell:first-child .table-sort {
    padding-inline-start: var(--space-16);
  }
  .sort-label {
    position: relative;
    display: inline-flex;
    align-items: center;
    min-height: inherit;
  }
  .sort-label svg {
    position: absolute;
    inset-inline-start: calc(100% + var(--space-2));
    width: var(--sort-icon-size);
    height: var(--sort-icon-size);
    padding: var(--space-1);
    color: var(--library-sort-hint);
    stroke-width: 2;
  }
  .is-active .sort-label svg {
    padding: 0;
    color: inherit;
    stroke-width: 2.4;
  }
  .table-sort.is-active,
  .table-sort:hover:not(:disabled),
  .table-sort:hover svg {
    color: var(--library-sort-ink);
  }
  .table-sort:hover:not(:disabled) {
    background: var(--library-table-hover);
  }
  .is-active .sort-label::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    bottom: calc(-1 * var(--space-1));
    height: var(--space-2);
    border-radius: var(--radius-2) var(--radius-2) 0 0;
    background: var(--mint);
  }
  @container (max-width: 1040px) {
    th:not(.filename-cell) .table-sort {
      --sort-icon-size: var(--space-14);
    }
    th.contents-cell {
      padding-inline: var(--space-4);
    }
  }
</style>
