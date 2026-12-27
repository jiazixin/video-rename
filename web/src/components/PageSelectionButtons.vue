<script setup lang="ts">
  import { ArrowRightLeft, ListChecks, X } from '@lucide/vue';

  const { canSelect, canClear, showIcons } = defineProps<{
    canSelect: boolean;
    canClear: boolean;
    showIcons?: boolean;
  }>();
  const emit = defineEmits<{ select: [invert: boolean]; clear: [] }>();
</script>

<template>
  <div class="page-selection">
    <button
      type="button"
      class="select-all"
      title="全选本页"
      aria-label="全选本页"
      :disabled="!canSelect"
      @click="emit('select', false)"
      ><ListChecks v-if="showIcons" :size="15" aria-hidden="true" />全选</button
    >
    <button
      type="button"
      title="反选本页"
      aria-label="反选本页"
      :disabled="!canSelect"
      @click="emit('select', true)"
      ><ArrowRightLeft v-if="showIcons" :size="14" aria-hidden="true" />反选</button
    >
    <button
      type="button"
      class="selection-clear"
      title="清空全部选择"
      aria-label="清空全部选择"
      :disabled="!canClear"
      @click="emit('clear')"
      ><X v-if="showIcons" :size="15" aria-hidden="true" />清空</button
    >
  </div>
</template>

<style scoped>
  .page-selection {
    display: flex;
    gap: var(--space-6);
    margin-right: auto;
  }
  @media (max-width: 1240px) {
    .page-selection button {
      min-width: var(--control-touch-area);
      min-height: var(--control-touch-area);
    }
  }
</style>
