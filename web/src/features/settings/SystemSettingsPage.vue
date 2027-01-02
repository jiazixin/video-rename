<script setup lang="ts">
  import {
    Bell,
    Film,
    FileText,
    FolderSearch,
    Hash,
    MessageSquareText,
    Settings2
  } from '@lucide/vue';
  import NumberingSettings from './NumberingSettings.vue';
  import ProcessingSettings from './ProcessingSettings.vue';
  import { LibraryScanSettings } from '../library';
  import { computed, nextTick, onScopeDispose, provide, shallowRef } from 'vue';
  import { onBeforeRouteLeave, onBeforeRouteUpdate, useRouter } from 'vue-router';
  import SelectField from '../../components/SelectField.vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import ModalTransition from '../../components/ModalTransition.vue';
  import { activeDraftKey, type FormDraft } from '../../lib/forms/use-form-draft';
  import { ModelsPage } from '../models';
  import { PromptsSettings } from '../prompts';
  import { SamplingPage } from '../sampling';
  import { NotificationsPage } from '../notifications';
  import { vTabIndicator } from '../../lib/motion/tab-indicator';
  import './system-settings.css';
  const { tab } = defineProps<{ tab: string }>();
  defineEmits<{ changed: [] }>();
  const tabs = [
    { id: 'processing', label: '处理与缓存', icon: Settings2 },
    { id: 'scan', label: '后台目录扫描', icon: FolderSearch },
    { id: 'numbering', label: '编号规则', icon: Hash },
    { id: 'prompts', label: 'Prompt配置', icon: FileText },
    { id: 'models', label: '模型配置', icon: MessageSquareText },
    { id: 'sampling', label: '抽帧设置', icon: Film },
    { id: 'notifications', label: '通知设置', icon: Bell }
  ];
  const currentTab = computed(() => tabs.find((item) => item.id === tab));
  const router = useRouter();
  const draft = shallowRef<FormDraft>();
  provide(activeDraftKey, draft);
  type Choice = 'stay' | 'discard' | 'save';
  const pending = shallowRef<(choice: Choice) => void>();
  function choose(choice: Choice) {
    pending.value?.(choice);
    pending.value = undefined;
  }
  async function confirmLeave() {
    const current = draft.value;
    if (!current?.dirty.value) return true;
    if (
      current.isBusy() ||
      pending.value ||
      document.querySelector('[role="dialog"][aria-modal="true"]:not([inert] *)')
    )
      return false;
    const choice = await new Promise<Choice>((resolve) => {
      pending.value = resolve;
    });
    if (choice !== 'save') return choice === 'discard';
    // Close the dialog and release its focus trap before validating the form.
    await nextTick();
    return current.saveBeforeLeaving();
  }
  onBeforeRouteLeave(confirmLeave);
  onBeforeRouteUpdate((to) => (to.params.tab || 'processing') === tab || confirmLeave());
  onScopeDispose(() => {
    choose('stay');
  });
  function select(id: string) {
    void router.push(`/settings/${id}`);
  }
</script>
<template>
  <section class="system-settings"
    ><div class="page-heading"
      ><div
        ><h1>系统设置<span class="title-dot">.</span></h1
        ><p>管理处理资源、后台目录扫描、编号规则、Prompt、模型、抽帧规则与通知。</p></div
      ></div
    ><div class="settings-switcher">
      <SelectField
        :model-value="tab"
        label="系统设置分类"
        :options="tabs.map((item) => ({ value: item.id, label: item.label }))"
        @update:model-value="select(String($event))"
      /> </div
    ><div v-tab-indicator class="log-tabs settings-tabs" role="group" aria-label="系统设置分类"
      ><button
        v-for="item in tabs"
        :key="item.id"
        :class="{ active: tab === item.id }"
        :aria-pressed="tab === item.id"
        @click="select(item.id)"
        ><component :is="item.icon" :size="18" />{{ item.label }}</button
      ></div
    ><Transition name="panel" mode="out-in"
      ><ProcessingSettings v-if="tab === 'processing'" /><LibraryScanSettings
        v-else-if="tab === 'scan'" /><NumberingSettings
        v-else-if="tab === 'numbering'" /><PromptsSettings
        v-else-if="tab === 'prompts'" /><ModelsPage
        v-else-if="tab === 'models'"
        @changed="$emit('changed')" /><SamplingPage
        v-else-if="tab === 'sampling'" /><NotificationsPage v-else-if="tab === 'notifications'"
    /></Transition>
    <ModalTransition>
      <ModalDialog
        v-if="pending"
        class="compact-dialog"
        title="有未保存的修改"
        @close="choose('stay')"
      >
        <div v-if="currentTab" class="dialog-target">
          <span class="target-icon"><component :is="currentTab.icon" :size="22" /></span>
          <strong>{{ currentTab.label }}</strong>
        </div>
        <template #footer>
          <div class="modal-actions leave-actions">
            <button type="button" @click="choose('stay')">继续编辑</button>
            <button type="button" class="danger-button" @click="choose('discard')"
              >放弃并切换</button
            >
            <button
              type="button"
              class="primary"
              :disabled="!draft?.canSave.value"
              @click="choose('save')"
              >保存并切换</button
            >
          </div>
        </template>
      </ModalDialog>
    </ModalTransition>
  </section>
</template>
<style scoped>
  .leave-actions {
    flex-wrap: wrap;
  }
  @media (max-width: 600px) {
    .leave-actions {
      gap: var(--space-6);
    }
    .modal-actions.leave-actions > button {
      flex: 1 1 auto;
      padding-inline: var(--space-6);
      font-size: var(--font-size-12);
    }
  }
</style>
