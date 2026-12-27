<script setup lang="ts">
  import { usePlaybackKeys } from './use-playback-keys';
  import { formatPlaybackTime } from '../../lib/format/date';
  import PlaybackSpeedMenu from './PlaybackSpeedMenu.vue';
  import { readVideoPreferences, writeVideoPreferences } from './video-preferences';
  import { ref, onMounted, onBeforeUnmount, computed, watch } from 'vue';
  import {
    Play,
    Pause,
    SkipBack,
    SkipForward,
    Volume2,
    VolumeX,
    Maximize,
    Minimize,
    ChevronLeft,
    ChevronRight
  } from '@lucide/vue';
  const {
    src,
    switching,
    notice = ''
  } = defineProps<{
    src: string;
    switching?: boolean;
    notice?: string;
  }>();
  const emit = defineEmits<{ previous: []; next: [] }>();
  const video = ref<HTMLVideoElement>(),
    shell = ref<HTMLElement>();
  const initialPreferences = readVideoPreferences();
  const paused = ref(true),
    current = ref(0),
    duration = ref(0),
    volume = ref(initialPreferences.volume),
    muted = ref(initialPreferences.muted),
    error = ref(''),
    fullscreen = ref(false),
    speed = ref(initialPreferences.speed);
  const aspectRatio = ref('16 / 9');
  const isLoadingSource = ref(true);
  function persistPreferences() {
    writeVideoPreferences({
      speed: speed.value,
      volume: volume.value,
      muted: muted.value
    });
  }
  function applyPreferences() {
    const v = video.value;
    if (!v) return;
    if (v.volume !== volume.value) v.volume = volume.value;
    if (v.muted !== muted.value) v.muted = muted.value;
    if (v.defaultPlaybackRate !== speed.value) v.defaultPlaybackRate = speed.value;
    if (v.playbackRate !== speed.value) v.playbackRate = speed.value;
  }
  function changeSpeed(value: number) {
    speed.value = value;
    persistPreferences();
    const v = video.value;
    if (!v) return;
    v.defaultPlaybackRate = value;
    v.playbackRate = value;
  }
  const progress = computed(() => (duration.value ? (current.value / duration.value) * 100 : 0));
  function syncTimeline() {
    const v = video.value;
    if (!v) return;
    paused.value = v.paused;
    current.value = v.currentTime;
    duration.value = Number.isFinite(v.duration) ? v.duration : 0;
  }
  function onLoadedMetadata() {
    const v = video.value;
    if (v?.videoWidth && v.videoHeight) aspectRatio.value = String(v.videoWidth / v.videoHeight);
    applyPreferences();
    isLoadingSource.value = false;
    syncTimeline();
  }
  function syncVolume() {
    const v = video.value;
    if (!v) return;
    if (v.volume === volume.value && v.muted === muted.value) return;
    volume.value = v.volume;
    muted.value = v.muted;
    persistPreferences();
  }
  function syncRate() {
    const v = video.value;
    if (!v) return;
    if (isLoadingSource.value) {
      if (v.defaultPlaybackRate !== speed.value) v.defaultPlaybackRate = speed.value;
      if (v.playbackRate !== speed.value) v.playbackRate = speed.value;
      return;
    }
    if (v.playbackRate === speed.value) return;
    speed.value = v.playbackRate;
    v.defaultPlaybackRate = v.playbackRate;
    persistPreferences();
  }
  async function toggle() {
    const v = video.value;
    if (!v) return;
    if (!v.paused) v.pause();
    else
      try {
        await v.play();
        error.value = '';
      } catch {
        error.value = '播放未能开始，请重试或检查视频编码。';
      }
  }
  function retryVideo() {
    if (!video.value) return;
    error.value = '';
    isLoadingSource.value = true;
    video.value.load();
    void toggle();
  }
  function seek(e: Event) {
    if (video.value && duration.value) {
      video.value.currentTime = Math.min(
        duration.value,
        Math.max(0, Number((e.target as HTMLInputElement).value))
      );
      syncTimeline();
    }
  }
  usePlaybackKeys({ media: video, toggle, sync: syncTimeline });
  function changeVolume(e: Event) {
    const nextVolume = Math.min(1, Math.max(0, Number((e.target as HTMLInputElement).value)));
    volume.value = nextVolume;
    muted.value = false;
    persistPreferences();
    const v = video.value;
    if (!v) return;
    v.volume = nextVolume;
    v.muted = false;
  }
  function mute() {
    const nextMuted = !muted.value;
    muted.value = nextMuted;
    persistPreferences();
    const v = video.value;
    if (!v) return;
    v.muted = nextMuted;
  }
  async function expand() {
    try {
      if (document.fullscreenElement === shell.value) await document.exitFullscreen();
      else await shell.value?.requestFullscreen();
    } catch {
      error.value = '当前浏览器无法进入全屏。';
    }
  }
  function fullChanged() {
    fullscreen.value = document.fullscreenElement === shell.value;
  }
  watch(
    () => src,
    () => {
      isLoadingSource.value = true;
      error.value = '';
      current.value = 0;
      duration.value = 0;
      paused.value = true;
      applyPreferences();
    },
    { flush: 'post' }
  );
  onMounted(() => {
    applyPreferences();
    document.addEventListener('fullscreenchange', fullChanged);
  });
  onBeforeUnmount(() => {
    isLoadingSource.value = true;
    document.removeEventListener('fullscreenchange', fullChanged);
    const v = video.value;
    if (v) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  });
</script>
<template>
  <div ref="shell" class="video-theater">
    <div class="media-stage" :style="{ '--media-ratio': aspectRatio }">
      <video
        ref="video"
        aria-label="视频画面"
        class="video-player"
        :src="src"
        autoplay
        playsinline
        disablepictureinpicture
        preload="metadata"
        @click="toggle"
        @loadedmetadata="onLoadedMetadata"
        @durationchange="syncTimeline"
        @timeupdate="syncTimeline"
        @play="syncTimeline"
        @playing="error = ''"
        @pause="syncTimeline"
        @ended="syncTimeline"
        @volumechange="syncVolume"
        @ratechange="syncRate"
        @error="error = '无法播放此视频，文件可能不可用或浏览器不支持其编码。'"
      />
      <div v-if="error" class="stage-error">
        <p role="alert">{{ error }}</p>
        <button v-if="error === '当前浏览器无法进入全屏。'" @click="error = ''">知道了</button>
        <button v-else @click="retryVideo">重新播放</button>
      </div>
      <span v-else-if="isLoadingSource" class="loading-media" role="status">正在加载视频…</span>
      <button
        v-else-if="paused"
        class="stage-button stage-play"
        tabindex="-1"
        aria-hidden="true"
        @click="toggle"
        ><Play :size="28"
      /></button>
      <button
        class="stage-button previous"
        aria-label="上一集"
        title="上一集"
        :disabled="switching"
        @click="emit('previous')"
        ><ChevronLeft :size="24"
      /></button>
      <button
        class="stage-button next"
        aria-label="下一集"
        title="下一集"
        :disabled="switching"
        @click="emit('next')"
        ><ChevronRight :size="24"
      /></button>
    </div>
    <div class="video-bar">
      <div class="timeline">
        <span>{{ formatPlaybackTime(current) }}</span>
        <input
          class="media-seek"
          type="range"
          aria-label="播放进度"
          :aria-valuetext="`${formatPlaybackTime(current)} / ${formatPlaybackTime(duration)}`"
          min="0"
          :max="duration || 1"
          step="0.1"
          :value="current"
          :disabled="!duration"
          :style="{ '--progress': `${progress}%` }"
          @input="seek"
        />
        <span>{{ formatPlaybackTime(duration) }}</span>
      </div>
      <div class="bar-row">
        <div class="transport">
          <button
            class="step"
            aria-label="上一个视频"
            title="上一集"
            :disabled="switching"
            @click="emit('previous')"
            ><SkipBack :size="17"
          /></button>
          <button class="play" :aria-label="paused ? '播放视频' : '暂停视频'" @click="toggle"
            ><Play v-if="paused" :size="19" /><Pause v-else :size="19"
          /></button>
          <button
            class="step"
            aria-label="下一个视频"
            title="下一集"
            :disabled="switching"
            @click="emit('next')"
            ><SkipForward :size="17"
          /></button>
        </div>
        <p v-if="notice" class="bar-status" role="status">{{ notice }}</p>
        <PlaybackSpeedMenu v-model="speed" @update:model-value="changeSpeed" />
        <div class="media-volume"
          ><button :aria-label="muted ? '取消静音' : '静音'" @click="mute"
            ><VolumeX v-if="muted || !volume" :size="18" /><Volume2 v-else :size="18" /></button
          ><input
            type="range"
            aria-label="音量"
            min="0"
            max="1"
            step="0.05"
            :value="muted ? 0 : volume"
            :style="{ '--progress': `${(muted ? 0 : volume) * 100}%` }"
            @input="changeVolume"
        /></div>
        <button class="expand" :aria-label="fullscreen ? '退出全屏' : '全屏播放'" @click="expand"
          ><Minimize v-if="fullscreen" :size="18" /><Maximize v-else :size="18"
        /></button>
      </div>
    </div>
  </div>
</template>
<style scoped>
  .video-theater {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    min-width: 0;
    background: var(--palette-ffffff);
  }
  .video-player {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: var(--library-tray);
    cursor: pointer;
  }
  .media-stage .stage-play {
    left: 50%;
    width: 68px;
    height: 68px;
    padding-left: var(--space-4);
    transform: translate(-50%, -50%);
    color: var(--library-name-arrow-active);
  }
  .stage-play svg {
    fill: currentColor;
  }
  .video-bar {
    flex: none;
  }
  .timeline,
  .bar-row,
  .transport {
    display: flex;
    align-items: center;
    gap: var(--space-10);
  }
  .timeline {
    min-height: 34px;
    font-size: var(--font-size-12);
    font-variant-numeric: tabular-nums;
    color: var(--steel);
  }
  .timeline span:first-child {
    color: var(--library-name-ink);
    font-weight: var(--font-weight-600);
  }
  .media-seek {
    flex: 1;
    width: 0;
  }
  .transport {
    margin-right: auto;
  }
  .bar-status {
    margin: 0;
    min-width: 0;
    color: var(--steel);
    overflow-wrap: anywhere;
    text-align: center;
    flex: 1;
  }
  .stage-error {
    position: absolute;
    inset: var(--space-8) var(--space-60);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    text-align: center;
    gap: var(--space-12);
    overflow: auto;
  }
  .stage-error p {
    margin: 0;
    background: var(--tone-red-bg);
    color: var(--tone-red-ink);
    border-radius: var(--radius-8);
    padding: var(--space-8);
    line-height: var(--line-height-1-65);
  }
  .stage-error button {
    flex: none;
    min-height: var(--control-touch-area);
  }
  .media-volume {
    border-left: 1px solid var(--library-header-divider);
    padding-left: var(--space-10);
  }
  .media-volume input {
    width: 76px;
  }
  .expand {
    border: 0;
    background: transparent;
    padding: 0;
    width: var(--space-36);
    height: var(--space-36);
  }
  .video-theater:fullscreen {
    padding: var(--space-12);
    background: var(--palette-ffffff);
  }
  @media (max-width: 700px), (pointer: coarse) {
    .expand {
      width: var(--control-touch-area);
      height: var(--control-touch-area);
    }
    .bar-row {
      flex-wrap: wrap;
      gap: var(--space-4);
    }
    .bar-status {
      flex-basis: 100%;
      order: 1;
    }
    .transport {
      gap: 0;
    }
    .media-volume {
      padding: 0;
      border: 0;
      gap: 0;
    }
  }
  @media (max-width: 500px) {
    .transport .step {
      display: none;
    }
    .media-volume input {
      width: clamp(44px, 16vw, 72px);
    }
    .media-stage .stage-play {
      width: 50px;
      height: 50px;
    }
  }
</style>
