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
  const error = ref('');
  type Count = { total: number };
  const totals = ref<{ success: Count; failure: Count }>();
  const total = ref<number>();
  const blocked = computed(() => saving.value || (all.value ? !total.value : !ids.length));
  const confirmLabel = computed(() => {
    if (saving.value) return '正在清除…';
    if (!all.value || total.value === undefined) return '确认清除';
    if (extraction) return `清除全部已结束记录（${total.value} 条）`;
    return `清除全部${label}记录（${total.value} 条）`;
  });
  // The active list is filtered. Fetch the smallest supported unfiltered page before allowing a full clear.
  async function readCounts() {
    error.value = '';
    try {
      if (extraction) {
        const data = await api<{ success: Count; failure: Count }>('/extractions?limit=50');
        totals.value = data;
        total.value = data.success.total + data.failure.total;
      } else {
        total.value = (await api<Count>(`/logs?category=${category}&limit=50`)).total;
      }
    } catch (e) {
      error.value = errorText(e);
    }
  }
  async function clear() {
    if (blocked.value || all.value === undefined) return;
    saving.value = true;
    error.value = '';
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
      error.value = errorText(e);
    } finally {
      saving.value = false;
    }
  }
  onMounted(readCounts);
</script>
<template>
  <ModalDialog
    :title="extraction ? '清除抽帧记录' : '清除运行记录'"
    @close="!saving && emit('close')"
  >
    <template v-if="extraction">
      <p>清除全部已结束的抽帧成功和失败记录，包含其他页，不受筛选条件限制。</p>
      <p v-if="totals">成功 {{ totals.success.total }} 条 · 失败 {{ totals.failure.total }} 条</p>
      <p class="help">清除后无法恢复。正在抽帧的记录和已有截图缓存会保留。</p>
    </template>
    <template v-else>
      <p>清除{{ label }}记录</p>
      <label class="check-label"
        ><input
          v-model="all"
          type="radio"
          name="clear-scope"
          :value="false"
          :disabled="!ids.length || saving"
        /><span>已选 {{ ids.length }} 条</span></label
      >
      <label class="check-label"
        ><input
          v-model="all"
          type="radio"
          name="clear-scope"
          :value="true"
          :disabled="saving || !total"
        /><span
          >当前分类的全部记录（包括其他页，不受筛选条件限制）<template v-if="total !== undefined">
            · {{ total }} 条</template
          ></span
        ></label
      >
      <p class="help">清除后无法恢复。文件、还原数据和已处理标记不受影响。</p>
    </template>
    <p v-if="total === undefined && !error" role="status">正在核对记录总数…</p>
    <p v-if="all && total !== undefined" class="help"
      >数量为打开时的统计，执行时新增的记录也会清除。</p
    >
    <div v-if="error" class="notice error" role="alert"
      >{{ error }}<button v-if="total === undefined" @click="readCounts">重试</button></div
    >
    <div class="modal-actions"
      ><button :disabled="saving" @click="emit('close')">取消</button
      ><button class="cancel-run" :disabled="blocked" @click="clear"
        ><Trash2 :size="16" />{{ confirmLabel }}</button
      ></div
    >
  </ModalDialog>
</template>
