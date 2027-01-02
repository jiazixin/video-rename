<script setup lang="ts">
  import { formErrorSummary, vFormErrors } from '../../app/form-errors';
  import './library.css';
  import { renameFeedback, renameTarget } from './rename-validation';
  import { computed, nextTick, onMounted, useId, useTemplateRef } from 'vue';
  import { Check } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import LibraryTargets from './LibraryTargets.vue';
  import NamingHistoryDialog from './NamingHistoryDialog.vue';
  import RestoreDialog from './RestoreDialog.vue';
  import LibraryRunDialog from './LibraryRunDialog.vue';
  import type { Entry, Operation } from '../../app/contracts';
  import type { EntryDialogMode } from './entry-dialog';
  // One entry's rename, restore, run submission or naming history.
  const {
    mode,
    entry,
    history,
    extension,
    error,
    saving,
    formError,
    hasMoreHistory,
    loadingHistory
  } = defineProps<{
    formError: unknown;
    hasMoreHistory: boolean;
    loadingHistory: boolean;
    mode: EntryDialogMode;
    entry: Entry;
    history: Operation[];
    extension: string;
    error: string;
    saving: boolean;
  }>();
  const newName = defineModel<string>('newName', { required: true });
  const modelConfigID = defineModel<number>('modelConfigId', { required: true });
  const recursive = defineModel<boolean>('recursive', { required: true });
  const emit = defineEmits<{ close: []; submit: []; loadMore: [] }>();
  const formId = useId();
  const feedbackId = useId();
  const editor = useTemplateRef('editor');
  const input = useTemplateRef('nameInput');
  onMounted(() => {
    if (mode === 'rename') void nextTick(() => input.value?.select());
  });
  const submitError = computed(() =>
    error && formError ? formErrorSummary(editor.value, formError) : error
  );
  const restoreName = computed(() => history.find((x) => x.id === entry.restore_id)?.old_name);
  const feedback = computed(() => renameFeedback(newName.value, extension));
  const blocked = computed(
    () => saving || !!feedback.value.error || renameTarget(newName.value, extension) === entry.name
  );
</script>

<template>
  <LibraryRunDialog
    v-if="mode === 'auto' || mode === 'extract'"
    v-model:model-config-id="modelConfigID"
    v-model:recursive="recursive"
    :action="mode"
    :entries="[entry]"
    :saving="saving"
    :error="error"
    :form-error="formError"
    @close="emit('close')"
    @submit="emit('submit')"
  />
  <RestoreDialog
    v-else-if="mode === 'restore'"
    :entries="[entry]"
    :restore-name="restoreName"
    :loading="loadingHistory"
    :saving="saving"
    :error="error"
    @retry="emit('loadMore')"
    @close="emit('close')"
    @submit="emit('submit')"
  />
  <NamingHistoryDialog
    v-else-if="mode === 'history'"
    :entry="entry"
    :history="history"
    :has-more="hasMoreHistory"
    :loading="loadingHistory"
    :error="error"
    @load-more="emit('loadMore')"
    @close="emit('close')"
  />
  <ModalDialog
    v-else
    class="compact-dialog"
    title="手动改名"
    :submit-error="submitError"
    @close="!saving && emit('close')"
  >
    <form
      :id="formId"
      ref="editor"
      v-form-errors.announce="formError"
      @submit.prevent="!blocked && emit('submit')"
    >
      <LibraryTargets :entries="[entry]" />
      <label class="rename-field">
        新名称
        <span class="name-input">
          <input
            ref="nameInput"
            v-model="newName"
            name="name"
            aria-label="新名称"
            required
            :disabled="saving"
            :aria-invalid="feedback.error ? true : undefined"
            :aria-describedby="feedback.error || feedback.hint ? feedbackId : undefined"
          />
          <span v-if="extension">{{ extension }}</span>
        </span>
        <span
          v-if="feedback.error || feedback.hint"
          :id="feedbackId"
          :class="feedback.error ? 'field-error' : 'remaining'"
          :role="feedback.error ? 'alert' : 'status'"
          >{{ feedback.error || feedback.hint }}</span
        >
      </label>
    </form>
    <template #footer>
      <div class="modal-actions">
        <button type="button" :disabled="saving" @click="emit('close')">取消</button>
        <button class="primary" type="submit" :form="formId" :disabled="blocked">
          <Check :size="16" />{{ saving ? '保存中…' : '保存' }}
        </button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
  .rename-field {
    margin: var(--space-16) 0 0;
    gap: var(--space-8);
    font-weight: var(--font-weight-600);
  }
  .name-input {
    display: flex;
    align-items: center;
    gap: var(--space-8);
  }
  .name-input input {
    min-height: var(--space-40);
    border-radius: var(--radius-8);
    font-size: var(--font-size-14);
    font-weight: var(--font-weight-400);
  }
  .name-input span,
  .remaining {
    color: var(--steel);
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-400);
  }
  @media (max-width: 600px) {
    .name-input input {
      min-height: var(--control-touch-area);
    }
  }
</style>
