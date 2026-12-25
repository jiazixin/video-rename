<script setup lang="ts">
  import type { Entry } from '../../app/contracts';
  import { isVideo } from './entry-types';
  import { computed, ref } from 'vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import { ModelPicker } from '../models';
  // Confirms a batch over the selection: extract frames, auto-rename or restore names.
  const { action, entries, selection, saving, progress, error } = defineProps<{
    action: 'extract' | 'auto' | 'restore';
    entries: Entry[];
    selection: Entry[];
    saving: boolean;
    progress: string;
    error: string;
  }>();
  const count = computed(() => entries.length);
  const hasDirectory = computed(() => entries.some((e) => e.kind === 'directory'));
  const exclusions = computed(() => {
    const eligible = new Set(entries.map((e) => e.id));
    return selection.filter((e) => !eligible.has(e.id));
  });
  function reason(e: Entry) {
    if (e.task_status) return '有活动任务';
    if (action === 'restore') return '没有可还原名称';
    if (e.kind !== 'directory' && !isVideo(e)) return '不是视频或目录';
    return '已处理';
  }
  const modelConfigID = defineModel<number>('modelConfigId', { required: true });
  const recursive = defineModel<boolean>('recursive', { required: true });
  const emit = defineEmits<{ close: []; submit: [] }>();
  const titles = { extract: '批量抽帧', auto: '批量自动命名', restore: '批量还原' } as const;
  const submitLabels = { extract: '抽帧', auto: '开始自动命名', restore: '确认批量还原' } as const;
  const confirmed = ref(false);
  const isBlocked = computed(
    () =>
      saving || !count.value || (action === 'auto' && (!modelConfigID.value || !confirmed.value))
  );
  const submitLabel = computed(() => (saving ? '正在处理…' : submitLabels[action]));
  function close() {
    if (!saving) emit('close');
  }
</script>

<template>
  <ModalDialog :title="titles[action]" @close="close"
    ><form @submit.prevent="!isBlocked && emit('submit')">
      <p>已选 {{ selection.length }} 项，符合 {{ count }} 项，排除 {{ exclusions.length }} 项。</p>
      <details :open="entries.length <= 5"
        ><summary>查看处理目标（{{ count }}）</summary>
        <ul class="target-names" tabindex="0"
          ><li v-for="e in entries" :key="e.id"
            >{{ e.name }}<span v-if="e.kind === 'directory'">（目录）</span></li
          ></ul
        ></details
      >
      <details v-if="exclusions.length"
        ><summary>查看排除原因</summary
        ><ul class="target-names" tabindex="0"
          ><li v-for="e in exclusions" :key="e.id">{{ e.name }} · {{ reason(e) }}</li></ul
        ></details
      >
      <template v-if="action === 'auto' || action === 'extract'"
        ><p>处理选中的 {{ count }} 个条目，创建一个批次。</p
        ><ModelPicker
          v-if="action === 'auto'"
          v-model="modelConfigID"
          @verified="confirmed = $event"
        /><p v-if="hasDirectory" class="help">每个目录按一项计，实际视频数以扫描结果为准。</p
        ><label v-if="hasDirectory" class="check-label"
          ><input v-model="recursive" type="checkbox" role="switch" /><span>包含子目录</span></label
        ><p class="help">{{
          action === 'extract'
            ? '预先生成截图供后续重命名使用，已有有效截图直接复用。结果见“抽帧记录”。'
            : '已命名和正在处理的视频会跳过。'
        }}</p></template
      >
      <template v-else
        ><p>还原选中的 {{ count }} 个条目最近一次改名。目录还原只恢复目录名称。</p
        ><p class="help">还原后可以再次自动命名。冲突条目保留原状。</p></template
      ><p v-if="progress" role="status">{{ progress }}</p
      ><div v-if="error" class="notice error batch-errors" role="alert">{{ error }}</div
      ><div class="modal-actions"
        ><button type="button" :disabled="saving" @click="emit('close')">关闭</button
        ><button class="primary" :disabled="isBlocked">{{ submitLabel }}</button></div
      ></form
    ></ModalDialog
  >
</template>
