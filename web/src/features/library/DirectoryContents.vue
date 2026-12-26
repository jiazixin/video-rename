<script setup lang="ts">
  import { formatCount } from '../../lib/format/number';
  import { Folder, FileVideo, Image, FileAudio } from '@lucide/vue';
  import { type Entry } from '../../app/contracts';
  const { contents = null, inline } = defineProps<{
    contents?: Entry['contents'];
    inline?: boolean;
  }>();
  const formatContentCount = (value: number) => formatCount(value, { useGrouping: inline });
  const types = [
    { key: 'directories', label: '子目录', icon: Folder },
    { key: 'videos', label: '视频', icon: FileVideo },
    { key: 'images', label: '图片', icon: Image },
    { key: 'audio', label: '音频', icon: FileAudio }
  ] as const;
</script>

<template>
  <div
    v-if="contents"
    class="directory-contents"
    :class="{
      'contents-inline': inline,
      'contents-stacked': !inline && Object.values(contents).some((count) => count >= 100_000)
    }"
    role="list"
    :aria-label="inline ? '当前目录内容（仅直接子项）' : '目录内容（仅直接子项）'"
    title="最近完整索引的直接子项数量，包含全部分页，不受搜索和类型筛选影响"
  >
    <span
      v-for="type in types"
      :key="type.key"
      class="content-stat"
      role="listitem"
      :class="type.key"
      :title="`${type.label}：${formatContentCount(contents[type.key])}`"
      :aria-label="`${type.label}：${formatContentCount(contents[type.key])}`"
    >
      <component :is="type.icon" :size="14" aria-hidden="true" />
      <span v-if="inline">{{ type.key === 'videos' ? '本层视频' : type.label }}</span>
      <strong>{{ formatContentCount(contents[type.key]) }}</strong>
    </span>
  </div>
  <span v-else class="contents-pending" title="进入目录或扫描后显示本层数量">本层未索引</span>
</template>

<style scoped>
  .directory-contents {
    display: inline-grid;
    grid-template-columns: repeat(2, max-content);
    align-items: center;
    gap: var(--space-3) var(--space-12);
    max-width: 100%;
    vertical-align: middle;
  }
  /* A six-digit count plus its icon can fill a column on its own. */
  .directory-contents.contents-stacked {
    grid-template-columns: max-content;
  }
  .directory-contents.contents-inline {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--space-12);
  }
  .contents-inline .content-stat {
    flex-shrink: 0;
  }
  .content-stat {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    white-space: nowrap;
    font-size: var(--font-size-11);
    line-height: var(--line-height-18);
    color: var(--steel);
  }
  .content-stat strong {
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-600);
    font-variant-numeric: tabular-nums;
    color: var(--palette-303940);
  }
  .directories svg {
    color: var(--palette-657b6c);
  }
  .videos svg {
    color: var(--palette-366ba0);
  }
  .images svg {
    color: var(--palette-785ba0);
  }
  .audio svg {
    color: var(--palette-896018);
  }
  .contents-pending {
    font-size: var(--font-size-11);
    color: var(--steel);
    white-space: nowrap;
  }
  @media (max-width: 600px) {
    .directory-contents.contents-inline {
      gap: var(--space-8);
    }
  }
</style>
