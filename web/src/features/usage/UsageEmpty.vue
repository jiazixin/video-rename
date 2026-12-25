<script setup lang="ts">
  const { range, tokens } = defineProps<{ range: string; tokens?: boolean }>();
</script>

<template>
  <section class="panel empty usage-empty">
    <h2>{{ tokens ? '所选区间没有记录到的用量' : '区间内没有批次记录' }}</h2>
    <p>{{ range }}</p>
    <p>{{
      tokens
        ? '可以扩大时间范围或重置筛选。使用模型自动命名后，这里会显示用量。'
        : '可以扩大时间范围或重置筛选。提交抽帧或命名任务后，这里会显示处理结果。'
    }}</p>
    <RouterLink to="/library">从文件目录开始处理</RouterLink>
  </section>
</template>

<style scoped>
  .usage-empty {
    padding: var(--space-32) var(--space-16);
    line-height: var(--line-height-1-65);
    text-wrap: pretty;
  }
  h2 {
    color: var(--ink);
    font-size: var(--font-size-16);
    margin: 0;
  }
  p {
    max-width: 32em;
    margin: var(--space-8) auto;
    color: var(--steel);
    overflow-wrap: anywhere;
  }
  a {
    display: inline-flex;
    align-items: center;
    min-height: var(--control-touch-area);
    font-weight: var(--font-weight-600);
    color: var(--tone-green-ink);
  }
</style>
