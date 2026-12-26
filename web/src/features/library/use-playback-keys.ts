import { onMounted, onScopeDispose, type Ref } from 'vue'

/** Keep native keyboard handling on buttons, sliders and the speed menu. */
export function usePlaybackKeys({
  media,
  toggle,
  sync
}: {
  media: Readonly<Ref<HTMLMediaElement | undefined>>
  toggle: () => Promise<void>
  sync: () => void
}) {
  function keyboard(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return
    const target = e.target
    if (
      !(target instanceof HTMLElement) ||
      target.isContentEditable ||
      target.closest('textarea,select,input,[role="menu"]')
    )
      return
    const player = media.value
    if (!player || player.closest('[inert]')) return
    if (e.key === ' ' && !target.closest('button')) {
      e.preventDefault()
      if (!e.repeat) void toggle()
      return
    }
    if (
      !['ArrowLeft', 'ArrowRight'].includes(e.key) ||
      !Number.isFinite(player.duration) ||
      !player.duration
    )
      return
    e.preventDefault()
    const jump = e.key === 'ArrowRight' ? 10 : -10
    player.currentTime = Math.max(0, Math.min(player.duration, player.currentTime + jump))
    sync()
  }
  onMounted(() => {
    document.addEventListener('keydown', keyboard)
  })
  onScopeDispose(() => {
    document.removeEventListener('keydown', keyboard)
  })
}
