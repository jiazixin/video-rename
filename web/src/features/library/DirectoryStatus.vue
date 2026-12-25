<script setup lang="ts">
  import { statusNames } from '../../app/labels';
  import { type Entry } from '../../app/contracts';
  import StatusBadge from '../../components/StatusBadge.vue';
  const { entry, overview } = defineProps<{ entry: Entry; overview?: boolean }>();
  function directoryStatus(e: Entry) {
    if (e.task_status) return statusNames[e.task_status] || e.task_status;
    const p = e.progress;
    if (!p || p.unknown) return '进度待统计';
    if (!p.total) return '暂无视频';
    if (p.processed === p.total) return '全部已处理';
    return p.processed ? '部分已处理' : '待处理';
  }
  function directoryTone(e: Entry) {
    if (e.task_status) return e.task_status;
    const p = e.progress;
    if (!p || p.unknown || !p.total) return 'unprocessed';
    if (p.processed === p.total) return 'completed';
    return p.processed ? 'scanning' : 'unprocessed';
  }
</script>
<template>
  <span class="directory-progress" title="包含子目录，按最近扫描的视频统计"
    ><StatusBadge :status="directoryTone(entry)">{{ directoryStatus(entry) }}</StatusBadge
    ><small v-if="entry.progress?.total" class="subtle"
      ><template v-if="overview">含子目录 · </template
      ><template v-if="entry.progress.unknown"
        >已发现 {{ entry.progress.total }}，已处理 {{ entry.progress.processed }}</template
      ><template v-else
        >已处理 {{ entry.progress.processed }} / {{ entry.progress.total }}</template
      ></small
    ><small v-if="entry.progress?.active" class="subtle"
      >{{ entry.progress.active }} 个处理中</small
    ></span
  >
</template>
