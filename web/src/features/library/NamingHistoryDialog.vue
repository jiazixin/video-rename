<script setup lang="ts">
  import { ArrowRight } from '@lucide/vue';
  import type { Entry, Operation } from '../../app/contracts';
  import { errorText } from '../../app/errors';
  import DateTime from '../../components/DateTime.vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import LibraryTargets from './LibraryTargets.vue';

  const { entry, history, hasMore, loading, error } = defineProps<{
    entry: Entry;
    history: Operation[];
    hasMore: boolean;
    loading: boolean;
    error: string;
  }>();
  const emit = defineEmits<{ close: []; loadMore: [] }>();
  const sources: Record<string, string> = { manual: '手动', automatic: '自动', restore: '还原' };

  function status(item: Operation) {
    if (item.status === 'committed') return item.undone ? '已还原' : '成功';
    if (item.status === 'failed') return '失败';
    if (item.status === 'interrupted') return '已中断';
    return '待核对';
  }
</script>

<template>
  <ModalDialog title="命名历史" class="compact-dialog" :submit-error="error" @close="emit('close')">
    <LibraryTargets :entries="[entry]" />
    <ol v-if="history.length" class="records" aria-label="改名记录" tabindex="0">
      <li v-for="item in history" :key="item.id">
        <div class="meta">
          <span>{{ sources[item.source] ?? item.source }}</span>
          <span class="result" :class="item.undone ? 'undone' : item.status">{{
            status(item)
          }}</span>
          <DateTime class="created" :value="item.created" />
        </div>
        <div class="change">
          <bdi>{{ item.old_name }}</bdi>
          <template v-if="item.old_name !== item.new_name">
            <ArrowRight :size="14" aria-hidden="true" />
            <span v-if="item.status !== 'committed'" class="proposed">拟用</span>
            <bdi class="destination">{{ item.new_name }}</bdi>
          </template>
          <span v-else class="unchanged">名称未变</span>
        </div>
        <div v-if="item.error" class="reason">{{ errorText(item.error) }}</div>
      </li>
    </ol>
    <div v-if="loading" class="message" role="status">加载中…</div>
    <div v-else-if="!history.length && !error" class="message">暂无记录</div>
    <button v-else-if="hasMore && !error" type="button" class="more" @click="emit('loadMore')"
      >加载更多</button
    >
    <template v-if="error" #footer>
      <div class="modal-actions">
        <button type="button" @click="emit('loadMore')">重试</button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
  .records,
  .message {
    margin: var(--space-16) 0 0;
    padding: 0;
    font-size: var(--font-size-13);
    list-style: none;
  }
  .records li,
  .message {
    border-top: 1px solid var(--line);
    padding-top: var(--space-14);
  }
  .records li + li {
    margin-top: var(--space-14);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-6);
    font-weight: var(--font-weight-500);
    margin-bottom: var(--space-6);
  }
  .created {
    margin-left: auto;
    grid-auto-flow: column;
  }
  .result {
    font-size: var(--font-size-12);
    border-radius: var(--radius-6);
    padding: var(--space-2) var(--space-6);
    color: var(--tone-amber-ink);
    background: var(--tone-amber-bg);
  }
  .committed {
    color: var(--tone-green-ink);
    background: var(--tone-green-bg);
  }
  .undone {
    color: var(--steel);
    background: var(--control-hover);
  }
  .failed,
  .interrupted {
    color: var(--tone-red-ink);
    background: var(--tone-red-bg);
  }
  .change,
  .message {
    color: var(--steel);
  }
  .change bdi {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .change svg {
    display: inline;
    vertical-align: middle;
    margin-inline: var(--space-6);
  }
  .destination {
    color: var(--library-name-ink);
    font-weight: var(--font-weight-500);
  }
  .proposed {
    margin-right: var(--space-4);
  }
  .unchanged {
    margin-left: var(--space-8);
  }
  .reason {
    margin-top: var(--space-6);
    color: var(--tone-red-ink);
    font-size: var(--font-size-12);
  }
  .message {
    text-align: center;
  }
  .more {
    width: 100%;
    margin-top: var(--space-16);
  }
</style>
