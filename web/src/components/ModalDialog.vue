<script setup lang="ts">
  import { nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
  import { lockScroll, unlockScroll } from './modal-scroll';
  import { X } from '@lucide/vue';
  defineOptions({ inheritAttrs: false });
  const {
    title,
    wide,
    theater,
    contained,
    submitError = ''
  } = defineProps<{
    title: string;
    wide?: boolean;
    theater?: boolean;
    contained?: boolean;
    submitError?: string;
  }>();
  const emit = defineEmits<{ close: [] }>();
  const panel = ref<HTMLElement>(),
    backdrop = ref<HTMLElement>(),
    feedback = ref<HTMLElement>();
  const alert = ref<HTMLElement>();
  watch(
    () => submitError,
    () => {
      if (submitError && !panel.value?.querySelector('.field-error'))
        alert.value?.focus({ preventScroll: true });
    },
    { flush: 'post' }
  );
  const previous = document.activeElement as HTMLElement | null;
  function focusInitial() {
    if (!panel.value?.isConnected || backdrop.value?.inert) return;
    // A viewer focuses its panel so Space won't trigger the first tool.
    if (theater) panel.value.focus();
    else panel.value.querySelector<HTMLElement>('input:enabled,button:enabled')?.focus();
  }
  function keys(e: KeyboardEvent) {
    const topDialog = Array.from(
      document.querySelectorAll('.modal-backdrop:not([inert]) > [role="dialog"][aria-modal="true"]')
    ).at(-1);
    if (!panel.value || topDialog !== panel.value || e.isComposing) return;
    if (e.key === 'Escape') {
      emit('close');
      return;
    }
    if (e.key === 'Tab') {
      const items = panel.value.querySelectorAll<HTMLElement>(
        'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]'
      );
      const visible = Array.from(items).filter(
        (item) => item.tabIndex >= 0 && item.getClientRects().length
      );
      const first = visible[0],
        last = visible[visible.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      // A disabled or removed control can leave focus on the document.
      if (
        active === panel.value ||
        !panel.value.contains(active) ||
        active === (e.shiftKey ? first : last)
      ) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  }
  onMounted(() => {
    if (backdrop.value && feedback.value)
      lockScroll({
        backdrop: backdrop.value,
        feedback: feedback.value,
        trigger: previous,
        focusInitial
      });
    void nextTick(focusInitial);
    document.addEventListener('keydown', keys);
  });
  onBeforeUnmount(() => {
    document.removeEventListener('keydown', keys);
    if (backdrop.value) unlockScroll(backdrop.value);
  });
</script>
<!-- Wrap each v-if'd Modal in ModalTransition, which teleports it and animates open and close. -->
<template>
  <div
    ref="backdrop"
    class="modal-backdrop"
    :class="{ theater }"
    @mousedown.self.prevent="emit('close')"
    ><section
      v-bind="$attrs"
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      :tabindex="theater ? -1 : undefined"
      class="modal"
      :class="{ wide, 'theater-modal': theater, 'contained-modal': contained }"
      ><header role="none"
        ><div class="modal-heading"
          ><h2
            ><slot name="title">{{ title }}</slot></h2
          ><slot name="header" /></div
        ><slot name="tools" /><button class="icon-btn" aria-label="关闭" @click="emit('close')"
          ><X :size="20" /></button></header
      ><div ref="feedback" class="modal-feedback"></div><div class="modal-content"><slot /></div
      ><footer v-if="$slots.footer" role="none" class="modal-footer">
        <div
          v-if="submitError"
          ref="alert"
          class="notice error submit-error"
          tabindex="-1"
          role="alert"
          >{{ submitError }}</div
        >
        <slot name="footer" /></footer></section
  ></div>
</template>

<style scoped>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: var(--palette-10191f55);
    backdrop-filter: blur(3px);
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-24);
  }
  /* Scoped selectors outrank a caller's plain class, so callers size the dialog through these
     custom properties (set on the class they pass) instead of overriding the declarations.
     The fallbacks are the defaults. */
  .modal {
    width: var(--modal-width, 480px);
    max-width: 100%;
    max-height: var(--modal-max-height, 90vh);
    background: var(--palette-ffffff);
    border: 1px solid var(--line);
    border-radius: var(--modal-radius, var(--radius-15));
    box-shadow: var(--shadow-2);
    display: flex;
    flex-direction: column;
  }
  .modal.wide {
    width: var(--modal-width, 650px);
  }
  .modal > header {
    display: flex;
    align-items: var(--modal-header-align, center);
    justify-content: space-between;
    padding: var(--modal-header-padding, var(--space-19) var(--space-24));
    border-bottom: 1px solid var(--line);
  }
  .modal > header h2 {
    font-size: var(--modal-title-size, var(--font-size-16));
  }
  .modal-feedback {
    display: contents;
  }
  .modal-content {
    padding: var(--modal-content-padding, var(--space-24));
    overflow: auto;
  }
  .modal-content :deep(p) {
    font-size: var(--font-size-13);
  }
  :where(.modal-content) :deep(label) {
    margin-bottom: var(--space-16);
  }
  @media (max-width: 800px) {
    .modal-backdrop {
      padding: var(--space-14);
    }
  }
  @media (max-width: 800px) {
    .modal-content {
      padding: var(--modal-content-padding, var(--space-20));
    }
  }
  @media (max-width: 800px) {
    .modal > header {
      padding: var(--modal-header-padding, var(--space-15) var(--space-20));
    }
  }
  @media (max-width: 800px) {
    .modal {
      max-height: var(--modal-max-height, 94vh);
    }
  }

  .modal-backdrop,
  .modal-content {
    overscroll-behavior: contain;
  }
  .modal > header h2 {
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .modal-heading {
    min-width: 0;
  }
  .modal-content {
    overflow-wrap: anywhere;
  }
  .modal-backdrop.theater {
    padding: clamp(var(--space-16), 5vh, var(--space-56))
      clamp(var(--space-16), 6vw, var(--space-96));
    background: var(--media-backdrop);
    backdrop-filter: blur(4px);
  }
  .modal.theater-modal {
    width: min(100%, var(--modal-width, 1440px));
    height: var(--modal-height, 100%);
    max-height: min(100%, 960px);
    padding: 0 var(--space-16) var(--space-12);
    border-color: var(--library-tray-border);
    border-radius: var(--radius-16);
    box-shadow: var(--media-shadow);
    color: var(--library-name-ink);
    outline: none;
  }
  .theater-modal > header {
    flex: none;
    gap: var(--space-12);
    padding: var(--space-14) 0;
    border-bottom: 0;
  }
  .theater-modal .modal-heading {
    flex: 1;
    display: flex;
    align-items: center;
    gap: var(--space-10);
  }
  .theater-modal .modal-heading h2 {
    min-width: 0;
    display: flex;
    align-items: center;
    font-size: var(--font-size-15);
  }
  .theater-modal > header .icon-btn {
    flex: none;
    width: var(--space-36);
    height: var(--space-36);
    color: var(--library-header-ink);
  }
  .theater-modal > header .icon-btn:hover {
    color: var(--tone-red-ink);
    background: var(--tone-red-bg);
  }
  .theater-modal > .modal-content {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 0;
  }
  @media (max-width: 700px) {
    .theater-modal > header {
      flex-wrap: wrap;
      gap: 0 var(--space-6);
      padding: var(--space-6) 0;
    }
    .theater-modal .modal-heading {
      gap: var(--space-6);
    }
    .theater-modal > header .icon-btn {
      width: var(--control-touch-area);
      height: var(--control-touch-area);
    }
  }
  .contained-modal > .modal-content {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    padding: var(--space-16) var(--space-24);
  }
  .contained-modal > header,
  .modal-footer {
    flex-shrink: 0;
  }
  .modal-footer {
    padding: var(--space-12) var(--space-24) var(--space-16);
    border-top: 1px solid var(--line);
  }
  .submit-error {
    max-height: min(18dvh, 112px);
    overflow: auto;
    overflow-wrap: anywhere;
    margin: 0 0 var(--space-8);
    padding: var(--space-8) var(--space-12);
  }
  .modal-footer :deep(.modal-actions) {
    margin: 0;
    padding: 0;
    border: 0;
  }
  @media (max-width: 600px) {
    .modal-backdrop.theater {
      padding: var(--space-12);
    }
    .modal.theater-modal {
      padding: 0 var(--space-8) var(--space-8);
    }
    .contained-modal > .modal-content {
      padding: var(--space-12) var(--space-16);
    }
    .modal-footer {
      padding: var(--space-12) var(--space-16);
    }
  }
  @media (max-height: 500px) {
    .modal-backdrop.theater {
      padding: var(--space-8) var(--space-12);
    }
    .modal.theater-modal {
      padding-bottom: var(--space-6);
    }
    .theater-modal > header {
      padding: var(--space-2) 0;
    }

    .modal > header,
    .modal-footer {
      padding: var(--space-6) var(--space-14);
    }
    .contained-modal > .modal-content {
      padding: var(--space-6) var(--space-14);
    }
  }
</style>
