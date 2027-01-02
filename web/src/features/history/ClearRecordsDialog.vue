<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue';
  import { Trash2 } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import { useApi } from '../../app/use-api';
  import { errorText } from '../../app/errors';
  const { category, ids = [] } = defineProps<{ category: string; ids?: number[] }>();
  const emit = defineEmits<{ close: []; cleared: [count: number] }>();
  const { api } = useApi();
  const extraction = category === 'extraction';
  const label = category === 'success' ? '成功' : '失败';
  const all = ref<boolean>();
  if (extraction || ids.length) all.value = extraction;
  const saving = ref(false);
  const countError = ref('');
  const submitError = ref('');
  type Count = { total: number };
  const totals = ref<{ success: Count; failure: Count }>();
  const total = ref<number>();
  const blocked = computed(() => saving.value || (all.value ? !total.value : !ids.length));
  const confirmLabel = computed(() => {
    if (saving.value) return '正在清除…';
    if (!all.value || total.value === undefined) return '确认清除';
    return `清除全部（${total.value} 条）`;
  });
  // The active list is filtered. Fetch the smallest supported unfiltered page before allowing a full clear.
  async function readCounts() {
    countError.value = '';
    try {
      if (extraction) {
        const data = await api<{ success: Count; failure: Count }>('/extractions?limit=50');
        totals.value = data;
        total.value = data.success.total + data.failure.total;
      } else {
        total.value = (await api<Count>(`/logs?category=${category}&limit=50`)).total;
      }
    } catch (e) {
      countError.value = errorText(e);
    }
  }
  async function clear() {
    if (blocked.value || all.value === undefined) return;
    saving.value = true;
    submitError.value = '';
    try {
      const body = extraction
        ? { all: true }
        : { category, all: all.value, ids: all.value ? [] : ids };
      const result = await api<{ deleted: number }>(
        extraction ? '/extractions/clear' : '/logs/clear',
        { method: 'POST', feedback: 'inline', body }
      );
      emit('cleared', result.deleted);
    } catch (e) {
      submitError.value = errorText(e);
    } finally {
      saving.value = false;
    }
  }
  onMounted(readCounts);
</script>
<template>
  <ModalDialog
    class="compact-dialog clear-records"
    :title="extraction ? '清除抽帧记录' : '清除运行记录'"
    :submit-error="submitError"
    @close="!saving && emit('close')"
  >
    <div class="dialog-target danger">
      <span class="target-icon"><Trash2 :size="22" /></span>
      <div class="target-text">
        <strong>{{ extraction ? '全部已结束记录' : label + '记录' }}</strong>
        <small v-if="totals"
          >成功 {{ totals.success.total }} 条 · 失败 {{ totals.failure.total }} 条</small
        >
        <small>{{ all ? '含执行前新增记录，清除后无法恢复' : '清除后无法恢复' }}</small>
      </div>
    </div>
    <div v-if="!extraction" class="clear-options" role="radiogroup" aria-label="清除范围">
      <label>
        <input
          v-model="all"
          type="radio"
          name="clear-scope"
          :value="false"
          :disabled="!ids.length || saving"
        />
        <span>已选 {{ ids.length }} 条</span>
      </label>
      <label>
        <input
          v-model="all"
          type="radio"
          name="clear-scope"
          :value="true"
          :disabled="saving || !total"
        />
        <span>{{ total === undefined ? '全部记录' : `全部记录 ${total} 条` }}</span>
      </label>
    </div>
    <template v-if="total === undefined">
      <div v-if="countError" class="notice error" role="alert"
        >{{ countError }}<button :disabled="saving" @click="readCounts">重试</button></div
      >
      <p v-else role="status">统计中…</p>
    </template>
    <template #footer>
      <div class="modal-actions">
        <button :disabled="saving" @click="emit('close')">取消</button>
        <button class="danger-button" :disabled="blocked" @click="clear"
          ><Trash2 :size="16" />{{ confirmLabel }}</button
        >
      </div>
    </template>
  </ModalDialog>
</template>
<style scoped>
  .clear-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-24);
    margin-top: var(--space-12);
  }
  .clear-options label {
    display: inline-flex;
    flex-direction: row;
    align-items: center;
    gap: var(--space-8);
    min-height: var(--control-touch-area);
    margin: 0;
    font-size: var(--font-size-13);
    cursor: pointer;
  }
  .clear-options label:has(:disabled) {
    color: var(--ash);
    cursor: default;
  }
  .clear-options input {
    width: var(--space-16);
  }
  .clear-records .modal-actions {
    flex-wrap: wrap;
  }
</style>
