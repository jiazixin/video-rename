<script setup lang="ts">
  import { computed, useTemplateRef, type Component } from 'vue';
  import {
    ChevronDown,
    CircleCheck,
    CircleMinus,
    Images,
    Sparkles,
    Trash2,
    Undo2
  } from '@lucide/vue';
  import { useSelectionMenu } from './selection-menu';

  const {
    selected,
    visible,
    compact,
    available,
    ready,
    saving,
    extractCount,
    autoCount,
    markCount,
    restoreCount
  } = defineProps<{
    selected: number;
    visible: number;
    compact: boolean;
    available: boolean;
    ready: boolean;
    saving: boolean;
    extractCount: number;
    autoCount: number;
    markCount: number;
    restoreCount: number;
  }>();
  const emit = defineEmits<{
    extract: [];
    auto: [];
    mark: [processed: boolean];
    restore: [];
    delete: [];
  }>();
  const { id, open, close } = useSelectionMenu(useTemplateRef('root'), useTemplateRef('trigger'));

  type Action = {
    label: string;
    name?: string;
    icon: Component;
    count: number;
    title?: string;
    disabled?: boolean;
    primary?: boolean;
    danger?: boolean;
    run: () => void;
  };
  const actions = computed<Action[]>(() => [
    {
      label: '抽帧',
      name: '抽帧所选项',
      icon: Images,
      count: extractCount,
      title: `抽帧所选项，符合 ${extractCount} 项`,
      run: () => {
        emit('extract');
      }
    },
    {
      label: '自动命名',
      name: '自动命名所选项',
      icon: Sparkles,
      count: autoCount,
      disabled: !ready,
      run: () => {
        emit('auto');
      }
    },
    {
      label: '标记已处理',
      icon: CircleCheck,
      count: markCount,
      title: `符合 ${markCount} 项。标记选中媒体：视频跳过自动命名，图片和音频跳过编号；目录包含子目录`,
      primary: true,
      run: () => {
        emit('mark', true);
      }
    },
    {
      label: '取消标记',
      icon: CircleMinus,
      count: markCount,
      title: `符合 ${markCount} 项。清除选中媒体的标记，允许再次自动命名或编号；文件名不变`,
      run: () => {
        emit('mark', false);
      }
    },
    {
      label: '还原',
      icon: Undo2,
      count: restoreCount,
      run: () => {
        emit('restore');
      }
    },
    {
      label: '删除',
      icon: Trash2,
      count: selected,
      disabled: saving,
      danger: true,
      run: () => {
        emit('delete');
      }
    }
  ]);

  function actionProps(action: Action) {
    const count = `符合 ${action.count} 项`;
    return {
      title: action.title ?? count,
      'aria-label': action.name,
      'aria-description': count,
      disabled: !available || !action.count || action.disabled
    };
  }

  function runFromMenu(action: Action) {
    // Dialogs restore the focused element when they close. The option itself
    // disappears, so hand focus back to the launcher before opening one.
    close(true);
    action.run();
  }
</script>

<template>
  <div class="batch-toolbar" :class="{ compact }" role="group" aria-label="批量操作">
    <span class="selection-total" role="status" aria-atomic="true">
      <strong>已选 {{ selected }} 项</strong>
      <small v-if="visible !== selected">本页可见 {{ visible }} 项</small>
    </span>
    <template v-if="!compact">
      <span class="divider" aria-hidden="true" />
      <template v-for="action in actions" :key="action.label">
        <span v-if="action.danger" class="divider" aria-hidden="true" />
        <button
          type="button"
          :class="{ primary: action.primary, danger: action.danger }"
          v-bind="actionProps(action)"
          @click="action.run"
        >
          <component :is="action.icon" :size="16" />{{ action.label }}
        </button>
      </template>
    </template>
    <div v-else ref="root" class="action-menu" @keydown.esc.stop.prevent="close(true)">
      <button
        ref="trigger"
        type="button"
        class="primary"
        :aria-expanded="open"
        :aria-controls="open ? id : undefined"
        @click="open = !open"
      >
        批量操作<ChevronDown :size="13" />
      </button>
      <div v-if="open" :id="id" class="action-options">
        <button
          v-for="action in actions"
          :key="action.label"
          type="button"
          :class="{ danger: action.danger }"
          v-bind="actionProps(action)"
          @click="runFromMenu(action)"
        >
          <component :is="action.icon" :size="16" />{{ action.label }}
          <span class="target-count" aria-hidden="true">{{ action.count }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
  .batch-toolbar {
    width: fit-content;
    max-width: 100%;
    margin-inline: auto;
    flex-wrap: nowrap;
    gap: var(--space-6);
    padding: var(--space-9) var(--space-11);
    border: var(--space-1) solid var(--library-header-divider);
    border-radius: var(--radius-16);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-6);
    pointer-events: auto;
  }
  .batch-toolbar button {
    background: transparent;
    border-color: transparent;
    color: var(--library-header-ink);
    padding: 0 var(--space-10);
    font-size: var(--font-size-13);
  }
  .batch-toolbar button[aria-expanded='true'],
  .batch-toolbar button:hover:not(:disabled) {
    background: var(--palette-f1f5f3);
    color: var(--library-name-arrow-active);
  }
  .batch-toolbar button.primary:enabled {
    background: var(--tone-green-bg);
    border-color: var(--tone-green-line);
    color: var(--library-name-arrow-active);
    padding-inline: var(--space-13);
    font-weight: var(--font-weight-600);
  }
  .batch-toolbar button.danger {
    color: var(--tone-red-ink);
  }
  .batch-toolbar button.danger:hover:not(:disabled) {
    background: var(--tone-red-bg);
    color: var(--tone-red-ink);
  }
  .selection-total {
    display: grid;
    gap: var(--space-2);
    padding-inline: var(--space-10);
    color: var(--library-name-arrow-active);
    line-height: var(--line-height-1-3);
    font-variant-numeric: tabular-nums;
  }
  .selection-total strong {
    font-size: var(--font-size-14);
  }
  .selection-total small {
    font-size: var(--font-size-11);
    color: var(--steel);
  }
  .divider {
    width: var(--space-1);
    height: 18px;
    background: var(--library-tray-border);
    margin-inline: var(--space-4);
  }
  .action-menu {
    position: relative;
    display: flex;
    margin-left: auto;
  }
  .action-options {
    display: grid;
    position: absolute;
    right: 0;
    bottom: calc(100% + var(--space-16));
    width: max-content;
    min-width: 178px;
    max-height: calc(100dvh - var(--space-96));
    overflow-y: auto;
    overscroll-behavior: contain;
    gap: var(--space-2);
    padding: var(--space-6);
    border: var(--space-1) solid var(--control-line);
    border-radius: var(--radius-12);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-6);
  }
  .action-options button {
    justify-content: flex-start;
  }
  .action-options button:focus-visible {
    outline-offset: 0;
  }
  .target-count {
    margin-left: auto;
    padding-left: var(--space-12);
    font-variant-numeric: tabular-nums;
    font-weight: var(--font-weight-600);
  }
  .batch-toolbar.compact {
    gap: var(--space-5);
    width: min(100%, 380px);
    padding: var(--space-7) var(--space-8);
  }
  .compact button.primary:enabled {
    padding-inline: var(--space-10);
  }
  @media (max-width: 1240px) {
    .batch-toolbar button {
      min-width: var(--control-touch-area);
      min-height: var(--control-touch-area);
    }
  }
  @media (max-width: 800px) {
    .batch-toolbar:not(.compact) {
      gap: var(--space-2);
      padding-inline: var(--space-6);
    }
    .batch-toolbar:not(.compact) .selection-total,
    .batch-toolbar:not(.compact) button,
    .batch-toolbar:not(.compact) button.primary:enabled {
      padding-inline: var(--space-4);
      gap: var(--space-4);
    }
  }
  @media (max-width: 360px) {
    .batch-toolbar.compact {
      gap: var(--space-2);
      padding-inline: var(--space-4);
    }
    .selection-total {
      padding-inline: var(--space-2);
    }
    .selection-total strong {
      font-size: var(--font-size-13);
    }
    .compact button.primary:enabled {
      padding-inline: var(--space-6);
      font-size: var(--font-size-12);
    }
  }
</style>
