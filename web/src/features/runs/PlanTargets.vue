<script setup lang="ts">
  import { computed } from 'vue';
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
      const name = path === '整个媒体库' ? '目录「整个媒体库」' : displayPath(path);
      const segments = path.split(' / ');
      const covered =
        recursive &&
        ((root !== -1 && root !== index) ||
          segments.some((_, n) => n > 0 && selected.has(segments.slice(0, n).join(' / '))));
      return { id, name, covered };
    });
  });
  const whole = computed(() => recursive && targets.some((id) => paths[id] === '/'));
</script>
<template>
  <section class="plan-targets" aria-label="实际处理范围">
    <h3 aria-live="polite"
      >{{ targets.length ? `已选 ${targets.length} 个目录` : '尚未选择目录' }} ·
      {{ recursive ? '含子目录' : '仅当前层' }}</h3
    >
    <p v-if="whole" class="scope-warning">将处理整个媒体库及所有子目录。浏览子目录不会缩小范围。</p>
    <p v-if="!targets.length" class="help">勾选上方目录后，实际路径会列在这里。</p>
    <ul
      v-else
      aria-label="目标目录清单"
      :tabindex="!editable && targets.length > 3 ? 0 : undefined"
    >
      <li v-for="item in items" :key="item.id">
        <div>{{ item.name }}<small v-if="item.covered">已包含在所选父目录中</small></div>
        <button
          v-if="editable"
          type="button"
          :aria-label="`移除目标 ${item.name}`"
          @click="emit('remove', item.id)"
          >移除</button
        >
      </li>
    </ul>
  </section>
</template>
<style scoped>
  .plan-targets {
    margin-block: var(--space-16);
    padding: var(--space-12) var(--space-14);
    border: 1px solid var(--line);
    border-radius: var(--radius-9);
    background: var(--surface);
  }
  h3 {
    font-size: var(--font-size-13);
  }
  ul {
    padding: 0;
    margin: var(--space-6) 0 0;
    max-height: 176px;
    overflow-y: auto;
  }
  li {
    display: flex;
    gap: var(--space-12);
    align-items: center;
    justify-content: space-between;
    padding-block: var(--space-4);
    font-size: var(--font-size-13);
    overflow-wrap: anywhere;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  small {
    display: block;
    color: var(--steel);
  }
  button {
    flex: none;
    min-height: var(--control-touch-area);
  }
  .scope-warning {
    color: var(--tone-amber-ink);
    font-weight: var(--font-weight-500);
    margin-block: var(--space-8);
  }
</style>
