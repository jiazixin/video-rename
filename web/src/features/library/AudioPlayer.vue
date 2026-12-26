<script setup lang="ts">
  import { usePlaybackKeys } from './use-playback-keys';
  import { formatPlaybackTime } from '../../lib/format/date';
  import { ref, watch, onBeforeUnmount, computed } from 'vue';
  import { Play, Pause, Volume2, VolumeX, ListMusic, SkipBack, SkipForward } from '@lucide/vue';
  import { nameWithoutExtension } from './entry-types';
  import type { Entry } from '../../app/contracts';
  import type { MediaQueue } from './media-preview';
  import { formatSize } from '../../lib/format/bytes';
  const {
    entry,
    switching,
    notice = '',
    queue
  } = defineProps<{
    entry: Entry;
    switching?: boolean;
    notice?: string;
    // eslint-disable-next-line vue/require-default-prop -- undefined means still loading, null means failed
    queue?: MediaQueue | null;
  }>();
  const emit = defineEmits<{ previous: []; next: []; select: [entry: Entry] }>();
  const list = ref<HTMLElement>();
  // A stable colour per file name stands in for cover art, which the server does not extract.
  const tone = computed(() =>
    Array.from(entry.name).reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 6, 1)
  );
  const trackName = computed(() => nameWithoutExtension(entry.name));
  const format = computed(() => entry.name.slice(trackName.value.length + 1).toUpperCase());
  const audio = ref<HTMLAudioElement>(),
    paused = ref(true),
    current = ref(0),
    duration = ref(0),
    volume = ref(1),
    muted = ref(false),
    error = ref('');
  const progress = computed(() => (duration.value ? (current.value / duration.value) * 100 : 0));
  function sync() {
    const a = audio.value;
    if (!a) return;
    paused.value = a.paused;
    current.value = a.currentTime;
    duration.value = Number.isFinite(a.duration) ? a.duration : 0;
    volume.value = a.volume;
    muted.value = a.muted;
  }
  async function toggle() {
    const a = audio.value;
    if (!a) return;
    if (!a.paused) a.pause();
    else
      try {
        await a.play();
        error.value = '';
      } catch {
        error.value = '播放未能开始，请重试或检查音频编码。';
      }
  }
  function seek(e: Event) {
    if (audio.value && duration.value) {
      audio.value.currentTime = Math.min(
        duration.value,
        Math.max(0, Number((e.target as HTMLInputElement).value))
      );
      sync();
    }
  }
  usePlaybackKeys({ media: audio, toggle, sync: sync });
  function changeVolume(e: Event) {
    if (audio.value) {
      audio.value.volume = Number((e.target as HTMLInputElement).value);
      audio.value.muted = false;
      sync();
    }
  }
  function mute() {
    if (audio.value) {
      audio.value.muted = !audio.value.muted;
      sync();
    }
  }
  watch(list, revealCurrent, { flush: 'post' });
  // Keep the playing track in view inside the list without scrolling the dialog itself.
  function revealCurrent() {
    const box = list.value,
      row = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!box || !row) return;
    if (
      row.offsetTop < box.scrollTop ||
      row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight
    )
      box.scrollTop = row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2;
  }
  onBeforeUnmount(() => {
    const a = audio.value;
    if (a) {
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
  });
  const queueHint = computed(() => {
    if (queue === null) return '同目录列表读取失败，仍可用上一首 / 下一首切换。';
    return queue ? '当前筛选下没有其他音频。' : '正在读取同目录音频…';
  });
</script>
<template>
  <div class="audio-deck">
    <section class="now-playing" aria-label="正在播放">
      <svg class="cover" :data-tone="tone" aria-hidden="true" viewBox="0 0 200 200">
        <circle cx="138" cy="62" r="23" fill="currentColor" />
        <path d="M0 118Q40 92 75 108T139 104T200 85V200H0Z" fill="var(--cover-ink)" opacity=".32" />
        <path
          d="M0 100L31 107L72 139Q118 118 147 128T200 119V200H0Z"
          fill="var(--cover-ink)"
          opacity=".54"
        />
        <path d="M0 139Q55 132 84 153T200 131V200H0Z" fill="var(--cover-ink)" opacity=".9" />
        <path d="M0 166Q37 149 90 178T200 163V200H0Z" fill="var(--cover-ink)" />
        <path
          d="M35 47q7 -2 10 4q2 -6 10 -6M60 32q5 0 7 4q2 -4 7 -5"
          fill="none"
          stroke="var(--cover-ink)"
          stroke-width="2"
          stroke-linecap="round"
        />
        <path d="M99 142h24l-5 5h-14zM110 116v24h-10zM113 122l8 18h-8z" fill="currentColor" />
      </svg>
      <div class="track-info">
        <h3 :title="entry.name">{{ trackName }}</h3>
        <span>{{ format }} · {{ formatSize(entry.size_bytes) }}</span>
      </div>
      <audio
        ref="audio"
        aria-label="音频播放器"
        :src="`/api/entries/${entry.id}/audio`"
        autoplay
        preload="metadata"
        @loadedmetadata="sync"
        @playing="error = ''"
        @durationchange="sync"
        @timeupdate="sync"
        @play="sync"
        @pause="sync"
        @ended="sync"
        @volumechange="sync"
        @error="error = '无法播放此音频，文件可能不可用或浏览器不支持其编码。'"
      />
      <div class="seek">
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
        /><span class="media-time"
          ><span>{{ formatPlaybackTime(current) }}</span
          ><span>{{ formatPlaybackTime(duration) }}</span></span
        >
      </div>
      <div class="controls"
        ><div class="transport">
          <button aria-label="上一首" title="上一首" :disabled="switching" @click="emit('previous')"
            ><SkipBack :size="18"
          /></button>
          <button class="play" :aria-label="paused ? '播放音频' : '暂停音频'" @click="toggle"
            ><Play v-if="paused" :size="20" /><Pause v-else :size="20"
          /></button>
          <button aria-label="下一首" title="下一首" :disabled="switching" @click="emit('next')"
            ><SkipForward :size="18"
          /></button>
        </div>
        <div class="media-volume"
          ><button :aria-label="muted ? '取消静音' : '静音'" @click="mute"
            ><VolumeX v-if="muted || !volume" :size="17" /><Volume2 v-else :size="17" /></button
          ><input
            type="range"
            aria-label="音量"
            min="0"
            max="1"
            step="0.05"
            :value="muted ? 0 : volume"
            :style="{ '--progress': `${(muted ? 0 : volume) * 100}%` }"
            @input="changeVolume"
        /></div> </div
      ><p v-if="error" class="deck-status error" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="deck-status" role="status">{{ notice }}</p>
    </section>
    <section class="track-list" aria-label="同目录音频">
      <header
        ><ListMusic :size="18" /><strong>同目录音频</strong
        ><span v-if="queue"
          >{{ queue.items.length }}{{ queue.complete ? '' : '+' }} 首</span
        ></header
      >
      <ol v-if="queue?.items.length" ref="list"
        ><li v-for="(item, index) in queue.items" :key="item.id"
          ><button
            :title="`播放 ${item.name}`"
            :aria-current="item.id === entry.id ? 'true' : undefined"
            :class="{ playing: item.id === entry.id && !paused }"
            @click="item.id !== entry.id && emit('select', item)"
            ><span class="n">{{ String(index + 1).padStart(2, '0') }}</span
            ><span class="t">{{ item.name }}</span
            ><span v-if="item.id === entry.id" class="eq" aria-hidden="true"><i /><i /><i /></span
            ><span v-else class="d">{{ formatSize(item.size_bytes) }}</span></button
          ></li
        ></ol
      >
      <p v-else class="list-empty" :role="queue === null ? 'alert' : 'status'">{{ queueHint }}</p>
    </section>
  </div>
</template>
<style scoped>
  /* Two panes: the track that is playing on the left, the folder it came from on the right. */
  .audio-deck {
    flex: none;
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: var(--space-16);
    padding-bottom: var(--space-4);
  }
  .now-playing {
    display: flex;
    flex-direction: column;
    justify-content: center;
    text-align: center;
    gap: var(--space-16);
    padding: var(--space-24);
    background: var(--library-tray);
    border-radius: var(--radius-12);
    min-width: 0;
  }
  .cover {
    aspect-ratio: 1;
    align-self: center;
    width: clamp(116px, 23vh, 220px);
    border-radius: var(--radius-12);
    color: var(--palette-ffffff);
    --cover-ink: var(--audio-cover-0-start);
    --cover-sky: var(--audio-cover-0-end);
    background: linear-gradient(165deg, var(--cover-sky), var(--palette-ffffff));
    box-shadow: var(--shadow-9);
  }
  .cover[data-tone='1'] {
    --cover-ink: var(--audio-cover-1-start);
    --cover-sky: var(--audio-cover-1-end);
  }
  .cover[data-tone='2'] {
    --cover-ink: var(--audio-cover-2-start);
    --cover-sky: var(--audio-cover-2-end);
  }
  .cover[data-tone='3'] {
    --cover-ink: var(--audio-cover-3-start);
    --cover-sky: var(--audio-cover-3-end);
  }
  .cover[data-tone='4'] {
    --cover-ink: var(--audio-cover-4-start);
    --cover-sky: var(--audio-cover-4-end);
  }
  .cover[data-tone='5'] {
    --cover-ink: var(--audio-cover-5-start);
    --cover-sky: var(--audio-cover-5-end);
  }
  .track-info h3 {
    font-size: var(--font-size-19);
    margin: 0 0 var(--space-4);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .track-info span,
  .media-time {
    color: var(--steel);
    font-size: var(--font-size-12);
    font-variant-numeric: tabular-nums;
  }
  .media-time {
    display: flex;
    justify-content: space-between;
  }
  /* The ticks indicate progress without downloading and decoding the entire track. */
  .seek input.media-seek {
    width: 100%;
    height: var(--control-touch-area);
    background-size: 100% var(--space-24);
    background-image:
      repeating-linear-gradient(to right, transparent 0 3px, var(--library-tray) 3px 6px),
      linear-gradient(to right, var(--mint) var(--progress), var(--palette-b9d6c7) var(--progress));
  }
  .controls {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
  }
  .transport {
    grid-column: 2;
    display: flex;
    align-items: center;
    gap: var(--space-8);
  }
  .audio-deck .transport .play {
    background: var(--palette-ffffff);
    box-shadow: var(--shadow-card);
    height: 48px;
    width: 48px;
  }
  .media-volume {
    justify-self: end;
  }
  .media-volume input {
    width: 54px;
  }
  .deck-status {
    margin: 0;
    font-size: var(--font-size-12);
    line-height: var(--line-height-1-6);
    text-align: center;
    color: var(--steel);
  }
  .deck-status.error {
    color: var(--tone-red-ink);
  }
  .track-list {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .track-list header {
    display: flex;
    align-items: center;
    gap: var(--space-8);
    padding: var(--space-14) var(--space-16) var(--space-10);
    font-size: var(--font-size-14);
  }
  .track-list header span {
    margin-left: auto;
    font-size: var(--font-size-12);
    color: var(--steel);
  }
  ol {
    flex: 1 1 0;
    height: 0;
    min-height: 0;
    overflow: auto;
    list-style: none;
    margin: 0;
    padding: var(--space-6);
    position: relative;
  }
  ol button {
    width: 100%;
    display: grid;
    min-height: var(--control-touch-area);
    grid-template-columns: 24px minmax(0, 1fr) auto;
    gap: var(--space-10);
    align-items: center;
    padding: var(--space-8) var(--space-10);
    border: 0;
    border-radius: var(--radius-8);
    background: transparent;
    text-align: left;
    font-size: var(--font-size-13);
    font-weight: var(--font-weight-400);
    color: var(--ink);
  }
  ol button:hover:not(:disabled) {
    background: var(--control-hover);
    border: 0;
  }
  ol button[aria-current='true'],
  ol button[aria-current='true']:hover:not(:disabled) {
    background: var(--tone-green-bg);
    color: var(--tone-green-ink);
    font-weight: var(--font-weight-600);
    box-shadow: var(--shadow-14);
  }
  .n,
  .d {
    font-size: var(--font-size-11);
    color: var(--steel);
    font-variant-numeric: tabular-nums;
  }
  .t {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .eq {
    display: inline-flex;
    align-items: flex-end;
    gap: var(--space-2);
    height: 12px;
  }
  .eq i {
    width: 2px;
    height: 40%;
    border-radius: var(--radius-1);
    background: currentColor;
  }
  .playing .eq i {
    animation: eq var(--duration-900) linear infinite;
  }
  .playing .eq i:nth-child(2) {
    animation-delay: calc(var(--duration-900) / -3);
  }
  .playing .eq i:nth-child(3) {
    animation-delay: calc(var(--duration-900) * -2 / 3);
  }
  @keyframes eq {
    0%,
    100% {
      height: 30%;
    }
    50% {
      height: 100%;
    }
  }
  .list-empty {
    flex: 1;
    margin: 0;
    padding: var(--space-24) var(--space-16);
    font-size: var(--font-size-12);
    color: var(--steel);
    text-align: center;
  }
  @media (max-width: 900px) {
    .controls {
      display: flex;
      justify-content: center;
      flex-wrap: wrap;
      gap: var(--space-8);
    }
    .now-playing {
      padding: var(--space-16);
      gap: var(--space-10);
    }
  }
  @media (max-width: 700px) {
    .audio-deck {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-4);
    }
    .cover {
      width: 110px;
    }
    .track-list {
      height: clamp(180px, 30dvh, 260px);
    }
    .controls .transport {
      gap: 0;
    }
    .track-info h3 {
      font-size: var(--font-size-16);
    }
    .track-list header {
      padding: var(--space-10);
    }
  }
  @media (max-height: 500px) {
    .audio-deck {
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      gap: var(--space-8);
    }
    .track-list {
      height: auto;
    }
    .track-list header {
      padding: var(--space-8);
    }
    .now-playing {
      padding: var(--space-8);
      gap: var(--space-6);
    }
    .track-info h3 {
      font-size: var(--font-size-15);
    }
    .cover {
      display: none;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: var(--space-4);
    }
    .controls .transport {
      gap: 0;
    }
    .media-volume input {
      width: var(--space-46);
    }
  }
</style>
