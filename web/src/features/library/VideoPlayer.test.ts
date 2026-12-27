import { cleanup, fireEvent, render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred } from '../../test/deferred'
import VideoPlayer from './VideoPlayer.vue'

function getVideoElement(): HTMLVideoElement {
  const element = screen.getByLabelText('视频画面')
  if (!(element instanceof HTMLVideoElement)) throw new Error('expected HTMLVideoElement')
  return element
}

async function setRangeValue(slider: HTMLElement, value: string) {
  if (!(slider instanceof HTMLInputElement)) throw new Error('expected HTMLInputElement')
  slider.value = value
  // Range input changes are dispatched via input events because user-event does not drag sliders.
  await fireEvent.input(slider)
}

function frameEvents(video: HTMLVideoElement) {
  const request = vi.fn<(callback: VideoFrameRequestCallback) => number>()
  request.mockImplementation(() => request.mock.calls.length)
  const cancel = vi.fn()
  Object.defineProperties(video, {
    requestVideoFrameCallback: { value: request },
    cancelVideoFrameCallback: { value: cancel }
  })
  return {
    cancel,
    present(index: number, mediaTime: number) {
      const callback = request.mock.calls[index]?.[0]
      if (!callback) throw new Error('No pending video frame')
      callback(0, {
        mediaTime,
        presentedFrames: index + 1,
        width: 640,
        height: 360,
        presentationTime: 0,
        expectedDisplayTime: 0
      })
    }
  }
}

describe('VideoPlayer', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    // Mirror HTMLMediaElement load() resetting playbackRate to defaultPlaybackRate.
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (
      this: HTMLMediaElement
    ) {
      this.playbackRate = this.defaultPlaybackRate
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('keeps the switch covered through metadata, playing and the stationary first frame', async () => {
    const view = render(VideoPlayer, { props: { src: '/first' } })
    const first = getVideoElement()
    await fireEvent.loadedMetadata(first)
    await view.rerender({ src: '/next' })
    const video = getVideoElement()
    const frames = frameEvents(video)
    await fireEvent.loadedMetadata(video)
    expect(first).toBeVisible()
    expect(first).toHaveAttribute('inert')
    expect(screen.getByRole('status')).toHaveTextContent('正在加载视频')

    vi.spyOn(video, 'paused', 'get').mockReturnValue(false)
    await fireEvent.play(video)
    await fireEvent.playing(video)
    frames.present(0, 0)
    video.currentTime = 0.015
    await fireEvent.timeUpdate(video)
    expect(screen.getByRole('status')).toHaveTextContent('正在加载视频')
    frames.present(1, 0.04)
    await nextTick()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(first).not.toBeInTheDocument()
    expect(first).not.toHaveAttribute('src')
  })

  it('ignores superseded playback and frame callbacks and allows a pause during startup', async () => {
    const view = render(VideoPlayer, { props: { src: '/first' } })
    const first = getVideoElement()
    const late = deferred<undefined>()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValueOnce(late.promise)
    await view.rerender({ src: '/second' })
    const second = getVideoElement()
    const frames = frameEvents(second)
    await fireEvent.loadedMetadata(second)
    await fireEvent.playing(second)
    await view.rerender({ src: '/third' })
    expect(frames.cancel).toHaveBeenCalledWith(1)
    expect(first).toBeVisible()
    expect(second).not.toBeInTheDocument()
    expect(second).not.toHaveAttribute('src')
    const video = getVideoElement()
    await fireEvent.loadedMetadata(video)
    await fireEvent.playing(video)
    frames.present(0, 0.04)
    late.reject(new DOMException('Interrupted', 'AbortError'))
    await fireEvent.timeUpdate(video)
    expect(screen.getByRole('status')).toHaveTextContent('正在加载视频')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await fireEvent.pause(video)
    expect(first).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '播放视频' })).toBeVisible()
  })

  it('offers manual play if autoplay is blocked and releases on progress without frame callbacks', async () => {
    const view = render(VideoPlayer, { props: { src: '/first' } })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(
      new DOMException('Blocked', 'NotAllowedError')
    )
    await view.rerender({ src: '/blocked' })
    // Let the play() rejection update the UI before any metadata is available.
    await nextTick()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await fireEvent.loadedMetadata(getVideoElement())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '播放视频' })).toBeVisible()

    await view.rerender({ src: '/next' })
    const video = getVideoElement()
    Object.defineProperty(video, 'requestVideoFrameCallback', { value: undefined })
    vi.spyOn(video, 'paused', 'get').mockReturnValue(false)
    await fireEvent.loadedMetadata(video)
    await fireEvent.playing(video)
    expect(screen.getByRole('status')).toHaveTextContent('正在加载视频')
    video.currentTime = 0.25
    await fireEvent.timeUpdate(video)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('releases the paused layer and cancels outstanding frames on errors and close', async () => {
    const view = render(VideoPlayer, { props: { src: '/first' } })
    const first = getVideoElement()
    await view.rerender({ src: '/broken' })
    const broken = getVideoElement()
    const failedFrames = frameEvents(broken)
    await fireEvent.loadedMetadata(broken)
    await fireEvent.error(broken)
    expect(screen.getByRole('alert')).toBeVisible()
    expect(first).not.toHaveAttribute('src')
    expect(failedFrames.cancel).toHaveBeenCalledWith(1)

    await view.rerender({ src: '/next' })
    const next = getVideoElement()
    const pendingFrames = frameEvents(next)
    await fireEvent.loadedMetadata(next)
    view.unmount()
    expect(pendingFrames.cancel).toHaveBeenCalledWith(1)
    expect(broken).not.toHaveAttribute('src')
    expect(next).not.toHaveAttribute('src')
  })

  it('retains focus without accepting a second command while finding the next video', async () => {
    const user = userEvent.setup()
    const view = render(VideoPlayer, { props: { src: '/first', switching: false } })
    const button = screen.getByRole('button', { name: '下一集' })
    await user.click(button)
    await view.rerender({ switching: true })
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: '下一个视频' }))
    expect(view.emitted().next).toHaveLength(1)
  })

  it('keeps episode controls accessible without native hover tooltips', async () => {
    const user = userEvent.setup()
    render(VideoPlayer, { props: { src: '/api/entries/1/video' } })

    for (const name of ['下一集', '上一集', '下一个视频', '上一个视频']) {
      const button = screen.getByRole('button', { name })
      await user.hover(button)
      expect(button).not.toHaveAttribute('title')
    }
  })

  it('preserves playback speed, volume, and mute state when switching videos via src change', async () => {
    const user = userEvent.setup()
    const view = render(VideoPlayer, {
      props: { src: '/api/entries/1/video' }
    })

    let video = getVideoElement()
    await user.click(screen.getByRole('button', { name: '播放速度 1×' }))
    await user.click(screen.getByRole('menuitemradio', { name: '1.5×' }))
    expect(video.playbackRate).toBe(1.5)
    expect(video.defaultPlaybackRate).toBe(1.5)

    const volumeSlider = screen.getByRole('slider', { name: '音量' })
    await setRangeValue(volumeSlider, '0.4')
    expect(video.volume).toBeCloseTo(0.4)
    expect(video.muted).toBe(false)

    // Switch to the next video and simulate browser resource reload.
    await view.rerender({ src: '/api/entries/2/video' })
    video = getVideoElement()
    video.load()
    await fireEvent(video, new Event('ratechange'))
    await fireEvent(video, new Event('loadedmetadata'))

    expect(video.playbackRate).toBe(1.5)
    expect(video.defaultPlaybackRate).toBe(1.5)
    expect(video.volume).toBeCloseTo(0.4)
    expect(video.muted).toBe(false)
    expect(screen.getByRole('button', { name: '播放速度 1.5×' })).toBeInTheDocument()
    expect(volumeSlider).toHaveValue('0.4')

    // Mute and switch again: mute stays active and unmuting restores the saved volume.
    await user.click(screen.getByRole('button', { name: '静音' }))
    expect(video.muted).toBe(true)

    await view.rerender({ src: '/api/entries/3/video' })
    video = getVideoElement()
    video.load()
    await fireEvent(video, new Event('loadedmetadata'))

    expect(video.muted).toBe(true)
    expect(video.volume).toBeCloseTo(0.4)
    expect(screen.getByRole('button', { name: '取消静音' })).toBeInTheDocument()
    expect(volumeSlider).toHaveValue('0')

    await user.click(screen.getByRole('button', { name: '取消静音' }))
    expect(video.muted).toBe(false)
    expect(video.volume).toBeCloseTo(0.4)
    expect(volumeSlider).toHaveValue('0.4')
  })

  it('preserves playback speed, volume, and mute state when remounting for another video', async () => {
    const user = userEvent.setup()
    const first = render(VideoPlayer, {
      props: { src: '/api/entries/10/video' }
    })

    await user.click(screen.getByRole('button', { name: '播放速度 1×' }))
    await user.click(screen.getByRole('menuitemradio', { name: '2×' }))
    await setRangeValue(screen.getByRole('slider', { name: '音量' }), '0.35')
    await user.click(screen.getByRole('button', { name: '静音' }))
    first.unmount()

    render(VideoPlayer, {
      props: { src: '/api/entries/11/video' }
    })
    const nextVideo = getVideoElement()
    await fireEvent(nextVideo, new Event('loadedmetadata'))

    expect(nextVideo.playbackRate).toBe(2)
    expect(nextVideo.defaultPlaybackRate).toBe(2)
    expect(nextVideo.volume).toBeCloseTo(0.35)
    expect(nextVideo.muted).toBe(true)
    expect(screen.getByRole('button', { name: '播放速度 2×' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消静音' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: '音量' })).toHaveValue('0')
  })

  it('recovers saved playback speed if the browser resets playbackRate while loading a new source', async () => {
    const user = userEvent.setup()
    const view = render(VideoPlayer, {
      props: { src: '/api/entries/20/video' }
    })

    await user.click(screen.getByRole('button', { name: '播放速度 1×' }))
    await user.click(screen.getByRole('menuitemradio', { name: '1.25×' }))

    await view.rerender({ src: '/api/entries/21/video' })
    const video = getVideoElement()
    // Simulate a browser resetting playbackRate to 1 before metadata arrives.
    video.playbackRate = 1
    await fireEvent(video, new Event('ratechange'))
    await fireEvent(video, new Event('loadedmetadata'))

    expect(video.playbackRate).toBe(1.25)
    expect(video.defaultPlaybackRate).toBe(1.25)
    expect(screen.getByRole('button', { name: '播放速度 1.25×' })).toBeInTheDocument()
  })

  it('clears playback error when switching to another video source', async () => {
    const view = render(VideoPlayer, {
      props: { src: '/api/entries/30/video' }
    })

    const video = getVideoElement()
    await fireEvent(video, new Event('error'))
    expect(screen.getByText('无法播放此视频，文件可能不可用或浏览器不支持其编码。')).toBeVisible()

    await view.rerender({ src: '/api/entries/31/video' })
    expect(
      screen.queryByText('无法播放此视频，文件可能不可用或浏览器不支持其编码。')
    ).not.toBeInTheDocument()
  })
})
