<script setup lang="ts">
  import { ref, useTemplateRef } from 'vue';
  import { ChevronDown } from '@lucide/vue';
  import PageSelectionButtons from '../../components/PageSelectionButtons.vue';
  import { useSelectionMenu, type LibraryPageSelection } from './selection-menu';

  const {
    pageSelection,
    selected = null,
    visible = null
  } = defineProps<{
    pageSelection: LibraryPageSelection;
    selected?: number | null;
    visible?: number | null;
  }>();
  const trigger = useTemplateRef<HTMLButtonElement>('trigger');
  const { id, open, close } = useSelectionMenu(useTemplateRef('root'), trigger);
  const position = ref({});

  function toggle() {
    // The table header scrolls horizontally. A fixed menu escapes its clipping
    // while keeping the buttons next to the trigger in the tab order.
    if (!open.value && selected === null && trigger.value) {
      const rect = trigger.value.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom;
      const above = below < 162 && rect.top > below;
      position.value = {
        left: `${Math.max(8, Math.min(rect.left, window.innerWidth - 144))}px`,
        top: above ? undefined : `${rect.bottom + 6}px`,
        bottom: above ? `${window.innerHeight - rect.top + 6}px` : undefined,
        maxHeight: `${Math.max(0, (above ? rect.top : below) - 14)}px`
      };
    }
    open.value = !open.value;
  }
</script>

<template>
  <div
    ref="root"
    class="selection-menu"
    :class="{ 'in-bar': selected !== null }"
    @keydown.esc.stop.prevent="close(true)"
  >
    <button
      ref="trigger"
      type="button"
      class="selection-trigger"
      title="全选本页、反选本页或清空"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="toggle"
    >
      <span v-if="selected === null">选择</span>
      <span v-else class="selection-total">
        <strong>已选 {{ selected }} 项</strong>
        <small v-if="visible !== null && visible !== selected">本页可见 {{ visible }} 项</small>
      </span>
      <ChevronDown :size="13" />
    </button>
    <PageSelectionButtons
      v-if="open"
      :id="id"
      class="selection-options"
      :style="position"
      :can-select="pageSelection.canSelect"
      :can-clear="pageSelection.canClear"
      @select="
        (invert) => {
          close(true);
          pageSelection.onSelect(invert);
        }
      "
      @clear="
        close(true);
        pageSelection.onClear();
      "
    />
  </div>
</template>

<style scoped>
  .selection-menu {
    display: inline-flex;
    position: relative;
    vertical-align: middle;
  }
  .selection-trigger {
    padding: 0;
    background: transparent;
    border: none;
    color: var(--library-header-ink);
    font: inherit;
  }
  .selection-menu:not(.in-bar) {
    display: flex;
  }
  .selection-menu:not(.in-bar) .selection-trigger {
    position: relative;
    width: 100%;
    min-height: var(--control-touch-area);
  }
  .selection-menu:not(.in-bar) .selection-trigger svg {
    position: absolute;
    inset-inline-end: var(--space-1);
  }
  .in-bar .selection-trigger {
    gap: var(--space-11);
    min-height: 34px;
    padding: 0 var(--space-10);
    color: var(--library-name-arrow-active);
  }
  .selection-trigger[aria-expanded='true'],
  .selection-trigger:hover:not(:disabled) {
    color: var(--library-name-arrow-active);
    background: var(--palette-f1f5f3);
  }
  .selection-total {
    display: grid;
    text-align: left;
    line-height: var(--line-height-1-3);
    font-variant-numeric: tabular-nums;
  }
  .selection-total strong {
    font-size: var(--font-size-14);
    font-weight: var(--font-weight-600);
  }
  .selection-total small {
    font-size: var(--font-size-11);
    color: var(--steel);
  }
  .selection-options {
    position: fixed;
    z-index: 1;
    width: 136px;
    flex-direction: column;
    gap: var(--space-2);
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--palette-ffffff);
    border: var(--space-1) solid var(--control-line);
    border-radius: var(--radius-12);
    box-shadow: var(--shadow-6);
    padding: var(--space-6);
  }
  .in-bar .selection-options {
    position: absolute;
    bottom: calc(100% + var(--space-16));
    left: 0;
    max-height: calc(100dvh - var(--space-96));
  }
  .selection-options :deep(button) {
    flex-shrink: 0;
    justify-content: flex-start;
    border: none;
    background: transparent;
    color: var(--library-header-ink);
    font-size: var(--font-size-13);
  }
  .selection-options :deep(button:hover:not(:disabled)) {
    background: var(--palette-f1f5f3);
    color: var(--library-name-arrow-active);
  }
  .selection-options :deep(button:focus-visible) {
    outline-offset: 0;
  }
  @media (max-width: 600px), (pointer: coarse) and (max-height: 500px) {
    .selection-trigger {
      min-width: var(--control-touch-area);
      min-height: var(--control-touch-area);
    }
  }
  @media (max-width: 1240px) {
    .in-bar .selection-trigger {
      gap: var(--space-6);
      min-height: var(--control-touch-area);
      padding-inline: var(--space-6);
    }
  }
  @media (max-width: 360px) {
    .in-bar .selection-trigger {
      gap: var(--space-3);
      padding-inline: var(--space-2);
    }
    .selection-total strong {
      font-size: var(--font-size-13);
    }
  }
</style>
