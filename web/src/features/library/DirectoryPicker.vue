<script setup lang="ts">
  import './library.css';
  import { errorText } from '../../app/errors';
  import DirectoryBreadcrumbs from './DirectoryBreadcrumbs.vue';
  import PageNavigation from '../../components/PageNavigation.vue';
  import { ref, onMounted, onUnmounted, computed, useId } from 'vue';
  import { Folder, ChevronRight } from '@lucide/vue';
  import DirectoryStatus from './DirectoryStatus.vue';
  import './directory-picker.css';
  import { useApi } from '../../app/use-api';
  import { type Page } from '../../app/contracts';
  const { api } = useApi();
  const { showProgress } = defineProps<{ showProgress?: boolean }>();
  const id = useId();
  const model = defineModel<number[]>({ required: true });
  const emit = defineEmits<{
    paths: [paths: Record<number, string>];
  }>();
  const selectedOnPage = computed(
    () => page.value?.items.filter((e) => model.value.includes(e.id)).length || 0
  );
  function selectPage(action: 'all' | 'invert' | 'clear') {
    if (busy.value || error.value) return;
    const ids = new Set(model.value);
    for (const e of page.value?.items || []) {
      if (action === 'clear' || (action === 'invert' && ids.has(e.id))) ids.delete(e.id);
      else ids.add(e.id);
    }
    model.value = [...ids];
  }
  const pageNumber = ref(1);
  const dir = ref(1),
    page = ref<Page>(),
    error = ref(''),
    busy = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let serial = 0;
  let loadController: AbortController | undefined;
  async function load() {
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    const seq = ++serial;
    busy.value = true;
    error.value = '';
    clearTimeout(timer);
    try {
      const result = await api<Page>(
        `/directories/${dir.value}/entries?kind=directory&offset=${(pageNumber.value - 1) * 50}&limit=50`,
        { signal: controller.signal }
      );
      if (seq !== serial) return;
      page.value = result;
      const prefix = result.breadcrumbs
        .filter((crumb) => crumb.name)
        .map((crumb) => crumb.name)
        .join(' / ');
      const paths: Record<number, string> = { [result.directory.id]: prefix || '/' };
      for (const entry of result.items)
        paths[entry.id] = prefix ? `${prefix} / ${entry.name}` : entry.name;
      emit('paths', paths);
      pageNumber.value = Math.floor(result.offset / result.limit) + 1;
      if (result.refreshing) timer = setTimeout(() => void load(), 1200);
    } catch (e) {
      if (seq === serial) error.value = errorText(e);
    } finally {
      if (seq === serial) busy.value = false;
    }
  }
  function enter(id: number) {
    dir.value = id;
    pageNumber.value = 1;
    void load();
  }
  function toggle(id: number) {
    if (busy.value || error.value) return;
    model.value = model.value.includes(id)
      ? model.value.filter((x) => x !== id)
      : [...model.value, id];
  }
  onMounted(load);
  onUnmounted(() => {
    serial++;
    clearTimeout(timer);
  });
</script>
<template>
  <div class="directory-picker" :aria-busy="busy || page?.refreshing || undefined"
    ><DirectoryBreadcrumbs class="picker-breadcrumb" :page="page" @enter="enter" /><label
      class="picker-current"
      ><input
        type="checkbox"
        aria-label="选择当前目录"
        :disabled="busy || !!error"
        :checked="model.includes(dir)"
        @change="toggle(dir)" /><span class="picker-current-name"
        ><span>选择当前目录</span>
        <strong :title="page?.directory.name || '整个媒体库'">{{
          page?.directory.name || '整个媒体库'
        }}</strong></span
      ><DirectoryStatus v-if="showProgress && page" :entry="page.directory" /></label
    ><div v-if="error" class="notice error" role="alert"
      >{{ error
      }}<button
        type="button"
        @click="
          pageNumber = 1;
          void load();
        "
        >重试</button
      ></div
    ><div class="picker-list"
      ><div v-if="!error && !page?.items.length" class="empty compact" role="status">{{
        busy || page?.refreshing ? '正在读取目录…' : '没有子目录'
      }}</div
      ><div v-for="entry in page?.items" :key="entry.id" class="picker-row"
        ><input
          type="checkbox"
          :disabled="busy || !!error"
          :aria-label="`选择 ${entry.name}`"
          :checked="model.includes(entry.id)"
          @change="toggle(entry.id)" /><button
          type="button"
          :aria-describedby="showProgress ? `${id}-status-${entry.id}` : undefined"
          @click="enter(entry.id)"
          ><Folder :size="18" /><span class="picker-entry-name" :title="entry.name">{{
            entry.name
          }}</span
          ><ChevronRight :size="15" /></button
        ><DirectoryStatus
          v-if="showProgress"
          :id="`${id}-status-${entry.id}`"
          :entry="entry" /></div></div
    ><div v-if="page?.items.length" class="picker-bottom"
      ><span v-if="(page?.total || 0) > 50"
        >本页已选 {{ selectedOnPage }} / {{ page?.items.length || 0 }} · 共选
        {{ model.length }} 个目录</span
      ><div class="picker-selection"
        ><button
          type="button"
          :disabled="busy || !!error || !page?.items.length"
          @click="selectPage('all')"
          >全选本页</button
        ><button
          type="button"
          :disabled="busy || !!error || !page?.items.length"
          @click="selectPage('invert')"
          >反选本页</button
        ><button
          type="button"
          :disabled="busy || !!error || !selectedOnPage"
          @click="selectPage('clear')"
          >取消本页选择</button
        ></div
      ><PageNavigation
        v-if="(page?.total || 0) > 50"
        :page="pageNumber"
        :total-pages="Math.ceil((page?.total || 0) / 50)"
        :disabled="busy"
        previous-label="上页目录"
        next-label="下页目录"
        @change="
          pageNumber = $event;
          void load();
        " /></div
  ></div>
</template>
