<script setup lang="ts">
  import { computed } from 'vue';
  import { Folder, X } from '@lucide/vue';
  import { displayPath } from '../../lib/format/path';
  const { targets, paths, recursive, editable } = defineProps<{
    targets: number[];
    paths: Record<number, string>;
    recursive: boolean;
    editable?: boolean;
  }>();
  const emit = defineEmits<{ remove: [id: number] }>();
  const items = computed(() => {
    const raw = targets.map((id) => paths[id] || `目录 #${id}`);
    const root = raw.indexOf('/');
    const selected = new Set(raw);
    return targets.map((id, index) => {
      const path = raw[index] ?? `目录 #${id}`;
      let name = displayPath(path);
      if (path === '/' && !recursive) name = '媒体库根目录';
      if (path === '整个媒体库') name = '目录「整个媒体库」';
      const segments = path.split(' / ');
      const covered =
        recursive &&
        ((root !== -1 && root !== index) ||
          segments.some((_, n) => n > 0 && selected.has(segments.slice(0, n).join(' / '))));
      return { id, name, covered };
    });
  });
</script>
<template>
  <section class="plan-targets" :class="{ editable }" aria-label="实际处理范围">
    <ul aria-label="目标目录清单" :tabindex="!editable && targets.length > 3 ? 0 : undefined">
      <li v-for="item in items" :key="item.id">
        <Folder :size="16" />
        <div>{{ item.name }}<small v-if="item.covered">已含在父目录中</small></div>
        <button
          v-if="editable"
          type="button"
          class="icon-btn"
          :aria-label="`移除目标 ${item.name}`"
          title="移除"
          @click="emit('remove', item.id)"
          ><X :size="16"
        /></button>
      </li>
    </ul>
  </section>
</template>
<style scoped>
  .editable {
    margin-top: var(--space-8);
  }
  ul {
    padding: var(--space-4) var(--space-12);
    margin: 0;
    max-height: 176px;
    overflow-y: auto;
    background: var(--control-hover);
    border-radius: var(--radius-8);
  }
  li {
    display: flex;
    gap: var(--space-10);
    align-items: center;
    min-height: var(--space-36);
    font-size: var(--font-size-13);
    overflow-wrap: anywhere;
  }
  li > svg {
    color: var(--tone-green-ink);
    flex: none;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  small {
    display: block;
    color: var(--tone-amber-ink);
  }
  button {
    flex: none;
    margin-left: auto;
  }
</style>
