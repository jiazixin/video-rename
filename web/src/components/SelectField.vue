<script setup lang="ts">
  import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue';
  import { Check, ChevronDown } from '@lucide/vue';
  type Value = string | number;
  const { options, label, alignStart } = defineProps<{
    options: { value: Value; label: string }[];
    label: string;
    alignStart?: boolean;
  }>();
  const model = defineModel<Value>({ required: true });
  const emit = defineEmits<{ change: [] }>();
  const menu = ref<HTMLElement>();
  const root = ref<HTMLElement>(),
    trigger = ref<HTMLButtonElement>(),
    open = ref(false),
    active = ref(0);
  const id = useId(),
    position = ref({ left: '0px', top: '0px', width: '0px', maxHeight: '240px' });
  const selected = computed(() => options.find((o) => o.value === model.value)?.label || '请选择');
  function close() {
    open.value = false;
  }
  watch(
    () => options.length,
    (length) => {
      if (!length) close();
      else if (active.value >= length) active.value = length - 1;
    }
  );
  function place() {
    if (!trigger.value) return;
    const rect = trigger.value.getBoundingClientRect(),
      room = innerHeight - rect.bottom - 12;
    const height = Math.min(240, options.length * 36 + 12);
    const width = Math.min(Math.max(rect.width, 160), innerWidth - 16);
    position.value = {
      left: `${Math.max(8, Math.min(rect.left + (rect.width - width) / 2, innerWidth - width - 8))}px`,
      top: `${room >= height ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)}px`,
      width: `${width}px`,
      maxHeight: `${Math.min(height, innerHeight - 16)}px`
    };
  }
  async function show() {
    if (!options.length) return;
    if (open.value) {
      close();
      return;
    }
    place();
    active.value = Math.max(
      0,
      options.findIndex((o) => o.value === model.value)
    );
    open.value = true;
    await nextTick();
    reveal();
  }
  defineExpose({ focus: () => trigger.value?.focus({ preventScroll: true }) });
  function reveal() {
    const option = document.getElementById(`${id}-${active.value}`),
      list = menu.value;
    if (!option || !list) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }
  function choose(index: number) {
    const option = options[index];
    if (!option) return;
    model.value = option.value;
    // Teleported options don't deliver a native change through the owning form.
    if (trigger.value?.getAttribute('aria-invalid') === 'true')
      trigger.value.dispatchEvent(new Event('change', { bubbles: true }));
    emit('change');
    close();
    trigger.value?.focus();
  }
  async function keys(event: KeyboardEvent) {
    if (!options.length) return;
    if (event.key === 'Escape' && open.value) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      close();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (!open.value) {
        await show();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        choose(active.value);
        return;
      }
      if (event.key === 'Home') active.value = 0;
      else if (event.key === 'End') active.value = options.length - 1;
      else
        active.value =
          (active.value + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      await nextTick();
      reveal();
    } else if (event.key.length === 1) {
      const index = options.findIndex((o) =>
        o.label.toLowerCase().startsWith(event.key.toLowerCase())
      );
      if (index >= 0) {
        if (!open.value) await show();
        active.value = index;
        await nextTick();
        reveal();
      }
    }
  }
  function outside(event: PointerEvent) {
    if (!root.value?.contains(event.target as Node) && !menu.value?.contains(event.target as Node))
      close();
  }
  function resize() {
    if (open.value) place();
  }
  function scroll(event: Event) {
    if (open.value && !(event.target instanceof Element && event.target.closest('.select-menu')))
      place();
  }
  onMounted(() => {
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', resize);
    document.addEventListener('scroll', scroll, true);
  });
  onUnmounted(() => {
    document.removeEventListener('pointerdown', outside);
    window.removeEventListener('resize', resize);
    document.removeEventListener('scroll', scroll, true);
  });
</script>
<template>
  <span ref="root" class="select-field" :class="{ 'align-start': alignStart }"
    ><button
      ref="trigger"
      type="button"
      class="select-trigger"
      role="combobox"
      :disabled="!options.length"
      :aria-label="label"
      :title="options.length ? selected : undefined"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      :aria-activedescendant="open ? `${id}-${active}` : undefined"
      @click="show"
      @keydown="keys"
      ><span>{{ options.length ? selected : '暂无可选项' }}</span
      ><ChevronDown :size="15" :class="{ rotated: open }" /></button
    ><Teleport to="body"
      ><Transition name="popover"
        ><span
          v-if="open"
          :id="id"
          ref="menu"
          role="listbox"
          :aria-label="label"
          class="select-menu"
          :class="{ 'align-start': alignStart }"
          :style="position"
          ><span
            v-for="(option, index) in options"
            :id="`${id}-${index}`"
            :key="option.value"
            role="option"
            :aria-selected="option.value === model"
            class="select-option"
            :class="{ highlighted: index === active }"
            @pointermove="active = index"
            @mousedown.prevent
            @click.prevent.stop="choose(index)"
            ><span>{{ option.label }}</span
            ><Check v-if="option.value === model" :size="14" /></span></span></Transition></Teleport
  ></span>
</template>

<style scoped>
  .select-field {
    display: inline-flex;
    min-width: 130px;
    max-width: 100%;
    vertical-align: middle;
  }
  .select-trigger {
    width: 100%;
    min-height: 38px;
    justify-content: space-between;
    gap: var(--space-20);
    padding: var(--space-8) var(--space-11);
    border: 1px solid var(--control-line);
    border-radius: var(--radius-7);
    background: var(--palette-ffffff);
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-400);
    text-align: left;
    box-shadow: var(--shadow-4);
  }
  .select-trigger:hover:not(:disabled) {
    border-color: var(--control-line-hover);
  }
  .select-trigger > span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .select-trigger svg {
    color: var(--palette-8a9290);
    transition: transform var(--motion-hover) linear;
  }
  .select-trigger svg.rotated {
    transform: rotate(180deg);
  }
  .select-trigger[aria-expanded='true'] {
    border-color: var(--palette-619982);
    box-shadow: var(--shadow-14);
    background: var(--palette-ffffff);
  }
  .select-menu {
    position: fixed;
    z-index: 200;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    padding: var(--space-5);
    border: 1px solid var(--palette-b9c1cb);
    border-radius: var(--radius-9);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-6);
  }
  .select-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-18);
    min-height: 36px;
    padding: var(--space-8) var(--space-10);
    border-radius: var(--radius-5);
    color: var(--steel);
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-400);
    cursor: pointer;
    white-space: normal;
    overflow-wrap: anywhere;
    flex-shrink: 0;
  }
  .select-option.highlighted {
    background: var(--palette-f1f5f3);
    color: var(--ink);
  }
  .select-option[aria-selected='true'] {
    color: var(--palette-287257);
  }
  .select-option svg {
    color: var(--palette-287257);
  }
  .form-grid .select-field {
    width: 100%;
    min-width: 0;
  }
  .pagination .select-field {
    min-width: 125px;
  }
  .pagination .select-trigger {
    padding: var(--space-5) var(--space-9);
    min-height: 31px;
    font-size: var(--font-size-11);
  }
  .pagination .select-trigger {
    position: relative;
    min-height: 32px;
    padding: var(--space-5) var(--space-26);
    justify-content: center;
    line-height: var(--line-height-20);
    text-align: center;
  }
  .pagination .select-trigger > span {
    display: block;
    width: 100%;
    text-align: center;
  }
  .pagination .select-trigger > svg {
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
  }
  .pagination .select-trigger > svg.rotated {
    transform: translateY(-50%) rotate(180deg);
  }

  .select-menu {
    overscroll-behavior: contain;
  }
  .select-field .select-trigger {
    position: relative;
    justify-content: center;
    text-align: center;
    padding-inline: var(--space-28);
    gap: 0;
  }
  .select-trigger > span {
    display: block;
    width: 100%;
    min-width: 0;
    text-align: center;
    white-space: nowrap;
  }
  .select-field .select-trigger > svg {
    position: absolute;
    right: 9px;
    top: 50%;
    transform: translateY(-50%);
  }
  .select-field .select-trigger > svg.rotated {
    transform: translateY(-50%) rotate(180deg);
  }
  .select-option {
    position: relative;
    justify-content: center;
    padding-inline: var(--space-28);
    text-align: center;
  }
  .select-option > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .select-option > svg {
    position: absolute;
    right: 9px;
    top: 50%;
    transform: translateY(-50%);
  }
  .align-start .select-trigger,
  .align-start .select-option {
    justify-content: flex-start;
    padding-inline: var(--space-12) var(--space-36);
    text-align: start;
  }
  .align-start .select-trigger > span {
    text-align: start;
    white-space: normal;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .align-start .select-option {
    font-size: var(--font-size-13);
  }
  @media (max-width: 600px) {
    .align-start .select-option {
      min-height: var(--control-touch-area);
    }
    .pagination > .select-field {
      margin-left: auto;
      margin-right: auto;
    }
  }
</style>
