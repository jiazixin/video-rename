<script setup lang="ts">
  import ModalDialog from './ModalDialog.vue';
  import ModalTransition from './ModalTransition.vue';
  const { title, open, compact } = defineProps<{
    title: string;
    open: boolean;
    compact?: boolean;
  }>();
  const emit = defineEmits<{ decide: [discard: boolean] }>();
</script>
<template>
  <ModalTransition>
    <ModalDialog
      v-if="open"
      :title="title"
      :class="{ 'compact-dialog': compact }"
      @close="emit('decide', false)"
    >
      <slot v-if="compact" />
      <p v-else><slot /></p>
      <div class="modal-actions">
        <button type="button" @click="emit('decide', false)">继续编辑</button>
        <button type="button" class="danger-button" @click="emit('decide', true)">放弃修改</button>
      </div>
    </ModalDialog>
  </ModalTransition>
</template>
