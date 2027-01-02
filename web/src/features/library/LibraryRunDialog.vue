<script setup lang="ts">
  import { computed, ref, useId } from 'vue';
  import { Images, Sparkles } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  import { vFormErrors } from '../../app/form-errors';
  import ModalDialog from '../../components/ModalDialog.vue';
  import LibraryTargets from './LibraryTargets.vue';
  import { ModelPicker } from '../models';

  const {
    action,
    entries,
    batch,
    excluded = [],
    saving,
    error,
    formError = null
  } = defineProps<{
    action: 'auto' | 'extract';
    entries: Entry[];
    batch?: boolean;
    excluded?: { id: number; name: string; reason: string }[];
    saving: boolean;
    error: string;
    formError?: unknown;
  }>();
  const modelConfigID = defineModel<number>('modelConfigId', { required: true });
  const recursive = defineModel<boolean>('recursive', { required: true });
  const emit = defineEmits<{ close: []; submit: [] }>();
  const runForm = useId();
  const isNaming = computed(() => action === 'auto');
  const title = computed(() => {
    if (isNaming.value) return batch ? '批量自动命名' : '自动命名';
    return batch ? '批量抽帧' : '目录抽帧';
  });
  const submitLabel = computed(() => {
    if (saving) return '正在提交…';
    return isNaming.value ? '开始改名' : '开始抽帧';
  });
  const confirmed = ref(false);
  const blocked = computed(
    () =>
      saving || !entries.length || (isNaming.value && (!modelConfigID.value || !confirmed.value))
  );
  const hasDirectory = computed(() => entries.some((entry) => entry.kind === 'directory'));
</script>

<template>
  <ModalDialog
    class="compact-dialog"
    :title="title"
    :submit-error="error"
    @close="!saving && emit('close')"
  >
    <form
      :id="runForm"
      v-form-errors="formError"
      class="run-form"
      :class="{ naming: isNaming }"
      @submit.prevent="!blocked && emit('submit')"
    >
      <LibraryTargets
        :entries="entries"
        :batch="batch"
        :excluded="excluded"
        :hint="!batch && hasDirectory ? '忽略搜索、筛选和勾选' : ''"
      />
      <ModelPicker
        v-if="isNaming"
        v-model="modelConfigID"
        data-field="model_config_id"
        @verified="confirmed = $event"
      />
      <label v-if="hasDirectory" class="recursive">
        <span>包含子目录</span>
        <input v-model="recursive" name="recursive" type="checkbox" role="switch" />
      </label>
    </form>
    <template #footer>
      <div class="modal-actions">
        <button type="button" :disabled="saving" @click="emit('close')">取消</button>
        <button class="primary" :form="runForm" type="submit" :disabled="blocked">
          <Sparkles v-if="isNaming" :size="16" /><Images v-else :size="16" />{{ submitLabel }}
        </button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
  .run-form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-16);
  }
  .recursive {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    margin: 0;
  }
  @media (max-width: 600px) {
    .run-form.naming {
      gap: var(--space-6);
    }
    .naming .recursive {
      margin-top: var(--space-10);
    }
  }
</style>
