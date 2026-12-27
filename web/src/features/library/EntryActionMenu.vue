<script setup lang="ts">
  import { nextTick, ref, useTemplateRef } from 'vue';
  import { Ellipsis } from '@lucide/vue';
  import type { Entry } from '../../app/contracts';
  import EntryActions from './EntryActions.vue';
  import type { EntryAction } from './entry-types';
  import { useSelectionMenu } from './selection-menu';

  const { entry, ready } = defineProps<{ entry: Entry; ready: boolean }>();
  const emit = defineEmits<{ action: [entry: Entry, action: EntryAction] }>();
  const trigger = useTemplateRef<HTMLButtonElement>('trigger');
  const panel = useTemplateRef<HTMLElement>('panel');
  const { id, open, close } = useSelectionMenu(panel, trigger);
  const position = ref({});

  function focusItem(key: string) {
    const menu = panel.value;
    if (!menu) return;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const active = items.findIndex((item) => item === document.activeElement);
    const moves: Record<string, number> = {
      Home: 0,
      End: items.length - 1,
      ArrowUp: active - 1,
      ArrowDown: active + 1
    };
    const move = moves[key];
    if (move === undefined || !items.length) return;
    const index = (move + items.length) % items.length;
    const item = items[index];
    if (!item) return;
    item.focus({ preventScroll: true });
    // Keep scrolling local to the menu, including on short landscape screens.
    if (index === 0)
      menu.scrollTop = Math.max(0, item.offsetTop + item.offsetHeight - menu.clientHeight);
    else if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight;
  }
  async function show(last = false) {
    open.value = true;
    await nextTick();
    const menu = panel.value;
    if (!trigger.value || !menu) return;
    const rect = trigger.value.getBoundingClientRect();
    const edge = 8,
      gap = 6;
    const below = window.innerHeight - rect.bottom - edge - gap;
    const above = rect.top - edge - gap;
    const flip = below < menu.scrollHeight + 2 && above > below;
    const left = Math.min(rect.left, window.innerWidth - menu.offsetWidth - edge);
    position.value = {
      left: `${Math.max(edge, left)}px`,
      top: flip ? undefined : `${rect.bottom + gap}px`,
      bottom: flip ? `${window.innerHeight - rect.top + gap}px` : undefined,
      maxHeight: `${Math.max(0, flip ? above : below)}px`
    };
    await nextTick();
    focusItem(last ? 'End' : 'Home');
  }
  function keys(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      close(true);
      return;
    }
    if (event.key === 'Escape') close(true);
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) focusItem(event.key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  function choose(target: Entry, action: EntryAction) {
    // The dialog must restore the surviving trigger, not a removed option.
    close(true);
    emit('action', target, action);
  }
</script>

<template>
  <div class="entry-more">
    <button
      ref="trigger"
      type="button"
      :aria-label="`更多操作 ${entry.name}`"
      title="更多操作与完整名称"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="open ? close(true) : show()"
      @keydown.down.prevent="show()"
      @keydown.up.prevent="show(true)"
      @keydown.esc="close(true)"
      ><Ellipsis :size="18"
    /></button>
    <Teleport to="body">
      <Transition name="popover">
        <div v-if="open" ref="panel" class="entry-menu" :style="position" @keydown="keys">
          <div :id="`${id}-name`" class="entry-full-name">{{ entry.name }}</div>
          <EntryActions
            :id="id"
            role="menu"
            :aria-labelledby="`${id}-name`"
            :entry="entry"
            :ready="ready"
            expanded
            @action="choose"
          />
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
  .entry-more {
    display: flex;
    flex: none;
  }
  .entry-more > button {
    width: var(--control-touch-area);
    min-height: var(--control-touch-area);
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--steel);
  }
  .entry-more > button:is(:hover, [aria-expanded='true']) {
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
  }
  .entry-menu {
    position: fixed;
    z-index: 92;
    width: min(220px, calc(100vw - var(--space-16)));
    padding: var(--space-6);
    overflow-y: auto;
    overscroll-behavior: contain;
    border: var(--space-1) solid var(--library-header-divider);
    border-radius: var(--radius-12);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-6);
  }
  .entry-full-name {
    padding: var(--space-6) var(--space-10) var(--space-10);
    margin-bottom: var(--space-4);
    border-bottom: var(--space-1) solid var(--library-row-border);
    color: var(--library-header-ink);
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-600);
    overflow-wrap: anywhere;
  }
</style>
