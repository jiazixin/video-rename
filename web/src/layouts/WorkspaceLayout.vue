<script setup lang="ts">
  import ModalTransition from '../components/ModalTransition.vue';
  import ModalDialog from '../components/ModalDialog.vue';
  import { RouterLink } from 'vue-router';
  import { errorText } from '../app/errors';
  import {
    Menu,
    Settings2,
    FolderOpen,
    ScrollText,
    Clock3,
    LogOut,
    BarChart3,
    Images,
    ListVideo,
    Coins
  } from '@lucide/vue';
  import { api, session, setSession } from '../app/api';
  import { computed, ref } from 'vue';
  const expanded = ref(false);
  const { page, model, ready, unconfigured } = defineProps<{
    unconfigured: boolean;
    page: string;
    model: string;
    ready: boolean;
  }>();
  const emit = defineEmits<{ navigate: [page: string] }>();
  const error = ref('');
  const groups = [
    { label: '工作台', items: [{ id: 'library', name: '文件目录', icon: FolderOpen }] },
    {
      label: '任务记录',
      items: [
        { id: 'extractions', name: '抽帧记录', icon: Images },
        { id: 'history', name: '运行记录', icon: ScrollText }
      ]
    },
    {
      label: '运行管理',
      items: [
        { id: 'plans', name: '计划管理', icon: Clock3 },
        { id: 'runs', name: '批次记录', icon: ListVideo }
      ]
    },
    {
      label: '分析',
      items: [
        { id: 'usage/tokens', name: '模型用量', icon: Coins },
        { id: 'usage/analysis', name: '运行分析', icon: BarChart3 }
      ]
    },
    { label: '系统', items: [{ id: 'settings', name: '系统设置', icon: Settings2 }] }
  ];
  const modelLabel = computed(() => model.split(/[\\/]/).filter(Boolean).at(-1) || '自动命名可用');
  const unavailableLabel = computed(() => (unconfigured ? '尚未配置模型' : '自动命名不可用'));
  function go(id: string) {
    expanded.value = false;
    emit('navigate', id);
  }
  async function logout() {
    try {
      await api<unknown>('/auth/logout', { method: 'POST', body: {} });
      setSession(null);
    } catch (e) {
      error.value = errorText(e);
    }
  }
</script>
<template>
  <div class="workspace">
    <aside class="sidebar">
      <RouterLink to="/library" class="brand"
        ><span class="brand-mark"><img src="/logo.png" alt="" width="40" height="40" /></span
        ><span>video-rename</span></RouterLink
      >
      <button
        class="nav-toggle"
        aria-label="展开导航"
        :aria-expanded="expanded"
        @click="expanded = true"
        ><Menu :size="20"
      /></button>
      <nav aria-label="主导航">
        <div
          v-for="group in groups"
          :key="group.label"
          class="nav-group"
          role="group"
          :aria-label="group.label"
        >
          <div v-if="group.label" class="sidebar-caption">{{ group.label }}</div>
          <button
            v-for="item in group.items"
            :key="item.id"
            :class="{ active: page === item.id }"
            :aria-label="item.name"
            :aria-current="page === item.id ? 'page' : undefined"
            @click="emit('navigate', item.id)"
            ><component :is="item.icon" :size="20" :stroke-width="1.8" /><span>{{
              item.name
            }}</span></button
          >
        </div>
      </nav>
      <div class="sidebar-footer">
        <div class="model-box"
          ><div class="model-name"
            ><i class="signal" :class="{ off: !ready }" /><strong
              :title="ready ? model : '自动命名暂不可用'"
              >{{ ready ? modelLabel : unavailableLabel }}</strong
            ></div
          ><button class="model-settings" @click="emit('navigate', 'settings/models')">{{
            ready ? '管理模型' : '配置模型'
          }}</button></div
        >
        <div class="account"
          ><div class="avatar">{{ session?.username.slice(0, 1).toUpperCase() }}</div
          ><div class="account-info"
            ><strong :title="session?.username">{{ session?.username }}</strong
            ><small>管理员</small></div
          ><button class="icon-btn" aria-label="退出登录" title="退出登录" @click="logout"
            ><LogOut :size="20" :stroke-width="1.8" /></button></div
        ><p v-if="error" class="error">{{ error }}</p>
      </div>
    </aside>
    <ModalTransition
      ><ModalDialog v-if="expanded" title="导航" @close="expanded = false">
        <nav class="navigation-list" aria-label="页面导航">
          <template v-for="group in groups" :key="group.label">
            <button
              v-for="item in group.items"
              :key="item.id"
              :aria-current="page === item.id ? 'page' : undefined"
              @click="go(item.id)"
              ><component :is="item.icon" :size="18" />{{ item.name }}</button
            >
          </template>
          <button @click="go('settings/models')"><Settings2 :size="18" />模型配置</button>
        </nav></ModalDialog
      ></ModalTransition
    >
    <div class="workspace-main"
      ><main class="page-main"><slot /></main
    ></div>
  </div>
</template>
<style scoped>
  .signal.off {
    background: var(--palette-a78240);
  }
  .model-box {
    padding: var(--space-16) var(--space-12) var(--space-22);
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
  }
  .model-box strong {
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-500);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .edition {
    font-size: var(--font-size-9);
    color: var(--ash);
    letter-spacing: var(--tracking-1);
    margin-left: var(--space-14);
    font-weight: var(--font-weight-500);
  }
  .workspace {
    display: flex;
    min-height: 100vh;
  }
  .sidebar {
    width: 224px;
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    background: var(--sidebar-bg);
    padding: var(--space-28) var(--space-18) 0;
    display: flex;
    flex-direction: column;
    z-index: 10;
  }
  .sidebar > .brand {
    padding: 0 var(--space-8);
    margin-bottom: var(--space-52);
  }
  .sidebar-caption {
    font-size: var(--font-size-10);
    color: var(--palette-92959b);
    letter-spacing: var(--tracking-1);
    padding: 0 var(--space-12);
    margin-bottom: var(--space-12);
  }
  .sidebar nav {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }
  .sidebar nav button {
    justify-content: flex-start;
    border: 1px solid transparent;
    padding: var(--space-12);
    background: transparent;
    color: var(--steel);
    font-weight: var(--font-weight-400);
    font-size: var(--font-size-13);
  }
  .sidebar nav button.active {
    background: var(--palette-ffffff);
    border-color: var(--line);
    color: var(--ink);
    font-weight: var(--font-weight-500);
    box-shadow: var(--shadow-24);
  }
  .sidebar-footer {
    margin-top: auto;
  }
  .account {
    border-top: 1px solid var(--line);
    padding: var(--space-20) var(--space-4);
    display: flex;
    align-items: center;
    gap: var(--space-10);
  }
  .avatar {
    width: 32px;
    height: 32px;
    border-radius: var(--radius-round);
    background: var(--palette-e7e9ed);
    display: grid;
    place-items: center;
    font-size: var(--font-size-12);
  }
  .account strong {
    font-size: var(--font-size-12);
    display: block;
    max-width: 100px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .account small {
    font-size: var(--font-size-10);
    color: var(--ash);
    display: block;
  }
  .account .icon-btn {
    margin-left: auto;
    color: var(--steel);
  }
  .workspace-main {
    margin-left: var(--space-224);
    min-width: 0;
    flex: 1;
    background: var(--workspace-canvas);
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .page-main {
    padding: var(--space-40) var(--space-40) var(--space-56);
    max-width: 1600px;
    width: 100%;
    margin: 0 auto;
    flex: 1;
  }
  @media (min-width: 1600px) {
    .page-main {
      padding: var(--space-50) var(--space-60);
    }
  }
  @media (max-width: 1150px) {
    .page-main {
      padding: var(--space-30) var(--space-24);
    }
  }
  @media (max-width: 1150px) {
    .sidebar {
      width: 205px;
    }
  }
  @media (max-width: 1150px) {
    .workspace-main {
      margin-left: var(--space-205);
    }
  }
  @media (max-width: 1150px) {
    .edition {
      display: none;
    }
  }
  @media (max-width: 800px) {
    .sidebar {
      width: 70px;
      padding: var(--space-20) var(--space-9);
    }
  }
  @media (max-width: 800px) {
    .sidebar .brand > span:not(.brand-mark),
    .sidebar-caption,
    .sidebar nav button > span,
    .sidebar-footer .model-box,
    .account > div:not(.avatar),
    .sidebar .brand {
      display: none;
    }
  }
  @media (max-width: 800px) {
    .sidebar nav {
      margin-top: var(--space-70);
    }
  }
  @media (max-width: 800px) {
    .sidebar nav button {
      justify-content: center;
      padding: var(--space-12);
    }
  }
  @media (max-width: 800px) {
    .account {
      flex-direction: column;
      padding: var(--space-20) 0;
    }
  }
  @media (max-width: 800px) {
    .account .icon-btn {
      margin: 0;
    }
  }
  @media (max-width: 800px) {
    .workspace-main {
      margin-left: var(--space-70);
    }
  }
  @media (max-width: 800px) {
    .page-main {
      padding: var(--space-26) var(--space-20);
    }
  }

  .workspace {
    --sidebar-width: 256px;
    --sidebar-border: var(--palette-e7e9ec);
    --sidebar-muted: var(--palette-65706c);
    --sidebar-hover: var(--palette-e4eae6);
    --sidebar-active: var(--palette-d8ede6);
    --sidebar-accent: var(--palette-208a70);
  }
  .sidebar {
    width: var(--sidebar-width);
    height: 100vh;
    height: 100dvh;
    padding: 0 var(--space-12);
    overflow: hidden;
  }
  .workspace-main {
    margin-left: var(--sidebar-width);
  }
  .sidebar > .brand {
    display: flex;
    gap: var(--space-12);
    min-height: 72px;
    padding: 0 var(--space-8);
    margin: 0 0 var(--space-12);
    flex-shrink: 0;
    font-size: var(--font-size-19);
    font-weight: var(--font-weight-700);
    letter-spacing: var(--tracking-negative-0-4);
    color: var(--palette-17191c);
  }
  .sidebar .brand-mark {
    width: 40px;
    height: 40px;
    min-width: 40px;
    padding: 0;
    background: transparent;
    border: 0;
    box-shadow: none;
    border-radius: var(--radius-8);
    overflow: hidden;
  }
  .sidebar .brand-mark img {
    display: block;
    width: 40px;
    height: 40px;
    object-fit: contain;
  }
  .sidebar nav {
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    gap: var(--space-16);
    padding: 0 0 var(--space-12);
    flex: 0 1 auto;
    scrollbar-width: thin;
  }
  .nav-group {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    flex-shrink: 0;
  }
  .sidebar-caption {
    padding: 0 var(--space-12);
    margin: 0 0 var(--space-2);
    font-size: var(--font-size-12);
    line-height: var(--line-height-16);
    font-weight: var(--font-weight-500);
    letter-spacing: var(--tracking-0-02em);
    color: var(--sidebar-muted);
  }
  .sidebar nav button {
    height: 40px;
    padding: 0 var(--space-12);
    gap: var(--space-12);
    border: 0;
    border-radius: var(--radius-8);
    flex-shrink: 0;
    background: transparent;
    color: var(--palette-59616c);
    font-size: var(--font-size-14);
    font-weight: var(--font-weight-500);
    box-shadow: none;
    transition:
      background-color var(--motion-hover) linear,
      color var(--motion-hover) linear;
  }
  .sidebar nav button svg {
    color: var(--palette-707781);
    stroke-width: 1.8;
  }
  .sidebar nav button:hover {
    background: var(--sidebar-hover);
    color: var(--palette-282d32);
  }
  .sidebar nav button.active,
  .sidebar nav button.active:hover {
    background: var(--sidebar-active);
    color: var(--palette-185c4a);
    font-weight: var(--font-weight-600);
    border: 0;
    box-shadow: none;
  }
  .sidebar nav button.active svg {
    color: var(--sidebar-accent);
  }
  .sidebar nav button:focus-visible {
    outline: 2px solid var(--sidebar-accent);
    outline-offset: -2px;
  }
  .sidebar-footer {
    margin-top: auto;
    flex-shrink: 0;
    min-width: 0;
    padding-top: var(--space-12);
  }
  .sidebar .model-box {
    border-top: 1px solid var(--sidebar-border);
    padding: var(--space-14) var(--space-8);
    gap: var(--space-8);
    min-width: 0;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
  .sidebar .model-box .eyebrow {
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-500);
    letter-spacing: 0;
    color: var(--sidebar-muted);
  }
  .model-name {
    display: flex;
    align-items: center;
    gap: var(--space-8);
    min-width: 0;
    flex: 1;
  }
  .sidebar .model-box strong {
    min-width: 0;
    font-size: var(--font-size-12);
    font-weight: var(--font-weight-500);
    color: var(--palette-526159);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sidebar .signal {
    width: 8px;
    height: 8px;
    background: var(--sidebar-accent);
  }
  .sidebar .signal.off {
    background: var(--sidebar-muted);
  }
  .sidebar .model-settings {
    border: 0;
    background: transparent;
    padding: var(--space-4) 0;
    font-size: var(--font-size-12);
    color: var(--palette-20634e);
    flex-shrink: 0;
  }
  .sidebar .model-settings:hover {
    color: var(--palette-124d39);
    text-decoration: underline;
  }
  .sidebar .account {
    padding: var(--space-14) var(--space-8);
    gap: var(--space-10);
    border-top: 1px solid var(--sidebar-border);
    transition: background-color var(--motion-hover) linear;
  }
  .sidebar .account:hover {
    background: var(--palette-f4f5f6);
  }
  .sidebar .avatar {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    font-size: var(--font-size-14);
    background: var(--palette-205c4b);
    color: var(--palette-ffffff);
  }
  .account-info {
    min-width: 0;
    flex: 1;
  }
  .sidebar .account strong {
    font-size: var(--font-size-14);
    font-weight: var(--font-weight-600);
    max-width: none;
    color: var(--palette-2b3035);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sidebar .account small {
    font-size: var(--font-size-12);
    color: var(--sidebar-muted);
  }
  .sidebar .account .icon-btn {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    padding: var(--space-4);
    margin-left: auto;
    color: var(--palette-707781);
    border: 0;
    background: transparent;
  }
  .sidebar .account .icon-btn:hover {
    color: var(--palette-282d32);
    background: var(--palette-e9edf0);
  }
  .sidebar .account svg {
    stroke-width: 1.8;
  }
  .sidebar-footer > .error {
    padding: var(--space-8) var(--space-12);
    overflow-wrap: anywhere;
  }
  @media (max-width: 800px) {
    .workspace {
      --sidebar-width: 64px;
    }
    .sidebar {
      padding: 0 var(--space-8);
    }
    .sidebar > .brand {
      display: flex;
      min-height: 72px;
      padding: 0;
      justify-content: center;
      margin-bottom: var(--space-8);
    }
    .sidebar nav {
      margin-top: 0;
      gap: var(--space-16);
      padding-bottom: var(--space-8);
    }
    .sidebar-caption {
      display: none;
    }
    .sidebar nav button {
      justify-content: center;
      padding: 0;
      height: 44px;
    }
    .sidebar-footer {
      padding-top: var(--space-8);
    }
    .sidebar .model-box {
      display: none;
    }
    .sidebar .account {
      flex-direction: column;
      padding: var(--space-12) 0;
      gap: var(--space-8);
    }
    .sidebar .account .icon-btn {
      margin: 0;
    }
  }
  .nav-toggle {
    display: none;
  }
  .navigation-list {
    display: grid;
    gap: var(--space-6);
  }
  .navigation-list button {
    min-height: var(--control-touch-area);
    justify-content: flex-start;
  }
  .navigation-list [aria-current] {
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
  }
  @media (max-width: 800px) {
    .sidebar .nav-toggle {
      display: inline-flex;
      flex: none;
      min-height: var(--control-touch-area);
      margin-bottom: var(--space-8);
      padding: 0;
    }
  }
</style>
