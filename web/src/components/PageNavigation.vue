<script setup lang="ts">
  import { computed, ref, watch, useId, useTemplateRef } from 'vue';
  import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from '@lucide/vue';
  const {
    page,
    totalPages,
    numbered,
    disabled,
    label = '分页导航',
    previousLabel = '上一页',
    requestError = '',
    nextLabel = '下一页'
  } = defineProps<{
    page: number;
    totalPages: number;
    numbered?: boolean;
    disabled?: boolean;
    label?: string;
    previousLabel?: string;
    nextLabel?: string;
    requestError?: string;
  }>();
  const emit = defineEmits<{ change: [page: number] }>();
  const errorID = useId();
  const count = computed(() => Math.max(1, totalPages));
  const pageNumbers = computed(() => {
    if (!numbered) return [];
    const size = Math.min(5, count.value);
    const first = Math.max(1, Math.min(page - 2, count.value - size + 1));
    return Array.from({ length: size }, (_, index) => first + index);
  });
  const navigation = useTemplateRef<HTMLElement>('navigation');
  const focused = ref<string | number>();
  // A native disabled control drops keyboard focus. Lock the active control
  // with aria-disabled and the command guards, and disable the others normally.
  function control(id: string | number, unavailable = false) {
    return {
      disabled: unavailable || (disabled && focused.value !== id),
      'aria-disabled': disabled || undefined,
      onFocus: () => {
        focused.value = id;
      },
      onBlur: () => {
        focused.value = undefined;
      }
    };
  }
  const draft = ref(String(page)),
    error = ref('');
  function resetJump() {
    draft.value = String(page);
    error.value = '';
  }
  function selectPage(event: FocusEvent) {
    if (event.target instanceof HTMLInputElement) event.target.select();
  }
  function leaveCurrentKey(event: FocusEvent) {
    if (
      event.currentTarget instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    )
      return;
    resetJump();
  }
  watch([() => page, count], ([value], [previous]) => {
    if (value !== previous) resetJump();
    else error.value = '';
    const nav = navigation.value;
    const active = document.activeElement;
    if (!nav || !nav.contains(active)) return;
    // Numbered links turn into the current-page input. At an edge the
    // previous/next button can also become unavailable in this render.
    requestAnimationFrame(() => {
      if (!nav.isConnected) return;
      if (
        document.activeElement !== document.body &&
        (document.activeElement !== active || !active?.matches(':disabled'))
      )
        return;
      const target = nav.querySelector<HTMLInputElement>('input:not(:disabled)') ?? nav;
      target.focus({ preventScroll: true });
    });
  });
  watch(
    () => requestError,
    (message) => {
      if (message) resetJump();
    }
  );
  function go(value: number) {
    if (disabled || value < 1 || value > count.value) return;
    error.value = '';
    if (value !== page) emit('change', value);
    else resetJump();
  }
  function jump() {
    if (disabled) return;
    const value = Number(draft.value);
    if (
      !/^\d+$/.test(draft.value) ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > count.value
    ) {
      error.value = `请输入 1–${count.value} 之间的整数页码`;
      return;
    }
    go(value);
  }
</script>
<template>
  <nav
    ref="navigation"
    tabindex="-1"
    class="page-navigation"
    :class="{ numbered }"
    :aria-label="label"
    :aria-busy="disabled || undefined"
  >
    <div class="page-steps">
      <button
        v-if="!numbered || count > 1"
        type="button"
        class="page-edge"
        aria-label="首页"
        title="首页"
        v-bind="control('first', page <= 1)"
        @click="go(1)"
        ><ChevronsLeft :size="16"
      /></button>
      <button
        type="button"
        :aria-label="previousLabel"
        :title="previousLabel"
        v-bind="control('prev', page <= 1)"
        @click="go(page - 1)"
        ><ChevronLeft :size="16"
      /></button>
      <span class="page-readout" aria-live="polite" aria-atomic="true"
        ><strong class="page-current">{{ page }}</strong
        ><span class="page-slash">/</span><span>{{ count }}</span
        ><span>页</span></span
      >
      <template v-for="number in pageNumbers" :key="number === page ? 'current' : number">
        <button
          v-if="number !== page"
          class="page-key"
          type="button"
          :aria-label="`第 ${number} 页`"
          v-bind="control(number)"
          @click="go(number)"
          >{{ number }}</button
        >
        <div v-else class="page-jump current-key" aria-current="page" @focusout="leaveCurrentKey">
          <label>
            <strong>{{ page }}</strong>
            <span class="page-total">/ {{ count }} <ChevronDown :size="14" /></span>
            <input
              v-model="draft"
              type="text"
              inputmode="numeric"
              aria-label="跳转页码"
              :aria-invalid="!!error"
              :aria-describedby="error ? errorID : undefined"
              :title="`输入 1–${count}，按 Enter 跳转`"
              v-bind="control('input', count <= 1)"
              :readonly="disabled"
              @focus="selectPage"
              @input="error = ''"
              @keydown.enter.prevent.stop="jump"
              @keydown.esc.prevent.stop="resetJump"
            />
          </label>
          <button
            v-if="draft !== String(page)"
            type="button"
            v-bind="control('jump', count <= 1)"
            @mousedown.prevent
            @click="jump"
            >跳转</button
          >
        </div>
      </template>
      <button
        type="button"
        :aria-label="nextLabel"
        :title="nextLabel"
        v-bind="control('next', page >= count)"
        @click="go(page + 1)"
        ><ChevronRight :size="16"
      /></button>
      <button
        v-if="!numbered || count > 1"
        type="button"
        class="page-edge"
        aria-label="末页"
        title="末页"
        v-bind="control('last', page >= count)"
        @click="go(count)"
        ><ChevronsRight :size="16"
      /></button>
    </div>
    <div v-if="!numbered" class="page-jump"
      ><label
        >跳至<input
          v-model="draft"
          type="text"
          inputmode="numeric"
          aria-label="跳转页码"
          :aria-invalid="!!error"
          :aria-describedby="error ? errorID : undefined"
          :title="`输入 1–${count}，按 Enter 跳转`"
          v-bind="control('input', count <= 1)"
          :readonly="disabled"
          @input="error = ''"
          @keydown.enter.prevent.stop="jump"
          @keydown.esc.prevent.stop="resetJump"
        />页</label
      ><button type="button" v-bind="control('jump', count <= 1)" @click="jump">跳转</button></div
    >
    <span v-if="error" :id="errorID" class="page-error" role="alert">{{ error }}</span>
    <span v-else-if="requestError" class="page-error" role="alert">{{ requestError }}</span>
  </nav>
</template>
<style scoped>
  .page-navigation {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: var(--space-10) var(--space-16);
    min-width: 0;
    font-size: var(--font-size-12);
    color: var(--steel);
  }
  .page-steps,
  .page-jump,
  .page-jump label {
    display: flex;
    align-items: center;
    gap: var(--space-6);
  }
  .page-navigation button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    min-height: 32px;
    padding: var(--space-5) var(--space-7);
    border: 1px solid var(--line);
    border-radius: var(--radius-7);
    background: var(--palette-ffffff);
    color: var(--steel);
    font-size: var(--font-size-12);
    line-height: var(--line-height-20);
  }
  .page-navigation button:hover:not(:disabled, [aria-disabled='true']) {
    border-color: var(--palette-89bca7);
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
  }
  .page-navigation button:is(:disabled, [aria-disabled='true']) {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .page-readout {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-6);
    min-width: 72px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .page-current {
    color: var(--tone-green-ink);
    font-weight: var(--font-weight-600);
  }
  .page-slash {
    color: var(--ash);
  }
  .page-jump {
    gap: var(--space-8);
  }
  .page-navigation .page-jump label {
    flex-direction: row;
    gap: var(--space-8);
    white-space: nowrap;
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-400);
    margin: 0;
  }
  .page-jump input {
    width: 54px;
    min-width: 0;
    min-height: 32px;
    padding: var(--space-5) var(--space-6);
    border: 1px solid var(--line);
    border-radius: var(--radius-7);
    background: var(--palette-ffffff);
    color: var(--ink);
    font: inherit;
    line-height: var(--line-height-20);
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .page-jump input:disabled {
    background: var(--surface);
    opacity: 0.6;
  }
  .page-jump input[aria-invalid='true'] {
    border-color: var(--tone-red-ink);
  }
  .page-navigation button:focus-visible,
  .page-jump input:focus-visible {
    outline: 2px solid var(--tone-green-ink);
    outline-offset: 2px;
  }
  .page-error {
    flex-basis: 100%;
    text-align: right;
    color: var(--tone-red-ink);
    font-size: var(--font-size-12);
  }
  .numbered .page-steps,
  .current-key {
    gap: var(--space-4);
  }
  .numbered .page-readout {
    position: absolute;
    width: 1px;
    height: 1px;
    min-width: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .numbered .page-steps > button,
  .numbered .current-key label {
    justify-content: center;
    min-width: 30px;
    min-height: 30px;
    padding: 0 var(--space-6);
    border: 1px solid transparent;
    background: transparent;
    font-variant-numeric: tabular-nums;
  }
  .numbered .current-key label {
    position: relative;
    border-color: var(--tone-green-line);
    border-radius: var(--radius-7);
    background: var(--palette-ffffff);
    color: var(--tone-green-ink);
    box-shadow: var(--shadow-card);
  }
  .current-key strong {
    font-weight: var(--font-weight-600);
  }
  .numbered .current-key input {
    position: absolute;
    inset: -1px;
    width: calc(100% + 2px);
    height: calc(100% + 2px);
    min-height: 0;
    padding: 0;
    opacity: 0;
  }
  .current-key:focus-within input,
  .current-key input[aria-invalid='true'] {
    opacity: 1;
  }
  .page-total {
    display: none;
  }
  @media (max-width: 600px) {
    .page-navigation {
      justify-content: center;
      gap: var(--space-10);
      width: 100%;
    }
    .page-steps {
      gap: var(--space-8);
    }
    .page-navigation .page-edge {
      display: none;
    }
    .page-navigation button {
      min-width: 44px;
      min-height: 44px;
    }
    .page-jump input {
      min-height: 44px;
      width: 60px;
    }
    .page-error {
      text-align: center;
    }
    .page-navigation.numbered {
      width: auto;
    }
    .numbered .page-key {
      display: none;
    }
    .numbered .page-steps > button,
    .numbered .current-key label {
      min-width: var(--control-touch-area);
      min-height: var(--control-touch-area);
    }
    .numbered .current-key label {
      gap: var(--space-4);
      padding: 0;
      background: transparent;
      border-color: transparent;
      color: var(--ink);
      box-shadow: none;
    }
    .page-total {
      display: inline-flex;
      align-items: center;
      gap: var(--space-4);
      color: var(--steel);
    }
  }
</style>
