<script setup lang="ts">
  import './models.css';
  import { errorText } from '../../app/errors';
  import { computed, onMounted, ref } from 'vue';
  import { useApi } from '../../app/use-api';
  import { type ModelProfile } from '../../app/contracts';
  import SelectField from '../../components/SelectField.vue';
  const { api, apiItems } = useApi();
  const model = defineModel<number>({ required: true });
  const rows = ref<ModelProfile[]>([]),
    error = ref(''),
    loading = ref(true);
  const selected = computed(() => rows.value.find((p) => p.id === model.value));
  const retryID = ref<number>();
  const retryDestination = computed(() => {
    if (!retryID.value || retryID.value === model.value) return '';
    return host(rows.value.find((p) => p.id === retryID.value)?.base_url);
  });
  function host(url?: string) {
    if (!url) return '服务地址未提供';
    try {
      return new URL(url).host || '服务地址无效';
    } catch {
      return '服务地址无效';
    }
  }
  async function loadRetrySettings() {
    try {
      const { settings } = await api<{
        settings: { retry_enabled: boolean; fallback_model_id: number };
      }>('/system/settings');
      retryID.value = settings.retry_enabled ? settings.fallback_model_id : 0;
    } catch {
      retryID.value = undefined;
    }
  }
  async function load() {
    loading.value = true;
    try {
      const [profiles] = await Promise.all([
        apiItems<ModelProfile>('/model-configs'),
        loadRetrySettings()
      ]);
      rows.value = profiles.filter((p) => p.ready);
      error.value = '';
      const fallback = rows.value.find((p) => p.is_default) ?? rows.value[0];
      if (!model.value && fallback) model.value = fallback.id;
    } catch (e) {
      error.value = errorText(e);
    } finally {
      loading.value = false;
    }
  }
  onMounted(load);
</script>
<template>
  <div class="prompt-picker"
    ><label
      >模型配置<SelectField
        :model-value="model"
        :options="rows.map((p) => ({ value: p.id, label: p.title }))"
        label="模型配置"
        @update:model-value="model = Number($event)" /></label
    ><div v-if="error" role="alert" class="notice error"
      >{{ error }}<button type="button" @click="load">重试</button></div
    ><p v-else-if="loading" class="help">正在读取模型配置…</p
    ><p v-else-if="!selected" class="help">请先在“模型配置”页面完善配置，然后在这里选择。</p
    ><template v-else
      ><p class="help model-destination"
        >视频截图和提示词将发送至 <strong>{{ host(selected.base_url) }}</strong
        >。<template v-if="retryDestination"
          >重试时也可能发送至兜底服务 <strong>{{ retryDestination }}</strong
          >。</template
        ><template v-else-if="retryID === undefined"
          >无法核对兜底服务，请检查失败重试设置。</template
        >请求可能产生费用。不会上传原视频，成功后直接修改文件名。</p
      ><details class="prompt-preview"
        ><summary>查看命名提示词</summary><p>{{ selected.body }}</p></details
      ></template
    ></div
  >
</template>

<style scoped>
  .model-destination {
    overflow-wrap: anywhere;
  }
</style>
