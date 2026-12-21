import { render, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toasts } from '../../app/use-toast'
import SystemSettingsPage from './SystemSettingsPage.vue'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settings = {
  running_batch_limit: 32,
  waiting_batch_limit: 1000,
  extract_workers: 8,
  cache_gb: 10,
  stability_seconds: 30,
  retry_enabled: true,
  retry_count: 3,
  fallback_model_id: 0,
  success_cache_mode: 'delayed',
  success_cache_hours: 72,
  idle_cache_hours: 72
}
const rules = { padding: 1, lowercase: true, prefix: '', compact: false }

async function openSettings(tab: string) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  const write = vi.fn((body: string) => new Response(body))
  vi.stubGlobal('fetch', (url: string, options: RequestInit) => {
    if (options.method === 'PUT' && typeof options.body === 'string')
      return Promise.resolve(write(options.body))
    const fixtures: Record<string, unknown> = {
      '/api/system/settings': {
        settings,
        cache: { path: '/cache', used_bytes: 0, reserved_bytes: 0, entries: 0 }
      },
      '/api/model-configs': { items: [] },
      '/api/numbering/settings': { settings: { image: rules, audio: rules, shared: false } },
      '/api/library/scan': {
        settings: { enabled: false, interval_minutes: 60, targets: [1], excluded_targets: [] },
        status: { status: 'idle' },
        directory_paths: { 1: '整个媒体库' }
      },
      '/api/sampling': {
        sampling: {
          strategy: 'duration',
          max_frames: 32,
          skip_start_ratio: 0.05,
          skip_end_ratio: 0.05,
          duration_rules: [{ frames: 8 }],
          size_rules: [{ frames: 8 }]
        },
        images: { max_dimension: 768, jpeg_quality: 4 }
      },
      '/api/prompts': {
        fixed_prompt: '默认固定规则',
        default_fixed_prompt: '默认固定规则',
        failure_keywords: ['命名失败', 'sorry'],
        default_failure_keywords: ['命名失败', 'sorry'],
        prompts: [
          {
            id: 1,
            title: '默认提示词',
            body: '测试正文',
            etag: '"v1"',
            version: 1,
            created: '2026-10-01T00:00:00.000Z',
            updated: '2026-10-01T00:00:00.000Z'
          }
        ]
      }
    }
    if (!(url in fixtures)) throw new Error(`Unexpected fixture request: ${url}`)
    return Promise.resolve(Response.json(fixtures[url]))
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'settings', path: '/settings/:tab', component: SystemSettingsPage, props: true },
      { name: 'outside', path: '/outside', component: { template: '<h1>其他页面</h1>' } }
    ]
  })
  await router.push('/settings/' + tab)
  render(RouterView, { global: { plugins: [router] } })
  const bar = within(await screen.findByRole('region', { name: '顶部保存栏' }))
  return { user: userEvent.setup(), write, router, bar }
}

describe('SystemSettingsPage', () => {
  it('keeps cache actions outside the form and restores both saved duration units', async () => {
    const { user, bar, write } = await openSettings('processing')
    expect(screen.getByRole('region', { name: '缓存状态' }).closest('form')).toBeNull()
    const batch = screen.getByRole('spinbutton', { name: '同时运行批次上限' })
    await user.clear(batch)
    await user.type(batch, '48')
    const workers = screen.getByRole('spinbutton', { name: '同时抽帧的视频数' })
    await user.clear(workers)
    await user.type(workers, '4')
    expect(bar.getByRole('status')).toHaveTextContent('有 2 块配置未保存（批次调度、并发抽帧）')
    await user.keyboard('{Control>}s{/Control}')
    expect(write).toHaveBeenCalledOnce()
    const units = ['成功后保留时间单位', '闲置清理时间单位']
    for (const name of units) {
      await user.click(screen.getByRole('combobox', { name }))
      await user.click(screen.getByRole('option', { name: '小时' }))
    }
    await user.clear(batch)
    await user.click(screen.getByRole('button', { name: '清空缓存' }))
    await user.keyboard('{Meta>}s{/Meta}{Escape}')
    expect(write).toHaveBeenCalledOnce()
    await user.click(bar.getByRole('button', { name: '放弃修改' }))
    expect(batch).toHaveValue(48)
    for (const name of units) expect(screen.getByRole('combobox', { name })).toHaveTextContent('天')
    expect(bar.getByRole('button', { name: '保存系统设置' })).toBeDisabled()
  })

  it('keeps a failed draft and clears field feedback when discarded', async () => {
    const { user, bar, write } = await openSettings('sampling')
    write.mockReturnValueOnce(
      Response.json(
        {
          error: {
            code: 'invalid_argument',
            details: { fields: [{ path: 'sampling.max_frames', reason: 'out_of_range' }] }
          }
        },
        { status: 400 }
      )
    )
    const frames = screen.getByRole('spinbutton', { name: '每个视频最大帧数' })
    await user.clear(frames)
    await user.type(frames, '16')
    await user.click(screen.getByRole('button', { name: '添加时长档位' }))
    await user.keyboard('{Meta>}s{/Meta}')
    expect(await bar.findByRole('alert')).toHaveTextContent('1–32')
    expect(toasts.value).toHaveLength(0)
    expect(frames).toHaveFocus()
    expect(frames).toHaveValue(16)
    expect(frames).toHaveAttribute('aria-invalid', 'true')
    await user.click(bar.getByRole('button', { name: '放弃修改' }))
    expect(frames).toHaveValue(32)
    expect(frames).not.toHaveAttribute('aria-invalid')
    expect(bar.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: '删除时长档位 1' })).toBeNull()
  })

  it('guards route changes and switches only after a successful save or explicit discard', async () => {
    const { user, router, bar, write } = await openSettings('numbering')
    const prefix = screen.getByRole('textbox', { name: '图片编号前缀' })
    await user.type(prefix, 'IMG')
    const scan = screen.getByRole('button', { name: '后台目录扫描' })
    await user.click(scan)
    await user.click(await screen.findByRole('button', { name: '继续编辑' }))
    expect(prefix).toHaveValue('IMG')
    expect(scan).toHaveFocus()
    write.mockReturnValueOnce(Response.json({ error: { code: 'internal' } }, { status: 500 }))
    await user.click(scan)
    await user.click(await screen.findByRole('button', { name: '保存并切换' }))
    expect(await bar.findByRole('alert')).toHaveTextContent('服务暂时无法完成请求')
    expect(prefix).toHaveValue('IMG')
    await user.click(scan)
    await user.click(await screen.findByRole('button', { name: '保存并切换' }))
    const interval = await screen.findByRole('spinbutton', { name: '扫描间隔（分钟）' })
    expect(write).toHaveBeenCalledTimes(2)
    await user.click(screen.getByRole('button', { name: '从扫描范围移除 整个媒体库' }))
    expect(screen.getByRole('button', { name: '立即扫描全部范围' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存扫描设置' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '放弃修改' }))
    expect(screen.getByRole('button', { name: '立即扫描全部范围' })).toBeEnabled()
    await user.clear(interval)
    const leave = router.push('/outside')
    await user.click(await screen.findByRole('button', { name: '保存并切换' }))
    await leave
    expect(router.currentRoute.value.path).toBe('/settings/scan')
    expect(write).toHaveBeenCalledTimes(2)
    const discard = router.push('/outside')
    await user.click(await screen.findByRole('button', { name: '放弃并切换' }))
    await discard
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: '顶部保存栏' })).toBeNull()
    })
    expect(router.currentRoute.value.path).toBe('/outside')
  })

  it('saves dirty prompt sections via top save bar and preserves failed section drafts', async () => {
    const { user, bar, write } = await openSettings('prompts')
    expect(screen.getByRole('heading', { name: '提示词库' }).closest('form')).toBeNull()
    const fixed = screen.getByRole('textbox', { name: '固定提示词' })
    const keyword = screen.getByRole('textbox', { name: '新增失败关键词' })
    await user.clear(fixed)
    await user.type(fixed, '新的固定约束')
    await user.type(keyword, '无法生成标题{Enter}')
    expect(bar.getByRole('status')).toHaveTextContent(
      '有 2 块配置未保存（固定提示词、标题失败关键词）'
    )
    write
      .mockReturnValueOnce(Response.json({ fixed_prompt: '新的固定约束' }))
      .mockReturnValueOnce(Response.json({ error: { code: 'internal' } }, { status: 500 }))
    await user.click(bar.getByRole('button', { name: '保存Prompt配置' }))
    expect(await bar.findByRole('alert')).toHaveTextContent('服务暂时无法完成请求')
    expect(bar.getByRole('status')).toHaveTextContent('有 1 块配置未保存（标题失败关键词）')
    await user.click(bar.getByRole('button', { name: '放弃修改' }))
    expect(fixed).toHaveValue('新的固定约束')
    expect(screen.queryByRole('button', { name: '删除失败关键词 无法生成标题' })).toBeNull()
    expect(bar.getByRole('status')).toHaveTextContent('设置已同步')
  })
})
