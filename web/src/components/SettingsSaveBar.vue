<script setup lang="ts">
  import { CircleCheck, Save, Undo2 } from '@lucide/vue';
  import { onMounted, onScopeDispose, ref } from 'vue';

  const {
    dirty,
    busy,
    blocked,
    label,
    hint,
    summary = '',
    error = ''
  } = defineProps<{
    dirty: boolean;
    busy: boolean;
    blocked?: boolean;
    label: string;
    hint: string;
    summary?: string;
    error?: string;
  }>();
  defineEmits<{ discard: [] }>();
  const submit = ref<HTMLButtonElement>();

  function shortcut(event: KeyboardEvent) {
    const button = submit.value;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.shiftKey ||
      !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== 's' ||
      !button?.form ||
      !button.isConnected ||
      button.disabled ||
      button.closest('[inert]') ||
      document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not([inert] *)')
    )
      return;
    event.preventDefault();
    if (!event.repeat) button.form.requestSubmit(button);
  }

  // Field validation can focus an offscreen control without scrolling (v-form-errors).
  function revealField(event: FocusEvent) {
    const field = event.target;
    if (!(field instanceof HTMLElement) || field.closest('.settings-save-bar')) return;
    const bar = submit.value?.closest('.settings-save-bar');
    if (!bar) return;
    const rect = field.getBoundingClientRect();
    if (
      rect.top < Math.max(0, bar.getBoundingClientRect().bottom) ||
      rect.bottom > window.innerHeight
    )
      field.scrollIntoView({ block: 'center' });
  }
  onMounted(() => {
    const form = submit.value?.form;
    let pointerActive = false;
    function markPointerDown() {
      pointerActive = true;
    }
    function clearPointerDown() {
      pointerActive = false;
    }
    function handleFocusIn(event: FocusEvent) {
      if (!pointerActive) revealField(event);
    }
    document.addEventListener('keydown', shortcut);
    form?.addEventListener('pointerdown', markPointerDown, true);
    window.addEventListener('pointerup', clearPointerDown, true);
    window.addEventListener('pointercancel', clearPointerDown, true);
    form?.addEventListener('focusin', handleFocusIn);
    onScopeDispose(() => {
      document.removeEventListener('keydown', shortcut);
      form?.removeEventListener('pointerdown', markPointerDown, true);
      window.removeEventListener('pointerup', clearPointerDown, true);
      window.removeEventListener('pointercancel', clearPointerDown, true);
      form?.removeEventListener('focusin', handleFocusIn);
    });
  });
</script>
<template>
  <section class="settings-save-bar" aria-label="顶部保存栏">
    <div class="save-panel" :class="{ dirty }">
      <div class="save-info">
        <div class="save-status" role="status" aria-atomic="true">
          <i v-if="dirty" aria-hidden="true" /><CircleCheck v-else :size="16" aria-hidden="true" />
          <span v-if="dirty">{{ summary || '有未保存的修改' }}</span
          ><span v-else>设置已同步</span>
        </div>
        <span>{{ hint }}</span>
      </div>
      <div class="save-actions">
        <button type="button" :disabled="busy || !dirty" @click="$emit('discard')">
          <Undo2 :size="16" aria-hidden="true" />放弃修改
        </button>
        <button
          ref="submit"
          type="submit"
          class="primary"
          :disabled="busy || !dirty || blocked"
          :aria-label="label"
          aria-keyshortcuts="Control+S Meta+S"
        >
          <Save :size="16" aria-hidden="true" />{{ busy && dirty ? '正在提交…' : label }}
        </button>
        <slot name="actions" />
      </div>
      <div v-if="error" role="alert" class="notice error">{{ error }}</div>
    </div>
  </section>
</template>
<style scoped>
  .settings-save-bar {
    position: sticky;
    top: 0;
    z-index: 30;
    background: var(--workspace-canvas);
    padding-block: var(--space-8) var(--space-12);
    margin-bottom: var(--space-8);
  }
  .save-panel {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-10) var(--space-16);
    padding: var(--space-12) var(--space-18);
    border-radius: var(--radius-12);
    border: 1px solid var(--line);
    background: var(--palette-ffffff);
    transition:
      background-color var(--motion-hover) linear,
      border-color var(--motion-hover) linear,
      box-shadow var(--motion-hover) linear;
  }
  .dirty {
    background: var(--tone-green-bg);
    border-color: var(--tone-green-line);
    box-shadow: var(--shadow-22);
  }
  .save-info {
    display: flex;
    flex: 1 1 var(--space-224);
    flex-direction: column;
    min-width: 0;
    gap: var(--space-2);
    overflow-wrap: anywhere;
    color: var(--steel);
    font-size: var(--font-size-12);
  }
  .save-status {
    display: flex;
    align-items: center;
    gap: var(--space-8);
    font-size: var(--font-size-13);
    font-weight: var(--font-weight-600);
  }
  .dirty .save-status {
    color: var(--tone-green-ink);
  }
  i {
    width: var(--space-8);
    height: var(--space-8);
    flex-shrink: 0;
    border-radius: var(--radius-round);
    background: var(--tone-amber-ink);
  }
  .save-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    margin-left: auto;
  }
  .dirty button.primary {
    background: var(--palette-d8ede6);
    border-color: var(--palette-81aa93);
  }
  .notice {
    flex-basis: 100%;
    margin: 0;
    max-height: 20vh;
    overflow: auto;
  }
  @media (max-width: 760px) {
    .save-panel {
      padding: var(--space-10) var(--space-12);
    }
    .save-actions {
      width: 100%;
    }
    .save-actions button,
    .save-actions :slotted(button) {
      flex: 1 1 auto;
      padding-inline: var(--space-8);
      min-height: var(--control-touch-area);
    }
  }
  @media (max-height: 500px) {
    .settings-save-bar {
      position: static;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .save-panel {
      transition: none;
    }
  }
</style>
