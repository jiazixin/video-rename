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
  <span v-else class="short-name"
    ><bdi dir="ltr">{{ name }}</bdi></span
  >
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
  /* Trim the leading side only when the available space actually runs out. */
  .short-name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .short-name,
  .split-name span:last-child {
    direction: rtl;
    unicode-bidi: isolate;
    text-align: left;
  }
  .split-name span:last-child {
    flex: none;
    max-width: 75%;
  }
  @container name-slot (width < 165px) {
    .split-name {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
    .split-name span:last-child {
      max-width: none;
      text-overflow: clip;
    }
    .short-name {
      direction: ltr;
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: var(--line-height-1-5);
    }
  }
</style>
