<script setup lang="ts">
  import ModalDialog from './ModalDialog.vue';
  import ModalTransition from './ModalTransition.vue';
  const { title, open } = defineProps<{ title: string; open: boolean }>();
  const emit = defineEmits<{ decide: [discard: boolean] }>();
</script>
<template>
  <ModalTransition>
    <ModalDialog v-if="open" :title="title" @close="emit('decide', false)">
      <p><slot /></p>
      <div class="modal-actions">
        <button type="button" @click="emit('decide', false)">继续编辑</button>
        <button type="button" class="danger-button" @click="emit('decide', true)">放弃修改</button>
      </div>
    </ModalDialog>
  </ModalTransition>
</template>
