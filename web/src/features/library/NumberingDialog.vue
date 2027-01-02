<script setup lang="ts">
  import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
  import {
    ChevronDown,
    FileAudio,
    Folder,
    Hash,
    History,
    Image,
    RefreshCw,
    Undo2
  } from '@lucide/vue';
  import ModalDialog from '../../components/ModalDialog.vue';
  import PageNavigation from '../../components/PageNavigation.vue';
  import { formatCount } from '../../lib/format/number';
  import { displayPath } from '../../lib/format/path';
  import NumberingDiagnostics from './NumberingDiagnostics.vue';
  import NumberingRecords from './NumberingRecords.vue';
  import type { NumberingBatch, NumberingItem } from './numbering-task';
  import './media-numbering.css';

  const {
    media,
    filtered,
    batches,
    items,
    page,
    busy,
    progress,
    history,
    records,
    error,
    diagnostics
  } = defineProps<{
    media: 'directory' | 'image' | 'audio';
    filtered?: boolean;
    batches: NumberingBatch[];
    items: NumberingItem[];
    page: number;
    busy: boolean;
    progress: string;
    history: boolean;
    records: NumberingBatch[];
    error: string;
    diagnostics: string;
  }>();
  const emit = defineEmits<{
    close: [];
    preview: [];
    showHistory: [];
    page: [index: number];
    apply: [];
    restore: [batch: NumberingBatch];
    recover: [batch: NumberingBatch];
  }>();

  const tree = computed(() => media === 'directory');
  const noun = computed(() => ({ directory: '目录', image: '图片', audio: '音频' })[media]);
  const unit = computed(() => ({ directory: '个文件', image: '张图片', audio: '个音频' })[media]);
  const total = computed(() => batches.reduce((sum, batch) => sum + batch.total, 0));
  const changed = computed(() => batches.reduce((sum, batch) => sum + batch.changed, 0));
  const restoring = computed(() => !!batches[0]?.undo_of);
  const hasPreview = computed(() => !history && total.value > 0);
  const summary = computed(() => {
    const folders = tree.value ? `${formatCount(batches.length)} 个目录 · ` : '';
    return `${folders}${formatCount(total.value)} ${unit.value}`;
  });
  const scope = computed(() => {
    if (restoring.value) return '整批还原';
    if (tree.value) return '含子目录 · 忽略筛选和勾选';
    return filtered ? '当前目录 · 全部匹配项' : '当前目录 · 所有页';
  });
  const showRules = ref(false);
  const confirming = ref(false);
  const continueButton = useTemplateRef('continueButton');
  const stopButton = useTemplateRef('stopButton');
  const title = computed(() => {
    if (confirming.value) {
      if (!hasPreview.value) return '停止预览？';
      return restoring.value ? '停止还原？' : '停止编号？';
    }
    if (history) return noun.value + '编号记录';
    return restoring.value ? '还原' + noun.value + '编号' : noun.value + '编号预览';
  });
  const stopHint = computed(() => {
    if (!hasPreview.value) return '下次需重新预览。';
    return tree.value && !restoring.value
      ? '已完成的目录保留，当前目录尝试恢复原名。'
      : '未完成的改名将尝试恢复原名。';
  });
  // Only background jobs support cancellation. A finished job must retire its stop prompt.
  watch(
    () => !!progress,
    (running) => {
      if (!running) confirming.value = false;
    }
  );
  watch(
    () => history,
    () => {
      showRules.value = false;
    }
  );
  async function requestClose() {
    if (confirming.value) {
      confirming.value = false;
      await nextTick();
      stopButton.value?.focus();
    } else if (!busy) {
      emit('close');
    } else if (progress) {
      confirming.value = true;
      await nextTick();
      continueButton.value?.focus();
    }
  }
</script>

<template>
  <ModalDialog
    class="compact-dialog numbering-dialog"
    :title="title"
    :wide="tree && !confirming"
    contained
    @close="requestClose"
  >
    <template v-if="!confirming" #tools>
      <div class="numbering-tools">
        <button
          v-if="tree || (error && !history)"
          type="button"
          class="icon-btn"
          :disabled="busy"
          aria-label="重新预览"
          title="重新预览"
          @click="emit('preview')"
        >
          <RefreshCw :size="16" />
        </button>
        <button
          v-if="tree && !history"
          type="button"
          class="icon-btn"
          :disabled="busy"
          aria-label="编号记录"
          title="编号记录"
          @click="emit('showHistory')"
        >
          <History :size="17" />
        </button>
      </div>
    </template>

    <div v-if="confirming" class="numbering-stop">{{ stopHint }}</div>
    <div v-show="!confirming" class="numbering-body">
      <div v-if="error" class="notice error" role="alert">{{ error }}</div>
      <NumberingDiagnostics v-if="diagnostics" :message="error" :diagnostics="diagnostics" />
      <div v-if="progress || (busy && !hasPreview)" class="numbering-status" role="status">{{
        progress || '加载中…'
      }}</div>
      <NumberingRecords
        v-if="history"
        :records="records"
        :busy="busy"
        :error="error"
        :unit="unit"
        @restore="emit('restore', $event)"
        @recover="emit('recover', $event)"
      />
      <template v-else-if="hasPreview">
        <div class="numbering-summary">
          <span class="numbering-icon">
            <Folder v-if="tree" :size="23" />
            <Image v-else-if="media === 'image'" :size="23" />
            <FileAudio v-else :size="23" />
          </span>
          <div>
            <strong>{{ summary }}</strong>
            <small>{{ scope }}</small>
          </div>
          <button
            v-if="!restoring"
            type="button"
            aria-label="编号规则"
            :aria-expanded="showRules"
            @click="showRules = !showRules"
          >
            规则<ChevronDown :size="14" />
          </button>
        </div>
        <div v-if="showRules && !restoring" class="numbering-rules">
          {{
            tree
              ? '图片和音频按目录独立编号，按名称自然排序。共用序号时先图片后音频。'
              : '按当前排序编号。'
          }}
          跳过已标记文件，预留未参与文件的号码。
        </div>
        <div
          :key="page"
          class="table-scroll numbering-preview"
          tabindex="0"
          role="region"
          :aria-label="tree ? '核对目录、原名和新名' : '核对原名和新名'"
        >
          <table>
            <thead>
              <tr>
                <th v-if="tree" class="numbering-path" scope="col">所在目录</th>
                <th scope="col">原名</th>
                <th scope="col">{{ restoring ? '还原为' : '新名' }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in items" :key="item.entry">
                <td v-if="tree" class="numbering-path">{{ displayPath(item.path ?? '') }}</td>
                <td>{{ item.old_name }}</td>
                <td v-if="item.old_name === item.new_name" class="same-name">不变</td>
                <td v-else class="new-name">{{ item.new_name }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <PageNavigation
          v-if="total > 100"
          :page="page + 1"
          :total-pages="Math.ceil(total / 100)"
          :disabled="busy"
          previous-label="上页"
          next-label="下页"
          @change="emit('page', $event - 1)"
        />
      </template>
      <div v-else-if="!busy && !error" class="numbering-empty">
        {{ tree ? '没有可编号的图片或音频' : '没有可编号的' + noun }}
      </div>
    </div>

    <template #footer>
      <div v-if="confirming" class="modal-actions">
        <button ref="continueButton" type="button" class="primary" @click="requestClose"
          >继续处理</button
        >
        <button type="button" class="danger-button" @click="emit('close')">确认停止</button>
      </div>
      <div v-else class="numbering-footer">
        <span v-if="hasPreview" class="numbering-count">
          <strong>{{ restoring ? '还原' : '修改' }} {{ formatCount(changed) }}</strong>
          <template v-if="total > changed"> · 不变 {{ formatCount(total - changed) }}</template>
        </span>
        <div class="modal-actions">
          <button v-if="progress" ref="stopButton" type="button" @click="requestClose"
            >停止并关闭</button
          >
          <button v-else type="button" :disabled="busy" @click="requestClose">{{
            hasPreview ? '取消' : '关闭'
          }}</button>
          <button
            v-if="hasPreview && !progress"
            type="button"
            class="primary"
            :disabled="busy || !changed || !items.length"
            @click="emit('apply')"
          >
            <Undo2 v-if="restoring" :size="16" /><Hash v-else :size="16" />
            {{ restoring ? '确认整批还原' : '确认编号' }}
          </button>
        </div>
      </div>
    </template>
  </ModalDialog>
</template>
