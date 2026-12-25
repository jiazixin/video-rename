<script setup lang="ts">
  import { computed, type Component } from 'vue';
  import {
    CircleCheck,
    CircleMinus,
    Ellipsis,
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
  const emit = defineEmits<{ more: []; action: [entry: Entry, action: EntryAction] }>();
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
      { id: 'rename', label: '手动改名', icon: PenLine, show: true },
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
  const visible = computed(() =>
    actions.value.filter(({ id, show }) => {
      if (!show || expanded) return show;
      if (id === 'history' || id === 'delete') return false;
      if (id === 'unmark' && directory.value) return false;
      return true;
    })
  );
</script>
<template>
  <div :class="expanded ? 'entry-options' : 'row-actions'">
    <button
      v-for="item in visible"
      :key="item.id"
      :title="item.title ?? item.label"
      :class="item.style"
      :disabled="item.disabled"
      :tabindex="compact ? -1 : undefined"
      :aria-label="expanded ? item.label : `${item.label} ${entry.name}`"
      @click="emit('action', entry, item.id)"
    >
      <component :is="item.icon" :size="expanded ? 18 : 15" /><template v-if="expanded">{{
        item.label
      }}</template>
    </button>
    <button
      v-if="!expanded"
      class="row-more"
      :aria-label="`更多操作 ${entry.name}`"
      title="更多操作与完整名称"
      aria-haspopup="dialog"
      @click="emit('more')"
      ><Ellipsis :size="18"
    /></button>
  </div>
</template>
<style scoped>
  @media (max-width: 1240px) {
    .row-actions .row-more {
      display: none;
    }
  }
  .entry-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-8);
    margin-top: var(--space-16);
  }
  .entry-options button {
    min-height: var(--control-touch-area);
    padding-inline: var(--space-6);
  }
  .delete-action {
    --action-ink: var(--tone-red-ink);
    --action-bg: var(--tone-red-bg);
  }
  .entry-options .delete-action {
    background: var(--tone-red-bg);
    color: var(--tone-red-ink);
  }
</style>
