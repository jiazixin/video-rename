<script setup lang="ts">
  import { computed, ref, watch, watchPostEffect } from 'vue';
  import { ChevronLeft, ChevronRight } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  const {
    entry,
    strip,
    busy,
    zoom,
    turn,
    notice = ''
  } = defineProps<{
    entry: Entry;
    strip: Entry[];
    busy?: boolean;
    zoom: number;
    turn: number;
    notice?: string;
  }>();
  const emit = defineEmits<{
    previous: [];
    next: [];
    select: [entry: Entry];
    zoom: [value: number];
  }>();
  const aspectRatio = ref('16 / 9');
  const loading = ref(true);
  function loaded(event: Event) {
    const img = event.currentTarget;
    if (img instanceof HTMLImageElement && img.naturalHeight)
      aspectRatio.value = String(img.naturalWidth / img.naturalHeight);
    loading.value = false;
  }
  const thumbnails = ref<HTMLElement>();
  watchPostEffect(() => {
    const box = thumbnails.value;
    const active = box?.querySelector<HTMLElement>(`[data-id="${entry.id}"]`);
    if (box && active)
      box.scrollLeft = active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2;
  });
  const failed = ref(false),
    pan = ref({ x: 0, y: 0 }),
    dragging = ref(false);
  let start = { x: 0, y: 0, panX: 0, panY: 0 };
  watch(
    () => entry.id,
    () => {
      failed.value = false;
      loading.value = true;
      pan.value = { x: 0, y: 0 };
    }
  );
  // Back to the fitted view drops any panning, so a re-zoom starts from the centre.
  watch(
    () => zoom,
    (zoom) => {
      if (zoom <= 1) pan.value = { x: 0, y: 0 };
    }
  );
  const transform = computed(
    () => `translate(${pan.value.x}px, ${pan.value.y}px) scale(${zoom}) rotate(${turn}deg)`
  );
  function grab(e: PointerEvent) {
    if (zoom <= 1 || e.button !== 0) return;
    dragging.value = true;
    start = { x: e.clientX, y: e.clientY, panX: pan.value.x, panY: pan.value.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function drag(e: PointerEvent) {
    if (!dragging.value) return;
    pan.value = { x: start.panX + e.clientX - start.x, y: start.panY + e.clientY - start.y };
  }
  function release() {
    dragging.value = false;
  }
  function toggleZoom() {
    emit('zoom', zoom > 1 ? 1 : 2);
  }
</script>
<template>
  <div class="image-theater">
    <div
      class="media-stage image-stage"
      :style="{ '--media-ratio': aspectRatio }"
      :class="{ zoomed: zoom > 1, dragging }"
      @pointerdown="grab"
      @pointermove="drag"
      @pointerup="release"
      @pointercancel="release"
      @dblclick="toggleZoom"
    >
      <img
        v-if="!failed"
        :key="entry.id"
        class="image-preview"
        :class="{ rotated: turn % 180 !== 0 }"
        :src="`/api/entries/${entry.id}/image`"
        :alt="entry.name"
        :style="{ transform }"
        draggable="false"
        @load="loaded"
        @error="failed = true"
      /><p v-else class="stage-error" role="alert"
        >无法显示图片，文件可能不可用或浏览器不支持其格式。</p
      >
      <span v-if="loading && !failed" role="status" class="loading-media">正在加载图片…</span>
      <button
        class="stage-button previous"
        aria-label="上一张图片"
        :disabled="busy"
        @pointerdown.stop
        @click="emit('previous')"
        ><ChevronLeft :size="24" /></button
      ><button
        class="stage-button next"
        aria-label="下一张图片"
        :disabled="busy"
        @pointerdown.stop
        @click="emit('next')"
        ><ChevronRight :size="24"
      /></button>
    </div>
    <p v-if="notice" class="stage-notice" role="alert">{{ notice }}</p>
    <div v-if="strip.length > 1" ref="thumbnails" class="image-strip" aria-label="同目录图片">
      <button
        v-for="item in strip"
        :key="item.id"
        :data-id="item.id"
        :aria-label="`切换到 ${item.name}`"
        :aria-current="item.id === entry.id ? 'true' : undefined"
        :title="item.name"
        @click="item.id !== entry.id && emit('select', item)"
        ><img :src="`/api/entries/${item.id}/image`" alt="" loading="lazy" decoding="async"
      /></button>
    </div>
  </div>
</template>
<style scoped>
  .image-theater {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
  }
  .image-stage {
    container-type: size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    place-items: center;
    touch-action: none;
    cursor: zoom-in;
  }
  .image-stage.zoomed {
    cursor: grab;
  }
  .image-stage.dragging {
    cursor: grabbing;
  }
  .image-preview {
    place-self: center;
    width: 100%;
    height: 100%;
    object-fit: contain;
    user-select: none;

    transition: transform var(--motion-enter) linear;
  }
  /* Swap the fitted box before a quarter turn so all four corners stay visible. */
  .image-preview.rotated {
    width: 100cqh;
    height: 100cqw;
  }
  .dragging .image-preview {
    transition: none;
  }
  .stage-error {
    color: var(--tone-red-ink);
    font-size: var(--font-size-13);
    padding: 0 var(--space-72);
    text-align: center;
  }
  .stage-notice {
    margin: 0;
    font-size: var(--font-size-12);
    color: var(--tone-red-ink);
    text-align: center;
  }
  .image-strip {
    flex-shrink: 0;
    display: flex;
    position: relative;
    justify-content: safe center;
    gap: var(--space-8);
    overflow-x: auto;
    padding: var(--space-2);
  }
  .image-strip button {
    flex: 0 0 auto;
    width: 80px;
    height: 54px;
    padding: var(--space-2);
    border: 2px solid transparent;
    border-radius: var(--radius-9);
    overflow: hidden;
    background: var(--palette-ffffff);
    opacity: 0.8;
    transition:
      opacity var(--motion-hover) linear,
      border-color var(--motion-hover) linear;
  }
  .image-strip button:hover:not(:disabled) {
    opacity: 1;
    background: var(--palette-ffffff);
    border-color: transparent;
  }
  .image-strip button[aria-current='true'],
  .image-strip button[aria-current='true']:hover:not(:disabled) {
    opacity: 1;
    border-color: var(--mint);
  }
  .image-strip img {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: var(--radius-5);
    object-fit: cover;
  }
  @media (max-width: 600px) {
    .image-strip {
      gap: var(--space-4);
    }
    .image-strip button {
      width: 64px;
      height: var(--control-touch-area);
    }
  }
</style>
