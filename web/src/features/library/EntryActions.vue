<script setup lang="ts">
  import { computed, type Component } from 'vue';
  import {
    CircleCheck,
    CircleMinus,
    History,
    Image,
    PenLine,
    Play,
    Sparkles,
    Trash2,
    Undo2
  } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  import { isAudio, isImage, isMarked, isVideo, markable } from './entry-types';
  import type { EntryAction } from './entry-types';
  const { entry, ready, expanded, compact } = defineProps<{
    entry: Entry;
    ready: boolean;
    expanded?: boolean;
    compact?: boolean;
  }>();
  const emit = defineEmits<{ action: [entry: Entry, action: EntryAction] }>();
  const directory = computed(() => entry.kind === 'directory');
  type Action = {
    id: EntryAction;
    label: string;
    icon: Component;
    show: boolean;
    title?: string;
    style?: string;
    disabled?: boolean;
  };
  const actions = computed<Action[]>(() => {
    const busy = !!entry.task_status;
    return [
      {
        id: 'play',
        label: isAudio(entry) ? '播放音频' : '播放视频',
        icon: Play,
        show: expanded && !directory.value && (isVideo(entry) || isAudio(entry))
      },
      { id: 'preview', label: '查看图片', icon: Image, show: isImage(entry) },
      { id: 'rename', label: '手动改名', icon: PenLine, show: directory.value },
      {
        id: 'auto',
        label: '自动命名',
        title: entry.processed ? '已处理，自动任务将跳过' : '自动命名',
        icon: Sparkles,
        show: directory.value || isVideo(entry),
        disabled: !ready || !!entry.processed || busy,
        style: 'library-action action-name'
      },
      {
        id: 'mark',
        label: '标记已处理',
        icon: CircleCheck,
        show: markable(entry) && (directory.value || !isMarked(entry)),
        title: isImage(entry) || isAudio(entry) ? '标记跳过编号' : '标记已处理',
        disabled: busy,
        style: 'library-action action-mark'
      },
      {
        id: 'unmark',
        label: '取消已处理标记',
        icon: CircleMinus,
        show: markable(entry) && (directory.value || isMarked(entry)),
        title: '取消已处理标记',
        disabled: busy,
        style: 'library-action action-unmark'
      },
      { id: 'restore', label: '还原', icon: Undo2, show: !!entry.restore_id },
      { id: 'history', label: '历史', title: '命名历史', icon: History, show: true },
      {
        id: 'delete',
        label: '删除',
        title: '永久删除',
        icon: Trash2,
        show: true,
        disabled: busy || !!entry.progress?.active,
        style: 'delete-action'
      }
    ];
  });
  const visible = computed(() => actions.value.filter((item) => item.show));
</script>
<template>
  <div :class="expanded ? 'entry-options' : 'row-actions'">
    <button
      v-for="item in visible"
      :key="item.id"
      :title="item.title ?? item.label"
      :class="item.style"
      :disabled="item.disabled"
      :role="expanded ? 'menuitem' : undefined"
      :tabindex="compact || expanded ? -1 : undefined"
      :aria-label="expanded ? item.label : `${item.label} ${entry.name}`"
      @click="emit('action', entry, item.id)"
    >
      <component :is="item.icon" :size="expanded ? 18 : 15" /><template v-if="expanded">{{
        item.label
      }}</template>
    </button>
  </div>
</template>
<style scoped>
  .entry-options {
    display: grid;
    gap: var(--space-2);
  }
  .entry-options button {
    justify-content: flex-start;
    gap: var(--space-10);
    min-height: var(--control-touch-area);
    padding-inline: var(--space-10);
    border: 0;
    background: transparent;
    color: var(--library-name-ink);
  }
  .entry-options button svg {
    color: var(--action-ink, var(--steel));
  }
  .entry-options button:enabled:hover,
  .entry-options button:focus-visible {
    background: var(--action-bg, var(--tone-green-bg));
    color: var(--action-ink, var(--tone-green-ink));
  }
  .entry-options button:focus-visible {
    outline-offset: calc(-1 * var(--space-3));
  }
  .delete-action {
    --action-ink: var(--tone-red-ink);
    --action-bg: var(--tone-red-bg);
  }
  .entry-options .delete-action {
    margin-top: var(--space-4);
    color: var(--tone-red-ink);
  }
</style>
