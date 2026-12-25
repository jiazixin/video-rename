<script setup lang="ts">
  import { computed } from 'vue';
  const { name } = defineProps<{ name: string }>();
  // Keep the sequence number and extension visible even for shared, very long prefixes.
  const parts = computed(() => {
    const chars = Array.from(name);
    if (chars.length <= 12) return;
    const dot = chars.lastIndexOf('.');
    const suffix = dot > 0 ? chars.length - dot : 0;
    const tail = Math.min(12, Math.max(7, suffix + 4));
    return { head: chars.slice(0, -tail).join(''), tail: chars.slice(-tail).join('') };
  });
</script>
<template>
  <span v-if="parts" class="split-name"
    ><span>{{ parts.head }}</span
    ><span
      ><bdi dir="ltr">{{ parts.tail }}</bdi></span
    ></span
  >
  <template v-else>{{ name }}</template>
</template>
<style scoped>
  .split-name {
    display: flex;
    min-width: 0;
    white-space: nowrap;
  }
  .split-name span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .split-name span:last-child {
    flex: none;
    max-width: 70%;
    direction: rtl;
    unicode-bidi: isolate;
    text-align: left;
  }
</style>
