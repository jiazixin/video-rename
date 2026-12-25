<script setup lang="ts">
  import { profileLabeler } from '../../lib/format/model';
  import './models.css';
  import { errorText } from '../../app/errors';
  import { computed, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue';
  import { useApi } from '../../app/use-api';
  import { type ModelProfile } from '../../app/contracts';
  import SelectField from '../../components/SelectField.vue';
  const { api, apiItems } = useApi();
  const { locked } = defineProps<{ locked?: boolean }>();
  const model = defineModel<number>({ required: true });
  const emit = defineEmits<{
    verified: [canSubmit: boolean];
    defaultModel: [id: number];
    recheck: [];
  }>();
  const acknowledged = ref(false);
  const rows = ref<ModelProfile[]>([]),
    error = ref(''),
    loading = ref(false);
  const label = computed(() => profileLabeler(rows.value));
  const selected = computed(() => rows.value.find((p) => p.id === model.value));
  const retryID = ref<number>();
  const retry = computed(() =>
    rows.value.find((p) => p.id === retryID.value && p.id !== model.value)
  );
  const fixed = ref<string>();
  const fixedLoading = ref(false);
  const fixedError = ref('');
  async function loadPrompt() {
    if (fixedLoading.value) return;
    fixedError.value = '';
    fixedLoading.value = true;
    try {
      const data = await api<{ fixed_prompt: string }>('/prompts');
      fixed.value = data.fixed_prompt;
    } catch (e) {
      fixedError.value = errorText(e);
    } finally {
      fixedLoading.value = false;
    }
  }
  function previewPrompt(event: Event) {
    if ((event.currentTarget as HTMLDetailsElement).open) void loadPrompt();
  }
  function recheck() {
    emit('recheck');
    void load();
  }
  function returnFromSetup() {
    if (!selected.value && !loading.value) recheck();
  }
  const destination = computed(() => host(selected.value?.base_url));
  const retryDestination = computed(() => {
    if (!retryID.value || retryID.value === model.value) return '';
    return host(rows.value.find((p) => p.id === retryID.value)?.base_url);
  });
  const unknown = computed(() => {
    if (!destination.value) return '无法核对模型服务地址。';
    if (
      retryID.value === undefined ||
      (retryID.value && retryID.value !== model.value && !retryDestination.value)
    )
      return '无法核对兜底服务。';
    return '';
  });
  watch(
    model,
    () => {
      acknowledged.value = false;
    },
    { flush: 'sync' }
  );
  watchEffect(() => {
    emit(
      'verified',
      !loading.value && !error.value && !!selected.value && (!unknown.value || acknowledged.value)
    );
  });
  function host(url?: string) {
    if (!url) return '';
    try {
      const target = new URL(url);
      return ['http:', 'https:'].includes(target.protocol) ? target.host : '';
    } catch {
      return '';
    }
  }
  async function loadRetrySettings() {
    try {
      const { settings } = await api<{
        settings: { retry_enabled?: boolean; fallback_model_id: number };
      }>('/system/settings');
      if (settings.retry_enabled === false) return 0;
      if (
        settings.retry_enabled &&
        Number.isSafeInteger(settings.fallback_model_id) &&
        settings.fallback_model_id >= 0
      )
        return settings.fallback_model_id;
    } catch {
      // Unknown settings require explicit acknowledgement.
    }
    return undefined;
  }
  async function load() {
    if (loading.value) return;
    loading.value = true;
    acknowledged.value = false;
    error.value = '';
    try {
      const [profiles, retry] = await Promise.all([
        apiItems<ModelProfile>('/model-configs'),
        loadRetrySettings()
      ]);
      retryID.value = retry;
      rows.value = profiles.filter((p) => p.ready);
      error.value = '';
      const fallback = rows.value.find((p) => p.is_default) ?? rows.value[0];
      if (!locked && !model.value && fallback) {
        emit('defaultModel', fallback.id);
        model.value = fallback.id;
      }
    } catch (e) {
      error.value = errorText(e);
    } finally {
      loading.value = false;
    }
  }
  onMounted(() => {
    window.addEventListener('focus', returnFromSetup);
    void load();
  });
  onUnmounted(() => {
    window.removeEventListener('focus', returnFromSetup);
  });
</script>
<template>
  <div class="prompt-picker"
    ><p v-if="locked" class="model-destination"
      >模型配置 ·
      <strong>{{
        selected ? `${selected.title}（#${selected.id}）` : loading ? '正在读取…' : '当前配置不可用'
      }}</strong
      ><template v-if="selected?.model"> · {{ selected.model }}</template></p
    >
    <label v-else
      >模型配置<SelectField
        :model-value="model"
        :options="rows.map((p) => ({ value: p.id, label: label(p) }))"
        label="模型配置"
        @update:model-value="model = Number($event)" /></label
    ><div v-if="error" role="alert" class="notice error"
      >{{ error }}<button type="button" @click="load">重试</button></div
    ><p v-else-if="loading" class="help">正在读取模型配置…</p
    ><div v-else-if="!selected" class="help model-setup">
      <p>{{
        rows.length
          ? '原模型配置不可用，请核对指定的模型。'
          : '暂无可用的模型配置。请先在新窗口添加配置，返回后继续。'
      }}</p>
      <a href="/settings/models" target="_blank" rel="noopener">去配置模型（新窗口）</a>
      <button type="button" @click="recheck">重新读取配置</button></div
    ><template v-else
      ><p v-if="!locked && selected.model" class="help model-destination"
        >当前模型 <strong>{{ selected.model }}</strong> · 配置 #{{ selected.id }}</p
      >
      <p class="help model-destination"
        >视频截图和提示词将发送至 <strong>{{ destination || '地址未知的模型服务' }}</strong
        >。<template v-if="retryDestination"
          >重试时也可能发送至兜底服务 <strong>{{ retryDestination }}</strong
          ><template v-if="retry?.model">（{{ retry.model }} · 配置 #{{ retry.id }}）</template
          >。</template
        >请求可能产生费用。不会上传原视频，成功后直接修改文件名。</p
      >
      <div v-if="unknown" class="notice model-warning">
        <div role="alert"
          >{{ unknown }}截图和提示词可能发送到未核对的地址。<button type="button" @click="load"
            >重新核对</button
          ></div
        >
        <label class="check-label"
          ><input v-model="acknowledged" type="checkbox" /><span
            >我已了解风险，仍同意发送</span
          ></label
        > </div
      ><details class="prompt-preview" @toggle="previewPrompt">
        <summary>查看命名提示词</summary>
        <strong>所选提示词 · {{ selected.prompt_title || selected.title }}</strong>
        <p>{{ selected.body }}</p>
        <template v-if="retry && retry.body !== selected.body"
          ><strong>兜底提示词 · {{ retry.prompt_title || retry.title }}</strong
          ><p>{{ retry.body }}</p></template
        >
        <strong>系统追加内容</strong>
        <p v-if="fixedLoading" role="status">正在读取…</p>
        <div v-else-if="fixedError" role="alert" class="notice error"
          >仅显示所选部分。{{ fixedError
          }}<button type="button" @click="loadPrompt">重试</button></div
        >
        <p v-else>{{ fixed || '没有追加内容' }}</p>
        <p>执行时会在所用模型的提示词末尾追加固定内容，以批次创建时的配置为准。</p>
      </details></template
    ></div
  >
</template>

<style scoped>
  .model-setup p {
    margin-bottom: var(--space-8);
  }
  .model-setup a {
    display: inline-flex;
    align-items: center;
    min-height: var(--control-touch-area);
    margin-right: var(--space-8);
    color: var(--tone-green-ink);
  }
  .model-warning {
    display: grid;
    gap: var(--space-10);
    background: var(--tone-amber-bg);
    color: var(--tone-amber-ink);
  }
  .model-warning button {
    margin-left: var(--space-8);
  }
  .model-warning .check-label {
    margin: 0;
  }
  .model-destination {
    overflow-wrap: anywhere;
  }
</style>
