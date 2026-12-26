<script setup lang="ts">
  import { computed, ref, useTemplateRef, watchPostEffect } from 'vue';
  const { name } = defineProps<{ name: string }>();
  const head = useTemplateRef('head');
  const tail = useTemplateRef('tail');
  const marker = useTemplateRef('marker');
  const compact = ref('');

  // Keep the sequence number and extension visible even for shared, very long prefixes.
  const parts = computed(() => {
    const maxTail = 12;
    if (name.length <= maxTail) return;
    const chars = Array.from(new Intl.Segmenter().segment(name));
    if (chars.length <= maxTail) return;
    const dot = chars.map((part) => part.segment).lastIndexOf('.');
    const suffix = dot > 0 ? chars.length - dot : 0;
    const tailLength = Math.min(maxTail, Math.max(7, suffix + 4));
    // Keep boundary spaces in the full name, outside the retained suffix.
    const tail = name.slice(chars.at(-tailLength)?.index).trimStart();
    const head = name.slice(0, name.length - tail.length);
    const offsets = chars.map((part) => part.index).filter((index) => index < head.length);
    return { head, tail, offsets };
  });

  function fitName(prefix: HTMLElement, dots: HTMLElement, suffix: HTMLElement) {
    const split = parts.value;
    const text = prefix.firstElementChild?.firstChild;
    const markerWidth = dots.getBoundingClientRect().width;
    const available = prefix.getBoundingClientRect().width;
    if (!split || !text || !markerWidth || available < markerWidth) return '';
    // Leave leading-side clipping to the suffix when even the tail cannot fit.
    if (suffix.scrollWidth > suffix.clientWidth) return '';
    const range = document.createRange();
    range.selectNodeContents(text);
    if (range.getBoundingClientRect().width <= available) return '';

    let low = 0;
    let high = split.offsets.length;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      range.setEnd(text, split.offsets[mid] ?? split.head.length);
      if (range.getBoundingClientRect().width + markerWidth <= available) low = mid;
      else high = mid;
    }
    return split.head.slice(0, split.offsets[low]).trimEnd() + '…' + split.tail;
  }

  // Native ellipsis leaves unused width before the fixed tail. Fit whole graphemes
  // and paint the shortened name as one string without changing the measured row.
  watchPostEffect((onCleanup) => {
    const prefix = head.value;
    const suffix = tail.value;
    const dots = marker.value;
    compact.value = '';
    if (!prefix || !dots || !suffix || !parts.value) return;
    const observer = new ResizeObserver(() => {
      compact.value = fitName(prefix, dots, suffix);
    });
    observer.observe(prefix);
    observer.observe(suffix);
    observer.observe(dots);
    onCleanup(() => {
      observer.disconnect();
    });
  });
</script>
<template>
  <span v-if="parts" class="split-name" :class="{ compact }"
    ><span ref="head"
      ><bdi dir="ltr">{{ parts.head }}</bdi></span
    ><bdi ref="marker" class="marker" aria-hidden="true"></bdi
    ><bdi v-if="compact" dir="ltr">{{ compact }}</bdi
    ><span ref="tail"
      ><bdi dir="ltr">{{ parts.tail }}</bdi></span
    ></span
  >
  <span v-else class="short-name"
    ><bdi dir="ltr">{{ name }}</bdi></span
  >
</template>
<style scoped>
  .split-name {
    position: relative;
    display: flex;
    min-width: 0;
    white-space: pre;
  }
  .split-name > bdi {
    position: absolute;
    inset: 0 auto auto 0;
  }
  /* WebKit clips text ranges at the native ellipsis inside an inline text run. */
  .split-name > span:first-child > bdi {
    display: inline-block;
  }
  .marker {
    visibility: hidden;
  }
  .marker::before {
    content: '…';
  }
  .compact > span {
    visibility: hidden;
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
    /* The two-line layout has no inline join to tighten. */
    .marker {
      display: none;
    }
    .split-name > span:first-child > bdi {
      display: inline;
    }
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
