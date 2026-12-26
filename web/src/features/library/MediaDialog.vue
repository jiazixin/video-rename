<script setup lang="ts">
  import { computed } from 'vue';
  import { AudioLines, Film, Image } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import { nameWithoutExtension } from './entry-types';
  import './theater.css';

  const { name, kind, position } = defineProps<{
    name: string;
    kind: 'video' | 'image' | 'audio';
    position: string;
  }>();
  const emit = defineEmits<{ close: [] }>();
  const icons = { video: Film, image: Image, audio: AudioLines };
  const base = computed(() => nameWithoutExtension(name));
</script>
<template>
  <ModalDialog
    :title="name"
    theater
    :class="{ 'audio-dialog': kind === 'audio' }"
    @close="emit('close')"
  >
    <template #title>
      <span class="media-icon" aria-hidden="true"><component :is="icons[kind]" :size="19" /></span>
      <span class="media-name" :title="name">{{ base }}</span
      ><span class="extension">{{ name.slice(base.length) }}</span>
    </template>
    <template #header
      ><span v-if="position" class="position">{{ position }}</span></template
    >
    <template #tools><slot name="tools" /></template>
    <slot />
  </ModalDialog>
</template>
<style scoped>
  .media-icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    margin-right: var(--space-10);
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
    border-radius: var(--radius-9);
  }
  .media-name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .extension {
    white-space: nowrap;
    flex: none;
    color: var(--steel);
    font-weight: var(--font-weight-400);
  }
  .position {
    flex: none;
    padding: var(--space-3) var(--space-10);
    border-radius: var(--radius-pill);
    color: var(--library-header-ink);
    background: var(--sidebar-bg);
    font-size: var(--font-size-12);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  @media (max-width: 600px) {
    .media-icon {
      display: none;
    }
    .position {
      padding-inline: var(--space-7);
    }
  }
</style>
