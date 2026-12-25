<script setup lang="ts">
  import { formatPlaybackTime } from '../../lib/format/date';
  import PlaybackSpeedMenu from './PlaybackSpeedMenu.vue';
  import { readVideoPreferences, writeVideoPreferences } from './video-preferences';
  import { ref, onMounted, onBeforeUnmount, computed, watch } from 'vue';
  import {
    Play,
    Pause,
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
  let isLoadingSource = true;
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
    applyPreferences();
    isLoadingSource = false;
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
    if (isLoadingSource) {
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
    isLoadingSource = true;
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
  function keyboard(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const target = e.target as HTMLElement | null;
    if (target?.isContentEditable || target?.closest('textarea,select,input,[role="menu"]')) return;
    const v = video.value;
    if (!v || !duration.value) return;
    e.preventDefault();
    v.currentTime = Math.max(
      0,
      Math.min(duration.value, v.currentTime + (e.key === 'ArrowRight' ? 10 : -10))
    );
    syncTimeline();
  }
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
      isLoadingSource = true;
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
    document.addEventListener('keydown', keyboard);
  });
  onBeforeUnmount(() => {
    isLoadingSource = true;
    document.removeEventListener('fullscreenchange', fullChanged);
    document.removeEventListener('keydown', keyboard);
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
    <div class="video-stage">
      <video
        ref="video"
        aria-label="视频画面"
        class="video-player"
        :src="src"
        autoplay
        playsinline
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
      <button
        v-if="paused && !error"
        class="stage-play"
        tabindex="-1"
        aria-hidden="true"
        @click="toggle"
        ><Play :size="28"
      /></button>
      <button
        class="episode previous"
        aria-label="上一集"
        title="上一集"
        :disabled="switching"
        @click="emit('previous')"
        ><ChevronLeft :size="24"
      /></button>
      <button
        class="episode next"
        aria-label="下一集"
        title="下一集"
        :disabled="switching"
        @click="emit('next')"
        ><ChevronRight :size="24"
      /></button>
    </div>
    <div class="video-bar">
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
      <div class="bar-row">
        <button :aria-label="paused ? '播放视频' : '暂停视频'" @click="toggle"
          ><Play v-if="paused" :size="19" /><Pause v-else :size="19"
        /></button>
        <span class="media-time"
          >{{ formatPlaybackTime(current) }} <span>/ {{ formatPlaybackTime(duration) }}</span></span
        >
        <p class="bar-status" role="status">
          <span v-if="notice">{{ notice }}</span
          ><span v-else class="bar-hint">← → 快退 / 快进 10 秒 · 两侧切换上一集 / 下一集</span>
        </p>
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
        <button :aria-label="fullscreen ? '退出全屏' : '全屏播放'" @click="expand"
          ><Minimize v-if="fullscreen" :size="18" /><Maximize v-else :size="18"
        /></button>
      </div>
    </div>
  </div>
</template>
<style scoped>
  /* Theater layout: the picture takes every spare pixel; the control bar stays fixed below it. */
  .video-theater {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    min-width: 0;
    border-radius: var(--radius-10);
    overflow: hidden;
    background: var(--stage);
    color: var(--stage-ink);
  }
  .video-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: grid;
    background: var(--palette-000000);
  }
  .video-player {
    width: 100%;
    height: 100%;
    min-height: 0;
    object-fit: contain;
    background: var(--palette-000000);
    cursor: pointer;
  }
  .stage-play {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 64px;
    height: 64px;
    padding: 0 0 0 var(--space-4);
    border: 0;
    border-radius: var(--radius-round);
    transform: translate(-50%, -50%);
    background: var(--palette-rgba-255-255-255-0_92);
    color: var(--palette-0c1110);
  }
  .stage-play:hover:not(:disabled) {
    background: var(--palette-ffffff);
    border: 0;
  }
  /* Previous/next: floating circular buttons at the edges, matching ImageViewer while keeping contrast over bright video frames. */
  .episode {
    position: absolute;
    top: 50%;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 1px solid var(--stage-line);
    border-radius: var(--radius-round);
    transform: translateY(-50%);
    color: var(--stage-ink);
    background: var(--palette-rgba-0-0-0-0_55);
    backdrop-filter: blur(6px);
    transition:
      background var(--motion-hover) linear,
      border-color var(--motion-hover) linear;
  }
  .episode.previous {
    left: 16px;
  }
  .episode.next {
    right: 16px;
  }
  .episode:hover:not(:disabled),
  .episode:focus-visible {
    background: var(--palette-rgba-6-9-8-0_78);
    border-color: var(--palette-rgba-255-255-255-0_22);
  }
  .episode:disabled {
    opacity: 0.25;
  }
  .video-bar {
    flex-shrink: 0;
    padding: var(--space-12) var(--space-14) var(--space-10);
    background: var(--stage-bar);
    border-top: 1px solid var(--stage-line);
  }
  .bar-row {
    display: flex;
    align-items: center;
    gap: var(--space-10);
    margin-top: var(--space-8);
  }
  .bar-row button {
    border: 0;
    background: transparent;
    color: var(--stage-ink);
    padding: var(--space-7);
    border-radius: var(--radius-8);
  }
  .bar-row button:hover:not(:disabled) {
    background: var(--stage-hover);
    border: 0;
  }
  .media-time {
    font-size: var(--font-size-12);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .media-time span {
    color: var(--stage-dim);
  }
  .bar-status {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-12);
    line-height: var(--line-height-1-5);
    color: var(--stage-ink);
  }
  .bar-hint {
    color: var(--stage-dim);
  }
  .stage-error {
    position: absolute;
    inset: var(--space-8) 20%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    text-align: center;
    gap: var(--space-12);
    overflow: auto;
    color: var(--stage-ink);
  }
  .stage-error p {
    margin: 0;
    background: var(--palette-0c1110);
    padding: var(--space-8);
    line-height: var(--line-height-1-65);
  }
  .stage-error button {
    flex: none;
    min-height: var(--control-touch-area);
    background: var(--palette-ffffff);
    color: var(--palette-0c1110);
  }
  .media-volume {
    display: flex;
    align-items: center;
    gap: var(--space-5);
  }
  .video-theater input[type='range'] {
    display: block;
    appearance: none;
    -webkit-appearance: none;
    border: 0;
    border-radius: var(--radius-10);
    height: 5px;
    min-height: 0;
    padding: 0;
    background: linear-gradient(
      to right,
      var(--stage-accent) var(--progress),
      var(--palette-rgba-255-255-255-0_2) var(--progress)
    );
    cursor: pointer;
    box-shadow: none;
  }
  .media-seek {
    width: 100%;
    margin: var(--space-4) 0;
  }
  .media-volume input {
    width: 76px;
  }
  .video-theater input::-webkit-slider-thumb {
    appearance: none;
    width: 13px;
    height: 13px;
    border-radius: var(--radius-round);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-15);
  }
  .video-theater input::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border: 0;
    border-radius: var(--radius-round);
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-15);
  }
  .video-theater:fullscreen {
    border-radius: 0;
  }
  @media (max-width: 700px) {
    .bar-hint {
      display: none;
    }
  }
  @media (max-width: 600px) {
    .episode {
      width: 38px;
      height: 38px;
    }
    .episode.previous {
      left: 8px;
    }
    .episode.next {
      right: 8px;
    }
  }
  @media (max-width: 500px) {
    .video-bar {
      padding: var(--space-10);
    }
    .bar-row {
      gap: var(--space-4);
    }
    .media-volume input {
      width: 48px;
    }
    .media-time {
      font-size: var(--font-size-11);
    }
  }
  @media (max-width: 400px) {
    .bar-row {
      display: grid;
      grid-template-columns: auto 1fr auto auto;
    }
    .media-time {
      min-width: 0;
      white-space: normal;
    }
    .media-time span {
      white-space: nowrap;
    }
    .media-volume {
      grid-row: 2;
      grid-column: 1 / -1;
    }
    .media-volume input {
      flex: 1;
      min-width: 0;
    }
    .bar-status {
      grid-column: 1 / -1;
      grid-row: 3;
      white-space: normal;
    }
    .bar-status:not(:has(span:not(.bar-hint))) {
      display: none;
    }
  }
  .video-theater :deep(:focus-visible) {
    outline-color: var(--stage-accent);
  }
  @media (pointer: coarse) {
    .episode {
      width: 44px;
      height: 44px;
    }
  }
</style>
