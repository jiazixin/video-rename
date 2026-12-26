<script setup lang="ts">
  import { ArrowDownUp } from '@lucide/vue';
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
  function sortLabel(field: string, label: string) {
    if (!isActive(field)) return `切换${label}排序`;
    const direction = sort.endsWith('_desc') ? '降序' : '升序';
    return `${label} · ${direction}，切换${label}排序`;
  }
  function ariaSort(field: string) {
    if (!sortable(field)) return undefined;
    if (!isActive(field)) return 'none';
    return sort.endsWith('_desc') ? 'descending' : 'ascending';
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
        ><slot name="selection">选择</slot></th
      >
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
          :inert="sizing || undefined"
          :aria-hidden="sizing || undefined"
          :tabindex="sizing ? -1 : undefined"
          @click="emit('sort', column.field)"
          ><span
            >{{ column.label
            }}<template v-if="isActive(column.field)">
              · {{ sort.endsWith('_desc') ? '降序' : '升序' }}</template
            ></span
          ><ArrowDownUp :size="12"
        /></button>
        <template v-else>{{ column.label }}</template>
      </th>
    </tr></thead
  >
</template>
