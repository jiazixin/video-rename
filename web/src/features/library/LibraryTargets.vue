<script setup lang="ts">
  import { computed } from 'vue';
  import { ChevronDown, Files, FileVideo, FileAudio, File, Folder, Image } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  import { formatCount } from '../../lib/format/number';
  import { isAudio, isImage, isVideo } from './entry-types';

  const {
    entries,
    batch,
    excluded = [],
    hint = ''
  } = defineProps<{
    entries: Entry[];
    batch?: boolean;
    excluded?: { id: number; name: string; reason: string }[];
    hint?: string;
  }>();

  const types = {
    video: { icon: FileVideo, label: '视频', unit: '个' },
    image: { icon: Image, label: '图片', unit: '张' },
    audio: { icon: FileAudio, label: '音频', unit: '个' },
    file: { icon: File, label: '文件', unit: '个' },
    directory: { icon: Folder, label: '目录', unit: '个' }
  };
  function entryType(entry: Entry): keyof typeof types {
    if (entry.kind === 'directory') return 'directory';
    if (isImage(entry)) return 'image';
    if (isAudio(entry)) return 'audio';
    return isVideo(entry) ? 'video' : 'file';
  }
  const first = computed(() => entries[0]);
  const batchSummary = computed(() => {
    const counts = { video: 0, image: 0, audio: 0, file: 0, directory: 0 };
    for (const entry of entries) counts[entryType(entry)]++;
    const parts = [];
    for (const type of Object.keys(counts) as (keyof typeof types)[]) {
      const { label, unit } = types[type];
      const count = counts[type];
      if (count) parts.push(`${formatCount(count)} ${unit}${label}`);
    }
    return parts.length ? parts : ['无可处理项'];
  });
</script>

<template>
  <details v-if="batch" class="batch-targets">
    <summary class="dialog-target">
      <span class="target-icon"><Files :size="23" /></span>
      <span class="target-text">
        <strong class="counts">
          <template v-for="(part, index) in batchSummary" :key="part">
            <span v-if="index" class="separator"> · </span><span>{{ part }}</span>
          </template>
        </strong>
        <small v-if="excluded.length"
          >已选 {{ formatCount(entries.length + excluded.length) }} 项 · 排除
          {{ formatCount(excluded.length) }} 项</small
        >
        <small v-if="hint">{{ hint }}</small>
      </span>
      <span class="expand">明细<ChevronDown :size="14" /></span>
    </summary>
    <ul class="target-names" aria-label="所选明细" tabindex="0">
      <li v-for="item in entries" :key="item.id">
        <component
          :is="types[entryType(item)].icon"
          :size="16"
          :aria-label="types[entryType(item)].label"
        />
        <span>{{ item.name }}</span>
      </li>
      <li v-for="item in excluded" :key="item.id" class="excluded">
        <span>{{ item.name }}</span
        ><small>排除 · {{ item.reason }}</small>
      </li>
    </ul>
  </details>
  <div v-else-if="first" class="dialog-target">
    <span class="target-icon">
      <component :is="types[entryType(first)].icon" :size="23" />
    </span>
    <slot name="single" :entry="first">
      <span class="target-text">
        <strong>{{ first.name || '整个媒体库' }}</strong>
        <small v-if="hint">{{ hint }}</small>
      </span>
    </slot>
  </div>
</template>

<style scoped>
  .counts {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--space-4);
  }
  .batch-targets summary {
    cursor: pointer;
    padding-block: var(--space-2);
  }
  .batch-targets summary::-webkit-details-marker {
    display: none;
  }
  .expand {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-4);
    margin-left: auto;
    color: var(--target-ink, var(--tone-green-ink));
    font-size: var(--font-size-13);
    font-weight: var(--font-weight-500);
  }
  .expand svg {
    transition: transform var(--motion-hover) linear;
  }
  .batch-targets[open] .expand svg {
    transform: rotate(180deg);
  }
  .target-names {
    list-style: none;
    background: var(--control-hover);
    border-radius: var(--radius-8);
    padding: var(--space-8) var(--space-12);
    margin: var(--space-10) 0 0;
    overscroll-behavior: contain;
  }
  .target-names li {
    display: flex;
    align-items: center;
    gap: var(--space-8);
    padding-block: var(--space-4);
  }
  .target-names svg {
    color: var(--target-ink, var(--tone-green-ink));
  }
  .excluded {
    color: var(--steel);
    flex-wrap: wrap;
    justify-content: space-between;
  }
  @media (max-width: 600px) {
    .counts {
      column-gap: var(--space-12);
    }
    .separator {
      display: none;
    }
  }
</style>
