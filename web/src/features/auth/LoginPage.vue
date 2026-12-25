<script setup lang="ts">
  import { vFormErrors } from '../../app/form-errors';
  import { errorText } from '../../app/errors';
  import './login.css';
  import { ref } from 'vue';
  import { ArrowRight, Eye, EyeOff, Folder, FileVideo, Check, ShieldCheck } from '@lucide/vue';
  import { useApi } from '../../app/use-api';
  import { setSession } from '../../app/api';
  const { api, formError } = useApi();
  const username = ref(''),
    password = ref(''),
    visible = ref(false),
    busy = ref(false),
    error = ref('');
  async function login() {
    busy.value = true;
    error.value = '';
    try {
      setSession(
        await api<{ username: string }>('/auth/login', {
          method: 'POST',
          feedback: 'inline',
          body: {
            username: username.value,
            password: password.value
          }
        })
      );
    } catch (e) {
      error.value = errorText(e);
    } finally {
      busy.value = false;
    }
  }
</script>
<template>
  <div class="login-page"
    ><aside class="login-story" aria-label="视频重命名示例"
      ><a class="brand" href="/"
        ><span class="brand-mark"><img src="/logo.png" alt="" width="32" height="32" /></span
        >video-rename<span class="edition">LOCAL WORKSPACE</span></a
      ><div class="story-copy"
        ><p class="story-title">视频重命名</p
        ><div class="story-demo" aria-hidden="true"
          ><div class="demo-heading"
            ><Folder :size="18" /><span>我的影像 / 旅行记录</span
            ><span class="demo-dots">···</span></div
          ><div class="demo-file"
            ><FileVideo :size="24" /><div
              ><span class="strike">VID_20260920_001.mp4</span
              ><strong>山间晨雾与日出.mp4</strong></div
            ><span class="check-round"><Check :size="15" /></span></div
          ><div class="demo-footer"><span>自动命名</span></div></div
        ></div
      ></aside
    ><main class="login-main"
      ><div class="login-form"
        ><h1>登录工作台</h1><p>使用配置文件中设置的账号，管理你的视频库。</p
        ><form v-form-errors="formError" @submit.prevent="login"
          ><label
            >用户名<input
              v-model="username"
              name="username"
              autocomplete="username"
              required
              placeholder="输入用户名" /></label
          ><label
            >密码<div class="password-wrap"
              ><input
                v-model="password"
                name="password"
                :type="visible ? 'text' : 'password'"
                autocomplete="current-password"
                required
                placeholder="输入密码" /><button
                type="button"
                :aria-label="visible ? '隐藏密码' : '显示密码'"
                @click="visible = !visible"
                ><EyeOff v-if="visible" :size="18" /><Eye v-else :size="18" /></button></div></label
          ><div v-if="error" role="alert" class="notice error">{{ error }}</div
          ><button class="primary login-submit" :disabled="busy"
            >{{ busy ? '正在登录…' : '登录' }}<ArrowRight :size="17" /></button></form
        ><div class="login-hint"><ShieldCheck :size="16" /> 仅限已授权的媒体库管理员访问</div></div
      ><div class="login-bottom">video-rename </div></main
    ></div
  >
</template>
