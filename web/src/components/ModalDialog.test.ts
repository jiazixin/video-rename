import { nextTick } from 'vue'
import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ModalDialog from './ModalDialog.vue'

afterEach(() => {
  document.body.style.overflow = ''
  document.body.style.paddingRight = ''
  document.querySelectorAll('[data-fixture-trigger]').forEach((element) => {
    element.remove()
  })
})

describe('ModalDialog', () => {
  it('moves focus inside, emits Escape and restores the trigger and scroll styles', async () => {
    const user = userEvent.setup()
    const trigger = document.createElement('button')
    trigger.textContent = 'Open fixture'
    trigger.dataset.fixtureTrigger = ''
    document.body.append(trigger)
    trigger.focus()
    document.body.style.overflow = 'auto'
    document.body.style.paddingRight = '3px'
    const close = vi.fn()
    const dialog = render(ModalDialog, { props: { title: '测试弹窗', onClose: close } })
    await nextTick()
    expect(screen.getByRole('dialog', { name: '测试弹窗' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus()
    expect(document.body.style.overflow).toBe('hidden')
    await user.keyboard('{Escape}')
    expect(close).toHaveBeenCalledOnce()
    dialog.unmount()
    expect(trigger).toHaveFocus()
    expect(document.body.style.overflow).toBe('auto')
    expect(document.body.style.paddingRight).toBe('3px')
    trigger.remove()
    document.body.style.overflow = ''
    document.body.style.paddingRight = ''
  })

  // A media viewer focuses its panel. Shift+Tab from there used to leave the
  // dialog for the page behind it.
  it('keeps Shift+Tab inside a dialog whose panel holds the focus', async () => {
    const user = userEvent.setup()
    // jsdom lays nothing out; the dialog treats elements without boxes as hidden.
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getClientRects')
      .mockReturnValue([new DOMRect()] as unknown as DOMRectList)
    const trigger = document.createElement('button')
    trigger.textContent = 'Open fixture'
    trigger.dataset.fixtureTrigger = ''
    document.body.append(trigger)
    const dialog = render(ModalDialog, { props: { title: '媒体预览', theater: true } })
    await nextTick()
    expect(screen.getByRole('dialog', { name: '媒体预览' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus()
    dialog.unmount()
    rects.mockRestore()
  })

  it('restores focus inside the editor when a nested dialog loses its trigger', async () => {
    const editor = render(ModalDialog, {
      props: { title: '编辑计划' },
      slots: { default: '<button>预览</button>' }
    })
    await nextTick()
    const preview = screen.getByRole('button', { name: '预览' })
    preview.focus()
    const confirm = render(ModalDialog, { props: { title: '放弃修改？' } })
    await nextTick()
    preview.setAttribute('disabled', '')
    confirm.unmount()
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus()
    editor.unmount()
  })

  it('recovers focus from outside the dialog in either tab direction', async () => {
    const user = userEvent.setup()
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getClientRects')
      .mockReturnValue([new DOMRect()] as unknown as DOMRectList)
    const outside = document.createElement('button')
    outside.dataset.fixtureTrigger = ''
    document.body.append(outside)
    const editor = render(ModalDialog, {
      props: { title: '编辑计划' },
      slots: { default: '<button>预览</button>' }
    })
    await nextTick()
    try {
      outside.focus()
      await user.tab({ shift: true })
      expect(screen.getByRole('button', { name: '预览' })).toHaveFocus()
      screen.getByRole('button', { name: '预览' }).blur()
      await user.tab()
      expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus()
    } finally {
      editor.unmount()
      rects.mockRestore()
    }
  })

  it('sends Escape to the top dialog and keeps scrolling locked until every dialog closes', async () => {
    const user = userEvent.setup()
    const closeFirst = vi.fn()
    const closeSecond = vi.fn()
    const first = render(ModalDialog, { props: { title: '第一个弹窗', onClose: closeFirst } })
    const lowerDialog = screen.getByRole('dialog', { name: '第一个弹窗' })
    const second = render(ModalDialog, { props: { title: '第二个弹窗', onClose: closeSecond } })
    await nextTick()
    expect(lowerDialog.parentElement?.inert).toBe(true)
    expect(lowerDialog.parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getAllByRole('dialog')).toEqual([
      screen.getByRole('dialog', { name: '第二个弹窗' })
    ])
    await user.keyboard('{Escape}')
    expect(closeFirst).not.toHaveBeenCalled()
    expect(closeSecond).toHaveBeenCalledOnce()
    first.unmount()
    expect(document.body.style.overflow).toBe('hidden')
    second.unmount()
    expect(document.body.style.overflow).toBe('')
  })
})
