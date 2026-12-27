<script setup lang="ts">
  import { computed } from 'vue';
  import { statusNames } from '../../app/labels';
  import { type Entry } from '../../app/contracts';
  import StatusBadge from '../../components/StatusBadge.vue';
  const { entry, overview } = defineProps<{ entry: Entry; overview?: boolean }>();
  const badge = computed(() => {
    const { task_status: task, progress: p } = entry;
    // Keep task_status for action guards even after this subtree finishes.
    if (task && !(task === 'running' && p?.active === 0))
      return { tone: task, label: statusNames[task] || task };
    if (!p || p.unknown) return { tone: 'unprocessed', label: '进度待统计' };
    if (!p.total) return { tone: 'unprocessed', label: '暂无视频' };
    if (p.processed === p.total) return { tone: 'completed', label: '全部已处理' };
    if (p.processed) return { tone: 'scanning', label: '部分已处理' };
    return { tone: 'unprocessed', label: '待处理' };
  });
</script>
<template>
  <span class="directory-progress" title="包含子目录，按最近扫描的视频统计"
    ><StatusBadge :status="badge.tone">{{ badge.label }}</StatusBadge
    ><small v-if="entry.progress?.total" class="subtle"
      ><template v-if="overview">含子目录 · </template
      ><template v-if="entry.progress.unknown"
        ><span class="progress-count">已发现 {{ entry.progress.total }}</span
        ><span class="progress-separator">，</span
        ><span class="progress-count">已处理 {{ entry.progress.processed }}</span></template
      ><template v-else
        >已处理
        <span class="progress-ratio"
          >{{ entry.progress.processed }} / {{ entry.progress.total }}</span
        ></template
      ></small
    ><small v-if="entry.progress?.active" class="subtle"
      >{{ entry.progress.active }} 个处理中</small
    ></span
  >
</template>
