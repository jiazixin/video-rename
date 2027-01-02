<script setup lang="ts">
  import { profileLabeler } from '../../lib/format/model';
  import SettingsSaveBar from '../../components/SettingsSaveBar.vue';
  import { useFormDraft } from '../../lib/forms/use-form-draft';
  import { vFormErrors } from '../../app/form-errors';
  import { formatCount, formatDecimal } from '../../lib/format/number';
  import { errorText } from '../../app/errors';
  import { useToast } from '../../app/use-toast';
  import { computed, onMounted, ref, useTemplateRef } from 'vue';
  import { RefreshCw, Trash2, CircleHelp } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import { type ModelProfile } from '../../app/contracts';
  import ModalDialog from '../../components/ModalDialog.vue';
  import ModalTransition from '../../components/ModalTransition.vue';
  import SelectField from '../../components/SelectField.vue';
  const { api, apiItems, formError } = useApi();
  const toast = useToast();
  type Settings = {
    running_batch_limit: number;
    waiting_batch_limit: number;
    extract_workers: number;
    cache_gb: number;
    stability_seconds: number;
    retry_enabled: boolean;
    retry_count: number;
    fallback_model_id: number;
    success_cache_mode: string;
    success_cache_hours: number;
    idle_cache_hours: number;
  };
  type State = {
    settings: Settings;
    cache: { path: string; used_bytes: number; reserved_bytes: number; entries: number };
  };
  const form = ref<Settings>(),
    state = ref<State>(),
    loading = ref(true),
    saving = ref(false),
    error = ref(''),
    saveError = ref('');
  const retryHelp = ref('');
  const models = ref<ModelProfile[]>([]),
    modelError = ref(''),
    clearDialog = ref(false),
    clearing = ref(false),
    clearError = ref('');
  const successUnit = ref(24),
    idleUnit = ref(24);
  const units = [
    { value: 1, label: '小时' },
    { value: 24, label: '天' }
  ];
  const { dirty, canSave, accept, discard, saved } = useFormDraft(form, {
    editor: useTemplateRef<HTMLFormElement>('editor'),
    formError,
    saveError,
    isBusy: () => saving.value || clearing.value,
    save
  });
  const groups = [
    { name: '批次调度', keys: ['running_batch_limit', 'waiting_batch_limit'] },
    { name: '并发抽帧', keys: ['extract_workers'] },
    { name: '失败自动重试', keys: ['retry_enabled', 'retry_count', 'fallback_model_id'] },
    { name: '文件稳定性检查', keys: ['stability_seconds'] },
    {
      name: '缓存管理',
      keys: ['cache_gb', 'success_cache_mode', 'success_cache_hours', 'idle_cache_hours']
    }
  ] satisfies { name: string; keys: (keyof Settings)[] }[];
  const changed = computed(() =>
    groups
      .filter(({ keys }) => keys.some((key) => form.value?.[key] !== saved.value?.[key]))
      .map(({ name }) => name)
  );
  const summary = computed(
    () => `有 ${formatCount(changed.value.length)} 块配置未保存（${changed.value.join('、')}）`
  );
  let savedSuccessUnit = 24,
    savedIdleUnit = 24;
  function resetProcessing() {
    discard();
    successUnit.value = savedSuccessUnit;
    idleUnit.value = savedIdleUnit;
  }
  const usage = computed(() =>
    Math.min(
      100,
      (100 * (state.value?.cache.used_bytes || 0)) / ((state.value?.settings.cache_gb || 10) * 1e9)
    )
  );
  const gb = (n: number) => formatDecimal(n / 1e9, 3);
  const duration = (hours: number) => (hours % 24 === 0 ? `${hours / 24} 天` : `${hours} 小时`);
  const successTime = computed({
    get: () => (form.value ? form.value.success_cache_hours / successUnit.value : 3),
    set: (v: number) => {
      if (form.value) form.value.success_cache_hours = v * successUnit.value;
    }
  });
  const idleTime = computed({
    get: () => (form.value ? form.value.idle_cache_hours / idleUnit.value : 3),
    set: (v: number) => {
      if (form.value) form.value.idle_cache_hours = v * idleUnit.value;
    }
  });
  const idleEnabled = computed({
    get: () => !!form.value?.idle_cache_hours,
    set: (v: boolean) => {
      if (form.value) form.value.idle_cache_hours = v ? 72 : 0;
      idleUnit.value = 24;
    }
  });
  const label = computed(() => profileLabeler(models.value, true));
  const fallbackOptions = computed(() => [
    { value: 0, label: '不使用兜底模型' },
    ...models.value.filter((p) => p.ready).map((p) => ({ value: p.id, label: label.value(p) })),
    ...(form.value?.fallback_model_id &&
    !models.value.some((p) => p.ready && p.id === form.value?.fallback_model_id)
      ? [{ value: form.value.fallback_model_id, label: '已选配置不可用，请重新选择' }]
      : [])
  ]);
  const cacheSummary = computed(() => {
    const s = state.value?.settings;
    if (!s) return '';
    let success = '成功改名后立即删除截图。';
    if (s.success_cache_mode === 'keep') success = '不因改名删除截图。';
    else if (s.success_cache_mode === 'delayed')
      success = `成功改名后保留 ${duration(s.success_cache_hours)}。`;
    return (
      success +
      (s.idle_cache_hours
        ? `连续 ${duration(s.idle_cache_hours)}未使用的截图自动删除。`
        : '不按闲置时间自动删除。')
    );
  });
  function changeUnit(kind: 'success' | 'idle', unit: string | number) {
    if (!form.value) return;
    const next = Number(unit);
    if (kind === 'success') {
      const value = successTime.value;
      successUnit.value = next;
      successTime.value = value;
    } else {
      const value = idleTime.value;
      idleUnit.value = next;
      idleTime.value = value;
    }
  }
  async function loadModels() {
    try {
      models.value = await apiItems<ModelProfile>('/model-configs');
      modelError.value = '';
    } catch (e) {
      modelError.value = errorText(e);
    }
  }
  async function load() {
    loading.value = true;
    error.value = '';
    try {
      state.value = await api<State>('/system/settings');
      const settings = state.value.settings;
      savedSuccessUnit = settings.success_cache_hours % 24 === 0 ? 24 : 1;
      savedIdleUnit = settings.idle_cache_hours % 24 === 0 ? 24 : 1;
      successUnit.value = savedSuccessUnit;
      idleUnit.value = savedIdleUnit;
      accept(settings);
    } catch (e) {
      error.value = errorText(e);
    } finally {
      loading.value = false;
    }
  }
  async function refresh() {
    error.value = '';
    try {
      state.value = await api<State>('/system/settings');
    } catch (e) {
      error.value = errorText(e);
    }
  }
  async function save() {
    if (!form.value || !canSave.value) return;
    saving.value = true;
    saveError.value = '';
    try {
      const result = await api<Settings>('/system/settings', {
        method: 'PUT',
        body: form.value,
        feedback: 'inline'
      });
      accept(result);
      savedSuccessUnit = successUnit.value;
      savedIdleUnit = idleUnit.value;
      await refresh();
      toast.show('设置已保存。批次上限用于后续调度与提交，重试规则用于新批次，缓存规则立即生效。');
    } catch (e) {
      saveError.value = errorText(e);
    } finally {
      saving.value = false;
    }
  }
  function askClear() {
    clearError.value = '';
    clearDialog.value = true;
  }
  async function clearCache() {
    if (clearing.value) return;
    clearing.value = true;
    clearError.value = '';
    try {
      const result = await api<{ deleted: number; freed_bytes: number; retained: number }>(
        '/system/cache/clear',
        { method: 'POST', body: { confirm: true }, feedback: 'inline' }
      );
      toast.show(
        `已清理 ${result.deleted} 个视频的截图，释放约 ${gb(result.freed_bytes)} GB；保留 ${result.retained} 个正在使用或抽帧的视频。`
      );
      clearDialog.value = false;
    } catch (e) {
      clearError.value = errorText(e);
    } finally {
      await refresh();
      clearing.value = false;
    }
  }
  onMounted(() => {
    void load();
    void loadModels();
  });
</script>
<template>
  <section class="processing-settings">
    <div v-if="error" class="notice error" role="alert"
      >{{ error }}<button v-if="!form" @click="load">重新加载</button></div
    >
    <p v-if="loading" role="status">正在加载设置…</p>
    <form v-else-if="form && state" ref="editor" v-form-errors="formError" @submit.prevent="save">
      <SettingsSaveBar
        label="保存系统设置"
        hint="保存后缓存规则立即生效，已到期的闲置缓存会被清理。"
        :dirty="dirty"
        :busy="saving || clearing"
        :error="saveError"
        :summary="summary"
        @discard="resetProcessing"
      />
      <fieldset :disabled="saving || clearing" class="processing-fieldset">
        <section class="panel processing-card" :class="{ modified: changed.includes('批次调度') }"
          ><div
            ><div class="settings-card-title"
              ><h2>批次调度</h2
              ><span v-if="changed.includes('批次调度')" class="modified-badge">未保存</span></div
            ><p class="help">分别控制同时启动的批次与等待队列容量。</p
            ><p class="help"
              >保存后用于后续调度与提交。降低上限保留已有批次，等待批次按提交顺序启动。</p
            ></div
          ><div class="processing-fields"
            ><label
              >同时运行批次上限<input
                v-model.number="form.running_batch_limit"
                name="running_batch_limit"
                aria-label="同时运行批次上限"
                type="number"
                min="1"
                max="256"
                step="1"
                required
              /><small class="help"
                >1–256 个，默认 32 个。扫描、运行、已开始后暂停及取消收尾占用运行名额。</small
              ></label
            ><label
              >等待批次上限<input
                v-model.number="form.waiting_batch_limit"
                name="waiting_batch_limit"
                aria-label="等待批次上限"
                type="number"
                min="1"
                max="100000"
                step="1"
                required
              /><small class="help"
                >1–100000 个，默认 1000 个。包含排队和未开始就暂停的批次，满额时拒绝新提交。</small
              ></label
            ><p class="help"
              >运行批次越多，目录扫描与内存开销可能越大；抽帧和模型请求仍共享各自并发上限。</p
            ></div
          ></section
        >
        <section class="panel processing-card" :class="{ modified: changed.includes('并发抽帧') }"
          ><div
            ><div class="settings-card-title"
              ><h2>并发抽帧</h2
              ><span v-if="changed.includes('并发抽帧')" class="modified-badge">未保存</span></div
            ><p class="help">模型生成标题时，继续为后续视频准备截图。</p></div
          ><label
            >同时抽帧的视频数<input
              v-model.number="form.extract_workers"
              name="extract_workers"
              aria-label="同时抽帧的视频数"
              type="number"
              min="1"
              max="32"
              step="1"
              required
            /><small class="help"
              >1–32 个，默认 8 个。所有运行批次共享此上限；模型请求并发在模型配置中设置。</small
            ></label
          ></section
        >
        <section
          class="panel processing-card retry-card"
          :class="{ modified: changed.includes('失败自动重试') }"
          ><div
            ><div class="settings-card-title"
              ><h2>失败自动重试</h2
              ><span v-if="changed.includes('失败自动重试')" class="modified-badge"
                >未保存</span
              ></div
            ><p class="help">复用已准备的截图重新请求模型，最后一次重试可交给兜底模型。</p
            ><p class="help"
              >重试规则和模型配置在新批次创建时固定。抽帧、文件操作失败与用户取消不会触发模型重试。</p
            ></div
          ><div class="processing-fields"
            ><label class="processing-check"
              ><input
                v-model="form.retry_enabled"
                name="retry_enabled"
                type="checkbox"
                role="switch"
              /><span>开启失败自动重试</span></label
            ><fieldset :disabled="!form.retry_enabled" class="processing-fields"
              ><div class="retry-config-row">
                <div class="retry-field"
                  ><div class="retry-field-heading"
                    ><label for="retry-count">最大重试次数</label
                    ><span
                      class="retry-help"
                      @mouseenter="retryHelp = 'count'"
                      @mouseleave="retryHelp = ''"
                      ><button
                        type="button"
                        aria-label="最大重试次数说明"
                        :aria-expanded="retryHelp === 'count'"
                        aria-describedby="retry-count-help"
                        @focus="retryHelp = 'count'"
                        @blur="retryHelp = ''"
                        @click="retryHelp = 'count'"
                        @keydown.esc="retryHelp = ''"
                        ><CircleHelp :size="15" /></button
                      ><span
                        v-show="retryHelp === 'count'"
                        id="retry-count-help"
                        class="retry-tooltip"
                        role="tooltip"
                        >首次请求之外额外重试 {{ form.retry_count }} 次，最多请求
                        {{ 1 + Number(form.retry_count) }} 次。</span
                      ></span
                    ></div
                  ><input
                    id="retry-count"
                    v-model.number="form.retry_count"
                    name="retry_count"
                    aria-label="最大重试次数"
                    type="number"
                    min="1"
                    max="10"
                    step="1"
                    required
                /></div>
                <div class="retry-field"
                  ><div class="retry-field-heading"
                    ><span>兜底模型配置</span
                    ><span
                      class="retry-help"
                      @mouseenter="retryHelp = 'fallback'"
                      @mouseleave="retryHelp = ''"
                      ><button
                        type="button"
                        aria-label="兜底模型配置说明"
                        :aria-expanded="retryHelp === 'fallback'"
                        aria-describedby="retry-fallback-help"
                        @focus="retryHelp = 'fallback'"
                        @blur="retryHelp = ''"
                        @click="retryHelp = 'fallback'"
                        @keydown.esc="retryHelp = ''"
                        ><CircleHelp :size="15" /></button
                      ><span
                        v-show="retryHelp === 'fallback'"
                        id="retry-fallback-help"
                        class="retry-tooltip"
                        role="tooltip"
                        >兜底使用该配置的模型和提示词，仅尝试一次。与主模型相同时沿用主模型；明确的配置错误会直接尝试兜底。</span
                      ></span
                    ></div
                  ><SelectField
                    v-model="form.fallback_model_id"
                    data-field="fallback_model_id"
                    label="兜底模型配置"
                    :options="fallbackOptions"
                /></div> </div
              ><div v-if="modelError" class="notice error" role="alert"
                >{{ modelError
                }}<button type="button" @click="loadModels">重试加载模型</button></div
              ></fieldset
            ></div
          ></section
        >
        <section
          class="panel processing-card"
          :class="{ modified: changed.includes('文件稳定性检查') }"
          ><div
            ><div class="settings-card-title"
              ><h2>文件稳定性检查</h2
              ><span v-if="changed.includes('文件稳定性检查')" class="modified-badge"
                >未保存</span
              ></div
            ><p class="help">扫描后等待一段时间，再核对文件是否仍在写入。</p></div
          ><label
            >稳定性等待时长（秒）<input
              v-model.number="form.stability_seconds"
              name="stability_seconds"
              aria-label="稳定性等待时长（秒）"
              type="number"
              min="0"
              max="3600"
              step="1"
              required
            /><small class="help"
              >默认 30 秒，0 禁用等待，处理前与改名前仍核对文件变化。已开始的等待保持原时长。</small
            ></label
          ></section
        >
        <section class="panel processing-card" :class="{ modified: changed.includes('缓存管理') }"
          ><div
            ><div class="settings-card-title"
              ><h2>缓存管理</h2
              ><span v-if="changed.includes('缓存管理')" class="modified-badge">未保存</span></div
            ><p class="help">保留截图可供还原后重新命名，切换模型或提示词仍可复用。</p
            ><p class="help"
              >成功后清理和闲置清理分别判断，先到期的规则生效。容量不足时仍会优先清理闲置旧截图。</p
            ></div
          ><div class="processing-fields"
            ><label
              >临时目录容量（GB）<input
                v-model.number="form.cache_gb"
                name="cache_gb"
                aria-label="临时目录容量（GB）"
                type="number"
                min="1"
                max="10000"
                step="1"
                required
              /><small class="help"
                >默认 10 GB，1 GB = 1,000,000,000 字节，包含抽帧预留空间。</small
              ></label
            ><fieldset class="processing-options"
              ><legend>重命名成功后</legend
              ><label class="processing-check"
                ><input
                  v-model="form.success_cache_mode"
                  type="radio"
                  value="immediate"
                  name="success-cache"
                /><span>立即删除（默认）</span></label
              ><label class="processing-check"
                ><input
                  v-model="form.success_cache_mode"
                  type="radio"
                  value="delayed"
                  name="success-cache"
                /><span>延时删除</span></label
              ><div v-if="form.success_cache_mode === 'delayed'" class="cache-duration"
                ><label
                  >成功后保留时长<input
                    v-model.number="successTime"
                    name="success_cache_hours"
                    aria-label="成功后保留时长"
                    type="number"
                    min="1"
                    :max="Math.floor(8760 / successUnit)"
                    step="1"
                    required /></label
                ><SelectField
                  :model-value="successUnit"
                  label="成功后保留时间单位"
                  :options="units"
                  @update:model-value="changeUnit('success', $event)" /></div
              ><label class="processing-check"
                ><input
                  v-model="form.success_cache_mode"
                  type="radio"
                  value="keep"
                  name="success-cache"
                /><span>不因改名删除</span></label
              ></fieldset
            ><fieldset class="processing-options"
              ><legend>闲置缓存清理</legend
              ><label class="processing-check"
                ><input
                  v-model="idleEnabled"
                  name="idle_cache_hours"
                  type="checkbox"
                  role="switch"
                /><span>按闲置时间自动清理</span></label
              ><div v-if="idleEnabled" class="cache-duration"
                ><label
                  >连续未使用时长<input
                    v-model.number="idleTime"
                    name="idle_cache_hours"
                    aria-label="连续未使用时长"
                    type="number"
                    min="1"
                    :max="Math.floor(8760 / idleUnit)"
                    step="1"
                    required /></label
                ><SelectField
                  :model-value="idleUnit"
                  label="闲置清理时间单位"
                  :options="units"
                  @update:model-value="changeUnit('idle', $event)" /></div
              ><small class="help"
                >默认 3 天。每次复用重新计时；取消勾选后不按闲置时间删除。</small
              ></fieldset
            ></div
          ></section
        >
      </fieldset>
    </form>
    <section v-if="form && state" class="panel processing-cache" aria-label="缓存状态"
      ><header
        ><h2>缓存状态</h2
        ><div class="cache-actions"
          ><button
            type="button"
            class="cache-clear"
            :disabled="clearing || saving"
            @click="askClear"
            ><Trash2 :size="15" />{{ clearing ? '正在清理…' : '清空缓存' }}</button
          ><button type="button" :disabled="clearing" @click="refresh"
            ><RefreshCw :size="15" />刷新状态</button
          ></div
        ></header
      ><div class="cache-usage"
        ><strong
          >{{ gb(state.cache.used_bytes) }}
          <small>/ {{ state.settings.cache_gb }} GB</small></strong
        ><span
          >{{ state.cache.entries }} 个视频 · 抽帧预留 {{ gb(state.cache.reserved_bytes) }} GB</span
        ></div
      ><progress :value="usage" max="100" aria-label="截图缓存容量使用比例" /><dl
        ><dt>缓存目录</dt><dd>{{ state.cache.path }}</dd
        ><dt>当前清理规则</dt
        ><dd
          >{{
            cacheSummary
          }}容量不足时优先清理闲置旧截图；使用中的截图保留，新抽帧等待空间释放。</dd
        ></dl
      ><p class="help"
        >目录位置由配置文件中的 cache_dir 指定，修改后重启服务。自动清理每分钟检查一次。</p
      ></section
    >
    <ModalTransition
      ><ModalDialog
        v-if="clearDialog"
        title="确认清空缓存？"
        class="compact-dialog"
        :submit-error="clearError"
        @close="!clearing && (clearDialog = false)"
      >
        <div class="dialog-target danger">
          <span class="target-icon"><Trash2 :size="22" /></span>
          <div class="target-text">
            <strong>闲置截图缓存</strong>
            <small>保留使用中和抽帧中的缓存，清理后需重新抽帧。</small>
          </div>
        </div>
        <template #footer>
          <div class="modal-actions">
            <button :disabled="clearing" @click="clearDialog = false">取消</button>
            <button class="danger-button" :disabled="clearing" @click="clearCache">
              <Trash2 :size="16" />{{ clearing ? '正在清理…' : '清空缓存' }}
            </button>
          </div>
        </template>
      </ModalDialog></ModalTransition
    >
  </section>
</template>
<style scoped>
  /* Keep the sticky containing block as tall as the cache status below the form. */
  .processing-settings > form {
    display: contents;
  }
  .processing-card.modified {
    border-color: var(--palette-bcd7cb);
  }
  .modified-badge {
    padding: var(--space-2) var(--space-8);
    border-radius: var(--radius-pill);
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
    font-size: var(--font-size-11);
    font-weight: var(--font-weight-500);
    line-height: var(--line-height-1-4);
  }
  button.cache-clear {
    color: var(--tone-red-ink);
    background: var(--tone-red-bg);
    border-color: var(--tone-red-line);
    gap: var(--space-6);
    line-height: var(--line-height-20);
  }
  button.cache-clear:hover:not(:disabled) {
    color: var(--tone-red-ink);
    background: var(--tone-red-bg);
    border-color: var(--tone-red-line);
    filter: saturate(1.35) brightness(0.97);
  }

  .retry-config-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    gap: var(--space-18) var(--space-16);
    max-width: 496px;
    width: 100%;
    align-items: start;
  }
  .retry-card {
    overflow: visible;
  }
  .retry-field {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-10);
  }
  .retry-field-heading {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-6);
    font-size: var(--font-size-13);
    font-weight: var(--font-weight-500);
  }
  .retry-field-heading label {
    margin: 0;
  }
  .retry-help {
    display: inline-flex;
    align-items: center;
  }
  .retry-help button {
    padding: var(--space-2);
    border: 0;
    background: transparent;
    color: var(--ash);
    border-radius: var(--radius-4);
  }
  .retry-help button:hover,
  .retry-help button:focus-visible {
    color: var(--tone-green-ink);
    background: var(--tone-green-bg);
  }
  .retry-tooltip {
    position: absolute;
    left: 0;
    top: 100%;
    margin-top: var(--space-6);
    z-index: 20;
    width: 100%;
    padding: var(--space-12) var(--space-14);
    border: 1px solid var(--line);
    border-radius: var(--radius-8);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-22);
    color: var(--steel);
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-400);
    line-height: var(--line-height-1-7);
    white-space: normal;
  }
  .retry-tooltip::before {
    content: '';
    position: absolute;
    bottom: 100%;
    left: 0;
    right: 0;
    height: 8px;
  }
  .retry-config-row input,
  .retry-config-row .select-field {
    width: 100%;
    min-width: 0;
    max-width: none;
  }
  .retry-config-row :deep(.select-trigger) {
    min-height: 40px;
  }
  .retry-config-row .help {
    margin-bottom: 0;
  }

  .processing-fields {
    display: flex;
    flex-direction: column;
    gap: var(--space-18);
    min-width: 0;
    padding: 0;
    margin: 0;
    border: 0;
  }
  .processing-fields label,
  .processing-options label {
    margin-bottom: 0;
  }
  .processing-card .processing-check {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: var(--space-10);
    font-weight: var(--font-weight-400);
  }
  .processing-options {
    display: flex;
    flex-direction: column;
    gap: var(--space-14);
    border: 1px solid var(--line);
    border-radius: var(--radius-8);
    padding: var(--space-16);
    min-width: 0;
  }
  .processing-options legend {
    padding: 0 var(--space-6);
    font-weight: var(--font-weight-600);
    font-size: var(--font-size-13);
  }
  .cache-duration {
    display: flex;
    gap: var(--space-12);
    align-items: flex-end;
  }
  .cache-duration > label {
    min-width: 0;
    flex: 0 1 var(--processing-input-width);
  }
  .cache-duration input {
    width: 100%;
    box-sizing: border-box;
  }
  .cache-duration > .select-field {
    min-width: 80px;
    flex-shrink: 0;
  }
  .cache-duration :deep(.select-trigger) {
    min-height: 39px;
  }
  .cache-actions {
    display: flex;
    gap: var(--space-10);
    flex-wrap: wrap;
  }
  @media (max-width: 760px) {
    .processing-cache header {
      align-items: flex-start;
      flex-direction: column;
    }
    .cache-actions {
      width: 100%;
    }
    .cache-actions > button {
      flex: 1;
    }
  }
</style>
