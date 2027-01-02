<script setup lang="ts">
  import { Undo2 } from '@lucide/vue';
  import { errorText } from '../../app/errors';
  import DateTime from '../../components/DateTime.vue';
  import { formatCount } from '../../lib/format/number';
  import { displayPath } from '../../lib/format/path';
  import NumberingDiagnostics from './NumberingDiagnostics.vue';
  import type { NumberingBatch } from './numbering-task';

  const { records, busy, error, unit } = defineProps<{
    records: NumberingBatch[];
    busy: boolean;
    error: string;
    unit: string;
  }>();
  const emit = defineEmits<{
    restore: [batch: NumberingBatch];
    recover: [batch: NumberingBatch];
  }>();
  const states: Record<string, string> = {
    committed: '已完成',
    restored: '已还原',
    rolled_back: '已恢复原名',
    review: '待核对',
    running: '执行中',
    rollback: '正在恢复'
  };
</script>

<template>
  <div v-if="records.length" class="numbering-history" tabindex="0">
    <article v-for="batch in records" :key="batch.id" class="numbering-record">
      <div>
        <strong>
          <template v-if="batch.path">{{ displayPath(batch.path) }} · </template>
          {{ batch.undo_of ? '还原' : '编号' }} · {{ states[batch.status] || batch.status }}
        </strong>
        <div class="numbering-record-meta">
          <DateTime class="record-time" :value="batch.created" />
          <span
            >{{ batch.undo_of ? '还原' : '修改' }} {{ formatCount(batch.changed) }} /
            {{ formatCount(batch.total) }} {{ unit }}</span
          >
        </div>
        <div v-if="batch.error" class="reason">{{ errorText(batch.error) }}</div>
        <NumberingDiagnostics
          v-if="batch.processing_log"
          :message="errorText(batch.error)"
          :diagnostics="batch.processing_log"
        />
      </div>
      <button
        v-if="batch.status === 'committed' && !batch.undo_of && batch.changed"
        type="button"
        :disabled="busy"
        aria-label="还原本次编号"
        @click="emit('restore', batch)"
      >
        <Undo2 :size="15" />还原
      </button>
      <button
        v-if="['review', 'running', 'rollback'].includes(batch.status)"
        type="button"
        :disabled="busy"
        @click="emit('recover', batch)"
        >重试恢复原名</button
      >
    </article>
  </div>
  <div v-else-if="!busy && !error" class="numbering-empty">暂无编号记录</div>
</template>

<style scoped>
  .numbering-history {
    overflow: auto;
  }
  .numbering-record {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-12);
    font-size: var(--font-size-13);
  }
  .numbering-record + .numbering-record {
    padding-top: var(--space-14);
    margin-top: var(--space-14);
    border-top: 1px solid var(--line);
  }
  .numbering-record > div {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .numbering-record > button {
    flex: none;
  }
  .numbering-record-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-4) var(--space-12);
    margin-top: var(--space-6);
    color: var(--steel);
    font-size: var(--font-size-12);
  }
  .record-time {
    grid-auto-flow: column;
  }
  .reason {
    color: var(--tone-red-ink);
    margin-top: var(--space-6);
  }
  @media (max-width: 600px) {
    .numbering-record {
      align-items: flex-start;
      flex-wrap: wrap;
    }
  }
</style>
