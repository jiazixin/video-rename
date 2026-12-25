<script setup lang="ts">
  import { onMounted } from 'vue';
  const { run } = defineProps<{ run: number }>();
  // Keep just the scroll offset on the source history entry. Report data
  // arrives after navigation, too late for the browser's native restoration.
  type ReturnState = { batchOrigin?: { id: number; top: number } };
  function remember(event: MouseEvent) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const state = history.state as ReturnState;
    history.replaceState({ ...state, batchOrigin: { id: run, top: window.scrollY } }, '');
  }
  onMounted(() => {
    const state = history.state as ReturnState | null;
    if (state?.batchOrigin?.id !== run) return;
    const top = state.batchOrigin.top;
    history.replaceState({ ...state, batchOrigin: undefined }, '');
    window.scrollTo({ top, behavior: 'instant' });
  });
</script>
<template>
  <RouterLink
    v-if="run"
    :to="{ path: '/runs', query: { detail: run } }"
    class="run-link"
    :aria-label="`查看批次 #${run}`"
    @click.capture="remember"
    >#{{ run }}</RouterLink
  >
  <span v-else>—</span>
</template>
<style scoped>
  .run-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--control-hit-area);
    min-height: var(--control-hit-area);
    padding-inline: var(--space-4);
    color: var(--tone-green-ink);
    font-variant-numeric: tabular-nums;
    text-decoration: underline;
    text-underline-offset: 3px;
    white-space: nowrap;
  }
</style>
