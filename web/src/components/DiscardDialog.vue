<script setup lang="ts">
  import { FilePenLine } from '@lucide/vue';
  import ModalDialog from './ModalDialog.vue';
  import ModalTransition from './ModalTransition.vue';
  const {
    title,
    open,
    target,
    hint = ''
  } = defineProps<{
    title: string;
    open: boolean;
    target: string;
    hint?: string;
  }>();
  const emit = defineEmits<{ decide: [discard: boolean] }>();
</script>
<template>
  <ModalTransition>
    <ModalDialog v-if="open" :title="title" class="compact-dialog" @close="emit('decide', false)">
      <div class="dialog-target danger">
        <span class="target-icon"><FilePenLine :size="22" /></span>
        <div class="target-text">
          <strong>{{ target }}</strong>
          <small v-if="hint">{{ hint }}</small>
        </div>
      </div>
      <template #footer>
        <div class="modal-actions">
          <button type="button" @click="emit('decide', false)">继续编辑</button>
          <button type="button" class="danger-button" @click="emit('decide', true)"
            >放弃修改</button
          >
        </div>
      </template>
    </ModalDialog>
  </ModalTransition>
</template>
